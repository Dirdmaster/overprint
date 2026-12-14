// Exercise a normal Cargo version bump against unpacked release artifacts.
// All registry stand-ins and consumer files stay in the caller's scratch directory.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile, symlink, copyFile } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { positionals, values } = parseArgs({ allowPositionals: true, options: { fetch: { type: 'boolean', default: false } } });
if (positionals.length > 2) throw new Error('Supply one archive and at most one output directory.');
const [archiveArg, outputArg] = positionals;
if (!archiveArg) throw new Error('Usage: node scripts/test-backplane-upgrade.mjs <release.crate> [scratch-directory] [--fetch]');
const archive = resolve(archiveArg);
const output = resolve(outputArg || join(root, '.scratch/backplane-upgrade', new Date().toISOString().replace(/[:.]/g, '-')));
await mkdir(output, { recursive: true });
const cargo = process.env.OVERPRINT_CARGO || 'cargo';
const sha256 = value => createHash('sha256').update(value).digest('hex');
function run(args, cwd) {
  const builds = ['run', 'test', 'check', 'build', 'package'].includes(args[0]);
  const command = builds ? cargo : 'cargo';
  const bounded = builds ? [args[0], '-j4', ...args.slice(1)] : args;
  return execFileSync(command, bounded, { cwd, encoding: 'utf8', env: { ...process.env, CARGO_TARGET_DIR: join(output, 'target') }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 << 20 });
}
const unpack = (file, destination) => {
  execFileSync('python3', ['-c', `
from pathlib import Path, PurePosixPath
import tarfile, sys
root=Path(sys.argv[2]);root.mkdir(parents=True,exist_ok=False)
with tarfile.open(sys.argv[1]) as archive:
 members=archive.getmembers()
 if len(members)>1000 or sum(m.size for m in members)>64*1024*1024:raise ValueError('Package exceeds fixture limits')
 for member in members:
  path=PurePosixPath(member.name)
  if path.is_absolute() or '..' in path.parts or '\\\\' in member.name or not(member.isfile() or member.isdir()):raise ValueError('Unsafe package path')
  target=root.joinpath(*path.parts)
  if member.isdir():target.mkdir(parents=True,exist_ok=True)
  else:
   target.parent.mkdir(parents=True,exist_ok=True)
   target.write_bytes(archive.extractfile(member).read())
`, file, destination]);
};
const first = join(output, 'first');
unpack(archive, first);
const firstEntries = await readdir(first);
assert.equal(firstEntries.length, 1, 'Cargo archive has one root');
const packageRoot = join(first, firstEntries[0]);
const manifestPath = join(packageRoot, 'Cargo.toml');
// CI may prepare all target-platform dependency archives before the offline proof.
if (values.fetch) execFileSync('cargo', ['fetch', '--locked', '--manifest-path', manifestPath], { cwd: packageRoot, stdio: 'inherit' });
const manifest = await readFile(manifestPath, 'utf8');
const version = manifest.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
assert.match(version || '', /^\d+\.\d+\.\d+$/);
const parts = version.split('.').map(Number), nextVersion = `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
const consumer = join(output, 'consumer');
await mkdir(join(consumer, 'src'), { recursive: true });
const consumerSource = `use overprint_backplane::{VERSION,HOST_PROTOCOL,resources,storage};
use serde_json::json;
fn main()->Result<(),Box<dyn std::error::Error>>{
 let args:Vec<String>=std::env::args().collect();let project=std::path::Path::new(&args[1]);
 assert_eq!(VERSION,args[2]);assert_eq!(HOST_PROTOCOL,1);
 assert_eq!(resources::manifest().crate_version,VERSION);assert_eq!(resources::manifest().host_protocol,HOST_PROTOCOL);
 assert!(resources::asset("/overprint-pane/editor.js").unwrap().body.len()>100_000);
 let opened=storage::operation(project,&json!({"op":"open","path":"board.kicad_pcb"}))?;
 if opened["document"].is_null(){
  let document=json!({"version":1,"board":{"name":"Upgrade fixture"},"side":"front","artwork":[{"id":"preserved","source":"<svg xmlns=\\"http://www.w3.org/2000/svg\\" viewBox=\\"0 0 1 1\\"><rect width=\\"1\\" height=\\"1\\" fill=\\"#ff6600\\"/></svg>"}]});
  storage::operation(project,&json!({"op":"save","path":"board.kicad_pcb","sourceHash":opened["sourceHash"],"revision":opened["revision"],"document":document}))?;
 }else{assert_eq!(opened["document"]["artwork"][0]["id"],"preserved");}
 let now=storage::operation(project,&json!({"op":"open","path":"board.kicad_pcb"}))?;
 let stale=storage::operation(project,&json!({"op":"save","path":"board.kicad_pcb","sourceHash":now["sourceHash"],"revision":null,"document":now["document"]})).unwrap_err();
 assert_eq!(stale.0,"409 Conflict");
 println!("version={VERSION} protocol={HOST_PROTOCOL} persisted-artwork=preserved stale-save=rejected");Ok(())
}
`;
await writeFile(join(consumer, 'src/main.rs'), consumerSource);
const consumerManifest = v => `[package]\nname = "silk-upgrade-consumer"\nversion = "0.0.0"\nedition = "2021"\n[dependencies]\noverprint-backplane = "=${v}"\nserde_json = "1"\n`;
await writeFile(join(consumer, 'Cargo.toml'), consumerManifest(version));
const project = join(output, 'board');await mkdir(project);
await writeFile(join(project, 'board.kicad_pcb'), '(kicad_pcb (version 20241229) (generator pcbnew))\n');
const registry = join(output, 'registry');await mkdir(registry);
// Seed dependencies from exact cached .crate archives, including their checksums.
const registryPrepared = JSON.parse(execFileSync('python3', [join(root, 'scripts/backplane_registry_fixture.py'), archive, output, '--cache', process.env.OVERPRINT_CARGO_FIXTURE_CACHE || join(output, 'cached-registry')], { encoding: 'utf8' }));
async function filesOf(dir, prefix = '') {
  const result = {};
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === '.cargo-checksum.json') continue;
    const name = prefix + entry.name;
    if (entry.isDirectory()) Object.assign(result, await filesOf(join(dir, entry.name), name + '/'));
    else if (entry.isFile()) result[name] = sha256(await readFile(join(dir, entry.name)));
    else throw new Error('Package sources must be regular files');
  }
  return result;
}
const checksum = async (dir, file) => writeFile(join(dir, '.cargo-checksum.json'), JSON.stringify({ files: await filesOf(dir), package: sha256(await readFile(file)) }));
// The helper installed version A from its release archive; the producer checkout is unused.
const config = registryPrepared.config;
const cargoArgs = ['--offline', '--config', config];
const firstResult = run(['run', ...cargoArgs, '--', project, version], consumer).trim();
const before = {
  source: await readFile(join(consumer, 'src/main.rs'), 'utf8'),
  config: await readFile(config, 'utf8'),
  pcb: await readFile(join(project, 'board.kicad_pcb'), 'utf8'),
  artwork: await readFile(join(project, 'board.overprint'), 'utf8'),
  lock: await readFile(join(consumer, 'Cargo.lock'), 'utf8')
};
assert.ok(before.lock.includes(`version = "${version}"`));
assert.ok(before.lock.includes('source = "registry+https://github.com/rust-lang/crates.io-index"'));
assert.ok(before.lock.includes(`checksum = "${sha256(await readFile(archive))}"`));
// Produce a second local release with an unchanged host contract and implementation.
const secondSource = join(output, 'second-source');
unpack(archive, secondSource);
const secondRoot = join(secondSource, firstEntries[0]);
await writeFile(join(secondRoot, 'Cargo.toml'), manifest.replace(/^version\s*=\s*"[^"]+"/m, `version = "${nextVersion}"`));
const resourceManifest = join(secondRoot, 'manifest.json');
const metadata = JSON.parse(await readFile(resourceManifest, 'utf8'));
metadata.crateVersion = nextVersion;
await writeFile(resourceManifest, JSON.stringify(metadata, null, 2) + '\n');
const secondTarget = join(output, 'second-package-target');
execFileSync(cargo, ['package', '-j4', '--manifest-path', join(secondRoot, 'Cargo.toml'), '--allow-dirty', '--no-verify', ...cargoArgs, '--target-dir', secondTarget], { cwd: secondRoot, env: process.env, stdio: 'pipe' });
const secondArchive = join(secondTarget, 'package', `overprint-backplane-${nextVersion}.crate`);
const secondExtract = join(output, 'second-extracted');unpack(secondArchive, secondExtract);
const installedSecond = join(secondExtract, `overprint-backplane-${nextVersion}`);
await checksum(installedSecond, secondArchive);await symlink(installedSecond, join(registry, `overprint-backplane-${nextVersion}`), 'dir');
await writeFile(join(consumer, 'Cargo.toml'), consumerManifest(nextVersion));
run(['update', ...cargoArgs, '-p', 'overprint-backplane'], consumer);
const secondResult = run(['run', ...cargoArgs, '--locked', '--', project, nextVersion], consumer).trim();
assert.equal(await readFile(join(consumer, 'src/main.rs'), 'utf8'), before.source);
assert.equal(await readFile(config, 'utf8'), before.config);
assert.equal(await readFile(join(project, 'board.kicad_pcb'), 'utf8'), before.pcb);
assert.equal(await readFile(join(project, 'board.overprint'), 'utf8'), before.artwork);
const afterLock = await readFile(join(consumer, 'Cargo.lock'), 'utf8');
assert.notEqual(afterLock, before.lock);assert.ok(afterLock.includes(`checksum = "${sha256(await readFile(secondArchive))}"`));
const result = { ok: true, from: version, to: nextVersion, consumerChanges: ['Cargo.toml', 'Cargo.lock'], unchanged: ['consumer source', 'registry fixture config', 'PCB', 'artwork sidecar'], firstResult, secondResult, archiveSha256: sha256(await readFile(archive)), note: 'Private prerelease registry stand-in; this does not publish or contact crates.io.' };
await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2) + '\n');
await copyFile(archive, join(output, `overprint-backplane-${version}.crate`));
console.log(JSON.stringify({ ...result, output }, null, 2));
