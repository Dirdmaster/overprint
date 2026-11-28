import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runKiKit } from '../../server/utils/kikit.ts'

const python = process.env.OVERPRINT_KIKIT_TEST_PYTHON

test('KiKit milling preserves narrow native slots and rejects disconnected native profiles', { skip: !python }, async () => {
  const script = await readFile(new URL('../../native/kikit/adapter.py', import.meta.url), 'utf8')
  const first = [
    [[0, 0], [25, 0], [25, 44], [0, 44], [0, 0]],
    [[10, 3], [14, 3], [14, 3.8], [10, 3.8], [10, 3]],
  ]
  const second = [[[27.5, 0], [52.5, 0], [52.5, 44], [27.5, 44], [27.5, 0]]]
  const result = await runKiKit(python!, script, JSON.stringify({
    boards: [first, second], gap: 2.5, frame: 'none', routingRadius: 1,
  })) as { outline: number[][][] }
  assert.ok(result.outline.some(ring =>
    ring.length === 5 && ring.every(([x, y]) => x! >= 10 && x! <= 14 && y! >= 3 && y! <= 3.8)))
  const triangles = [0, 25].map(x => [[[x, 0], [x + 25, 22], [x, 44], [x, 0]]])
  await assert.rejects(runKiKit(python!, script, JSON.stringify({
    boards: triangles, gap: 2.5, frame: 'none', separation: 'vcuts',
  })), /disconnected/)
})
