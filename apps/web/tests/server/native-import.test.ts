import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { attachNativeFabrication } from '../../app/utils/nativeFabrication.ts'
import type { BoardPackage } from '../../app/utils/boardPackage.ts'

const fixture = JSON.parse(readFileSync(new URL('../fixtures/panels/coupon-a.overprint', import.meta.url), 'utf8')).board as BoardPackage

test('native attachment keeps manufacturing within the import budget by omitting optional models', async context => {
  const board = structuredClone(fixture)
  delete board.fabrication
  board.outline = 'M0,0 L1,0 L1,1 Z '.repeat(500000)
  board.models = { version: 1, status: 'ready', units: 'm', coordinates: { x: 'board-x', y: 'toward-front', z: 'board-y', origin: 'board-origin-at-back-surface' }, boardThicknessMm: 1.6, includedReferences: [], missing: [], warnings: [], glb: 'A'.repeat(5_000_000), encoding: 'gzip-base64' }
  const fabrication = structuredClone(fixture.fabrication!)
  fabrication.files['fabrication/F_Cu.gbr'] += 'G04 comment*\n'.repeat(250000)
  context.mock.method(globalThis, 'fetch', async (_url: string, options?: RequestInit) => Response.json(options?.method === 'POST' ? fabrication : { available: true }))
  const imported = await attachNativeFabrication(board, new File(['PCB'], 'board.kicad_pcb'))
  assert.ok(imported.fabrication)
  assert.equal(imported.models, undefined)
  assert.match(imported.browserImport!.warnings.join(' '), /models were omitted/)
  assert.ok(new TextEncoder().encode(JSON.stringify(imported)).length < 15_000_000)
  assert.ok(board.models, 'the original board remains unchanged')
})

test('unavailable native service never receives PCB content', async context => {
  let calls = 0
  context.mock.method(globalThis, 'fetch', async (_url: string, options?: RequestInit) => {
    calls++
    assert.equal(options?.method, undefined)
    assert.equal(options?.body, undefined)
    return Response.json({ available: false })
  })
  assert.equal(await attachNativeFabrication(fixture, new File(['private board'], 'board.kicad_pcb')), fixture)
  assert.equal(calls, 1)
})
