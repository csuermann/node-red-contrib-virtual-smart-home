import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { withoutDevPackages } from '../scripts/shrinkwrap'

describe('withoutDevPackages', () => {
  it('drops dev-only packages and the root devDependencies', () => {
    const result = withoutDevPackages({
      lockfileVersion: 3,
      packages: {
        '': {
          name: 'pkg',
          dependencies: { axios: '^1.0.0' },
          devDependencies: { 'node-red': '^5.0.0' },
        },
        'node_modules/axios': { version: '1.0.0' },
        'node_modules/node-red': { version: '5.0.0', dev: true },
        'node_modules/fsevents': { version: '2.0.0', devOptional: true },
      },
    })

    assert.deepEqual(Object.keys(result.packages), [
      '',
      'node_modules/axios',
      'node_modules/fsevents',
    ])
    assert.equal(result.packages[''].devDependencies, undefined)
    assert.deepEqual(result.packages[''].dependencies, { axios: '^1.0.0' })
  })

  it('rejects lockfiles without a packages section', () => {
    assert.throws(
      () => withoutDevPackages({ lockfileVersion: 1, packages: {} }),
      /unsupported lockfileVersion 1/
    )
  })

  it("keeps every runtime dependency of this project's lockfile", () => {
    const lockfile = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', 'package-lock.json'), 'utf-8')
    )
    const result = withoutDevPackages(lockfile)
    const runtimeDeps = Object.keys(lockfile.packages[''].dependencies)

    for (const dep of runtimeDeps) {
      assert.ok(
        result.packages[`node_modules/${dep}`],
        `${dep} missing from shrinkwrap`
      )
    }
    assert.equal(result.packages['node_modules/node-red'], undefined)
    assert.equal(result.packages['node_modules/typescript'], undefined)
  })
})
