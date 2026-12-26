'use strict'

const EventEmitter = require('node:events')

/**
 * Minimal stand-in for the Node-RED runtime API used by this package.
 * Only implements what connection.js and virtual-device.js touch.
 */
function createFakeRED({ nodes = {} } = {}) {
  const types = {}

  const RED = {
    httpAdmin: { get: () => {} },
    auth: { needsPermission: () => (_req, _res, next) => next && next() },
    version: () => '4.0.0',
    log: { warn: () => {}, info: () => {} },
    nodes: {
      createNode(node, config) {
        const emitter = new EventEmitter()
        node.id = config.id
        node.on = emitter.on.bind(emitter)
        node.emit = emitter.emit.bind(emitter)
        node.logs = []
        for (const level of ['log', 'warn', 'error', 'debug', 'trace']) {
          node[level] = (msg) => node.logs.push({ level, msg })
        }
        node.statuses = []
        node.status = (s) => node.statuses.push(s)
        node.sent = []
        node.send = (msg) => node.sent.push(msg)
        const ctx = {}
        node.context = () => ({
          get: (k) => ctx[k],
          set: (k, v) => {
            ctx[k] = v
          },
        })
        if (config._credentials) {
          node.credentials = config._credentials
        }
      },
      registerType(name, ctor) {
        types[name] = ctor
      },
      getNode: (id) => nodes[id],
    },
  }

  return { RED, types, nodes }
}

/** Emits 'close' on a node and resolves once the node calls done(). */
function closeNode(node) {
  return new Promise((resolve) => node.emit('close', false, resolve))
}

module.exports = { createFakeRED, closeNode }
