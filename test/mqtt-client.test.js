'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const MqttClient = require('../MqttClient')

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
    const client = new MqttClient({})
    client.client = { endAsync: () => Promise.reject(new Error('boom')) }
    assert.equal(await client.end(), false)
  })

  it('resolves to false when never connected', async () => {
    const client = new MqttClient({})
    assert.equal(await client.end(), false)
  })
})
