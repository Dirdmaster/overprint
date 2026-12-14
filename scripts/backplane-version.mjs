import { readFileSync, writeFileSync } from 'node:fs'

export function cargoPackageVersion(text) {
  const packageSection = text.match(/^\[package\]\s*\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m)
  const value = packageSection?.[1].match(/^version\s*=\s*"([^"]+)"\s*$/m)?.[1]
  if (!value) throw new Error('Backplane Cargo.toml must have an explicit package version.')
  return value
}
export function updateCargoPackageVersion(text, version) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error('Invalid Backplane package version.')
  cargoPackageVersion(text)
  return text.replace(/(^\[package\]\s*\n[\s\S]*?^version\s*=\s*")[^"]+("\s*$)/m, `$1${version}$2`)
}
export function syncBackplaneCargoVersion(path, version) {
  const before = readFileSync(path, 'utf8')
  const after = updateCargoPackageVersion(before, version)
  if (before !== after) writeFileSync(path, after)
}
