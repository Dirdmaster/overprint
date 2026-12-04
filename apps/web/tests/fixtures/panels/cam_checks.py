import json
import unittest
from unittest.mock import patch


def layer(*statements):
    return "\n".join(("%FSLAX46Y46*%", "%MOMM*%", "G75*", "%LPD*%", *statements, "M02*"))


class PanelCamChecks(unittest.TestCase):
    def test_vcut_frame_does_not_add_a_routed_gutter_to_its_margin(self):
        source = ({}, {}, box(0, 0, 100, 80), [])
        boards = [Placement(source, {"x": x, "y": 8, "rotation": 0, "name": "Compact score"}) for x in (8, 110)]
        outline, holes = make_profile(boards, 2, 8, separation="vcuts")
        self.assertEqual(outline.bounds, (0, 0, 218, 96))
        self.assertEqual(holes, [])

    def test_default_frame_tabs_follow_augusta_top_and_bottom_support(self):
        source = ({}, {}, box(0, 0, 25, 44), [])
        placements = [Placement(source, {"x": x, "y": 10, "rotation": 0, "name": "Frame reference"})
                      for x in (10, 37)]
        outline, holes = make_profile(placements, 2, 8)
        self.assertEqual(outline.bounds, (0, 0, 72, 64))
        self.assertEqual(len(holes), 40)
        self.assertEqual({round(p.y, 2) for p in holes}, {9.72, 54.28})
        for board in placements:
            for y in (9.72, 54.28):
                self.assertEqual(sum(board.bounds[0] < p.x < board.bounds[2] and abs(p.y - y) < ARC_ERROR
                                     for p in holes), 10)

    def test_optimizer_rejects_frame_contacts_on_only_one_side(self):
        bounds = [(10, 10, 35, 54)]
        options = [TabOption((0, 1), (Point(x, 10), Point(x, 8)), box(x - 2.5, 8, x + 2.5, 10),
                             box(x - 2.5, 8, x + 2.5, 10), [], 2, True)
                   for x in (16, 29)]
        layout = evaluate_tabs((0, 1), options, bounds)
        self.assertGreater(layout.frame_deficit, 0)

    def assert_explicit_plot_modes(self, text):
        # Check the command stream independently of Gerbonara's reader, which
        # assumes an initial linear mode and accepts empty commands.
        mode, modes, offset = None, [], 0
        while offset < len(text):
            if text[offset].isspace():
                offset += 1
                continue
            if text[offset] == "%":
                end = text.index("%", offset + 1)
                self.assertTrue(text[offset + 1:end].endswith("*"))
            else:
                end = text.index("*", offset)
                command = text[offset:end]
                self.assertTrue(command, "Empty Gerber command")
                if command in ("G01", "G02", "G03"):
                    mode = command
                elif command.endswith("D01") and not command.startswith("G04"):
                    self.assertIsNotNone(mode, "D01 drawing before explicit G01/G02/G03")
                    modes.append(mode)
            offset = end + 1
        return modes

    def test_serialized_gerbers_set_plot_mode_and_terminate_commands(self):
        cases = [
            ("line", ["G01*", "X0Y0D02*", "X1000000Y0D01*"], ["G01"]),
            ("arc", ["G02*", "X0Y0D02*", "X1000000Y1000000I1000000J0D01*"], ["G02"]),
            ("mixed", ["G01*", "X0Y0D02*", "X1000000Y0D01*", "G02*",
                       "X2000000Y1000000I1000000J0D01*", "G01*", "X3000000Y1000000D01*"],
             ["G01", "G02", "G01"]),
            ("region", ["G36*", "G01*", "X0Y0D02*", "X1000000Y0D01*",
                        "X1000000Y1000000D01*", "X0Y0D01*", "G37*"], ["G01"] * 3),
        ]
        for name, commands, expected in cases:
            with self.subTest(name=name):
                original = read_gerber(name + ".gbr", layer("%ADD10C,0.2*%", "D10*", *commands))
                text = write_gerber(original)
                self.assertEqual(self.assert_explicit_plot_modes(text), expected)
                restored = read_gerber(name + "-roundtrip.gbr", text)
                self.assertEqual(len(restored.objects), len(original.objects))
                for before, after in zip(original.objects, restored.objects):
                    self.assertEqual(type(before), type(after))
                    self.assertEqual(before.polarity_dark, after.polarity_dark)
                    for first, second in zip(before.bounding_box(unit=MM), after.bounding_box(unit=MM)):
                        for a, b in zip(first, second):
                            self.assertAlmostEqual(a, b, places=6)

    def test_every_packaged_panel_layer_has_explicit_plot_state(self):
        board = json.loads(fixture_data)["board"]
        for separation in ("mousebites", "vcuts"):
            with self.subTest(separation=separation):
                result = build_panel({
                    "sources": [{"name": "State regression", "files": board["fabrication"]["files"], "bounds": board["bounds"]}],
                    "placements": [{"source": 0, "x": 0, "y": 0, "rotation": 0}],
                    "gap": 2.5, "rail": 8, "copperLayers": 2, "separation": separation,
                })
                for name, text in result["files"].items():
                    if name.endswith(".gbr"):
                        with self.subTest(layer=name):
                            self.assert_explicit_plot_modes(text)

    def test_geometry_preview_does_not_transform_or_write_manufacturing_files(self):
        board = json.loads(fixture_data)["board"]
        job = {"sources": [{"name": "Preview coupon", "files": board["fabrication"]["files"], "bounds": board["bounds"]}],
               "placements": [{"source": 0, "x": 0, "y": 0, "rotation": 0}],
               "gap": 2.5, "rail": 8, "copperLayers": 2, "fiducialSide": "both"}
        with patch.object(Placement, "transform_cam", side_effect=AssertionError("premature fabrication transform")), patch.dict(globals(), {"write_gerber": lambda _: self.fail("premature Gerber output")}):
            preview = build_panel_preview(job)
        self.assertEqual(preview["files"], {})
        self.assertTrue(preview["outline"])
        packaged = build_panel({**job, "snapshot": preview})
        for key in ("outline", "bites", "scores", "bounds", "fiducials"):
            self.assertEqual(packaged[key], preview[key])
        self.assertIn(PROFILE, packaged["files"])
        native_preview = {**preview, "engine": {"name": "kikit", "version": "snapshot-test"}}
        native_package = build_panel({**job, "engine": "kikit", "snapshot": native_preview})
        self.assertEqual(native_package["engine"], native_preview["engine"])
        self.assertEqual(native_package["outline"], native_preview["outline"])
        changed = deepcopy(preview)
        changed["localOutlines"][0] = rings(box(0, 0, 1, 1))
        with self.assertRaisesRegex(ValueError, "preview and fabrication outlines differ"):
            build_panel({**job, "snapshot": changed})

    def test_repeated_previews_reuse_validated_sources_without_mutating_them(self):
        board = json.loads(fixture_data)["board"]
        files = deepcopy(board["fabrication"]["files"])
        files["fabrication/F_Cu.gbr"] = "G04 source reuse regression*\n" + files["fabrication/F_Cu.gbr"]
        job = {"sources": [{"name": "Cached board", "files": files, "bounds": board["bounds"]}],
               "placements": [{"source": 0, "x": 0, "y": 0, "rotation": 0}],
               "gap": 2.5, "rail": 8, "copperLayers": 2}
        edited = deepcopy(job)
        copper = read_gerber("source.gbr", files["fabrication/F_Cu.gbr"])
        copper.objects.append(Flash(22.5, -35.5, CircleAperture(.5, unit=MM), unit=MM))
        edited["sources"][0]["files"]["fabrication/F_Cu.gbr"] = write_gerber(copper)
        with patch.object(GerberFile, "from_string", wraps=GerberFile.from_string) as parser:
            kikit_request(job)
            first_parses = parser.call_count
            self.assertGreater(first_parses, 0)
            first = build_panel(job)
            self.assertEqual(parser.call_count, first_parses)
            rotated = deepcopy(job)
            rotated["placements"][0]["rotation"] = 90
            build_panel(rotated)
            again = build_panel(job)
            self.assertEqual(parser.call_count, first_parses)
            self.assertEqual(again["files"], first["files"])
            changed = build_panel(edited)
            self.assertGreater(parser.call_count, first_parses)
            self.assertNotEqual(changed["files"]["fabrication/F_Cu.gbr"], first["files"]["fabrication/F_Cu.gbr"])
            invalid = deepcopy(job)
            invalid["sources"][0]["bounds"]["width"] += 1
            with self.assertRaisesRegex(ValueError, "different coordinates"):
                build_panel(invalid)

    def test_negative_macro_angle_keeps_clearance_candidates(self):
        gerber = read_gerber("macro.gbr", layer(
            "%AMROT*21,1,1,4,0,0,-45*%", "%ADD10ROT*%", "D10*", "X10000000Y10000000D03*"))
        self.assertTrue(ClearanceLayer(gerber.objects).hits(box(11.5, 10.6, 11.9, 11.3)))

    def test_transparent_aperture_center_does_not_clear_earlier_copper(self):
        gerber = read_gerber("holes.gbr", layer(
            "%ADD10C,0.3*%", "%ADD11C,3X2*%", "D10*", "X10000000Y10000000D03*",
            "D11*", "X10000000Y10000000D03*"))
        self.assertTrue(ClearanceLayer(gerber.objects).hits(box(9.5, 9.5, 10.5, 10.5)))

    def test_polygon_flash_rotates_with_its_placement(self):
        gerber = read_gerber("polygon.gbr", layer("%ADD10P,4X3*%", "D10*", "X10000000Y10000000D03*"))
        placement = Placement(({}, {}, box(0, 0, 20, 20), []),
                              {"name": "coupon", "x": 3, "y": 4, "rotation": 90})
        result = read_gerber("rotated.gbr", write_gerber(placement.transform_cam(gerber)))
        expected = affinity.translate(affinity.rotate(footprint(gerber.objects[0]), -90, origin=(0, 0)), 3, -4)
        self.assertLess(footprint(result.objects[0]).symmetric_difference(expected).area, 0.00001)

    def test_routed_profile_preserves_a_circular_cutout(self):
        gerber = read_gerber("curves.gbr", layer(
            "%ADD10C,0.05*%", "D10*", "X0Y0D02*", "X20000000Y0D01*", "X20000000Y-20000000D01*",
            "X0Y-20000000D01*", "X0Y0D01*", "X12000000Y-10000000D02*",
            "G03X12000000Y-10000000I-2000000J0D01*"))
        shape = profile_shape(gerber)
        self.assertEqual(len(shape.interiors), 1)
        self.assertAlmostEqual(Polygon(shape.interiors[0]).area, 12.566, delta=0.03)

    def test_repairs_only_unambiguous_saved_outline_gaps(self):
        raw = layer(
            "%ADD10C,0.05*%", "D10*", "X0Y0D02*", "X20000000Y0D01*", "X20000000Y-20000000D01*",
            "X0Y-20000000D01*", "X0Y-4000D01*")
        self.assertAlmostEqual(profile_shape(read_gerber("small-gap.gbr", raw)).area, 400, delta=0.05)
        with self.assertRaisesRegex(ValueError, "closed, unambiguous PCB outline"):
            profile_shape(read_gerber("open.gbr", raw.replace("Y-4000", "Y-40000")))

    def test_slot_round_trips_with_its_tool_and_rotation(self):
        raw = "M48\nMETRIC\nT01C0.8\n%\nT01\nX10.0Y-10.0G85X12.0Y-10.0\nM30\n"
        drill = ExcellonFile.from_string(raw)
        placement = Placement(({}, {}, box(0, 0, 20, 20), []),
                              {"name": "coupon", "x": 3, "y": 4, "rotation": 90})
        slot, = ExcellonFile.from_string(placement.transform_cam(drill).write_to_bytes(SETTINGS).decode()).objects
        self.assertIsInstance(slot, Line)
        self.assertEqual((slot.x1, slot.y1, slot.x2, slot.y2), (-7, -14, -7, -16))
        self.assertEqual(slot.aperture.diameter, 0.8)

    def test_rejects_an_unsupported_gerber_command(self):
        with self.assertRaisesRegex(ValueError, r"bad.gbr: unsupported Gerber instruction"):
            read_gerber("bad.gbr", layer("G999*"))

    def test_edge_drill_is_reported_without_blocking_export(self):
        board = json.loads(fixture_data)["board"]
        files = board["fabrication"]["files"]
        files["fabrication/drill-1.drl"] = files["fabrication/drill-1.drl"].replace("X16.0Y-27.0", "X10.0Y-27.0")
        result = build_panel({"sources": [{"name": "Edge coupon", "files": files, "bounds": board["bounds"]}],
                              "placements": [{"source": 0, "x": 0, "y": 0, "rotation": 0}],
                              "gap": 2.5, "rail": 8, "copperLayers": 2})
        self.assertTrue(any("Edge coupon: A saved drill or slot touches" in warning for warning in result["warnings"]))
        self.assertIn(PROFILE, result["files"])

    def test_edge_copper_exports_and_keeps_its_warning_on_cached_rebuilds(self):
        board = json.loads(fixture_data)["board"]
        files = deepcopy(board["fabrication"]["files"])
        copper = read_gerber("source.gbr", files["fabrication/F_Cu.gbr"])
        copper.objects.append(Flash(10, -21, CircleAperture(1, unit=MM), unit=MM))
        files["fabrication/F_Cu.gbr"] = write_gerber(copper)
        job = {"sources": [{"name": "Edge copper", "files": files, "bounds": board["bounds"]}],
               "placements": [{"source": 0, "x": 0, "y": 0, "rotation": 0}],
               "gap": 2.5, "rail": 8, "copperLayers": 2}
        for _ in range(2):
            result = build_panel(job)
            self.assertTrue(any("Edge copper: Copper" in warning for warning in result["warnings"]))
            self.assertIn(PROFILE, result["files"])
            self.assertIn("fabrication/F_Cu.gbr", result["files"])

    def test_stated_quarter_mm_clearance_has_no_hidden_extra_margin(self):
        board = json.loads(fixture_data)["board"]
        for clearance in (.2505, .2495):
            with self.subTest(clearance=clearance):
                files = deepcopy(board["fabrication"]["files"])
                copper = read_gerber("source.gbr", files["fabrication/F_Cu.gbr"])
                copper.objects.append(Flash(10 + clearance + .5, -21, CircleAperture(1, unit=MM), unit=MM))
                files["fabrication/F_Cu.gbr"] = write_gerber(copper)
                result = build_panel({"sources": [{"name": "Tolerance coupon", "files": files, "bounds": board["bounds"]}],
                                      "placements": [{"source": 0, "x": 0, "y": 0, "rotation": 0}],
                                      "gap": 2.5, "rail": 8, "copperLayers": 2})
                copper_warnings = [warning for warning in result["warnings"] if "Copper crosses" in warning]
                self.assertEqual(bool(copper_warnings), clearance < .25)
                self.assertIn(PROFILE, result["files"])

    def test_off_board_clear_exports_with_an_advisory(self):
        board = json.loads(fixture_data)["board"]
        files = deepcopy(board["fabrication"]["files"])
        copper = read_gerber("source.gbr", files["fabrication/F_Cu.gbr"])
        copper.objects.append(Flash(0, 0, CircleAperture(1, unit=MM), polarity_dark=False, unit=MM))
        files["fabrication/F_Cu.gbr"] = write_gerber(copper)
        result = build_panel({"sources": [{"name": "Clear coupon", "files": files, "bounds": board["bounds"]}],
                              "placements": [{"source": 0, "x": 0, "y": 0, "rotation": 0}],
                              "gap": 2.5, "rail": 8, "copperLayers": 2})
        self.assertTrue(any("Gerber clear extends" in warning for warning in result["warnings"]))
        self.assertIn(PROFILE, result["files"])

    def test_nonconforming_native_scores_are_omitted_with_a_warning(self):
        provided = [[[-5, -5], [35, 50]]]
        with self.assertWarnsRegex(PanelManufacturingWarning, "does not span"):
            scores = score_lines([], (-10, -10, 40, 60), provided=provided)
        self.assertEqual(scores, [])

    def test_breakaway_tabs_use_five_clear_holes_each(self):
        source = ({}, {}, box(0, 0, 20, 20), [])
        placement = Placement(source, {"name": "Coupon", "x": 0, "y": 0, "rotation": 0})
        substrate, bites = make_profile([placement], 2.5, 5)
        self.assertEqual(len(bites), 20)
        self.assertTrue(all(substrate.contains(bite) and not placement.shape.covers(bite) for bite in bites))
        for row in (bites[i:i + 5] for i in range(0, len(bites), 5)):
            self.assertTrue(all(abs(a.distance(b) - .95) < .001 for a, b in pairwise(row)))

    def test_rejects_a_board_isolated_in_the_middle_of_a_panel(self):
        source = ({}, {}, box(0, 0, 20, 20), [])
        placements = [
            Placement(source, {"name": f"Coupon {i+1}", "x": x, "y": y, "rotation": 0})
            for i, (x, y) in enumerate(((0, 0), (0, 100), (100, 0), (100, 100), (50, 50)))]
        with self.assertRaisesRegex(ValueError, r"Coupon 5 cannot reach the frame"):
            make_profile(placements, 2.5, 5)

    def test_controlled_edges_and_exclusions_follow_rotation(self):
        source = ({}, {}, box(0, 0, 30, 24), [])
        board = Placement(source, {"name": "Connector board", "x": 24, "y": 0, "rotation": 90,
                                   "tabEdges": ["left", "right"]})
        _, bites = make_profile([board], 2.5, 5, {"edges": ["top", "bottom"], "count": 2})
        self.assertEqual(len(bites), 20)
        self.assertEqual({round(bite.y, 2) for bite in bites}, {-.28, 30.28})
        self.assertEqual({round(bite.x, 2) for bite in bites}, {
            6.1, 7.05, 8, 8.95, 9.9, 14.1, 15.05, 16, 16.95, 17.9,
        })

    def test_controlled_tab_reports_the_copy_and_edge_when_rows_are_unsafe(self):
        source = ({}, {}, box(0, 0, 8, 8), [])
        board = Placement(source, {"name": "Small board", "x": 0, "y": 0, "rotation": 0})
        with self.assertRaisesRegex(ValueError, r"Small board: cannot place right tab 1 safely"):
            make_profile([board], 2.5, 5, {"edges": ["right"], "count": 4})

    def test_controlled_tab_caps_do_not_extend_past_the_opposite_edge(self):
        source = ({}, {}, box(0, 0, 2, 30), [])
        board = Placement(source, {"name": "Narrow board", "x": 0, "y": 0, "rotation": 0})
        outline, bites = make_profile([board], 2.5, 5, {"edges": ["right"], "count": 2})
        self.assertEqual(len(bites), 10)
        self.assertFalse(outline.covers(Point(-.25, 10)))

    def test_controlled_tabs_preserve_routing_clearance_to_a_neighbor(self):
        profiles = [
            box(0, 0, 15, 30), box(23, 0, 38, 30),
            box(0, -20, 38, -2).union(box(17, -3, 21, 7.4)),
        ]
        boards = [Placement(({}, {}, shape, []), {
            "name": f"Board {i + 1}", "x": 0, "y": 0, "rotation": 0,
            "tabEdges": ["top"] if i == 2 else ["left", "right"],
        }) for i, shape in enumerate(profiles)]
        with self.assertRaisesRegex(ValueError, r"Board 1: cannot place right tab 1 safely"):
            make_profile(boards, 2, 5, {"edges": [], "count": 2})

    def test_controlled_tabs_preserve_routing_clearance_to_their_own_board(self):
        profile = box(0, 0, 20, 30).union(box(19, 12.6, 23, 17.4))
        board = Placement(({}, {}, profile, []), {"name": "Stepped board", "x": 0, "y": 0, "rotation": 0})
        with self.assertRaisesRegex(ValueError, r"Stepped board: cannot place right tab 1 safely"):
            make_profile([board], 2.5, 5, {"edges": ["right"], "count": 2})

    def test_wide_rail_fiducials_are_centered_and_asymmetric(self):
        board = json.loads(fixture_data)["board"]
        job = {
            "sources": [{"name": "Board", "files": board["fabrication"]["files"], "bounds": board["bounds"]}],
            "placements": [{"source": 0, "x": 0, "y": 0, "rotation": 0}],
            "gap": 2.5, "rail": 8, "copperLayers": 2, "fiducialSide": "both",
        }
        result = build_panel(job)
        left, top, right, bottom = result["bounds"]
        self.assertEqual(result["fiducials"]["points"], [
            (left + 4, top + 4), (right - 4, top + 9), (left + 4, bottom - 4),
        ])

    def test_vcuts_export_full_panel_scores_for_straight_profiles(self):
        board = json.loads(fixture_data)["board"]
        # The coupon has an acute native edge relief, unsuitable for zero-gap scoring.
        # Use its rectangular envelope here to exercise the valid score/export path.
        source = load_source({"files": board["fabrication"]["files"], "bounds": board["bounds"]})
        straight_source = (source[0], source[1], box(*source[2].bounds), source[3])
        with patch.dict(globals(), {"load_source": lambda _: straight_source}):
            result = build_panel({
                "sources": [{"name": "Board", "files": board["fabrication"]["files"], "bounds": board["bounds"]}],
                "placements": [{"source": 0, "x": 0, "y": 0, "rotation": 0}],
                "gap": 2.5, "rail": 8, "copperLayers": 2, "routingRadius": 1,
                "tabs": {"mode": "optimized", "edges": ["left", "right"]}, "separation": "vcuts",
                "fiducialSide": "both",
            })
        self.assertEqual(result["bites"], [])
        left, top, right, bottom = result["bounds"]
        self.assertGreaterEqual(right - left, 70)
        self.assertGreaterEqual(bottom - top, 70)
        self.assertEqual(len(result["scores"]), 4)
        inner = load_source({"files": board["fabrication"]["files"], "bounds": board["bounds"]})[2].bounds
        self.assertEqual(result["fiducials"]["points"][0], (
            (left + inner[0]) / 2, (top + inner[1]) / 2,
        ))
        for start, end in result["scores"]:
            self.assertTrue((start[1] == top and end[1] == bottom) or
                            (start[0] == left and end[0] == right))
        self.assertIn("fabrication/V_Cuts.gbr", result["files"])
        scores = read_gerber("scores.gbr", result["files"]["fabrication/V_Cuts.gbr"])
        self.assertEqual(len(scores.objects), 4)
        profile_text = result["files"][PROFILE]
        self.assertIn("G04 CNC: closed contours and corner pockets are routed*", profile_text)
        profile = read_gerber(PROFILE, profile_text)
        # The rail annotation contains both V-CUT (11 strokes) and CNC (9).
        annotation = [obj for obj in profile.objects if isinstance(obj, Line) and
                      abs(obj.aperture.diameter - .1) < RESOLUTION and
                      all(top < -point[1] < top + 2.5 for point in (obj.p1, obj.p2))]
        self.assertEqual(len(annotation), 20)
        self.assertEqual(result["localOutlines"][0], rings(straight_source[2]))

    def test_hybrid_vcuts_preserve_rounded_boards_with_two_mm_sacrificial_strips(self):
        native = set_precision(box(1, 1, 24, 43).buffer(1, quad_segs=32), RESOLUTION)
        source = ({}, {}, native, [])
        job = {"sources": [{"name": "Rounded board"}],
               "placements": [{"source": 0, "x": x, "y": 0, "rotation": 0} for x in (0, 27)],
               "gap": 2, "rail": 5, "copperLayers": 2, "separation": "vcuts"}
        with patch.dict(globals(), {"load_source": lambda _: source}):
            for engine in ("browser", "kikit"):
                with self.subTest(engine=engine):
                    job["engine"] = engine
                    boards = [Placement(source, {**p, "name": "Rounded"}) for p in job["placements"]]
                    profile, _ = make_profile(boards, 2, 5, None, "vcuts")
                    job["geometry"] = {"engine": "kikit", "version": "test", "outline": rings(profile),
                                       "bites": [], "scores": [list(line.coords) for line in score_lines(boards, profile.bounds)]}
                    result = build_panel(job)
                    routed = Polygon(result["outline"][0], result["outline"][1:])
                    self.assertEqual(result["bites"], [])
                    self.assertEqual(result["cornerRoutingDiameter"], 1.6)
                    self.assertEqual(tuple(routed.bounds), tuple(profile.bounds))
                    check_routing_access(routed, boards, "vcuts", .8)
                    self.assertEqual(len(result["scores"]), 6)
                    for board in boards:
                        self.assertTrue(routed.buffer(ARC_ERROR).covers(board.shape))
                        self.assertLess(routed.intersection(box(*board.shape.bounds)).symmetric_difference(board.shape).area, ARC_ERROR)
                    check_routing_access(routed, boards, "vcuts")
                    # Corner routes overrun into sacrificial stock instead of leaving sharp tips.
                    self.assertGreater(profile.difference(routed).area, .1)
                    exported = read_gerber(PROFILE, result["files"][PROFILE])
                    self.assertTrue(any(isinstance(obj, Line) for obj in exported.objects))

    def test_preferred_corner_routing_falls_back_for_a_narrow_native_notch(self):
        native = box(0, 0, 25, 44).difference(LineString([(12.5, -2), (12.5, 3)]).buffer(.6, quad_segs=32))
        source = ({}, {}, native, [])
        boards = [Placement(source, {"name": "Notched board", "x": 0, "y": 0, "rotation": 0})]
        profile, _ = make_profile(boards, 2, 5, None, "vcuts")
        with self.assertWarnsRegex(PanelManufacturingWarning, "1.6 mm cutter does not fit"):
            routed, radius = preferred_vcut_routing(profile, boards)
        self.assertEqual(radius, .5)
        self.assertEqual(routed.bounds, profile.bounds)
        self.assertLess(routed.intersection(box(*native.bounds)).symmetric_difference(native).area, ARC_ERROR)
        check_routing_access(routed, boards, "vcuts", .5)
        with patch.dict(globals(), {"load_source": lambda _: source}):
            result = build_panel({"sources": [{"name": "Notched board"}],
                                  "placements": [{"source": 0, "x": 0, "y": 0, "rotation": 0}],
                                  "gap": 2, "rail": 5, "copperLayers": 2, "separation": "vcuts"})
        self.assertEqual(result["cornerRoutingDiameter"], 1)
        self.assertTrue(any("1.6 mm cutter does not fit" in warning for warning in result["warnings"]))
        self.assertIn("Corner relief target cutter diameter 1 mm", result["files"][PROFILE])

    def test_native_vcut_construction_seams_do_not_become_milling_slots(self):
        native = set_precision(box(2, 2, 23, 42).buffer(2, quad_segs=18), RESOLUTION)
        source = ({}, {}, native, [])
        boards = [Placement(source, {"name": "Rounded", "x": x, "y": 0, "rotation": 0}) for x in (0, 27)]
        profile, _ = make_profile(boards, 2, 5, None, "vcuts")
        seam = box(0, -2.001, 52, -2)
        native_profile = profile.difference(seam)
        with self.assertRaisesRegex(ValueError, "1 mm cutter"):
            check_routing_access(native_profile, boards, "vcuts")
        routed = route_vcut_corners(native_profile, boards)
        self.assertTrue(routed.covers(seam), "KiKit construction seams must remain solid scored stock")
        for board in boards:
            self.assertTrue(routed.buffer(ARC_ERROR).covers(board.shape))
        check_routing_access(routed, boards, "vcuts")

    def test_hybrid_vcuts_clear_four_way_corner_waste_without_detaching_boards(self):
        native = set_precision(box(2, 2, 23, 42).buffer(2, quad_segs=18), RESOLUTION)
        source = ({}, {}, native, [])
        boards = [Placement(source, {"name": "Rounded", "x": x, "y": y, "rotation": 0})
                  for y in (0, 46) for x in (0, 27, 54)]
        profile, _ = make_profile(boards, 2, 5, None, "vcuts")
        routed = route_vcut_corners(profile, boards)
        self.assertEqual(routed.geom_type, "Polygon")
        for board in boards:
            self.assertTrue(routed.buffer(ARC_ERROR).covers(board.shape))
        check_routing_access(routed, boards, "vcuts")
        self.assertFalse(routed.covers(Point(26, 45)))
        self.assertFalse(routed.covers(Point(53, 45)))

    def test_export_warns_about_unreachable_rounded_vcut_pockets_for_both_engines(self):
        native = set_precision(box(1, 1, 24, 43).buffer(1, quad_segs=32), RESOLUTION)
        source = ({}, {}, native, [])
        job = {"sources": [{"name": "Rounded board"}],
               "placements": [{"source": 0, "x": x, "y": 0, "rotation": 0} for x in (0, 25)],
               "gap": 2.5, "rail": 5, "copperLayers": 2, "separation": "vcuts"}
        with patch.dict(globals(), {"load_source": lambda _: source}):
            for engine in ("browser", "kikit"):
                with self.subTest(engine=engine):
                    job["engine"] = engine
                    boards = [Placement(source, {**p, "name": "Rounded"}) for p in job["placements"]]
                    profile, _ = make_profile(boards, 2.5, 5, None, "vcuts")
                    job["geometry"] = {"engine": "kikit", "version": "test", "outline": rings(profile),
                                       "bites": [], "scores": [list(line.coords) for line in score_lines(boards, profile.bounds)]}
                    result = build_panel(job)
                    self.assertTrue(any("1 mm cutter" in warning and "sacrificial strips" in warning for warning in result["warnings"]))
                    self.assertIn(PROFILE, result["files"])

    def test_export_rounds_default_routes_and_preserves_separately_tooled_source_slots(self):
        native = set_precision(box(1, 1, 24, 43).buffer(1, quad_segs=32), RESOLUTION)
        job = {"sources": [{"name": "Rounded board"}],
               "placements": [{"source": 0, "x": 0, "y": 0, "rotation": 0}],
               "gap": 2.5, "rail": 5, "copperLayers": 2, "routingRadius": 0,
               "tabs": {"mode": "optimized", "edges": ["left", "right"]}}
        with patch.dict(globals(), {"load_source": lambda _: ({}, {}, native, [])}):
            result = build_panel(job)
        profile = Polygon(result["outline"][0], result["outline"][1:])
        inaccessible = set_precision(profile.buffer(.499, quad_segs=32).buffer(-.499, quad_segs=32), RESOLUTION).difference(set_precision(profile, RESOLUTION))
        self.assertTrue(inaccessible.buffer(-.02).is_empty)
        self.assertTrue(profile.buffer(ARC_ERROR).covers(native))
        exported = profile_shape(read_gerber(PROFILE, result["files"][PROFILE]))
        self.assertLess(exported.symmetric_difference(profile).area, ARC_ERROR)
        check_routing_access(exported, [], "mousebites")
        # A tab near a convex native corner must not restore an unreachable notch.
        with patch.dict(globals(), {"load_source": lambda _: ({}, {}, native, [])}):
            result = build_panel({**job, "tabs": None})
            automatic = Polygon(result["outline"][0], result["outline"][1:])
            check_routing_access(automatic, [], "mousebites")
            self.assertIn(PROFILE, result["files"])
        slotted = native.difference(box(10, 3, 14, 3.8))
        with patch.dict(globals(), {"load_source": lambda _: ({}, {}, slotted, [])}):
            slotted_result = build_panel(job)
            self.assertTrue(any(Polygon(ring).equals(box(10, 3, 14, 3.8)) for ring in slotted_result["outline"][1:]))
        with self.assertRaisesRegex(ValueError, "1 mm cutter"):
            check_routing_access(box(0, 0, 10, 10).difference(box(3, 3, 7, 3.8)), [], "mousebites")

    def test_native_mouse_bite_centers_must_be_in_the_sacrificial_tab(self):
        native = box(0, 0, 25, 44)
        board = Placement(({}, {}, native, []), {"name": "Board", "x": 0, "y": 0, "rotation": 0})
        geometry = {"engine": "kikit", "version": "test", "outline": rings(box(-2, -2, 27, 46)),
                    "bites": [[24.72, 22]], "scores": []}
        with self.assertWarnsRegex(PanelManufacturingWarning, "outside the source PCB"):
            checked_kikit_geometry({"geometry": geometry}, [board])
        geometry["bites"] = [[25.28, 22]]
        _, bites, _ = checked_kikit_geometry({"geometry": geometry}, [board])
        self.assertAlmostEqual(bites[0].distance(native), .28)

    def test_routing_check_uses_the_selected_larger_cutter(self):
        channel = LineString([(3, 3), (7, 3)]).buffer(.75, quad_segs=32)
        profile = box(0, 0, 10, 10).difference(channel)
        check_routing_access(profile, [], "mousebites", .5)
        with self.assertRaisesRegex(ValueError, "2 mm cutter"):
            check_routing_access(profile, [], "mousebites", 1)

    def test_zero_gap_scores_fill_sheet_without_bridges(self):
        native = box(1, 1, 24, 43).buffer(1, quad_segs=16).difference(box(10, 3, 15, 4))
        source = ({}, {}, native, [])
        boards = [Placement(source, {"name": f"Board {i}", "x": x, "y": 0, "rotation": 0})
                  for i, x in enumerate((0, 25))]
        profile, bites = make_profile(boards, 2.5, 8, {"edges": [], "count": 0}, "vcuts")
        self.assertEqual(bites, [])
        self.assertEqual(profile.bounds, (-10, -13, 60, 57))
        cells = unary_union([box(*board.shape.bounds) for board in boards])
        sheet = box(*profile.bounds)
        expected = sheet.difference(cells.difference(unary_union([board.shape for board in boards])))
        self.assertTrue(profile.equals(expected))
        self.assertTrue(profile.is_valid)
        # No long routing slots alongside the scored shared edge.
        self.assertTrue(profile.covers(box(24.5, 2, 25.5, 42)))
        scores = score_lines(boards, profile.bounds)
        self.assertEqual(len(scores), 5)
        self.assertEqual([line.coords[0][0] for line in scores[:3]], [0, 25, 50])

    def test_full_length_score_is_omitted_when_a_board_is_in_its_path(self):
        source = ({}, {}, box(0, 0, 25, 44), [])
        first = Placement(source, {"name": "First", "x": 0, "y": 0, "rotation": 0})
        second = Placement(source, {"name": "Obstructing", "x": -10, "y": 50, "rotation": 0})
        _, bites = make_profile([first], 2.5, 8, {"edges": ["left", "right"], "count": 1})
        with self.assertWarnsRegex(PanelManufacturingWarning, "crossing"):
            scores = score_lines([first, second], (-20, -10, 40, 100), bites)
        self.assertTrue(all(not line.intersects(board.shape.buffer(-ARC_ERROR))
                            for line in scores for board in [first, second]))

    def test_mixed_vcuts_route_blocked_edges_without_scoring_or_drilling_boards(self):
        shapes = [box(7, 7, 63, 107), box(65, 7, 90, 51),
                  box(92, 7, 117, 51), box(65, 53, 90, 97)]
        job = {"sources": [{"name": "Synthetic", "outline": rings(shape)} for shape in shapes],
               "placements": [{"source": i, "x": 0, "y": 0, "rotation": 0} for i in range(4)],
               "gap": 2, "rail": 5, "copperLayers": 2, "separation": "vcuts", "fiducialSide": "none"}
        result = build_panel_preview(job)
        self.assertEqual(result["bites"], [])
        self.assertTrue(result["scores"])
        self.assertTrue(all(not LineString(line).intersects(shape.buffer(-ARC_ERROR))
                            for line in result["scores"] for shape in shapes))
        outline = Polygon(result["outline"][0], result["outline"][1:])
        self.assertTrue(outline.is_valid)
        self.assertTrue(all(outline.buffer(ARC_ERROR).covers(shape) for shape in shapes))
        self.assertFalse(outline.intersects(box(66, 51.1, 89, 52.9)))
        self.assertFalse(outline.intersects(box(66, 97.1, 89, 98.9)))
        placements = [Placement(({}, {}, shape, []), {"name": "PCB", "x": 0, "y": 0, "rotation": 0}) for shape in shapes]
        check_routing_access(outline, placements, "vcuts", .8)
        with patch.dict(globals(), {"load_job_sources": lambda _: [({}, {}, shape, []) for shape in shapes]}):
            exported = build_panel({**job, "snapshot": result})
        self.assertEqual(exported["outline"], result["outline"])
        self.assertEqual(exported["scores"], result["scores"])
        for filename in [PROFILE, "fabrication/V_Cuts.gbr"]:
            gerber = read_gerber(filename, exported["files"][filename])
            for obj in gerber.objects:
                line = LineString([(obj.p1[0], -obj.p1[1]), (obj.p2[0], -obj.p2[1])])
                self.assertTrue(all(not line.intersects(shape.buffer(-ARC_ERROR)) for shape in shapes))

    def test_score_clearance_warns_about_copper_near_a_board_edge(self):
        copper = ClearanceLayer([Flash(.3, -22, CircleAperture(.2, unit=MM), unit=MM)])
        source = ({}, {}, box(0, 0, 25, 44), [copper])
        board = Placement(source, {"name": "Edge copper", "x": 0, "y": 0, "rotation": 0})
        # Place the bridge elsewhere so tab drills themselves are clear.
        _, bites = make_profile([board], 2.5, 8, {"edges": ["left", "right"], "count": 2})
        with self.assertWarnsRegex(PanelManufacturingWarning, "0.4 mm copper"):
            score_lines([board], (-10, -10, 35, 54), bites)

    def test_rounds_tab_shoulders_without_changing_native_cutouts(self):
        slot = box(8, 8, 12, 8.8)
        source = ({}, {}, box(0, 0, 20, 20).difference(slot), [])
        board = Placement(source, {"name": "Slotted board", "x": 0, "y": 0, "rotation": 0})
        square, bites = make_profile([board], 2, 5, {"edges": ["left", "right"], "count": 1})
        rounded = round_routing_corners(square, [board], 1)
        self.assertTrue(rounded.is_valid)
        self.assertEqual(rounded.bounds, square.bounds)
        self.assertEqual(len(rounded.interiors), len(square.interiors))
        self.assertTrue(any(Polygon(ring).equals(slot) for ring in rounded.interiors))
        self.assertTrue(rounded.covers(board.shape))
        self.assertTrue(all(rounded.covers(bite) for bite in bites))
        shoulder = Point(-.1, 7.45)
        self.assertFalse(square.covers(shoulder))
        self.assertTrue(rounded.covers(shoulder))
        self.assertFalse(rounded.covers(Point(-1, 5)))

    def test_rounding_rejects_a_route_that_would_split_at_a_pinch(self):
        opening = box(2, 2, 6, 6).union(box(6, 3, 8, 4)).union(box(8, 2, 12, 6))
        outline = box(0, 0, 14, 8).difference(opening)
        with self.assertRaisesRegex(ValueError, "routing radius is too large"):
            round_routing_corners(outline, [], 1)

    def test_optimized_tabs_share_bridges_and_distribute_frame_support(self):
        source = ({}, {}, box(0, 0, 25, 44), [])
        boards = [Placement(source, {"name": f"Board {i}", "x": x, "y": 0, "rotation": 0})
                  for i, x in enumerate((0, 27.5))]
        outline, bites = make_profile(boards, 2.5, 5, {"mode": "optimized", "edges": ["left", "right"]})
        self.assertEqual(len(bites), 30)
        self.assertEqual({round(bite.x, 2) for bite in bites}, {-.28, 25.28, 27.22, 52.78})
        for x in (-.28, 52.78):
            self.assertEqual(sum(abs(bite.x - x) < ARC_ERROR for bite in bites), 10)
        self.assertGreaterEqual(len(outline.interiors), 2)

    def test_optimized_tabs_check_routing_between_exposed_bridges(self):
        source = ({}, {}, box(0, 0, 9, 9), [])
        board = Placement(source, {"name": "Small board", "x": 0, "y": 0, "rotation": 0})
        _, bites = make_profile([board], 2.5, 5, {"mode": "optimized", "edges": ["top", "left"]})
        self.assertEqual(sum(bite.x < 0 for bite in bites), 5)
        self.assertEqual(sum(bite.y < 0 for bite in bites), 5)

    def test_optimized_tabs_move_when_a_drill_blocks_the_midpoint(self):
        drill = ExcellonTool(.6, plated=False, unit=MM)
        keepout = ClearanceLayer([Flash(.31, -15.5, drill, unit=MM)])
        source = ({}, {}, box(0, 0, 25, 31), [keepout])
        board = Placement(source, {"name": "Board", "x": 0, "y": 0, "rotation": 0})
        _, bites = make_profile([board], 2.5, 5, {"mode": "optimized", "edges": ["left", "right"]})
        left = [bite for bite in bites if bite.x < 0]
        self.assertEqual(len(bites), 20)
        self.assertEqual(len(left), 10)
        self.assertTrue(all(bite.distance(Point(.31, 15.5)) >= .85 for bite in left))
        self.assertNotAlmostEqual(sum(bite.y for bite in left) / 5, 15.5)

    def test_excluding_the_connector_edge_keeps_its_drill_clear_of_mouse_bites(self):
        board = json.loads(fixture_data)["board"]
        files = board["fabrication"]["files"]
        files["fabrication/drill-0.drl"] = (
            "M48\n; #@! TF.FileFunction,NonPlated,1,2,NPTH\n"
            "METRIC\nT1C0.6\n%\nT1\nX18.333333Y-50.690000\nM30\n"
        )
        job = {
            "sources": [{"name": "Connector board", "files": files, "bounds": board["bounds"]}],
            "placements": [{"source": 0, "x": 0, "y": 0, "rotation": 0}],
            "gap": 2.5, "rail": 5, "copperLayers": 2, "tabs": {"edges": ["left", "right"], "count": 2},
        }
        result = build_panel(job)
        self.assertEqual(len(result["bites"]), 20)
        self.assertTrue(all(y < 50 for _, y in result["bites"]))
        job["tabs"]["edges"] = ["top", "bottom"]
        with self.assertRaisesRegex(ValueError, r"Connector board .* cannot place bottom tab 1 safely"):
            build_panel(job)


suite = unittest.defaultTestLoader.loadTestsFromTestCase(PanelCamChecks)
unittest.TextTestRunner().run(suite).wasSuccessful()
