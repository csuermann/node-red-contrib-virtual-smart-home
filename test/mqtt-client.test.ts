import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { MqttClient } from '../src/lib/MqttClient'

describe('MqttClient.parseMessage', () => {
  it('parses JSON buffers', () => {
    assert.deepEqual(MqttClient.parseMessage(Buffer.from('{"a":1}')), { a: 1 })
  })

  it('returns undefined instead of throwing on invalid JSON', () => {
    assert.equal(MqttClient.parseMessage(Buffer.from('not json')), undefined)
    assert.equal(MqttClient.parseMessage(Buffer.from('')), undefined)
  })
})

describe('MqttClient.end', () => {
  it('resolves to false instead of rejecting when ending fails', async () => {
    const client = new MqttClient({ host: 'localhost' })
    client.client = {
      endAsync: () => Promise.reject(new Error('boom')),
    } as unknown as MqttClient['client']
    assert.equal(await client.end(), false)
  })

  it('resolves to false when never connected', async () => {
    const client = new MqttClient({ host: 'localhost' })
    assert.equal(await client.end(), false)
  })
})
