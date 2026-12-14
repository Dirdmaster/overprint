import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cargoPackageVersion, updateCargoPackageVersion } from './backplane-version.mjs'

test('Backplane versioning changes the Cargo package without rewriting dependency versions', () => {
  const before = '[package]\nname = "overprint-backplane"\nversion = "0.1.0"\n\n[dependencies]\nserde = { version = "1" }\n'
  const after = updateCargoPackageVersion(before, '0.2.0')
  assert.equal(cargoPackageVersion(after), '0.2.0')
  assert.equal(after.replace('0.2.0', '0.1.0'), before)
  assert.equal(updateCargoPackageVersion(after, '0.2.0'), after)
})

test('Backplane versioning rejects absent package metadata and invalid version strings', () => {
  assert.throws(() => cargoPackageVersion('[dependencies]\nserde = "1"\n'), /explicit package version/)
  for (const version of ['1.2', '$(touch file)', '1.2.3\n[dependencies]']) assert.throws(() => updateCargoPackageVersion('[package]\nversion = "0.1.0"\n', version), /Invalid/)
})
