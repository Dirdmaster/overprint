import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, dirname, join, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildDistribution } from './build.mjs'
import { verifyDistribution, sha256 } from './distribution.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const outputIndex = args.indexOf('--output')
if (outputIndex >= 0 && !args[outputIndex + 1]) throw new Error('--output requires a directory.')
if (!args.includes('--skip-build')) await buildDistribution()
const manifest = await verifyDistribution(root)
const metadata = JSON.parse(execFileSync('cargo', ['metadata', '--manifest-path', join(root, 'Cargo.toml'), '--format-version', '1', '--no-deps', '--offline'], { cwd: root, encoding: 'utf8' }))
const target = metadata.target_directory
if (typeof target !== 'string' || !isAbsolute(target)) throw new Error('Cargo did not report an absolute target directory.')
const output = resolve(outputIndex < 0 ? join(target, 'distribution') : args[outputIndex + 1])
const cargoArgs = ['package', '--manifest-path', join(root, 'Cargo.toml'), '--allow-dirty', '--offline']
if (args.includes('--no-verify')) cargoArgs.push('--no-verify')
execFileSync('cargo', cargoArgs, { cwd: root, stdio: 'inherit' })
const name = `overprint-backplane-${manifest.crateVersion}.crate`
await mkdir(output, { recursive: true })
const source = join(target, 'package', name), archive = join(output, name)
if (source !== archive) await copyFile(source, archive)
await copyFile(join(root, 'manifest.json'), join(output, 'manifest.json'))
await writeFile(join(output, 'SHA256SUMS'), `${sha256(await readFile(archive))}  ${name}\n`)
console.log(`Created ${archive}. Nothing was published.`)
console.log(JSON.stringify({ name: 'overprint-backplane', version: manifest.crateVersion, archive, manifest: join(output, 'manifest.json'), sha256: sha256(await readFile(archive)) }))
