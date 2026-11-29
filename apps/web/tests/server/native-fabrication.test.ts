import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { generateNativeFabrication, probeKiCad, MAX_PCB_BYTES } from '../../server/utils/nativeFabrication.ts'

const cli = process.env.OVERPRINT_KICAD_TEST_CLI

test('native generation rejects oversized and cancelled jobs before starting KiCad', async () => {
  await assert.rejects(generateNativeFabrication('missing-cli', Buffer.alloc(MAX_PCB_BYTES + 1)), /25 MB/)
  await assert.rejects(generateNativeFabrication('missing-cli', Buffer.from('x'), AbortSignal.abort()), { name: 'AbortError' })
})

test('installed KiCad generates validated fabrication from a raw PCB', { skip: !cli }, async () => {
  assert.match(await probeKiCad(cli!), /^\d+\./)
  const source = await readFile(new URL('../fixtures/browser-import.kicad_pcb', import.meta.url))
  const original = Buffer.from(source)
  const fabrication = await generateNativeFabrication(cli!, source)
  assert.deepEqual(source, original)
  assert.equal(fabrication.copperLayers, 2)
  assert.deepEqual(fabrication.originMm, [0, 0])
  assert.ok(fabrication.files['fabrication/F_Cu.gbr']?.includes('%MOMM*%'))
  assert.ok(fabrication.files['fabrication/Edge_Cuts.gbr']?.includes('M02*'))
  assert.ok(Object.keys(fabrication.files).some(name => name.endsWith('.drl')))
  assert.ok(Object.values(fabrication.files).some(text => /G85|G00/.test(text)))
})

test('native generation rejects malformed boards without returning native paths', { skip: !cli }, async () => {
  await assert.rejects(generateNativeFabrication(cli!, Buffer.from('(kicad_pcb (version 20260206) (invalid')), error => {
    assert.match(String(error), /compatible KiCad/)
    assert.doesNotMatch(String(error), /overprint-native-|\/Users\//)
    return true
  })
})

test('Backplane transform footprints export the same copper, masks, silk and drills as KiCad placements', { skip: !process.env.OVERPRINT_BACKPLANE_TEST_CLI }, async () => {
  const compatible = process.env.OVERPRINT_BACKPLANE_TEST_CLI!
  const fixture = await readFile(new URL('../fixtures/browser-import.kicad_pcb', import.meta.url), 'utf8')
  const backplane = fixture.replace('(version 20260206)', '(version 20261031)')
    .replace('(generator_version "10.0")', '(generator_version "10.99")')
    .replace('(at 20 38 90)', '(transform (translate 20 38) (rotate 90) (scale 1 1))')
    .replace('(at 52 38 150)', '(transform (translate 52 38) (rotate 150) (scale 1 1))')
  const old = await generateNativeFabrication(compatible, Buffer.from(fixture))
  const newer = await generateNativeFabrication(compatible, Buffer.from(backplane))
  // Ignore native creation timestamps, retain all plotted coordinates, apertures and tool data.
  const withoutDate = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([name, text]) => [name, text.split('\n').filter(line => !/CreationDate|Created by|^; DRILL file |GenerationSoftware/.test(line)).join('\n')]))
  assert.deepEqual(withoutDate(newer.files), withoutDate(old.files))
})
