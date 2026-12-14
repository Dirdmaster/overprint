import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sha256 } from '../scripts/distribution.mjs'

const producer = resolve(dirname(fileURLToPath(import.meta.url)), '..')
for (const selection of ['environment', 'config']) test(`packaging uses Cargo's ${selection} target directory instead of a stale default archive`, async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'overprint-package-target-'))
  t.after(() => rm(scratch, { recursive: true, force: true }))
  const root = join(scratch, 'producer'), actual = join(scratch, 'actual-target'), output = join(scratch, 'output')
  await cp(producer, root, { recursive: true, filter: path => !['target', '__pycache__', 'node_modules'].some(segment => relative(producer, path).split(/[\\/]/).includes(segment)) })
  await symlink(resolve(producer, '../../node_modules'), join(root, 'node_modules'), 'junction')
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const name = `overprint-backplane-${version}.crate`
  const stale = join(root, 'target/package', name), staleBytes = Buffer.from('stale archive: this must never be distributed')
  await mkdir(dirname(stale), { recursive: true }); await writeFile(stale, staleBytes)
  const env = { ...process.env }
  delete env.CARGO_TARGET_DIR
  if (selection === 'environment') env.CARGO_TARGET_DIR = actual
  else {
    await mkdir(join(root, '.cargo'))
    await writeFile(join(root, '.cargo/config.toml'), `[build]\ntarget-dir = ${JSON.stringify(actual)}\n`)
  }
  const result = execFileSync(process.execPath, [join(root, 'scripts/package.mjs'), '--skip-build', '--no-verify', '--output', output], { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const metadata = JSON.parse(result.trim().split('\n').at(-1))
  const packaged = await readFile(join(output, name)), current = await readFile(join(actual, 'package', name))
  assert.equal(sha256(packaged), sha256(current))
  assert.notEqual(sha256(packaged), sha256(staleBytes))
  assert.deepEqual(await readFile(stale), staleBytes)
  assert.equal(metadata.archive, join(output, name))
  assert.equal(metadata.sha256, sha256(current))
  assert.equal((await readFile(join(output, 'SHA256SUMS'), 'utf8')).trim(), `${sha256(current)}  ${name}`)
})
