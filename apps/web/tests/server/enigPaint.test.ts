import { test } from 'node:test'
import assert from 'node:assert/strict'
import ClipperLib from 'clipper-lib'
import { addGerberRegions, goldItemRings, polygonRings, validateGoldRegions, zoneOpenings } from '../../app/utils/enigPaint.ts'
import type { Artwork } from '../../app/utils/artwork.ts'
import type { BoardPackage } from '../../app/utils/boardPackage.ts'
import { createPaintRegions } from '../../app/utils/paintRegions.ts'

const square = (x: number, y: number, size: number) => `M${x},${y} L${x + size},${y} L${x + size},${y + size} L${x},${y + size} Z`
const board: BoardPackage = {
  name: 'Gold test', bounds: { x: 0, y: 0, width: 20, height: 20 }, outline: square(0, 0, 20),
  holes: square(15, 15, 1), layers: { 'front-copper': [square(2, 2, 2)], 'front-mask': [square(2, 2, 2)] }
}
const gold = (path = square(8, 8, 2), x = 8, y = 8): Artwork => ({
  id: 'gold', name: 'Gold', side: 'front', source: '<svg data-overprint-fill="true"/>',
  x, y, width: 2, height: 2, rotation: 0, visible: true,
  gold: { path, bounds: { x: 8, y: 8, width: 2, height: 2 } }
})

test('gold follows layer transforms and rejects copper, holes and edges', () => {
  assert.equal(polygonRings('M0 0 L2 0 L2 2 L0 2 Z')[0]!.length, 4)
  assert.equal(goldItemRings(gold())[0]![0]!.X, 800000)
  assert.equal(goldItemRings(gold(square(8, 8, 2), 10, 10))[0]![0]!.X, 1000000)
  assert.equal(validateGoldRegions(board, [gold()], 'front').copper.length, 1)
  assert.throws(() => validateGoldRegions(board, [gold(square(8, 8, 2), 3, 3)], 'front'), /within 0.25 mm/)
  assert.throws(() => validateGoldRegions(board, [gold(square(8, 8, 2), 15, 15)], 'front'), /within 0.25 mm/)
  assert.throws(() => validateGoldRegions(board, [gold(square(8, 8, 2), 19, 8)], 'front'), /within 0.25 mm/)
  assert.throws(() => validateGoldRegions({ ...board, layers: {} }, [gold()], 'front'), /copper and solder-mask geometry/)
  assert.doesNotThrow(() => validateGoldRegions(board, [gold(`${square(8, 8, 2)} ${square(8.5, 8.5, 0.5)}`)], 'front'))
})

test('native Gerber commands survive copper and mask region addition', () => {
  const original = 'G04 KiCad board*\n%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.500*%\nD10*\nX0001000000Y-0001000000D03*\nM02*\n'
  const changed = addGerberRegions(original, goldItemRings(gold()))
  assert.ok(changed.includes('X0001000000Y-0001000000D03*'))
  assert.ok(changed.includes('%ADD11C,0.001*%'))
  assert.ok(changed.includes('G36*\nX0008000000Y-0008000000D02*'))
  assert.ok(changed.endsWith('G37*\nM02*\n'))
  assert.equal((changed.match(/M02\*/g) ?? []).length, 1)
  assert.throws(() => addGerberRegions('%MOMM*%\nM02*', goldItemRings(gold())), /supported coordinate format/)
})

test('ENIG accepts a native silkscreen region with an enclosed cutout', () => {
  const outer = square(8, 8, 4)
  const inner = square(9, 9, 2)
  const region = createPaintRegions([`${outer} ${inner}`])({ x: 8.5, y: 8.5 })!
  assert.equal(polygonRings(region.path).length, 2)
  const item = {
    ...gold(region.path), ...region.bounds,
    gold: { path: region.path, bounds: region.bounds }
  }
  const centerPad = square(9.8, 9.8, 0.2)
  const cleanBoard = { ...board, layers: { 'front-copper': [centerPad], 'front-mask': [centerPad] } }
  const solid = validateGoldRegions(cleanBoard, [item], 'front').mask
  const at = (x: number, y: number) => solid.some(ring => ClipperLib.Clipper.PointInPolygon({ X: x * 100000, Y: y * 100000 }, ring) !== 0)
  assert.equal(at(8.5, 8.5), true)
  assert.equal(at(10, 10), false)
  const edgePad = square(9.1, 9.8, 0.1)
  assert.throws(() => validateGoldRegions({ ...cleanBoard, layers: { 'front-copper': [edgePad], 'front-mask': [edgePad] } }, [item], 'front'), /within 0.25 mm/)
  const gerber = '%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.500*%\nM02*\n'
  assert.ok(addGerberRegions(gerber, solid).includes('G36*'))
  assert.equal(addGerberRegions(gerber, solid).includes('%LPC*%'), false)
})

test('ENIG exposes a continuous native copper fill without adding copper', () => {
  const filledBoard = { ...board, layers: { 'front-copper': [square(1, 1, 18)], 'front-mask': [] } }
  const regions = validateGoldRegions(filledBoard, [gold()], 'front')
  assert.deepEqual(regions.copper, [])
  assert.equal(regions.mask.length, 1)
  const partialBoard = { ...board, layers: { 'front-copper': [square(1, 1, 10)], 'front-mask': [] } }
  assert.throws(() => validateGoldRegions(partialBoard, [gold(square(8, 8, 2), 10, 8)], 'front'), /Paint wholly over one continuous copper region/)
})

test('an existing copper window opens only the mask and requires copper after a move or sync', () => {
  const window = { ...gold(), gold: { ...gold().gold!, copperOnly: true as const } }
  const fill = square(7, 7, 4)
  const filledBoard = { ...board, layers: { 'front-copper': [fill], 'front-mask': [] } }
  const regions = validateGoldRegions(filledBoard, [window], 'front')
  assert.deepEqual(regions.copper, [])
  assert.equal(regions.mask.length, 1)
  assert.throws(() => validateGoldRegions(filledBoard, [{ ...window, x: 10 }], 'front'), /must sit over existing copper/)
  assert.throws(() => validateGoldRegions({ ...filledBoard, layers: { ...filledBoard.layers, 'front-copper': [] } }, [window], 'front'), /must sit over existing copper/)
  assert.throws(() => validateGoldRegions(filledBoard, [{ ...window, x: 7.05 }], 'front'), /at least 0.1 mm/)
})

test('picking a zone clips to the actual copper islands and preserves clearance at holes and pads', () => {
  const pour = `${square(0.05, 0.05, 11)} ${square(3, 3, 1)}`
  const island = square(14, 14, 4)
  const zone = { id: 'ground', net: 'GND', side: 'front' as const, path: `${pour} ${island}` }
  const filledBoard = {
    ...board, holes: square(7, 7, 1), copperZones: [zone],
    layers: { 'front-copper': [pour, island], 'front-mask': [square(5, 5, 1)] }
  }
  const regions = zoneOpenings(filledBoard, [], zone)
  assert.equal(regions.length, 2)
  const opening = regions.find(region => region.bounds.x < 1)!
  const layer = { ...gold(opening.path), ...opening.bounds, gold: { ...opening, copperOnly: true as const, zoneId: zone.id } }
  const output = validateGoldRegions(filledBoard, [layer], 'front')
  const at = (x: number, y: number) => output.mask.some(ring => ClipperLib.Clipper.PointInPolygon({ X: x * 100000, Y: y * 100000 }, ring) !== 0)
  assert.equal(at(2, 2), true)
  for (const [x, y] of [[0.2, 2], [2.95, 3.5], [4.8, 5.5], [6.8, 7.5], [15, 15]]) {
    assert.equal(at(x!, y!), false, `mask must cover ${x},${y}`)
  }
  assert.deepEqual(output.copper, [])
  assert.throws(() => validateGoldRegions({ ...filledBoard, copperZones: [] }, [layer], 'front'), /filled copper zone.*changed/)
})

test('copper openings respect blind drill clearances only on the affected surface', () => {
  const item = { ...gold(), gold: { ...gold().gold!, copperOnly: true as const } }
  const fill = square(6, 6, 8)
  const blindBoard = {
    ...board,
    layers: {
      'front-copper': [fill], 'back-copper': [fill],
      'front-mask': [], 'back-mask': [],
      'front-blind-drill': [square(8.9, 8.9, 0.2)]
    }
  }
  assert.throws(() => validateGoldRegions(blindBoard, [item], 'front'), /hole/)
  assert.equal(validateGoldRegions(blindBoard, [{ ...item, side: 'back' }], 'back').mask.length, 1)
})

test('older four-layer exports can expose copper without reimporting', () => {
  const item = { ...gold(), gold: { ...gold().gold!, copperOnly: true as const } }
  const fill = square(6, 6, 8)
  const olderBoard: BoardPackage = {
    ...board,
    layers: { 'front-copper': [fill], 'back-copper': [fill], 'front-mask': [], 'back-mask': [] },
    fabrication: {
      version: 1, copperLayers: 4, originMm: [0, 0],
      files: {
        'fabrication/drill-0.drl': 'M48\n; #@! TF.FileFunction,Plated,1,4,PTH\n%\nM30\n'
      }
    }
  }
  assert.equal(validateGoldRegions(olderBoard, [item], 'front').mask.length, 1)
})

test('a copper window can span overlapping polygons in saved copper geometry', () => {
  const item = { ...gold(), gold: { ...gold().gold!, copperOnly: true as const } }
  const copperBoard = {
    ...board,
    layers: { 'front-copper': [square(5, 6, 4.2), square(8.8, 6, 4.2)], 'front-mask': [] }
  }
  assert.deepEqual(validateGoldRegions(copperBoard, [item], 'front').copper, [])
  assert.equal(validateGoldRegions(copperBoard, [item], 'front').mask.length, 1)
  copperBoard.layers['front-copper'] = [square(5, 6, 4), square(9.1, 6, 4)]
  assert.throws(() => validateGoldRegions(copperBoard, [item], 'front'), /over existing copper/)
})
