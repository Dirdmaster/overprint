import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { loadPyodide } from 'pyodide'
import { assertPanelSize, layoutPanel, placedBounds } from '../../app/utils/panel/panelLayout.ts'
import { packPanel } from '../../app/utils/panel/panelPacking.ts'

test('browser CAM preserves fabrication geometry and rejects unsafe inputs', { timeout: 30_000 }, async () => {
  const vendor = new URL('../../vendor/panel-cam/', import.meta.url)
  const fixtures = new URL('../fixtures/panels/', import.meta.url)
  const [wheels, program, checks, board] = await Promise.all([
    readdir(vendor),
    readFile(new URL('../../app/utils/panel/panel_cam.py', import.meta.url), 'utf8'),
    readFile(new URL('cam_checks.py', fixtures), 'utf8'),
    readFile(new URL('coupon-a.overprint', fixtures), 'utf8'),
  ])
  const python = await loadPyodide({ packageBaseURL: vendor.href })
  await python.loadPackage(wheels.filter(name => name.endsWith('.whl')).map(name => new URL(name, vendor).href))
  python.runPython(program)
  python.globals.set('fixture_data', board)
  assert.equal(python.runPython(checks), true)
  const sources = [[30, 45], [25, 25], [11, 91], [31, 6], [27, 12], [64, 36], [32, 86]]
    .map(([width, height]) => ({ name: 'Fallback fixture', bounds: { x: 0, y: 0, width: width!, height: height! }, quantity: 1,
      outline: [[[0, 0], [width!, 0], [width!, height!], [0, height!], [0, 0]]] }))
  const placements = packPanel(sources, { gap: 2, railWidth: 5, separation: 'vcuts' })
  python.globals.set('packing_job', JSON.stringify({ sources, placements, gap: 2, rail: 5, copperLayers: 2, separation: 'vcuts', fiducialSide: 'none' }))
  assert.equal(python.runPython(`
packing_preview = build_panel_preview(json.loads(packing_job))
packing_boards = [Polygon(paths[0], paths[1:]) for paths in packing_preview["boardOutlines"]]
all(not LineString(line).intersects(board.buffer(-ARC_ERROR)) for line in packing_preview["scores"] for board in packing_boards)
`), true)
})

test('panel color size is checked before starting the fabrication worker', () => {
  assert.doesNotThrow(() => assertPanelSize({ x: 0, y: 0, width: 100, height: 100 }))
  assert.throws(() => assertPanelSize({ x: 0, y: 0, width: 600, height: 300 }), /exceeds 256 megapixels/)
})


test('V-cut layouts reserve compact 2 mm sacrificial strips between scored board edges', () => {
  const sources = [{ bounds: { x: 10, y: 20, width: 25, height: 44 }, quantity: 4 }]
  const layout = layoutPanel(sources, { columns: 2, gap: 2.5, separation: 'vcuts', frame: 'none' })
  const rectangles = layout.map(p => placedBounds(sources[0]!.bounds, p))
  assert.equal(rectangles[1]!.x - rectangles[0]!.x - rectangles[0]!.width, 2)
  assert.equal(rectangles[2]!.y - rectangles[0]!.y - rectangles[0]!.height, 2)
})
