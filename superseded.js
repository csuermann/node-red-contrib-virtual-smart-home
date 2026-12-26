'use strict'

const path = require('path')
const semver = require('semver')

const NEW_PACKAGE = '@virtual-smart-home/node-red-virtual-smart-home'

function resolveNewPackage() {
  // resolves from this package's location, i.e. finds the new package when
  // both are installed in the same Node-RED user directory
  const packageJsonPath = require.resolve(`${NEW_PACKAGE}/package.json`)
  return {
    dir: path.dirname(packageJsonPath),
    pkg: require(packageJsonPath),
  }
}

/**
 * VSH is now published as @virtual-smart-home/node-red-virtual-smart-home,
 * which provides the same node types.
 *
 * With both packages installed, Node-RED gives the node types to whichever
 * package it finds first (file system order) and never loads the other one.
 * If this package wins, it runs the new package's nodes instead of its own, so
 * users always get the new code once it is installed.
 *
 * Returns the new package if it is installed and supports this Node-RED and
 * Node.js version, otherwise null.
 */
function getSupersedingPackage(RED, resolve = resolveNewPackage) {
  let found
  try {
    found = resolve()
  } catch (e) {
    return null // not installed
  }

  const { pkg } = found

  const nodeRedRange = pkg['node-red'] && pkg['node-red'].version
  const nodeRedVersion = semver.coerce(RED.version()) // e.g. "5.0.12-git"
  if (
    nodeRedRange &&
    (!nodeRedVersion || !semver.satisfies(nodeRedVersion, nodeRedRange))
  ) {
    return null
  }

  const nodeRange = pkg.engines && pkg.engines.node
  if (nodeRange && !semver.satisfies(process.version, nodeRange)) {
    return null
  }

  return found
}

let hasWarned = false

/**
 * Returns the new package's implementation of the given node set (a function
 * taking RED), or null if this package's own implementation should be used.
 */
function getSupersedingNodeSet(RED, nodeSetName, resolve) {
  const found = getSupersedingPackage(RED, resolve)
  const file =
    found && found.pkg['node-red'] && found.pkg['node-red'].nodes
      ? found.pkg['node-red'].nodes[nodeSetName]
      : undefined

  if (!file) {
    return null
  }

  if (!hasWarned) {
    hasWarned = true
    RED.log.warn(
      `node-red-contrib-virtual-smart-home: running the nodes from ` +
        `${NEW_PACKAGE} ${found.pkg.version} instead, which replaces this ` +
        `package. Please uninstall node-red-contrib-virtual-smart-home: run ` +
        `"npm uninstall node-red-contrib-virtual-smart-home" in your Node-RED ` +
        `user directory and restart Node-RED.`
    )
  }

  return require(path.join(found.dir, file))
}

module.exports = {
  NEW_PACKAGE,
  getSupersedingPackage,
  getSupersedingNodeSet,
}
