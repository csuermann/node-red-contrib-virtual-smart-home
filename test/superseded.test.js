'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const {
  getSupersedingPackage,
  getSupersedingNodeSet,
  logUpgradeHint,
} = require('../superseded')

const fakeRED = (version, warnings = []) => ({
  version: () => version,
  log: { warn: (msg) => warnings.push(msg) },
})

const pkgJson = (overrides = {}) => ({
  name: '@virtual-smart-home/node-red-virtual-smart-home',
  version: '5.0.0',
  engines: { node: '>=18.0.0' },
  'node-red': {
    version: '>=4.0.0',
    nodes: {
      'vsh-connection': 'dist/connection.js',
      'vsh-virtual-device': 'dist/virtual-device.js',
    },
  },
  ...overrides,
})

const installed =
  (overrides, dir = '/nonexistent') =>
  () => ({ dir, pkg: pkgJson(overrides) })

const notInstalled = () => {
  const err = new Error('Cannot find module')
  err.code = 'MODULE_NOT_FOUND'
  throw err
}

describe('getSupersedingPackage', () => {
  it('returns null when the new package is not installed', () => {
    assert.equal(getSupersedingPackage(fakeRED('5.0.12'), notInstalled), null)
  })

  it('returns the package when it supports this Node-RED version', () => {
    for (const nrVersion of ['4.1.20', '5.0.12', '5.0.12-git']) {
      const found = getSupersedingPackage(fakeRED(nrVersion), installed())
      assert.equal(found.pkg.version, '5.0.0', nrVersion)
    }
  })

  it('returns null when Node-RED is too old for the new package', () => {
    assert.equal(getSupersedingPackage(fakeRED('3.1.9'), installed()), null)
  })

  it('returns null when Node.js is too old for the new package', () => {
    const resolve = installed({ engines: { node: '>=999.0.0' } })
    assert.equal(getSupersedingPackage(fakeRED('5.0.12'), resolve), null)
  })
})

describe('getSupersedingNodeSet', () => {
  let dir

  before(() => {
    // a fake installation of the new package
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsh-superseded-'))
    fs.mkdirSync(path.join(dir, 'dist'))
    fs.writeFileSync(
      path.join(dir, 'dist', 'connection.js'),
      'module.exports = (RED) => "new connection"\n'
    )
  })

  after(() => fs.rmSync(dir, { recursive: true, force: true }))

  it("returns the new package's node set and warns once", () => {
    const warnings = []
    const RED = fakeRED('5.0.12', warnings)
    const nodeSet = getSupersedingNodeSet(
      RED,
      'vsh-connection',
      installed({}, dir)
    )
    assert.equal(nodeSet(RED), 'new connection')
    getSupersedingNodeSet(RED, 'vsh-connection', installed({}, dir))
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /running the nodes from @virtual-smart-home/)
  })

  it('returns null when the new package is not installed', () => {
    assert.equal(
      getSupersedingNodeSet(fakeRED('5.0.12'), 'vsh-connection', notInstalled),
      null
    )
  })

  it('returns null when the new package lacks the node set', () => {
    const resolve = installed({ 'node-red': { version: '>=4.0.0', nodes: {} } })
    assert.equal(
      getSupersedingNodeSet(fakeRED('5.0.12'), 'vsh-connection', resolve),
      null
    )
  })
})

describe('logUpgradeHint', () => {
  // runs in order: the hint is logged at most once per process

  it('stays silent on Node-RED versions the new package does not support', () => {
    const warnings = []
    assert.equal(logUpgradeHint(fakeRED('3.1.9', warnings)), false)
    assert.equal(warnings.length, 0)
  })

  it('logs the hint once on Node-RED 4 and newer', () => {
    const warnings = []
    const RED = fakeRED('5.0.12-git', warnings)
    assert.equal(logUpgradeHint(RED), true)
    assert.equal(logUpgradeHint(RED), false)
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /now published as @virtual-smart-home/)
    assert.match(warnings[0], /#-upgrading-from-node-red-contrib/)
  })
})
