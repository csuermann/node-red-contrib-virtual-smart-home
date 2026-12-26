import { describe, it, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import {
  createFakeRED,
  closeNode,
  type FakeNodeExtras,
} from './helpers/fake-red'
import initConnection from '../src/connection'

/** a connection node instance plus the fake runtime's test hooks */
type TestNode = FakeNodeExtras & Record<string, any>

function createConnectionNode(config: Record<string, unknown> = {}): TestNode {
  const { RED, types } = createFakeRED()
  initConnection(RED)
  const ConnectionNode = types['vsh-connection']
  const node = new ConnectionNode({
    id: 'conn1',
    debug: true,
    backendUrl: 'http://backend.invalid',
    port: 8883,
    _credentials: { thingId: 'thing-1', server: 'mqtt.invalid' },
    ...config,
  })
  return node
}

describe('vsh-connection', () => {
  const openNodes: TestNode[] = []
  const make = (config: Record<string, unknown> = {}) => {
    const node = createConnectionNode(config)
    openNodes.push(node)
    return node
  }

  afterEach(async () => {
    for (const node of openNodes.splice(0)) {
      if (!node.isClosed) {
        await closeNode(node)
      }
    }
  })

  describe('logger', () => {
    it('logs falsy variables like 0 and false', () => {
      const node = make()
      node.logger('count', 0)
      node.logger('flag', false)
      assert.deepEqual(
        node.logs.map((l) => l.msg),
        ['count: 0', 'flag: false']
      )
    })

    it('serializes Error objects with their message and code', () => {
      const node = make()
      const err = Object.assign(new Error('connect refused'), {
        code: 'ECONNREFUSED',
      })
      node.logger('MQTT: error', err, 'error')
      assert.deepEqual(node.logs.at(-1), {
        level: 'error',
        msg: 'MQTT: error: Error: connect refused (code: ECONNREFUSED)',
      })
    })

    it('omits the separator when no variable is given', () => {
      const node = make()
      node.logger('hello')
      node.logger('hello', null)
      assert.deepEqual(
        node.logs.map((l) => l.msg),
        ['hello', 'hello']
      )
    })
  })

  describe('handleMqttMessage', () => {
    it('ignores directives without a header instead of throwing', async () => {
      const node = make()
      await node.handleMqttMessage('vsh/thing-1/vshd-abc/directive', {})
      await node.handleMqttMessage('vsh/thing-1/vshd-abc/directive', null)
      await node.handleMqttMessage('vsh/thing-1/vshd-abc/directive', {
        directive: {},
      })
      const warnings = node.logs.filter((l) => l.level === 'warn')
      assert.equal(warnings.length, 3)
      assert.match(warnings[0].msg, /ignoring malformed directive/)
    })

    it('catches errors thrown by handlers', async () => {
      const node = make()
      node.handleGetAccepted = () => {
        throw new Error('kaputt')
      }
      await node.handleMqttMessage('$aws/things/thing-1/shadow/get/accepted', {})
      const last = node.logs.at(-1)!
      assert.equal(last.level, 'error')
      assert.match(last.msg, /kaputt/)
    })

    it('ignores setDeviceStatus without a devices array', async () => {
      const node = make()
      await node.handleMqttMessage('vsh/service', {
        operation: 'setDeviceStatus',
        status: 'x',
        color: 'red',
      })
      assert.equal(
        node.logs.filter((l) => l.level === 'error').length,
        0
      )
    })

    it('routes valid directives to the device handler', async () => {
      const node = make()
      const calls: string[][] = []
      node.handleDirectiveFromAlexa = (id: string) =>
        calls.push(['directive', id])
      node.handleReportState = (id: string) => calls.push(['report', id])
      const directive = (name: string) => ({ directive: { header: { name } } })
      await node.handleMqttMessage(
        'vsh/thing-1/vshd-abc/directive',
        directive('TurnOn')
      )
      await node.handleMqttMessage(
        'vsh/thing-1/vshd-abc/directive',
        directive('ReportState')
      )
      assert.deepEqual(calls, [
        ['directive', 'vshd-abc'],
        ['report', 'vshd-abc'],
      ])
    })
  })

  describe('close', () => {
    it('clears the job queue interval even without credentials', async (t) => {
      const spy = t.mock.method(globalThis, 'clearInterval')
      const node = make({ _credentials: undefined })
      const handle = node.jobQueueExecutor
      await closeNode(node)
      assert.ok(
        spy.mock.calls.some((c) => c.arguments[0] === handle),
        'clearInterval was not called with the job queue executor'
      )
    })

    it('cancels pending retry/restart timers', async () => {
      const node = make()
      const fn = mock.fn()
      node.setManagedTimeout(fn, 10)
      await closeNode(node)
      await new Promise((r) => setTimeout(r, 30))
      assert.equal(fn.mock.callCount(), 0)
      assert.equal(node.pendingTimers.size, 0)
    })

    it('does not connect after the node has been closed', async () => {
      const node = make()
      const checkVersion = mock.fn(async () => ({
        isAllowedVersion: true,
        isLatestVersion: true,
      }))
      node.checkVersion = checkVersion
      await closeNode(node)
      await node.connectAndSubscribe()
      assert.equal(checkVersion.mock.callCount(), 0)
      assert.equal(node.mqttClient, undefined)
    })

    it('does not connect if closed while the version check was in flight', async () => {
      const node = make()
      let resolveCheck: (value: unknown) => void = () => {}
      node.checkVersion = () =>
        new Promise((resolve) => {
          resolveCheck = resolve
        })
      const connecting = node.connectAndSubscribe()
      await closeNode(node)
      resolveCheck({ isAllowedVersion: true, isLatestVersion: true })
      await connecting
      assert.equal(node.mqttClient, undefined)
    })
  })

  describe('connectAndSubscribeSafely', () => {
    it('turns a rejected connect into an error status instead of an unhandled rejection', async () => {
      const node = make()
      node.connectAndSubscribe = async () => {
        throw new Error('bad cert')
      }
      await node.connectAndSubscribeSafely()
      assert.equal(node.isError, true)
      assert.equal(node.errorCode, 'Connection failed')
    })

    it('surfaces invalid credentials as an error status', async () => {
      const node = make({
        _credentials: { thingId: 'thing-1', server: 'mqtt.invalid' },
      })
      node.checkVersion = async () => ({
        isAllowedVersion: true,
        isLatestVersion: true,
      })
      // privateKey/cert/caCert are missing -> decodeBase64(undefined) throws
      await node.connectAndSubscribeSafely()
      assert.equal(node.isError, true)
    })
  })

  describe('handleRestart', () => {
    it('waits for disconnect() before scheduling the reconnect', async () => {
      const node = make()
      const order: string[] = []
      node.disconnect = async () => {
        await new Promise((r) => setTimeout(r, 5))
        order.push('disconnected')
      }
      node.setManagedTimeout = () => order.push('scheduled')
      await node.handleRestart({})
      assert.deepEqual(order, ['disconnected', 'scheduled'])
    })
  })
})
