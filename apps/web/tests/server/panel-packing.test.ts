import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layoutPanel, placedBounds, panelBounds } from '../../app/utils/panel/panelLayout.ts'
import { packPanel } from '../../app/utils/panel/panelPacking.ts'

const sources = [
  { bounds: { x: 72, y: 50, width: 56, height: 100 }, quantity: 1 },
  { bounds: { x: 10, y: 20, width: 25, height: 44 }, quantity: 3 },
]
test('V-cut frames add only their rail width and always retain the JLC minimum', () => {
  const large = [{ bounds: { x: 0, y: 0, width: 100, height: 80 }, quantity: 2 }]
  const settings = { columns: 2, gap: 2, railWidth: 8, separation: 'vcuts' as const }
  const placed = layoutPanel(large, settings)
  assert.equal(placed[0]!.x, 8)
  assert.equal(placed[0]!.y, 8)
  assert.deepEqual(panelBounds(large, placed, 2, 8, 'vcuts'), { x: 0, y: 0, width: 218, height: 96 })
  const small = [{ bounds: { x: 0, y: 0, width: 25, height: 44 }, quantity: 2 }]
  const minimum = panelBounds(small, layoutPanel(small, settings), 2, 8, 'vcuts', 'frame', false)
  assert.equal(minimum.width, 70)
  assert.equal(minimum.height, 70)
})
test('mixed packing fills the space beside a tall PCB before making the panel taller', () => {
  const placements = packPanel(sources, { gap: 2, separation: 'vcuts' })
  const boxes = placements.map(p => placedBounds(sources[p.source]!.bounds, p))
  const tall = boxes[0]!, small = boxes.slice(1)
  assert.ok(small.every(box => box.x >= tall.x + tall.width + 2))
  assert.ok(small.every(box => box.y + box.height <= tall.y + tall.height))
})

test('packing preserves copy identities, orientation and routing gaps deterministically', () => {
  const designs = Array.from({ length: 9 }, (_, i) => ({ bounds: { x: -i * 7, y: i * 13, width: 10 + i * 3, height: 12 + i * 7 }, quantity: 4 }))
  for (const separation of ['mousebites', 'vcuts'] as const) {
    const settings = { gap: 3.5, railWidth: 8, separation }
    const placements = packPanel(designs, settings)
    assert.deepEqual(placements, packPanel(designs, settings))
    assert.deepEqual(placements.map(p => p.source), designs.flatMap((s, i) => Array(s.quantity).fill(i)))
    assert.ok(placements.every(p => p.rotation === 0))
    const boxes = placements.map(p => placedBounds(designs[p.source]!.bounds, p))
    const gap = separation === 'vcuts' ? 2 : settings.gap
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
      assert.ok(a.x + a.width + gap <= b.x + .000001 || b.x + b.width + gap <= a.x + .000001 || a.y + a.height + gap <= b.y + .000001 || b.y + b.height + gap <= a.y + .000001)
    }
  }
})

test('rejects invalid dimensions and copy counts before searching', () => {
  assert.throws(() => packPanel([{ bounds: { x: 0, y: 0, width: NaN, height: 10 }, quantity: 1 }], { gap: 2 }), /finite/)
  assert.throws(() => packPanel([{ ...sources[0]!, quantity: 37 }], { gap: 2 }), /36/)
  assert.throws(() => packPanel([], { gap: 2 }), /36/)
})

test('automatic V-cut packing always considers safe row and column fallbacks', () => {
  const designs = [[30, 45], [25, 25], [11, 91], [31, 6], [27, 12], [64, 36], [32, 86]]
    .map(([width, height]) => ({ bounds: { x: 0, y: 0, width: width!, height: height! }, quantity: 1 }))
  const result = packPanel(designs, { gap: 2, railWidth: 5, separation: 'vcuts' })
  assert.equal(result.length, 7)
  const boxes = result.map(p => placedBounds(designs[p.source]!.bounds, p))
  const width = Math.max(...boxes.map(b => b.x + b.width)) + 7
  const height = Math.max(...boxes.map(b => b.y + b.height)) + 7
  assert.ok(width * height <= 246 * 105)
})
