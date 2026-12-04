"""JSON geometry adapter for installed KiKit. No source PCB files are required.

Input rings are already placed, in millimetres. KiKit works in KiCad nanometres.
Only the geometry APIs are used: circuits and artwork stay in Overprint CAM.
"""
import json
import math
import sys
import tempfile
from pathlib import Path


def number(value, low, high):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not low <= value <= high:
        raise ValueError("Invalid KiKit geometry parameter.")
    return value


def build(job):
    import kikit
    import pcbnew
    from kikit.common import fromMm
    from kikit.panelize import Panel
    from kikit.panelize_ui_impl import dummyFramingSubstrate, polygonToSubstrate
    from shapely import affinity
    from shapely.geometry import Polygon, mapping, box
    from shapely.ops import unary_union

    frame = job.get("frame", "none")
    if frame not in ("none", "railstb", "railslr", "frame"):
        raise ValueError("Unknown KiKit frame.")
    separation = job.get("separation", "mousebites")
    if separation not in ("mousebites", "vcuts"):
        raise ValueError("Unknown KiKit separation.")
    gap = 2 if separation == "vcuts" else number(job.get("gap"), 2, 5)
    rail = number(job.get("rail", 5), 5, 20)
    radius = 0 if separation == "vcuts" else max(.5, number(job.get("routingRadius", 0), 0, 1))
    count = number(job.get("tabCount", 2), 1, 4)
    if int(count) != count:
        raise ValueError("Tab count must be an integer.")
    outlines = job.get("boards")
    if not isinstance(outlines, list) or not 1 <= len(outlines) <= 36:
        raise ValueError("KiKit needs between 1 and 36 board outlines.")
    boards = []
    vertices = 0
    for rings in outlines:
        if not isinstance(rings, list) or not rings:
            raise ValueError("Invalid board rings.")
        for ring in rings:
            if not isinstance(ring, list) or not 4 <= len(ring) <= 100000:
                raise ValueError("Invalid outline ring.")
            vertices += len(ring)
            if vertices > 150000:
                raise ValueError("Panel outline is too complex.")
            for point in ring:
                if not isinstance(point, list) or len(point) != 2:
                    raise ValueError("Invalid outline point.")
                for coord in point:
                    number(coord, -10000, 10000)
        shape = Polygon(rings[0], rings[1:])
        if shape.is_empty or not shape.is_valid or shape.area <= 0:
            raise ValueError("Invalid native board outline.")
        boards.append(affinity.scale(shape, 1e6, 1e6, origin=(0, 0)))
    for i, first in enumerate(boards):
        for second in boards[i + 1:]:
            if first.intersection(second).area > 1e6:
                raise ValueError("Panel boards overlap.")
            if separation != "vcuts" and first.distance(second) + 2000 < fromMm(gap):
                raise ValueError("Panel boards leave too little routing space.")
    with tempfile.TemporaryDirectory(prefix="overprint-kikit-") as directory:
        panel = Panel(str(Path(directory) / "panel.kicad_pcb"))
        for board in boards:
            panel.substrates.append(polygonToSubstrate(board))
            panel.appendSubstrate(board)
        frame_clearance = 0 if separation == "vcuts" else gap
        preset = {"framing": {"type": frame, "hspace": fromMm(frame_clearance), "vspace": fromMm(frame_clearance)}}
        ghosts = dummyFramingSubstrate(panel.substrates, preset)
        panel.buildPartitionLineFromBB(ghosts)
        if separation == "vcuts":
            cuts = list(panel.buildFullTabs(fromMm(0), patchCorners=False))
        else:
            # Augusta's proven single-row preset supports each board with two
            # tabs at the top and bottom, without redundant side connections.
            same_row = all(abs(board.bounds[1] - boards[0].bounds[1]) < 1 and
                           abs(board.bounds[3] - boards[0].bounds[3]) < 1 for board in boards)
            panel.buildTabAnnotationsFixed(0 if same_row and frame == "frame" else int(count), int(count), fromMm(5), fromMm(5), fromMm(gap), ghosts)
            cuts = list(panel.buildTabsFromAnnotations(fromMm(radius)))
        frame_cuts = []
        minimum = fromMm(70) if separation == "vcuts" and frame != "none" else 0
        if frame == "frame":
            vertical, horizontal = panel.makeFrame(fromMm(rail), fromMm(rail), fromMm(frame_clearance), fromMm(frame_clearance), minimum, minimum)
            frame_cuts = [*vertical, *horizontal]
        elif frame == "railstb":
            panel.makeRailsTb(fromMm(rail), minimum)
        elif frame == "railslr":
            panel.makeRailsLr(fromMm(rail), minimum)
        elif minimum:
            raise ValueError("Select a frame or rails to add minimum-size padding.")
        if radius:
            panel.addMillFillets(fromMm(radius))
        # KiKit mill fillets operate on the merged sheet and can fill small
        # source slots. Restore every native void inside the source cells.
        native_voids = unary_union([box(*board.bounds).difference(board) for board in boards])
        panel.boardSubstrate.substrates = panel.boardSubstrate.substrates.difference(native_voids)
        scores = []
        if separation == "vcuts":
            panel.makeVCuts([*cuts, *frame_cuts])
        else:
            # KiKit's positive left offset points into the source PCB; negative
            # offset puts the hole centers into the sacrificial tab instead.
            # Augusta uses framing.cuts=none: keep the perimeter rail intact.
            # makeFrame's corner cuts would perforate the rails themselves.
            panel.makeMouseBites(cuts, fromMm(.6), fromMm(.95), fromMm(-.28), fromMm(0))
        notices = ["KiKit: " + message for _, message in panel.errors]
        shape = affinity.scale(panel.boardSubstrate.substrates, 1e-6, 1e-6, origin=(0, 0))
        if shape.geom_type != "Polygon" or not shape.is_valid:
            raise ValueError("KiKit produced disconnected substrate. Add rails or change the layout.")
        if shape.area > 475 * 475 or max(shape.bounds[2] - shape.bounds[0], shape.bounds[3] - shape.bounds[1]) > 475:
            notices.append("Panel exceeds 475 mm.")
        bites = []
        for footprint in panel.board.GetFootprints():
            if footprint.GetReference().startswith("KiKit_MB_"):
                for pad in footprint.Pads():
                    position = pad.GetPosition()
                    bites.append([pcbnew.ToMM(position.x), pcbnew.ToMM(position.y)])
        left, top, right, bottom = shape.bounds
        for x in sorted(panel.vVCuts):
            scores.append([[pcbnew.ToMM(int(x)), top], [pcbnew.ToMM(int(x)), bottom]])
        for y in sorted(panel.hVCuts):
            scores.append([[left, pcbnew.ToMM(int(y))], [right, pcbnew.ToMM(int(y))]])
        return {"engine": "kikit", "warnings": notices, "version": kikit.__version__, "outline": mapping(shape)["coordinates"], "bites": bites, "scores": scores}


def build_preview(job):
    # Geometry only: native routing is shared with fabrication, while copper,
    # mask and drill processing is deferred until the user requests a package.
    sources_data = job.get("sources")
    placements_data = job.get("placements")
    if not isinstance(sources_data, list) or not 1 <= len(sources_data) <= 10:
        raise ValueError("Use between one and ten source boards.")
    if not isinstance(placements_data, list) or not 1 <= len(placements_data) <= 36:
        raise ValueError("Use between one and 36 PCB copies.")
    sources = []
    for source in sources_data:
        paths = source.get("outline")
        if not isinstance(paths, list) or not paths:
            raise ValueError("Invalid source outline.")
        shape = source_outline(paths)
        sources.append(({}, {}, shape, []))
    placements = []
    for placement in placements_data:
        index = placement.get("source")
        if isinstance(index, bool) or not isinstance(index, int) or not 0 <= index < len(sources):
            raise ValueError("Invalid source placement.")
        for coordinate in ("x", "y"):
            number(placement.get(coordinate), -10000, 10000)
        if placement.get("rotation") not in (0, 90, 180, 270):
            raise ValueError("Invalid PCB rotation.")
        placements.append(Placement(sources[index], {**placement, "name": "PCB"}))
    native = build({"boards": [rings(p.shape) for p in placements], "gap": job.get("gap"),
                    "rail": job.get("rail"), "separation": job.get("separation", "mousebites"),
                    "routingRadius": job.get("routingRadius", 0), "frame": job.get("frame", "frame"),
                    "padToMinimum": job.get("padToMinimum", False),
                    "tabCount": 2 if job.get("separation") == "vcuts" else job.get("kikitTabCount", 2)})
    return build_panel_preview({**job, "engine": "kikit", "geometry": native}, sources)


if __name__ == "__main__":
    try:
        if "--probe" in sys.argv:
            import kikit
            import pcbnew
            print(json.dumps({"engine": "kikit", "version": kikit.__version__, "kicad": pcbnew.Version()}))
        else:
            data = sys.stdin.read(8_000_001)
            if len(data) > 8_000_000:
                raise ValueError("KiKit request exceeds 8 MB.")
            job = json.loads(data)
            print(json.dumps(build_preview(job) if job.get("mode") == "preview" else build(job)))
    except Exception as error:
        print(json.dumps({"error": str(error)}))
        sys.exit(1)
