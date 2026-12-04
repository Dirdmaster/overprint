import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { isLocalKiKitRequest, runKiKit, MAX_KIKIT_BYTES } from '../../server/utils/kikit.ts'

const python = process.env.OVERPRINT_KIKIT_TEST_PYTHON
const rectangle = (x: number) => [[[x, 0], [x + 25, 0], [x + 25, 44], [x, 44], [x, 0]]]

test('KiKit rejects oversized jobs before launching an interpreter', async () => {
  await assert.rejects(runKiKit('missing-python', '', ' '.repeat(MAX_KIKIT_BYTES + 1)), /8 MB/)
})
test('cancelled KiKit jobs do not launch an interpreter', async () => {
  await assert.rejects(runKiKit('missing-python', '', '{}', AbortSignal.abort()), { name: 'AbortError' })
})
test('installed KiKit generates compact panels and scores from saved outlines', { skip: !python }, async () => {
  const script = await readFile(new URL('../../native/kikit/adapter.py', import.meta.url), 'utf8')
  const run = (job: object) => runKiKit(python!, script, JSON.stringify(job)) as Promise<{
    engine: string; version: string; outline: number[][][]; bites: number[][]; scores: number[][][]
  }>
  const result = await run({ boards: [rectangle(0), rectangle(27.5)], gap: 2.5, frame: 'none' })
  assert.equal(result.engine, 'kikit')
  assert.ok(result.version)
  assert.ok(result.bites.length > 0)
  for (const [x, y] of result.bites) {
    for (const left of [0, 27.5]) {
      const distance = Math.hypot(Math.max(left - x!, 0, x! - left - 25), Math.max(-y!, 0, y! - 44))
      assert.ok(distance >= .278, `Mouse-bite center (${x}, ${y}) must be outside the source PCB`)
    }
  }
  assert.equal(Math.max(...result.outline[0]!.map(p => p[0]!)), 52.5)
  assert.equal(Math.max(...result.outline[0]!.map(p => p[1]!)), 44)
  const framed = await run({ boards: [rectangle(0), rectangle(27)], gap: 2, rail: 8, frame: 'frame' })
  assert.equal(framed.bites.length, 40)
  for (const left of [0, 27]) {
    for (const edge of [-.28, 44.28]) {
      assert.equal(framed.bites.filter(([x, y]) => x! > left && x! < left + 25 && Math.abs(y! - edge) < .002).length, 10)
    }
  }
  const scored = await run({ boards: [rectangle(0), rectangle(25)], gap: 2.5, frame: 'none', separation: 'vcuts' })
  assert.deepEqual(scored.scores, [[[25, 0], [25, 44]]])
  assert.deepEqual(scored.bites, [])
  const compactScore = await run({ boards: [rectangle(0), rectangle(27)], gap: 2, rail: 8, frame: 'frame', separation: 'vcuts', padToMinimum: false })
  const xs = compactScore.outline[0]!.map(p => p[0]!), ys = compactScore.outline[0]!.map(p => p[1]!)
  assert.equal(Math.max(...xs) - Math.min(...xs), 70)
  assert.equal(Math.max(...ys) - Math.min(...ys), 70)
  await assert.rejects(run({ boards: [rectangle(0), rectangle(20)], gap: 2.5 }), /overlap/)
})

test('KiKit rejects remote peers with a forged localhost Host header', () => {
  const url = new URL('http://127.0.0.1:4352/api/kikit')
  assert.equal(isLocalKiKitRequest(url, '203.0.113.5'), false)
  assert.equal(isLocalKiKitRequest(url, '203.0.113.5', null, true), false)
  assert.equal(isLocalKiKitRequest(url, undefined), false)
  assert.equal(isLocalKiKitRequest(url, undefined, null, true), true)
  assert.equal(isLocalKiKitRequest(url, '127.0.0.1', 'https://untrusted.example'), false)
  assert.equal(isLocalKiKitRequest(url, '::ffff:127.0.0.1', url.origin), true)
  assert.equal(isLocalKiKitRequest(new URL('https://overprint.ink/api/kikit'), '127.0.0.1'), false)
})

test('KiKit accepts an explicitly configured HTTPS preview only through a local proxy', () => {
  const url = new URL('https://preview.example.test:8446/api/kikit')
  const trusted = url.origin
  assert.equal(isLocalKiKitRequest(url, '127.0.0.1', trusted, false, trusted), true)
  assert.equal(isLocalKiKitRequest(url, '203.0.113.5', trusted, false, trusted), false)
  assert.equal(isLocalKiKitRequest(url, '127.0.0.1', 'https://attacker.example', false, trusted), false)
  assert.equal(isLocalKiKitRequest(url, '127.0.0.1', trusted), false)
})

test('native geometry preview needs no browser Python or Gerber dependency', { skip: !python }, async () => {
  const [adapter, cam] = await Promise.all([
    readFile(new URL('../../native/kikit/adapter.py', import.meta.url), 'utf8'),
    readFile(new URL('../../app/utils/panel/panel_cam.py', import.meta.url), 'utf8'),
  ])
  const script = 'PANEL_GEOMETRY_ONLY = True\n' + cam + '\n' + adapter
  const job = { mode: 'preview', sources: [{ name: 'Preview board', outline: rectangle(0) }],
    placements: [{ source: 0, x: 7.5, y: 7.5, rotation: 0 }, { source: 0, x: 35, y: 7.5, rotation: 0 }],
    frame: 'frame', gap: 2.5, rail: 5, separation: 'mousebites', copperLayers: 2, fiducialSide: 'none' }
  const result = await runKiKit(python!, script, JSON.stringify(job)) as { engine: { name: string }; files: object; outline: number[][][]; bites: number[][] }
  assert.equal(result.engine.name, 'kikit')
  assert.deepEqual(result.files, {})
  assert.ok(result.outline.length)
  assert.ok(result.bites.length)
  await assert.rejects(runKiKit(python!, script, JSON.stringify({ ...job, placements: [{ source: -1, x: 0, y: 0, rotation: 0 }] })), /Invalid source placement/)
})
