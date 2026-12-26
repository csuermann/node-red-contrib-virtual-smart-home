import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildNewStateForDirectiveRequest,
  buildPropertiesFromState,
  annotateChanges,
} from '../src/lib/directives'
import { getDefaultState } from '../src/lib/device-types'
import type { DeviceState, DirectiveRequest } from '../src/lib/types'

function request(
  name: string,
  payload: object = {},
  header: object = {}
): DirectiveRequest {
  return {
    directive: {
      header: { name, namespace: 'x', payloadVersion: '3', ...header },
      endpoint: { endpointId: 'vshd-test' },
      payload,
    },
  }
}

const apply = (
  name: string,
  payload: object,
  state: DeviceState,
  header?: object
) =>
  buildNewStateForDirectiveRequest(request(name, payload, header), state)

describe('buildNewStateForDirectiveRequest', () => {
  it('tags the new state with directive name and source', () => {
    const s = apply('TurnOff', {}, getDefaultState('PLUG'))
    assert.deepEqual(s, {
      powerState: 'OFF',
      directive: 'TurnOff',
      source: 'alexa',
    })
  })

  it('throws for unsupported directives', () => {
    assert.throws(
      () => apply('SelfDestruct', {}, getDefaultState('PLUG')),
      /unsupported directive SelfDestruct/
    )
  })

  it('TurnOn restores brightness to 100 for dimmed-to-zero lights', () => {
    const state = { ...getDefaultState('DIMMABLE_LIGHT_BULB'), brightness: 0 }
    assert.equal(apply('TurnOn', {}, state).brightness, 100)
    state.brightness = 30
    assert.equal(apply('TurnOn', {}, state).brightness, 30)
  })

  it('TurnOn does not add brightness to plugs', () => {
    const s = apply('TurnOn', {}, getDefaultState('PLUG'))
    assert.equal('brightness' in s, false)
  })

  it('SetBrightness 0 turns the light off', () => {
    const state = getDefaultState('DIMMABLE_LIGHT_BULB')
    assert.equal(apply('SetBrightness', { brightness: 0 }, state).powerState, 'OFF')
    assert.equal(apply('SetBrightness', { brightness: 1 }, state).powerState, 'ON')
  })

  it('AdjustBrightness clamps to 0..100', () => {
    const state = { ...getDefaultState('DIMMABLE_LIGHT_BULB'), brightness: 90 }
    assert.equal(
      apply('AdjustBrightness', { brightnessDelta: 25 }, state).brightness,
      100
    )
    const down = apply('AdjustBrightness', { brightnessDelta: -200 }, state)
    assert.equal(down.brightness, 0)
    assert.equal(down.powerState, 'OFF')
  })

  it('AdjustVolume clamps to 0..100', () => {
    const state = { ...getDefaultState('ENTERTAINMENT_DEVICE'), volume: 95 }
    assert.equal(apply('AdjustVolume', { volume: 10 }, state).volume, 100)
    assert.equal(apply('AdjustVolume', { volume: -200 }, state).volume, 0)
  })

  it('SkipChannels wraps around', () => {
    const state = { ...getDefaultState('ENTERTAINMENT_DEVICE'), channel: 1 }
    assert.equal(apply('SkipChannels', { channelCount: -1 }, state).channel, 999)
    state.channel = 5
    assert.equal(apply('SkipChannels', { channelCount: 2 }, state).channel, 7)
  })

  it('Increase/DecreaseColorTemperature steps through supported values', () => {
    const state = {
      ...getDefaultState('COLOR_CHANGING_LIGHT_BULB'),
      colorTemperatureInKelvin: 2700,
    }
    assert.equal(
      apply('IncreaseColorTemperature', {}, state).colorTemperatureInKelvin,
      4000
    )
    assert.equal(
      apply('DecreaseColorTemperature', {}, state).colorTemperatureInKelvin,
      2200
    )
    state.colorTemperatureInKelvin = 7000
    assert.equal(
      apply('DecreaseColorTemperature', {}, state).colorTemperatureInKelvin,
      5500
    )
    assert.equal(
      apply('IncreaseColorTemperature', {}, state).colorTemperatureInKelvin,
      10000
    )
    state.colorTemperatureInKelvin = 2200
    assert.equal(
      apply('DecreaseColorTemperature', {}, state).colorTemperatureInKelvin,
      1000
    )
  })

  it('SetPercentage on blinds also sets the position mode', () => {
    const state = getDefaultState('BLINDS')
    assert.equal(apply('SetPercentage', { percentage: 100 }, state).mode, 'Position.Up')
    assert.equal(apply('SetPercentage', { percentage: 40 }, state).mode, 'Position.Down')
  })

  it('AdjustRangeValue clamps fan speed and blind percentage', () => {
    const fan = { ...getDefaultState('FAN'), speed: 9 }
    assert.deepEqual(
      apply('AdjustRangeValue', { rangeValueDelta: 5 }, fan),
      { speed: 10, powerState: 'ON', directive: 'AdjustRangeValue', source: 'alexa' }
    )
    const blinds = { ...getDefaultState('BLINDS'), percentage: 10 }
    assert.equal(
      apply('AdjustRangeValue', { rangeValueDelta: -50 }, blinds).percentage,
      0
    )
  })

  it('AdjustRangeValue on an unsupported template returns no state changes', () => {
    assert.deepEqual(
      apply('AdjustRangeValue', { rangeValueDelta: 1 }, getDefaultState('PLUG')),
      { directive: 'AdjustRangeValue', source: 'alexa' }
    )
  })

  it('SetThermostatMode derives powerState', () => {
    const state = getDefaultState('THERMOSTAT')
    const mode = (value: string) =>
      apply('SetThermostatMode', { thermostatMode: { value } }, state).powerState
    assert.equal(mode('HEAT'), 'ON')
    assert.equal(mode('OFF'), 'OFF')
    assert.equal(mode('AUTO'), undefined)
  })
})

describe('buildPropertiesFromState', () => {
  it('builds Alexa properties for a thermostat', () => {
    const props = buildPropertiesFromState(getDefaultState('THERMOSTAT'))
    const names = props.map((p) => `${p.namespace}.${p.name}`).sort()
    assert.deepEqual(names, [
      'Alexa.PowerController.powerState',
      'Alexa.TemperatureSensor.temperature',
      'Alexa.ThermostatController.targetSetpoint',
      'Alexa.ThermostatController.thermostatMode',
    ])
  })

  it('reports color only in hsb mode and color temperature only in temp mode', () => {
    const state = getDefaultState('COLOR_CHANGING_LIGHT_BULB')
    const names = (s: DeviceState) =>
      buildPropertiesFromState(s).map((p) => p.name)
    assert.ok(names(state).includes('colorTemperatureInKelvin'))
    assert.ok(!names(state).includes('color'))
    const hsb: DeviceState = { ...state, lightMode: 'hsb' }
    assert.ok(names(hsb).includes('color'))
    assert.ok(!names(hsb).includes('colorTemperatureInKelvin'))
  })

  it('reports channel as a string', () => {
    const props = buildPropertiesFromState(getDefaultState('ENTERTAINMENT_DEVICE'))
    const channel = props.find((p) => p.name === 'channel')
    assert.deepEqual(channel?.value, { number: '1' })
  })
})

describe('annotateChanges', () => {
  it('marks only actually changed properties', () => {
    const oldState = getDefaultState('DIMMABLE_LIGHT_BULB')
    const newState = { ...oldState, brightness: 50 }
    const props = annotateChanges(
      buildPropertiesFromState(newState),
      buildPropertiesFromState(oldState)
    )
    const changed = Object.fromEntries(props.map((p) => [p.name, p.changed]))
    assert.deepEqual(changed, { brightness: true, powerState: false })
  })

  it('distinguishes properties that share a namespace (thermostat)', () => {
    const oldState = getDefaultState('THERMOSTAT')
    const newState = { ...oldState, temperature: 21 }
    const props = annotateChanges(
      buildPropertiesFromState(newState),
      buildPropertiesFromState(oldState)
    )
    const changed = Object.fromEntries(props.map((p) => [p.name, p.changed]))
    assert.deepEqual(changed, {
      thermostatMode: false,
      powerState: false,
      targetSetpoint: false,
      temperature: true,
    })
  })

  it('distinguishes properties that share a namespace (speaker)', () => {
    const oldState = getDefaultState('ENTERTAINMENT_DEVICE')
    const newState = { ...oldState, volume: 70 }
    const props = annotateChanges(
      buildPropertiesFromState(newState),
      buildPropertiesFromState(oldState)
    )
    const changed = Object.fromEntries(props.map((p) => [p.name, p.changed]))
    assert.equal(changed.muted, false)
    assert.equal(changed.volume, true)
  })

  it('marks properties without a previous counterpart as changed', () => {
    const props = annotateChanges(
      buildPropertiesFromState({ powerState: 'ON' }),
      []
    )
    assert.equal(props[0].changed, true)
  })
})
