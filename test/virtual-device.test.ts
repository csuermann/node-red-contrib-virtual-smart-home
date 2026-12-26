import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createFakeRED, type FakeNodeExtras } from './helpers/fake-red'
import initVirtualDevice from '../src/virtual-device'
import type {
  ConnectionNodeApi,
  DeviceCallbacks,
  NodeMessage,
} from '../src/lib/types'

type StateChange = Parameters<
  ConnectionNodeApi['handleLocalDeviceStateChange']
>[0]

function setup(deviceConfig: Record<string, unknown> = {}) {
  const stateChanges: StateChange[] = []
  let callbacks: DeviceCallbacks | undefined
  const connection: Partial<ConnectionNodeApi> = {
    getLogger: () => () => {},
    registerChildNode: (_id, cbs) => {
      callbacks = cbs
      cbs.setActive(true)
    },
    unregisterChildNode: async () => {},
    handleLocalDeviceStateChange: (change) => {
      stateChanges.push(change)
    },
  }
  const { RED, types } = createFakeRED({ nodes: { conn1: connection } })
  initVirtualDevice(RED)
  const VirtualDevice = types['vsh-virtual-device']
  const node: FakeNodeExtras = new VirtualDevice({
    id: 'abc123',
    name: 'Lamp',
    template: 'DIMMABLE_LIGHT_BULB',
    connection: 'conn1',
    topic: 'lamp',
    ...deviceConfig,
  })

  const send = (msg: NodeMessage) =>
    new Promise<void>((resolve, reject) => {
      try {
        node.emit('input', msg, () => {}, resolve)
      } catch (e) {
        reject(e)
      }
    })

  return { node, send, stateChanges, callbacks: () => callbacks! }
}

describe('vsh-virtual-device input', () => {
  it('ignores non-object payloads instead of throwing', async () => {
    const { send, stateChanges } = setup()
    await send({ payload: 'on' })
    await send({ payload: null })
    await send({ payload: 42 })
    await send({ payload: [1, 2] })
    assert.equal(stateChanges.length, 0)
  })

  it('ignores wrongly typed values instead of throwing', async () => {
    const { send, callbacks } = setup()
    await send({ payload: { powerState: true, brightness: '50' } })
    const state = callbacks().getLocalState()
    assert.equal(state.powerState, 'OFF')
    assert.equal(state.brightness, 100)
  })

  it('applies valid values and reports the change', async () => {
    const { send, stateChanges, callbacks } = setup()
    await send({ payload: { powerState: 'on', brightness: 40 } })
    assert.equal(stateChanges.length, 1)
    const state = callbacks().getLocalState()
    assert.equal(state.powerState, 'ON')
    assert.equal(state.brightness, 40)
    assert.equal(state.source, 'device')
  })

  it('applies the name filter', async () => {
    const { send, stateChanges } = setup({ filter: true })
    await send({ payload: { name: 'Other', powerState: 'ON' } })
    assert.equal(stateChanges.length, 0)
    await send({ payload: { name: 'Lamp', powerState: 'ON' } })
    assert.equal(stateChanges.length, 1)
  })

  it('applies the topic filter', async () => {
    const { send, stateChanges } = setup({ filterTopic: true })
    await send({ topic: 'other', payload: { powerState: 'ON' } })
    assert.equal(stateChanges.length, 0)
    await send({ topic: 'lamp', payload: { powerState: 'ON' } })
    assert.equal(stateChanges.length, 1)
  })

  it('passes the new state through when enabled', async () => {
    const { node, send } = setup({ passthrough: true })
    await send({ topic: 't', payload: { brightness: 10 } })
    assert.equal(node.sent.length, 1)
    const sent = node.sent[0] as { topic: string; payload: { brightness: number } }
    assert.equal(sent.topic, 't')
    assert.equal(sent.payload.brightness, 10)
  })

  it('does not share default state between devices', async () => {
    const a = setup({ id: 'dev-a', template: 'COLOR_CHANGING_LIGHT_BULB' })
    const b = setup({ id: 'dev-b', template: 'COLOR_CHANGING_LIGHT_BULB' })
    a.callbacks().getLocalState().color!.hue = 300
    assert.equal(b.callbacks().getLocalState().color!.hue, 60)
  })
})
