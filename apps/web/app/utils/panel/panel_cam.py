"""Build panel fabrication from the Gerbers and drills in saved projects."""
from collections import defaultdict
from copy import deepcopy
from dataclasses import dataclass, replace
from functools import lru_cache
from itertools import combinations, tee
try:
    from itertools import pairwise
except ImportError:  # KiCad 10 on macOS bundles Python 3.9.
    def pairwise(iterable):
        first, second = tee(iterable)
        next(second, None)
        return zip(first, second)
from math import ceil, hypot, radians
import re
import warnings

# Native geometry previews reuse the same routing code without loading Gerbonara.
# Only the trusted server asset loader sets this flag; request JSON never does.
if not globals().get("PANEL_GEOMETRY_ONLY", False):
    from gerbonara import ExcellonFile, GerberFile, MM
    from gerbonara.apertures import CircleAperture, ExcellonTool, PolygonAperture
    from gerbonara.cam import FileSettings
    from gerbonara.graphic_objects import Arc, Flash, Line
    from gerbonara import graphic_primitives as primitives
    from gerbonara.utils import UnknownStatementWarning, approximate_arc
from shapely import affinity, build_area, get_coordinates, make_valid, set_precision
from shapely.geometry import GeometryCollection, LineString, MultiLineString, Point, Polygon, box
from shapely.ops import nearest_points, polygonize_full, unary_union
from shapely.strtree import STRtree

class PanelManufacturingWarning(UserWarning):
    """Advisory findings never prevent generating the requested panel files."""


RESOLUTION = .000001
ARC_ERROR = .002
OUTLINE_JOIN_TOLERANCE = .01
TAB_WIDTH = 5
BITE_DIAMETER = .60
BITE_PITCH = .95
BITE_MIN_WEB = .30
BITE_OFFSET = .28
BITE_CLEARANCE = .25
FIDUCIAL_INSET = 3.85
FIDUCIAL_COPPER_DIAMETER = 1.0
FIDUCIAL_MASK_DIAMETER = 2.0
SETTINGS = None if globals().get("PANEL_GEOMETRY_ONLY", False) else FileSettings(unit=MM, number_format=(4, 6))
PROFILE = "fabrication/Edge_Cuts.gbr"
DRILL_ROLE = re.compile(r"TF\.FileFunction,(NonPlated|Plated),(\d+),(\d+),([A-Za-z]+)")


def join_outline_endpoints(segments):
    endpoints = defaultdict(list)
    for index, points in enumerate(segments):
        if points[0] != points[-1]:
            endpoints[points[0]].append((index, 0))
            endpoints[points[-1]].append((index, -1))
    if any(len(matches) > 2 for matches in endpoints.values()):
        raise ValueError("The saved Gerber outline has an ambiguous junction.")

    # Prefer exact Gerber connections. KiCad arc endpoints may differ from the
    # adjoining line by a few coordinate units after plotting.
    unmatched = [(point, matches[0]) for point, matches in endpoints.items() if len(matches) == 1]
    points = [Point(point) for point, _ in unmatched]
    tree = STRtree(points)
    for i, point in enumerate(points):
        neighbors = [j for j in tree.query(point, predicate="dwithin", distance=OUTLINE_JOIN_TOLERANCE) if j != i]
        if len(neighbors) != 1:
            raise ValueError("The saved Gerber needs a closed, unambiguous PCB outline.")
        j = neighbors[0]
        if j > i:
            midpoint = ((point.x + points[j].x) / 2, (point.y + points[j].y) / 2)
            for endpoint in (i, j):
                segment, position = unmatched[endpoint][1]
                segments[segment][position] = midpoint


def profile_shape(layer):
    segments = []
    for obj in layer.objects:
        # KiCad may append auxiliary drill-center flashes to its Gerbers.
        if isinstance(obj, Flash):
            continue
        if not isinstance(obj, (Line, Arc)) or not obj.polarity_dark or obj.unit != MM:
            raise ValueError("Unsupported operation in the PCB outline.")
        points = [obj.p1, obj.p2]
        if isinstance(obj, Arc):
            # Preserve native endpoints exactly when neighboring arc radii round differently.
            points[1:1] = [line.p2 for line in obj.approximate(max_error=ARC_ERROR)[:-1]]
        segments.append([(x, -y) for x, y in points])
    join_outline_endpoints(segments)
    segments = [set_precision(LineString(points), RESOLUTION) for points in segments]
    _, cuts, dangles, invalid = polygonize_full(segments)
    shape = build_area(MultiLineString([line for line in segments if not line.is_empty]))
    if not all(g.is_empty for g in (cuts, dangles, invalid)) or shape.geom_type != "Polygon" or not shape.is_valid:
        raise ValueError("The saved Gerber needs one closed PCB outline with valid cutouts.")
    return shape


def primitive_shape(primitive):
    if isinstance(primitive, primitives.Circle):
        return Point(primitive.x, primitive.y).buffer(primitive.r, quad_segs=24)
    if isinstance(primitive, primitives.Line):
        return LineString([(primitive.x1, primitive.y1), (primitive.x2, primitive.y2)]).buffer(primitive.width / 2, quad_segs=24)
    if isinstance(primitive, primitives.Arc):
        points = list(approximate_arc(
            primitive.cx, primitive.cy, primitive.x1, primitive.y1, primitive.x2, primitive.y2,
            primitive.clockwise, max_error=ARC_ERROR))
        return LineString(points).buffer(primitive.width / 2, quad_segs=24)
    if isinstance(primitive, primitives.ArcPoly):
        return make_valid(Polygon(primitive.approximate_arcs(max_error=ARC_ERROR).outline))
    if isinstance(primitive, primitives.Rectangle):
        rect = box(primitive.x - primitive.w / 2, primitive.y - primitive.h / 2,
                   primitive.x + primitive.w / 2, primitive.y + primitive.h / 2)
        return affinity.rotate(rect, primitive.rotation, origin=(primitive.x, primitive.y), use_radians=True)
    raise ValueError("Unsupported Gerber shape in clearance check.")


def footprint(obj):
    # A hole within an aperture is transparent, so flashing it over copper
    # cannot erase a previous object. Resolve internal polarity before plotting.
    shape = GeometryCollection()
    for primitive in obj.to_primitives(MM):
        area = primitive_shape(primitive)
        shape = shape.union(area) if primitive.polarity_dark == obj.polarity_dark else shape.difference(area)
    return shape


class ClearanceLayer:
    def __init__(self, objects):
        self.shapes = [footprint(obj) for obj in objects]
        self.polarities = [obj.polarity_dark for obj in objects]
        # Index the actual shape. Gerbonara can underbound a rotated macro rectangle.
        self.tree = STRtree(self.shapes)

    def hits(self, window):
        area = GeometryCollection()
        for index in sorted(self.tree.query(window, predicate="intersects")):
            shape = self.shapes[index].intersection(window)
            area = area.union(shape) if self.polarities[index] else area.difference(shape)
        return not area.is_empty


def read_gerber(name, raw):
    if "%IPNEG*%" in raw or (name.endswith("_Cu.gbr") and "TF.FilePolarity,Negative" in raw):
        raise ValueError(f"{name}: negative image polarity is unsupported.")
    with warnings.catch_warnings():
        warnings.simplefilter("error", UnknownStatementWarning)
        warnings.filterwarnings("error", message=".*IF include statement", category=ResourceWarning)
        try:
            return GerberFile.from_string(raw)
        except (UnknownStatementWarning, ResourceWarning, SyntaxError) as error:
            raise ValueError(f"{name}: unsupported Gerber instruction. Export fresh fabrication files from KiCad.") from error


def load_source(data):
    # Cache prepared fabrication, including artwork-driven copper/mask changes.
    # Never key by project identity: saved revisions can change independently.
    files = tuple(sorted(data["files"].items()))
    bounds = tuple((key, data["bounds"][key]) for key in ("x", "y", "width", "height"))
    source, notices = _load_source_cached(files, bounds)
    for notice in notices:
        warnings.warn(f'{data.get("name", "PCB")}: {notice}', PanelManufacturingWarning)
    return source


@lru_cache(maxsize=10)
def _load_source_cached(files, bounds):
    # Invalid sources are not cached: functools only stores successful returns.
    with warnings.catch_warnings(record=True) as notices:
        warnings.simplefilter("always", PanelManufacturingWarning)
        source = _read_source({"files": dict(files), "bounds": dict(bounds)})
    return source, tuple(str(notice.message) for notice in notices if issubclass(notice.category, PanelManufacturingWarning))


def _read_source(data):
    files = data["files"]
    layers, drills = {}, {}
    for name, raw in files.items():
        if name.endswith(".gbr"):
            layers[name] = read_gerber(name, raw)
        elif name.endswith(".drl"):
            marker = DRILL_ROLE.search(raw)
            if not marker:
                raise ValueError("A drill file is missing its plating and layer-span attributes.")
            try:
                drill = ExcellonFile.from_string(raw)
            except SyntaxError as error:
                raise ValueError(f"{name}: unsupported drill instruction. Export fresh drill files from KiCad.") from error
            for hit in drill.objects:
                hit.aperture = replace(hit.aperture, plated=marker[1] == "Plated")
            drills.setdefault(marker[0], ExcellonFile()).merge(drill)

    profile = profile_shape(layers.pop(PROFILE))
    bounds = data["bounds"]
    expected = (bounds["x"], bounds["y"], bounds["x"] + bounds["width"], bounds["y"] + bounds["height"])
    if any(abs(a - b) > .025 for a, b in zip(profile.bounds, expected)):
        raise ValueError("The saved PCB preview and Gerber outline use different coordinates. Import matching fabrication data.")
    copper = [ClearanceLayer(layer.objects) for name, layer in layers.items() if name.endswith("_Cu.gbr")]
    drill_clearance = [ClearanceLayer(drill.objects) for drill in drills.values() if drill.objects]
    native_shape = affinity.scale(profile, yfact=-1, origin=(0, 0))
    # Gerber clears act on the whole merged layer. Keep a source clear within
    # its half of the minimum 2 mm gap so it cannot erase its neighbor.
    clear_limit = native_shape.buffer(.9)
    for name, layer in layers.items():
        if any(not obj.polarity_dark and not clear_limit.covers(footprint(obj)) for obj in layer.objects):
            warnings.warn(f"{name}: a Gerber clear extends beyond the source PCB and may affect neighboring copper.", PanelManufacturingWarning)
    # Include disconnected features outside the saved outline in the check.
    extents = [native_shape.bounds, *(shape.bounds for layer in (*copper, *drill_clearance)
                                      for shape in layer.shapes if not shape.is_empty)]
    x0, y0, x1, y1 = zip(*extents)
    workspace = box(min(x0), min(y0), max(x1), max(y1)).buffer(1)
    copper_route = workspace.difference(native_shape.buffer(-BITE_CLEARANCE))
    if any(layer.hits(copper_route) for layer in copper):
        warnings.warn("Copper crosses or is within 0.25 mm of the routed PCB edge.", PanelManufacturingWarning)
    drill_route = workspace.difference(native_shape.buffer(-2 * ARC_ERROR))
    if any(layer.hits(drill_route) for layer in drill_clearance):
        warnings.warn("A saved drill or slot touches a routed PCB edge. Check the intended edge-drilling process.", PanelManufacturingWarning)
    return layers, drills, profile, [*copper, *drill_clearance]


class Placement:
    def __init__(self, source, placement):
        self.x, self.y, self.angle = placement["x"], placement["y"], placement["rotation"]
        self.source = source
        self.name = placement["name"]
        self.tab_edges = placement.get("tabEdges")
        self.shape = affinity.translate(affinity.rotate(source[2], self.angle, origin=(0, 0)), self.x, self.y)
        self.bounds = self.shape.bounds

    def transform_cam(self, original):
        cam = deepcopy(original)
        angle = radians(self.angle)
        if isinstance(cam, GerberFile) and angle:
            # Gerbonara rotates object coordinates clockwise. Its regular
            # polygon aperture rotation is counterclockwise.
            cam.map_apertures(lambda aperture: aperture.rotated(
                -angle if isinstance(aperture, PolygonAperture) else angle))
            for obj in cam.objects:
                obj.rotate(angle, unit=MM)
        else:
            cam.rotate(angle, unit=MM)
        cam.offset(self.x, -self.y, unit=MM)
        return cam

    def clear(self, point, extra=0):
        radius = BITE_DIAMETER / 2 + BITE_CLEARANCE + extra + 2 * ARC_ERROR
        x0, y0, x1, y1 = self.bounds
        # The source validation already confines copper and drills to the board.
        if max(x0 - point.x, point.x - x1, y0 - point.y, point.y - y1) > radius:
            return True
        local = affinity.rotate(affinity.translate(point, -self.x, -self.y), -self.angle, origin=(0, 0))
        window = Point(local.x, -local.y).buffer(radius, quad_segs=24)
        return not any(layer.hits(window) for layer in self.source[3])


def validate_tab(first, second, shapes, placements, existing_tabs, start, end, routing_gap=None):
    a, b = shapes[first], shapes[second]
    length = start.distance(end)
    if not length:
        return None
    centerline = LineString([start, end])
    tab = centerline.buffer(TAB_WIDTH / 2, cap_style="square")
    minimum_gap = 2 if routing_gap is None else routing_gap - 2 * ARC_ERROR
    if routing_gap is not None:
        bridge = centerline.buffer(TAB_WIDTH / 2, cap_style="flat")
        endpoints = a.union(b)
        # Flat ends leave the intended connections alone while checking the
        # router channel beside both exposed sides of the tab.
        flanks = centerline.buffer(TAB_WIDTH / 2 + minimum_gap, cap_style="flat").difference(bridge)
        if flanks.intersection(endpoints).area > ARC_ERROR * length:
            return None
        tab = bridge.union(tab.intersection(endpoints))
    if any(tab.distance(existing) < minimum_gap for existing in existing_tabs):
        return None
    for i, shape in enumerate(shapes):
        if i not in (first, second) and (tab.intersects(shape) or
                (routing_gap is not None and tab.distance(shape) < minimum_gap)):
            return None
    if min(tab.intersection(a).area, tab.intersection(b).area) < 2:
        return None
    holes = []
    dx, dy = (end.x - start.x) / length, (end.y - start.y) / length
    for i, point, direction in [(first, start, 1), (second, end, -1)]:
        if i == len(placements):  # The rail side is solid.
            continue
        outline = shapes[i].exterior
        center = outline.project(point)
        shoulders = [outline.interpolate((center + offset) % outline.length)
                     for offset in (-TAB_WIDTH / 2, TAB_WIDTH / 2)]
        if shoulders[0].distance(shoulders[1]) < TAB_WIDTH - .05:
            break  # The full tab must meet one edge without wrapping around a corner.
        edge_points = [outline.interpolate((center + offset * BITE_PITCH) % outline.length)
                       for offset in range(-2, 3)]
        # Put the row just into the sacrificial tab to retain clearance
        # from copper near the finished PCB edge.
        bites = [affinity.translate(edge_point, direction * dx * BITE_OFFSET, direction * dy * BITE_OFFSET)
                 for edge_point in edge_points]
        safe_tab = tab.buffer(-.35)
        if any(shapes[i].covers(bite) or not safe_tab.covers(bite) for bite in bites):
            break
        if not all(placement.clear(bite) for bite in bites for placement in placements):
            break
        holes.extend(bites)
    else:
        if any(a.distance(b) < BITE_DIAMETER + BITE_MIN_WEB + RESOLUTION
               for a, b in combinations(holes, 2)):
            return None
        return tab, holes
    return None


def tab_candidate(first, second, shapes, placements, clearance, existing_tabs):
    edge = shapes[first].exterior
    origin = edge.project(nearest_points(edge, shapes[second])[0])
    positions = [origin]
    for distance in range(2, int(edge.length / 2) + 1, 2):
        positions.extend([(origin - distance) % edge.length, (origin + distance) % edge.length])
    for distance in positions:
        start = edge.interpolate(distance)
        end = nearest_points(start, shapes[second])[1]
        if start.distance(end) <= clearance:
            candidate = validate_tab(first, second, shapes, placements, existing_tabs, start, end)
            if candidate:
                return candidate
    return None


TAB_EDGES = ("top", "right", "bottom", "left")


def tab_lanes(shape, edge, count):
    x0, y0, x1, y1 = shape.bounds
    lo, hi = (x0, x1) if edge % 2 == 0 else (y0, y1)
    return [lo + (hi - lo) * i / (count + 1) for i in range(1, count + 1)]


def facing_edges(placements, settings):
    selected = []
    for placement in placements:
        edges = placement.tab_edges if placement.tab_edges is not None else settings["edges"]
        selected.append({(TAB_EDGES.index(edge) + placement.angle // 90) % 4: edge for edge in edges})
    return selected


def facing_connection(i, edge, lane, shapes, reach):
    x0, y0, x1, y1 = shapes[i].bounds
    vertical = edge % 2 == 0
    axis = 1 if vertical else 0
    sign = 1 if edge in (1, 2) else -1
    ray = LineString([(lane, y0), (lane, y1)] if vertical else [(x0, lane), (x1, lane)])
    points = get_coordinates(shapes[i].exterior.intersection(ray))
    if not len(points):
        return None
    start = Point(max(points, key=lambda xy: sign * xy[axis]))
    destination = Point(start.x, start.y + sign * reach) if vertical else Point(start.x + sign * reach, start.y)
    outward = LineString([start, destination])
    targets = []
    ray_left, ray_top, ray_right, ray_bottom = outward.bounds
    for j, shape in enumerate(shapes):
        if j == i:
            continue
        left, top, right, bottom = shape.bounds
        if ray_left > right or ray_right < left or ray_top > bottom or ray_bottom < top:
            continue
        hit = outward.intersection(shape.boundary)
        if not hit.is_empty:
            end = nearest_points(start, hit)[1]
            targets.append((start.distance(end), j, end))
    if targets:
        _, j, end = min(targets, key=lambda target: (target[0], target[1]))
        return j, start, end
    return None


def controlled_tabs(placements, shapes, gap, settings):
    count = settings["count"]
    selected = facing_edges(placements, settings)
    tabs, bites, connections = [], [], []
    for i, placement in enumerate(placements):
        for edge, local_edge in sorted(selected[i].items()):
            for row, lane in enumerate(tab_lanes(shapes[i], edge, count), 1):
                error = f"{placement.name}: cannot place {local_edge} tab {row} safely. Change the tab edges, count, or spacing."
                connection = facing_connection(i, edge, lane, shapes, gap * 2 + 4)
                if not connection:
                    raise ValueError(error)
                j, start, end = connection
                opposite = (edge + 2) % 4
                if j < len(placements) and (
                    opposite not in selected[j] or
                    not any(abs(other - lane) <= ARC_ERROR for other in tab_lanes(shapes[j], opposite, count))
                ):
                    raise ValueError(error)
                pair = frozenset((i, j))
                if any(pair == previous and tab.covers(start) for previous, tab in zip(connections, tabs)):
                    continue
                candidate = validate_tab(i, j, shapes, placements, tabs, start, end, routing_gap=gap)
                if not candidate:
                    raise ValueError(error)
                tab, holes = candidate
                tabs.append(tab)
                bites.extend(holes)
                connections.append(pair)
    for i, placement in enumerate(placements):
        if sum(i in pair for pair in connections) < 2:
            raise ValueError(f"{placement.name} needs at least two safe breakaway tabs.")
    return tabs, bites


MAX_SUPPORT_SPAN = 55
TAB_SEARCH_WIDTH = 16


@dataclass(frozen=True)
class TabOption:
    boards: tuple[int, int]
    points: tuple[Point, Point]
    tab: Polygon
    exposed: Polygon
    holes: list[Point]
    length: float
    extra_clearance: bool


def tab_options(placements, shapes, gap, settings):
    selected = facing_edges(placements, settings)
    reach = gap * 2 + 4
    options = []
    seen = set()
    for i, edges in enumerate(selected):
        x0, y0, x1, y1 = shapes[i].bounds
        for edge in sorted(edges):
            span = x1 - x0 if edge % 2 == 0 else y1 - y0
            # Include the midpoint and sample either side on the actual profile.
            count = min(127, 2 * ceil(span / 4) + 1)
            for lane in tab_lanes(shapes[i], edge, count):
                connection = facing_connection(i, edge, lane, shapes, reach)
                if not connection:
                    continue
                j, start, end = connection
                if j < len(placements):
                    opposite = (edge + 2) % 4
                    if opposite not in selected[j]:
                        continue
                    reverse = facing_connection(j, opposite, lane, shapes, reach)
                    if not reverse or reverse[0] != i or reverse[1].distance(end) > ARC_ERROR:
                        continue
                canonical_edge = edge if i < j else (edge + 2) % 4
                key = (min(i, j), max(i, j), canonical_edge, round(lane, 6))
                if key in seen:
                    continue
                seen.add(key)
                candidate = validate_tab(i, j, shapes, placements, [], start, end, routing_gap=gap)
                if candidate:
                    tab, holes = candidate
                    extra_clearance = all(
                        placement.clear(hole, extra=.25) for hole in holes for placement in placements
                    )
                    exposed = tab.difference(shapes[i]).difference(shapes[j])
                    options.append(TabOption((i, j), (start, end), tab, exposed, holes,
                                             start.distance(end), extra_clearance))
    return options


def support_quality(bounds, points):
    x0, y0, x1, y1 = bounds
    gaps = []
    for low, high, coords in ((x0, x1, [p.x for p in points]), (y0, y1, [p.y for p in points])):
        gaps.extend(b - a for a, b in pairwise([low, *sorted(coords), high]))
    excess = sum(max(0, gap - MAX_SUPPORT_SPAN) for gap in gaps)
    vectors = []
    off_center = 0
    for p in points:
        x = (2 * p.x - x0 - x1) / (x1 - x0)
        y = (2 * p.y - y0 - y1) / (y1 - y0)
        off_center += min(abs(x), abs(y))
        length = hypot(x, y)
        if length:
            vectors.append((x / length, y / length))
    # Opposing contacts balance around the board center. The largest projected
    # span is a tie-breaker and also bounds unsupported runs on larger boards.
    balance = hypot(sum(x for x, _ in vectors), sum(y for _, y in vectors)) / max(1, len(vectors))
    return max(0, 2 - len(points)), excess, balance, max(gaps), off_center


@dataclass(frozen=True)
class TabLayout:
    indices: tuple[int, ...]
    rank: tuple
    deficits: list[int]
    disconnected: list[int]
    groups: list[int]
    frame_deficit: int


def frame_support_options(options, bounds):
    frame = len(bounds)
    # Like Augusta's top/bottom rails, support the array from two opposite
    # sides with at least two contacts on each. Graph connectivity alone can
    # leave the entire array hanging from one narrow bridge.
    x0 = min(b[0] for b in bounds)
    y0 = min(b[1] for b in bounds)
    x1 = max(b[2] for b in bounds)
    y1 = max(b[3] for b in bounds)
    def frame_edge(option):
        p = option.points[1]
        return min(range(4), key=lambda edge: (p.y - y0, x1 - p.x, y1 - p.y, p.x - x0)[edge])

    edges = [frame_edge(option) if option.boards[1] == frame else None for option in options]
    available = {edge for edge in edges if edge is not None}
    pairs = [pair for pair in ((0, 2), (1, 3)) if set(pair) <= available]
    if not pairs:
        pairs = list(combinations(sorted(available), 2))
    contacts_per_edge = 1 if max(x1 - x0, y1 - y0) < 2 * TAB_WIDTH else 2
    return edges, pairs, contacts_per_edge


def evaluate_tabs(indices, options, bounds, frame_support=None):
    frame = len(bounds)
    points = [[] for _ in bounds]
    groups = list(range(frame + 1))
    for index in indices:
        option = options[index]
        i, j = option.boards
        points[i].append(option.points[0])
        if j != frame:
            points[j].append(option.points[1])
        source, destination = groups[i], groups[j]
        groups = [source if group == destination else group for group in groups]
    support = [support_quality(box_bounds, contacts) for box_bounds, contacts in zip(bounds, points)]
    deficits = [i for i, (count, excess, _, _, _) in enumerate(support) if count or excess > ARC_ERROR]
    disconnected = [i for i in range(frame) if groups[i] != groups[frame]]
    edges, pairs, contacts_per_edge = frame_support if frame_support is not None else frame_support_options(options, bounds)
    frame_edges = [0, 0, 0, 0]
    for index in indices:
        edge = edges[index]
        if edge is not None:
            frame_edges[edge] += 1
    frame_deficit = min((sum(max(0, contacts_per_edge - frame_edges[edge]) for edge in pair)
                         for pair in pairs), default=2 * contacts_per_edge)
    rank = (
        len(set(groups)),
        sum(item[0] for item in support),
        round(sum(item[1] for item in support), 6),
        frame_deficit,
        round(sum(item[2] for item in support), 6),
        sum(not options[i].extra_clearance for i in indices),
        round(sum(item[3] for item in support), 6),
        round(sum(item[4] for item in support), 6),
        round(sum(options[i].length for i in indices), 6),
        indices,
    )
    return TabLayout(indices, rank, deficits, disconnected, groups, frame_deficit)


def optimized_tabs(placements, shapes, gap, settings):
    options = tab_options(placements, shapes, gap, settings)
    bounds = [placement.bounds for placement in placements]
    by_board = [[] for _ in shapes]
    for index, option in enumerate(options):
        for board in option.boards:
            by_board[board].append(index)
    for board, placement in enumerate(placements):
        if not by_board[board]:
            raise ValueError(f"{placement.name} cannot reach the frame with safe breakaway tabs.")
    # Explore by total bridge count. Keep a bounded set of the best partial
    # layouts so the search remains practical on the browser fabrication worker.
    # Frame candidates are invariant throughout this search. Computing their
    # Shapely coordinates for every partial layout dominated mixed-panel time.
    frame_support = frame_support_options(options, bounds)
    frontier = [evaluate_tabs((), options, bounds, frame_support)]
    extra_support = sum(ceil(max(x1 - x0, y1 - y0) / MAX_SUPPORT_SPAN) for x0, y0, x1, y1 in bounds)
    minimum_gap = gap - 2 * ARC_ERROR

    @lru_cache(maxsize=32_768)
    def conflicts(first, second):
        return options[first].exposed.distance(options[second].exposed) < minimum_gap

    for _ in range(4 * len(placements) + extra_support):
        next_layouts = {}
        for layout in frontier:
            if layout.deficits:
                candidates = by_board[min(layout.deficits, key=lambda board: len(by_board[board]))]
            elif layout.disconnected:
                candidates = {
                    i for board in layout.disconnected for i in by_board[board]
                    if layout.groups[options[i].boards[0]] != layout.groups[options[i].boards[1]]
                }
            else:
                candidates = by_board[-1]
            for index in candidates:
                selection = tuple(sorted((*layout.indices, index)))
                if selection in next_layouts or any(
                    conflicts(min(index, other), max(index, other)) for other in layout.indices
                ):
                    continue
                next_layouts[selection] = evaluate_tabs(selection, options, bounds, frame_support)
        if not next_layouts:
            break
        frontier = sorted(next_layouts.values(), key=lambda entry: entry.rank)[:TAB_SEARCH_WIDTH]
        complete = [entry for entry in next_layouts.values()
                    if not (entry.deficits or entry.disconnected or entry.frame_deficit)]
        if complete:
            indices = min(complete, key=lambda entry: entry.rank).indices
            return [options[i].tab for i in indices], [hole for i in indices for hole in options[i].holes]
    raise ValueError("Could not find a supported tab layout. Allow more edges, change the spacing, or place tabs by count.")


def make_profile(placements, gap, rail, settings=None, separation="mousebites"):
    if separation == "vcuts":
        gap = 2
    boards = [p.shape for p in placements]
    pairs = [(a.distance(b), i, j) for (i, a), (j, b) in combinations(enumerate(boards), 2)]
    for distance, i, j in pairs:
        if distance + ARC_ERROR * 2 < (0 if separation == "vcuts" else gap):
            raise ValueError(f"{placements[i].name} and {placements[j].name} overlap or leave less than {gap:g} mm for routing.")
    x0, y0, x1, y1 = unary_union(boards).bounds
    frame_clearance = 0 if separation == "vcuts" else gap
    inner = box(x0 - frame_clearance, y0 - frame_clearance, x1 + frame_clearance, y1 + frame_clearance)
    outer = inner.buffer(rail, join_style="mitre")
    if separation == "vcuts":
        left, top, right, bottom = outer.bounds
        pad_x = max(0, 70 - (right - left)) / 2
        pad_y = max(0, 70 - (bottom - top)) / 2
        outer = box(left - pad_x, top - pad_y, right + pad_x, bottom + pad_y)
        if max(right - left, bottom - top) > 475:
            warnings.warn("V-cut panels must fit within 475 × 475 mm.", PanelManufacturingWarning)
    if separation == "vcuts":
        cells = [box(*board.bounds) for board in boards]
        if any(a.intersection(b).area > ARC_ERROR ** 2 for a, b in combinations(cells, 2)):
            raise ValueError("V-cut board bounding boxes must not overlap.")
        # Keep the complete scored sheet. Remove only native profile reliefs and
        # cutouts, without introducing routed gutters or breakaway bridges.
        reliefs = unary_union([cell.difference(board) for cell, board in zip(cells, boards)])
        profile = outer.difference(reliefs)
        if profile.geom_type != "Polygon":
            raise ValueError("The routed V-cut reliefs split the panel into loose pieces.")
        return profile, []
    frame = outer.difference(inner)
    shapes = [*boards, frame]
    if settings is not None:
        place_tabs = optimized_tabs if settings.get("mode") == "optimized" else controlled_tabs
        tabs, holes = place_tabs(placements, shapes, gap, settings)
        return checked_substrate(shapes, tabs), holes
    # Reproduce Augusta's two tabs per board along both top and bottom when
    # a row permits it. Mixed/irregular arrangements use the distributed search.
    same_row = all(abs(board.bounds[1] - y0) < ARC_ERROR and abs(board.bounds[3] - y1) < ARC_ERROR
                   for board in boards)
    if same_row:
        try:
            tabs, holes = controlled_tabs(placements, shapes, gap, {"edges": ["top", "bottom"], "count": 2})
            return checked_substrate(shapes, tabs), holes
        except ValueError:
            pass  # A source cutout or copper keepout may require another edge.
    tabs, holes = optimized_tabs(placements, shapes, gap, {"edges": list(TAB_EDGES), "mode": "optimized"})
    return checked_substrate(shapes, tabs), holes


def checked_substrate(shapes, tabs):
    substrate = set_precision(unary_union([*shapes, *tabs]), RESOLUTION)
    if substrate.geom_type != "Polygon" or not substrate.is_valid :
        raise ValueError("A PCB copy cannot reach the frame with safe breakaway tabs. Adjust spacing or placement.")
    return substrate


def round_routing_corners(outline, placements, radius):
    native_cutouts = STRtree([
        Polygon(ring) for placement in placements for ring in placement.shape.interiors
    ])
    openings = []
    for ring in outline.interiors:
        opening = Polygon(ring)
        if len(native_cutouts.query(opening.representative_point(), predicate="within")):
            openings.append(ring)
            continue
        # Sweep a circular cutter over its reachable center path. Keep a small
        # tolerance so it can travel along a channel exactly one tool wide.
        center_path = opening.buffer(-radius + min(ARC_ERROR, radius / 2), quad_segs=32)
        if center_path.is_empty or center_path.geom_type != "Polygon":
            raise ValueError("The routing radius is too large for a panel channel. Reduce the radius or increase spacing.")
        swept = set_precision(opening.intersection(center_path.buffer(radius, quad_segs=32)), RESOLUTION)
        if swept.geom_type != "Polygon" or swept.is_empty or swept.interiors:
            raise ValueError("The routing radius is too large for a panel channel. Reduce the radius or increase spacing.")
        openings.append(swept.exterior)
    # Exterior tab roots need the same tool clearance as enclosed channels.
    exterior = Polygon(outline.exterior)
    rounded = set_precision(exterior.buffer(radius, quad_segs=32).buffer(-radius, quad_segs=32), RESOLUTION)
    result = Polygon(rounded.exterior, openings)
    native_voids = unary_union([box(*p.shape.bounds).difference(p.shape) for p in placements])
    return set_precision(result.difference(native_voids), RESOLUTION)


def route_vcut_corners(outline, placements, tool_radius=.8):
    # V-scoring separates straight edges. Convex corners are CNC-routed, with
    # cutter overrun confined to sacrificial strips/rails, never the source PCB.
    # Enclosed native cutouts keep their own fabrication tooling.
    boards = unary_union([set_precision(Polygon(p.shape.exterior), RESOLUTION) for p in placements])
    # Full-tab construction can leave sub-micron seams where KiKit joins stock.
    # A scored panel is one continuous sheet, except for original PCB voids and
    # the corner pockets routed below. Rebuild that sheet from the native frame
    # bounds, retaining every source slot, hole and external corner relief.
    native_voids = unary_union([box(*p.shape.bounds).difference(p.shape) for p in placements])
    outline = box(*outline.bounds).difference(native_voids, grid_size=RESOLUTION)
    reliefs = unary_union([box(*p.shape.bounds).difference(Polygon(p.shape.exterior)) for p in placements])
    if reliefs.is_empty:
        return outline
    radius = tool_radius
    centers = set_precision(reliefs, 0).buffer(radius, quad_segs=32).difference(
        set_precision(boards, 0).buffer(radius, quad_segs=32))
    swept = set_precision(centers.buffer(radius, quad_segs=32), RESOLUTION).difference(boards, grid_size=RESOLUTION)
    routed = set_precision(outline, RESOLUTION).difference(swept, grid_size=RESOLUTION)
    if routed.geom_type == "MultiPolygon":
        # Four routed corners can isolate a small piece of sacrificial stock at
        # a strip crossing. It is pocket waste, not a separately retained PCB.
        retained = [part for part in routed.geoms if part.intersection(boards).area > ARC_ERROR ** 2]
        waste = [part for part in routed.geoms if part not in retained]
        if (len(retained) == 1 and all(part.area <= 4 + ARC_ERROR for part in waste) and
                all(set_precision(retained[0], 0).simplify(.0001).buffer(ARC_ERROR).covers(p.shape) for p in placements)):
            routed = retained[0]
    if routed.geom_type != "Polygon" or not routed.is_valid:
        raise ValueError("Corner routing splits the scored panel. Increase sacrificial strip spacing or add rails.")
    return set_precision(routed, 0).simplify(.0001, preserve_topology=True)


def preferred_vcut_routing(outline, placements):
    """Prefer a 1.6 mm cutter without resizing stock or changing any source PCB."""
    fallback = None
    construction_error = None
    for radius in (.8, .5):
        try:
            candidate = route_vcut_corners(outline, placements, radius)
        except ValueError as error:
            construction_error = error
            continue
        try:
            check_routing_access(candidate, placements, "vcuts", radius)
        except ValueError as error:
            fallback = (candidate, radius, error)
            continue
        if radius < .8:
            warnings.warn("A 1.6 mm cutter does not fit these corner routes; the reliefs use a 1 mm cutter target.", PanelManufacturingWarning)
        return candidate, radius
    if fallback is None:
        raise construction_error
    candidate, radius, access_error = fallback
    warnings.warn(f"A 1.6 mm cutter does not fit these corner routes. Exporting the available {2 * radius:g} mm cutter target with a routing-access warning.", PanelManufacturingWarning)
    warnings.warn(str(access_error), PanelManufacturingWarning)
    return candidate, radius


def check_routing_access(outline, placements, separation, tool_radius=.5):
    # Model the selected tool (at least 1 mm diameter), with 0.02 mm tolerance.
    # Closing the material finds voids a round cutter cannot sweep. This checks
    # both open notches and panel channels. Native enclosed cutouts already
    # exist in the source fabrication and may use separate, smaller tooling.
    radius = tool_radius - RESOLUTION
    material = set_precision(outline.simplify(.0001, preserve_topology=True), RESOLUTION)
    reachable = set_precision(set_precision(material, 0).buffer(radius, quad_segs=32).buffer(-radius, quad_segs=32), RESOLUTION)
    native_cutouts = unary_union([Polygon(ring) for p in placements for ring in p.shape.interiors])
    inaccessible = reachable.difference(material).difference(native_cutouts)
    # A long, hairline-wide hole has no cutter center at all, yet can disappear
    # under the depth tolerance below. Check complete panel openings separately.
    native_tooling = set_precision(native_cutouts, 0).buffer(ARC_ERROR)
    empty_tool_path = any(
        opening.difference(native_tooling).area > ARC_ERROR ** 2 and
        set_precision(opening, 0).buffer(-radius + ARC_ERROR).is_empty
        for opening in (Polygon(ring) for ring in material.interiors))
    if empty_tool_path or not set_precision(inaccessible, 0).buffer(-.02).is_empty:
        advice = "Separate scored edges with at least 2 mm sacrificial strips, or increase their spacing." if separation == "vcuts" else "Increase route spacing or revise the source cutout; its outline has been preserved."
        raise ValueError(f"A {tool_radius * 2:g} mm cutter cannot reach a panel pocket or inside corner. " + advice)


def rings(polygon):
    return [[list(p) for p in ring.coords] for ring in [polygon.exterior, *polygon.interiors]]


def write_gerber(layer):
    text = layer.write_to_bytes(SETTINGS).decode()
    # Gerbonara 1.6.3 assumes linear plotting initially, but Gerber's initial
    # plot mode is undefined. Its writer also omits G75's terminator and emits
    # doubled terminators for region plot-mode commands. Normalize only those
    # command lines, then explicitly establish the writer's initial mode.
    text = re.sub(r"(?m)^(G(?:0[123]|75))\**$", r"\1*", text)
    return text.replace("\n%LPD*%\n", "\n%LPD*%\nG01*\n", 1) + "\n"


def score_lines(placements, bounds, bites=None, provided=None):
    left, top, right, bottom = bounds
    lines = {}
    for board in placements:
        x0, y0, x1, y1 = board.shape.bounds
        for axis, value in ((0, x0), (0, x1), (1, y0), (1, y1)):
            value = round(value, 6)
            lines[(axis, value)] = LineString(
                [(value, top), (value, bottom)] if axis == 0 else [(left, value), (right, value)])
    if provided is not None:
        lines = {}
        for points in provided:
            line = LineString(points)
            (x0, y0), (x1, y1) = list(line.coords)
            if abs(x0 - x1) < ARC_ERROR and abs(y0 - top) < ARC_ERROR and abs(y1 - bottom) < ARC_ERROR:
                axis, value = 0, round(x0, 6)
            elif abs(y0 - y1) < ARC_ERROR and abs(x0 - left) < ARC_ERROR and abs(x1 - right) < ARC_ERROR:
                axis, value = 1, round(y0, 6)
            else:
                warnings.warn("Omitted a KiKit score that does not span the whole panel as a straight horizontal or vertical line.", PanelManufacturingWarning)
                continue
            lines[(axis, value)] = line
    for key, line in list(lines.items()):
        obstructing = next((board for board in placements if line.intersects(board.shape.buffer(-ARC_ERROR))), None)
        if obstructing is not None:
            warnings.warn(f"Omitted a full-length V-cut crossing {obstructing.name}; this boundary needs routing.", PanelManufacturingWarning)
            del lines[key]
    for axis in (0, 1):
        positions = sorted(value for side, value in lines if side == axis)
        if any(b - a < 2 - ARC_ERROR for a, b in pairwise(positions)):
            warnings.warn("Parallel V-cuts need at least 2 mm spacing.", PanelManufacturingWarning)
        if len(positions) > 25:
            warnings.warn("Use at most 25 V-cut lines per direction.", PanelManufacturingWarning)
    for line in lines.values():
        for board in placements:
            local = affinity.scale(
                affinity.rotate(affinity.translate(line, -board.x, -board.y), -board.angle, origin=(0, 0)),
                yfact=-1, origin=(0, 0))
            clearance = local.buffer(.4 + ARC_ERROR, cap_style="square")
            if any(layer.hits(clearance) for layer in board.source[3]):
                warnings.warn(f"A V-cut needs 0.4 mm copper and drill clearance on {board.name}.", PanelManufacturingWarning)
    return [lines[key] for key in sorted(lines)]


def route_unscored_edges(outline, placements, scores, radius):
    """Mill boundaries blocked from full-length scoring, outside source material.

    Slots extend into sacrificial strips so round cutter ends clear the full
    edge. The other scored edges keep each PCB attached without mouse bites.
    """
    scored = set()
    for line in scores:
        (x0, y0), (x1, y1) = list(line.coords)
        scored.add((0, round(x0, 6)) if abs(x0 - x1) < ARC_ERROR else (1, round(y0, 6)))
    slots = []
    boards = unary_union([board.shape for board in placements])
    extension = radius + .1
    for board in placements:
        x0, y0, x1, y1 = board.shape.bounds
        edges = [
            ((0, round(x0, 6)), (x0 - 2, y0 - extension, x0, y1 + extension)),
            ((0, round(x1, 6)), (x1, y0 - extension, x1 + 2, y1 + extension)),
            ((1, round(y0, 6)), (x0 - extension, y0 - 2, x1 + extension, y0)),
            ((1, round(y1, 6)), (x0 - extension, y1, x1 + extension, y1 + 2)),
        ]
        for key, bounds in edges:
            if key in scored:
                continue
            slot = set_precision(box(*bounds).buffer(-radius).buffer(radius, quad_segs=32), RESOLUTION)
            if slot.intersection(boards).area > ARC_ERROR ** 2:
                raise ValueError("A routed boundary needs 2 mm of sacrificial space. Repack this mixed panel.")
            slots.append(slot)
    if not slots:
        return outline
    routed = outline.difference(unary_union(slots), grid_size=RESOLUTION)
    if routed.geom_type != "Polygon" or not routed.is_valid or not all(routed.buffer(ARC_ERROR).covers(board.shape) for board in placements):
        raise ValueError("These mixed V-cuts cannot retain every PCB. Repack the panel or use routed separation.")
    warnings.warn("Mixed-size edges that cannot be scored across the panel use routed slots. No V-cut crosses a source PCB.", PanelManufacturingWarning)
    return routed


def fiducial_positions(outline, bites, side, rail=5, scores=(), inner_bounds=None, frame="frame", mask_openings=()):
    if side == "none":
        return []
    if frame == "none":
        raise ValueError("Fiducials need rails. Select rails or disable fiducials.")
    if frame in ("railstb", "railslr") and rail < 8:
        raise ValueError("Use rails at least 8 mm wide for centered fiducials.")
    left, top, right, bottom = outline.bounds
    # Wider rails put the marks on their centerline. A small longitudinal
    # offset makes the three-mark pattern asymmetric for camera alignment.
    inset = max(FIDUCIAL_INSET, rail / 2)
    points = [(left + inset, top + inset), (right - inset, top + inset), (left + inset, bottom - inset)]
    if rail >= 8:
        inner_left, inner_top, inner_right, inner_bottom = inner_bounds or (
            left + rail, top + rail, right - rail, bottom - rail)
        center_left = (left + inner_left) / 2
        center_right = (right + inner_right) / 2
        center_top = (top + inner_top) / 2
        center_bottom = (bottom + inner_bottom) / 2
        points = [(center_left, center_top), (center_right, center_top + 5), (center_left, center_bottom)]
    if frame in ("railstb", "railslr"):
        inner_left, inner_top, inner_right, inner_bottom = inner_bounds
        if frame == "railstb":
            center_top, center_bottom = (top + inner_top) / 2, (bottom + inner_bottom) / 2
            points = [(left + FIDUCIAL_INSET, center_top), (right - FIDUCIAL_INSET, center_top),
                      (left + FIDUCIAL_INSET + 5, center_bottom)]
        else:
            center_left, center_right = (left + inner_left) / 2, (right + inner_right) / 2
            points = [(center_left, top + FIDUCIAL_INSET), (center_right, top + FIDUCIAL_INSET + 5),
                      (center_left, bottom - FIDUCIAL_INSET)]
    opening_radius = FIDUCIAL_MASK_DIAMETER / 2
    keepout = opening_radius + BITE_CLEARANCE + ARC_ERROR
    chosen = []
    for index, (x, y) in enumerate(points):
        # Search along the rail centerline if a full-panel score would clip
        # the initial mark. Reject the export if no clear position exists.
        offsets = range(0, int(max(right - left, bottom - top)), 2) if rail >= 8 or frame != "frame" else (0,)
        for offset in offsets:
            candidate = (x + offset, y) if index == 0 else (x, y + offset if index == 1 else y - offset)
            if frame == "railstb":
                candidate = (x + offset if index != 1 else x - offset, y)
            elif frame == "railslr":
                candidate = (x, y + offset if index != 2 else y - offset)
            point = Point(candidate)
            window = Point(point.x, -point.y).buffer(keepout)
            if (outline.covers(point) and outline.boundary.distance(point) >= keepout and
                    all(point.distance(bite) >= keepout + BITE_DIAMETER / 2 for bite in bites) and
                    all(point.distance(line) >= keepout + .4 for line in scores) and
                    all(point.distance(Point(previous)) >= 2 * keepout for previous in chosen) and
                    not any(mask.hits(window) for mask in mask_openings)):
                chosen.append(candidate)
                break
        else:
            raise ValueError("No clear fiducial position fits on the rail. Increase rail width or change the score lines.")
    return chosen


def add_fiducials(layers, outline, bites, side, rail=5, scores=(), inner_bounds=None, frame="frame", fixed_points=None):
    if side == "none":
        return []
    prefixes = {"front": ("F",), "back": ("B",), "both": ("F", "B")}[side]
    mask_openings = [ClearanceLayer(layers[f"fabrication/{prefix}_Mask.gbr"].objects) for prefix in prefixes]
    points = fixed_points if fixed_points is not None else fiducial_positions(outline, bites, side, rail, scores, inner_bounds, frame, mask_openings)
    if fixed_points is not None:
        keepout = FIDUCIAL_MASK_DIAMETER / 2 + BITE_CLEARANCE + ARC_ERROR
        if any(mask.hits(Point(x, -y).buffer(keepout)) for x, y in points for mask in mask_openings):
            warnings.warn("A previewed fiducial overlaps a source mask opening.", PanelManufacturingWarning)
    for prefix in prefixes:
        mask = layers[f"fabrication/{prefix}_Mask.gbr"]
        for layer, diameter in ((layers[f"fabrication/{prefix}_Cu.gbr"], FIDUCIAL_COPPER_DIAMETER),
                                (mask, FIDUCIAL_MASK_DIAMETER)):
            aperture = CircleAperture(diameter, unit=MM)
            layer.objects.extend(Flash(x, -y, aperture, unit=MM) for x, y in points)
    return points


def kikit_request(job):
    sources = [load_source(data) for data in job["sources"]]
    boards = [Placement(sources[p["source"]], {**p, "name": "PCB"}).shape for p in job["placements"]]
    return {"boards": [rings(board) for board in boards], "gap": job["gap"], "rail": job["rail"],
            "separation": job.get("separation", "mousebites"), "routingRadius": job.get("routingRadius", 0),
            "frame": job.get("frame", "none"), "padToMinimum": job.get("padToMinimum", False), "tabCount": 2 if job.get("separation") == "vcuts" else job.get("kikitTabCount", 2)}


def checked_kikit_geometry(job, placements):
    geometry = job["geometry"]
    if geometry.get("engine") != "kikit" or not geometry.get("version"):
        raise ValueError("KiKit engine metadata is missing.")
    paths = geometry["outline"]
    outline = Polygon(paths[0], paths[1:])
    if outline.is_empty or not outline.is_valid:
        raise ValueError("KiKit returned an invalid substrate.")
    if any(not outline.buffer(ARC_ERROR).covers(board.shape) for board in placements):
        warnings.warn("KiKit routing removes material from a source PCB.", PanelManufacturingWarning)
    for board in placements:
        native_voids = box(*board.shape.bounds).difference(board.shape).buffer(-ARC_ERROR)
        if not native_voids.is_empty and outline.intersection(native_voids).area > ARC_ERROR ** 2:
            warnings.warn("KiKit filled a native PCB cutout or corner relief.", PanelManufacturingWarning)
    bites = [Point(point) for point in geometry["bites"]]
    if any(not outline.buffer(ARC_ERROR).covers(point) or not all(board.clear(point) for board in placements) for point in bites):
        warnings.warn("A KiKit mouse bite crosses source copper or a drill. Change the layout or tab count.", PanelManufacturingWarning)
    if any(board.shape.distance(point) < BITE_OFFSET - 2 * ARC_ERROR
           for point in bites for board in placements):
        warnings.warn("KiKit mouse-bite centers must lie outside the source PCB, in the sacrificial tab.", PanelManufacturingWarning)
    bite_index = STRtree(bites)
    for index, point in enumerate(bites):
        if any(other != index for other in bite_index.query(
                point, predicate="dwithin", distance=BITE_DIAMETER + BITE_MIN_WEB - ARC_ERROR)):
            warnings.warn("KiKit mouse-bite holes leave less than 0.3 mm of material.", PanelManufacturingWarning)
    scores = score_lines(placements, outline.bounds, provided=geometry["scores"])
    return outline, bites, scores


def load_job_sources(job):
    sources = []
    for data in job["sources"]:
        try:
            sources.append(load_source(data))
        except Exception as error:
            raise ValueError(f'{data["name"]}: {error}') from error
    return sources


def panel_geometry(job, sources):
    placements = [
        Placement(sources[p["source"]], {**p, "name": f'{job["sources"][p["source"]]["name"]} (copy {i + 1})'})
        for i, p in enumerate(job["placements"])]
    separation = job.get("separation", "mousebites")
    if job.get("engine") == "kikit":
        outline, bites, scores = checked_kikit_geometry(job, placements)
    else:
        outline, bites = make_profile(placements, job["gap"], job["rail"], job.get("tabs"), separation)
        scores = score_lines(placements, outline.bounds, bites) if separation == "vcuts" else []
    corner_routing_diameter = None
    routing_radius = max(.5, job.get("routingRadius", 0))
    if separation == "vcuts":
        outline, routing_radius = preferred_vcut_routing(outline, placements)
        outline = route_unscored_edges(outline, placements, scores, routing_radius)
        corner_routing_diameter = 2 * routing_radius
    if scores:
        bites = []
    if separation != "vcuts" and job.get("engine") != "kikit":
        outline = round_routing_corners(outline, placements, routing_radius)
    if separation != "vcuts":
        try:
            check_routing_access(outline, placements, separation, routing_radius)
        except ValueError as error:
            warnings.warn(str(error), PanelManufacturingWarning)
    return placements, outline, bites, scores, corner_routing_diameter


def _build_panel(job):
    sources = load_job_sources(job)
    if job.get("snapshot") is not None:
        placements, outline, bites, scores, corner_routing_diameter = snapshot_geometry(job, sources)
    else:
        placements, outline, bites, scores, corner_routing_diameter = panel_geometry(job, sources)
    separation = job.get("separation", "mousebites")
    layers, drills = {}, {}
    for index, placement in enumerate(placements):
        for name, data in placement.source[0].items():
            transformed = placement.transform_cam(data)
            transformed.file_attrs = {key: value for key, value in transformed.file_attrs.items()
                                      if key in (".FileFunction", ".FilePolarity")}
            if name in layers:
                previous_attrs = layers[name].file_attrs
                if any(previous_attrs[attr] != value for attr, value in transformed.file_attrs.items() if attr in previous_attrs):
                    raise ValueError(f"{placement.name}: {name} has a different layer role or polarity.")
                previous_attrs.update(transformed.file_attrs)
                layers[name].merge(transformed)
            else:
                layers[name] = transformed
        for role, drill in placement.source[1].items():
            drills.setdefault(role, ExcellonFile()).merge(placement.transform_cam(drill))

    fiducial_side = job.get("fiducialSide", "none")
    x0, y0, x1, y1 = unary_union([board.shape for board in placements]).bounds
    gap = 0 if separation == "vcuts" else job["gap"]
    inner_bounds = (x0 - gap, y0 - gap, x1 + gap, y1 + gap)
    fiducials = add_fiducials(layers, outline, bites, fiducial_side, job["rail"], scores, inner_bounds, job.get("frame", "none") if job.get("engine") == "kikit" else "frame", job.get("snapshot", {}).get("fiducials", {}).get("points"))
    outline_rings = rings(outline)
    aperture = CircleAperture(.05, unit=MM)
    layers[PROFILE] = GerberFile(
        objects=[Line(x, -y, tx, -ty, aperture, unit=MM)
                 for ring in outline_rings for (x, y), (tx, ty) in pairwise(ring)],
        file_attrs={".FileFunction": ["Profile", "NP"]})
    if scores:
        score_tool = CircleAperture(.1, unit=MM)
        score_objects = [
            Line(x, -y, tx, -ty, score_tool, unit=MM)
            for line in scores for (x, y), (tx, ty) in [list(line.coords)]]
        layers["fabrication/V_Cuts.gbr"] = GerberFile(
            objects=score_objects,
            file_attrs={".FileFunction": ["Vcut"], ".FilePolarity": ["Positive"]})
        # JLCPCB requires score marks on the outline layer. Keep the geometric
        # rings separate for the browser mask and full-color registration.
        layers[PROFILE].objects.extend(deepcopy(score_objects))
        left, top, right, _ = outline.bounds
        caption = [
            [(0, 0), (.5, 1.5), (1, 0)],
            [(1.3, .75), (2, .75)],
            [(3.3, 0), (2.5, 0), (2.5, 1.5), (3.3, 1.5)],
            [(3.8, 0), (3.8, 1.5), (4.8, 1.5), (4.8, 0)],
            [(5.2, 0), (6.2, 0)], [(5.7, 0), (5.7, 1.5)],
            # JLCPCB also requests a visible CNC mark for routed contours.
            [(8, 0), (7.2, 0), (7.2, 1.5), (8, 1.5)],
            [(8.5, 1.5), (8.5, 0), (9.5, 1.5), (9.5, 0)],
            [(10.8, 0), (10, 0), (10, 1.5), (10.8, 1.5)],
        ]
        for stroke in caption if job.get("engine") != "kikit" or job.get("frame") in ("frame", "railstb") else []:
            layers[PROFILE].objects.extend(
                Line((left + right) / 2 - 5.4 + x, -(top + .5 + y),
                     (left + right) / 2 - 5.4 + tx, -(top + .5 + ty), score_tool, unit=MM)
                for (x, y), (tx, ty) in pairwise(stroke))
    bite_tool = ExcellonTool(BITE_DIAMETER, plated=False, unit=MM)
    role = f'TF.FileFunction,NonPlated,1,{job["copperLayers"]},NPTH'
    drills.setdefault(role, ExcellonFile()).objects.extend(
        Flash(p.x, -p.y, bite_tool, unit=MM) for p in bites)

    files = {name: write_gerber(layer) for name, layer in layers.items()}
    if scores:
        files[PROFILE] = "G04 V-CUT: score lines; closed contours are CNC routing*\nG04 CNC: closed contours and corner pockets are routed*\n" + files[PROFILE]
    if corner_routing_diameter is not None:
        files[PROFILE] = f"G04 Corner relief target cutter diameter {corner_routing_diameter:g} mm*\n" + files[PROFILE]
    for index, (role, drill) in enumerate(drills.items()):
        files[f"fabrication/drill-{index}.drl"] = (
            f"; #@! {role}\n" + drill.write_to_bytes(SETTINGS).decode() + "\n")
    result = geometry_result(job, sources, placements, outline, bites, scores, corner_routing_diameter, fiducials)
    result["files"] = files
    return result



def build_panel(job):
    with warnings.catch_warnings(record=True) as notices:
        warnings.simplefilter("always", PanelManufacturingWarning)
        result = _build_panel(job)
    result["warnings"] = list(dict.fromkeys([
        *job.get("geometry", {}).get("warnings", []),
        *(str(notice.message) for notice in notices if issubclass(notice.category, PanelManufacturingWarning)),
    ]))
    return result


def geometry_result(job, sources, placements, outline, bites, scores, corner_routing_diameter, fiducials):
    outline_rings = rings(outline)
    fiducial_side = job.get("fiducialSide", "none")
    result = {
        "engine": (job["snapshot"].get("engine") if job.get("snapshot") is not None
                   else {"name": "kikit", "version": job["geometry"]["version"]}) if job.get("engine") == "kikit" else None,
        "outline": outline_rings,
        "biteDiameter": BITE_DIAMETER,
        "cornerRoutingDiameter": corner_routing_diameter,
        "fiducials": {"points": fiducials, "side": fiducial_side,
                      "copperDiameter": FIDUCIAL_COPPER_DIAMETER, "maskDiameter": FIDUCIAL_MASK_DIAMETER},
        "bites": [list(p.coords[0]) for p in bites],
        "scores": [[list(point) for point in line.coords] for line in scores],
        "localOutlines": [rings(source[2]) for source in sources],
        "boardOutlines": [rings(p.shape) for p in placements],
        "bounds": list(outline.bounds),
        "files": {},
    }
    return result


def snapshot_geometry(job, sources):
    snapshot = job["snapshot"]
    placements = [Placement(sources[p["source"]], {**p, "name": f'{job["sources"][p["source"]]["name"]} (copy {i + 1})'})
                  for i, p in enumerate(job["placements"])]
    if len(snapshot["localOutlines"]) != len(sources) or len(snapshot["boardOutlines"]) != len(placements):
        raise ValueError("The panel preview no longer matches its source boards.")
    for actual, expected in [*(zip((source[2] for source in sources), snapshot["localOutlines"])),
                             *(zip((p.shape for p in placements), snapshot["boardOutlines"]))]:
        shape = Polygon(expected[0], expected[1:])
        if (not shape.is_valid or not actual.buffer(.01).covers(shape) or not shape.buffer(.01).covers(actual)):
            raise ValueError("The PCB preview and fabrication outlines differ. Import matching board data and regenerate the panel.")
    geometry = {"engine": "kikit", "version": (snapshot.get("engine") or {}).get("version", "browser"),
                "outline": snapshot["outline"], "bites": snapshot["bites"], "scores": snapshot["scores"]}
    outline, bites, scores = checked_kikit_geometry({"geometry": geometry}, placements)
    if any(abs(a - b) > RESOLUTION for a, b in zip(outline.bounds, snapshot["bounds"])):
        raise ValueError("The panel preview bounds are inconsistent.")
    diameter = snapshot.get("cornerRoutingDiameter")
    radius = diameter / 2 if diameter else max(.5, job.get("routingRadius", 0))
    try:
        check_routing_access(outline, placements, job.get("separation", "mousebites"), radius)
    except ValueError as error:
        warnings.warn(str(error), PanelManufacturingWarning)
    return placements, outline, bites, scores, diameter


def source_outline(paths):
    rings = [Polygon(ring) for ring in paths]
    if not rings or any(ring.is_empty or not ring.is_valid or ring.area <= 0 for ring in rings):
        raise ValueError("Invalid source PCB outline.")
    boundaries = [ring.exterior for ring in rings]
    if any(a.intersects(b) for i, a in enumerate(boundaries) for b in boundaries[i + 1:]):
        raise ValueError("Invalid source PCB outline.")
    # KiCad can list internal cutouts before the outside contour.
    polygon = build_area(MultiLineString(boundaries))
    if polygon.geom_type != "Polygon" or not polygon.is_valid or polygon.area <= 0:
        raise ValueError("Invalid source PCB outline.")
    return polygon


def _build_panel_preview(job, sources=None):
    if sources is None:
        if all(source.get("outline") for source in job["sources"]):
            sources = []
            for source in job["sources"]:
                sources.append(({}, {}, source_outline(source["outline"]), []))
        else:
            sources = load_job_sources(job)
    placements, outline, bites, scores, diameter = panel_geometry(job, sources)
    side = job.get("fiducialSide", "none")
    x0, y0, x1, y1 = unary_union([p.shape for p in placements]).bounds
    gap = 0 if job.get("separation") == "vcuts" else job["gap"]
    points = fiducial_positions(outline, bites, side, job["rail"], scores,
                               (x0 - gap, y0 - gap, x1 + gap, y1 + gap),
                               job.get("frame", "none") if job.get("engine") == "kikit" else "frame")
    return geometry_result(job, sources, placements, outline, bites, scores, diameter, points)


def build_panel_preview(job, sources=None):
    with warnings.catch_warnings(record=True) as notices:
        warnings.simplefilter("always", PanelManufacturingWarning)
        result = _build_panel_preview(job, sources)
    result["warnings"] = list(dict.fromkeys([
        *job.get("geometry", {}).get("warnings", []),
        *(str(notice.message) for notice in notices if issubclass(notice.category, PanelManufacturingWarning)),
    ]))
    return result
