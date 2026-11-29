import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { retainPcbSource, readPcbSource, validatePcbSource } from '../../app/utils/pcbSource.ts'
import { extractKicadBoard } from '../../app/utils/kicad/extract.ts'
import { attachMatchingPcbSource } from '../../app/utils/repairPcbSource.ts'
import type { Composition } from '../../app/utils/project.ts'

const text = readFileSync(new URL('../fixtures/browser-import.kicad_pcb', import.meta.url), 'utf8')
test('import retains the exact original circuit without generating CAM or calling a service', async context => {
  context.mock.method(globalThis, 'fetch', () => { throw new Error('Import must not upload the PCB') })
  const board = extractKicadBoard(text, 'source.kicad_pcb')
  const retained = await retainPcbSource(board, new File([text], 'source.kicad_pcb'))
  assert.equal(retained.fabrication, undefined)
  assert.equal(retained.pcbSource?.copperLayers, board.copperLayers)
  const saved = JSON.parse(JSON.stringify(retained))
  assert.equal(new TextDecoder().decode(await readPcbSource(saved.pcbSource)), text)
  assert.equal(board.pcbSource, undefined)
  await assert.rejects(readPcbSource({ ...saved.pcbSource, sha256: '0'.repeat(64) }), /integrity/)
  await assert.rejects(readPcbSource({ ...saved.pcbSource, byteLength: 1 }), /declared size/)
  assert.throws(() => validatePcbSource({ ...saved.pcbSource, byteLength: 25_000_001 }), /Invalid retained/)
})

test('attaching source to an older project preserves artwork and rejects a different PCB revision', async () => {
  const board = extractKicadBoard(text, 'source.kicad_pcb')
  const candidate = await retainPcbSource(board, new File([text], 'source.kicad_pcb'))
  const project: Composition = { version: 1, board, artwork: [], side: 'back', silk: true, mask: '#101820', fabrication: true }
  const repaired = attachMatchingPcbSource(project, candidate)
  assert.equal(repaired.artwork, project.artwork)
  assert.equal(repaired.side, 'back')
  assert.equal(repaired.board.outline, project.board.outline)
  assert.ok(repaired.board.pcbSource)
  assert.equal(project.board.pcbSource, undefined)
  assert.throws(() => attachMatchingPcbSource(project, { ...candidate, holes: candidate.holes + ' M1,1 L2,1 L2,2 Z' }), /differs from the saved/)
})
