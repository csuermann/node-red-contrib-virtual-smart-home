import { EventEmitter } from 'node:events'
import type { NodeRED } from '../../src/lib/types'

export interface LogEntry {
  level: string
  msg: string
}

/** What the fake runtime attaches to every node, for assertions in tests. */
export interface FakeNodeExtras {
  id: string
  logs: LogEntry[]
  statuses: unknown[]
  sent: unknown[]
  on(event: string, listener: (...args: any[]) => void): unknown
  emit(event: string, ...args: any[]): boolean
}

/**
 * Minimal stand-in for the Node-RED runtime API used by this package.
 * Only implements what connection.ts and virtual-device.ts touch.
 */
export function createFakeRED({ nodes = {} as Record<string, unknown> } = {}) {
  const types: Record<string, new (config: any) => any> = {}

  const RED = {
    httpAdmin: { get: () => {} },
    auth: { needsPermission: () => () => {} },
    version: () => '4.0.0',
    nodes: {
      createNode(node: any, config: any) {
        const emitter = new EventEmitter()
        node.id = config.id
        node.on = emitter.on.bind(emitter)
        node.emit = emitter.emit.bind(emitter)
        node.logs = [] as LogEntry[]
        for (const level of ['log', 'warn', 'error', 'debug', 'trace']) {
          node[level] = (msg: string) => node.logs.push({ level, msg })
        }
        node.statuses = []
        node.status = (s: unknown) => node.statuses.push(s)
        node.sent = []
        node.send = (msg: unknown) => node.sent.push(msg)
        const ctx: Record<string, unknown> = {}
        node.context = () => ({
          get: (k: string) => ctx[k],
          set: (k: string, v: unknown) => {
            ctx[k] = v
          },
        })
        if (config._credentials) {
          node.credentials = config._credentials
        }
      },
      registerType(name: string, ctor: new (config: any) => any) {
        types[name] = ctor
      },
      getNode: (id: string) => nodes[id],
    },
  } as unknown as NodeRED

  return { RED, types, nodes }
}

/** Emits 'close' on a node and resolves once the node calls done(). */
export function closeNode(node: { emit: FakeNodeExtras['emit'] }): Promise<void> {
  return new Promise((resolve) => node.emit('close', false, resolve))
}
