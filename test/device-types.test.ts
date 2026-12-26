import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  getValidators,
  getDecorator,
  getDefaultState,
} from '../src/lib/device-types'
import type { Template } from '../src/lib/types'

describe('validators', () => {
  const light = getValidators('COLOR_CHANGING_LIGHT_BULB')

  it('accepts valid power states case-insensitively', () => {
    assert.deepEqual(light.powerState('on'), { key: 'powerState', value: 'ON' })
    assert.deepEqual(light.powerState('OFF'), {
      key: 'powerState',
      value: 'OFF',
    })
  })

  it('rejects non-string values for string validators instead of throwing', () => {
    const cases: Array<[Template, string, unknown]> = [
      ['COLOR_CHANGING_LIGHT_BULB', 'powerState', true],
      ['COLOR_CHANGING_LIGHT_BULB', 'lightMode', 1],
      ['LOCK', 'lockState', null],
      ['MOTION_SENSOR', 'detectionState', {}],
      ['ENTERTAINMENT_DEVICE', 'input', 3],
      ['GARAGE_DOOR_OPENER', 'mode', undefined],
      ['TEMPERATURE_SENSOR', 'scale', 42],
      ['THERMOSTAT', 'thermostatMode', false],
    ]
    for (const [template, key, value] of cases) {
      const validate = getValidators(template)[key]
      assert.equal(validate(value), false, `${template}.${key}(${value})`)
    }
  })

  it('validates brightness range and integer-ness', () => {
    assert.deepEqual(light.brightness(0), { key: 'brightness', value: 0 })
    assert.deepEqual(light.brightness(100), { key: 'brightness', value: 100 })
    assert.equal(light.brightness(101), false)
    assert.equal(light.brightness(-1), false)
    assert.equal(light.brightness(50.5), false)
    assert.equal(light.brightness('50'), false)
  })

  it('rejects null and non-object colors', () => {
    assert.equal(light.color(null), false)
    assert.equal(light.color('red'), false)
    assert.equal(light.color({ hue: 1 }), false)
  })

  it('accepts a valid HSB color', () => {
    assert.deepEqual(
      light.color({ hue: 120, saturation: 0.5, brightness: 1, extra: 1 }),
      {
        key: 'color',
        value: { hue: 120, saturation: 0.5, brightness: 1 },
      }
    )
  })

  it('converts valid RGB to HSB', () => {
    assert.deepEqual(light.color_rgb([255, 0, 0]), {
      key: 'color',
      value: { hue: 0, saturation: 1, brightness: 1 },
    })
  })

  it('rejects invalid RGB / CMYK values instead of storing an undefined color', () => {
    assert.equal(light.color_rgb([300, 0, 0]), false)
    assert.equal(light.color_rgb([1, 2]), false)
    assert.equal(light.color_rgb(null), false)
    assert.equal(light.color_rgb('abc'), false)
    assert.equal(light.color_cmyk([0, 0, 0, 101]), false)
    assert.equal(light.color_cmyk(null), false)
  })

  it('converts hex with and without leading #', () => {
    const expected = {
      key: 'color',
      value: { hue: 240, saturation: 1, brightness: 1 },
    }
    assert.deepEqual(light.color_hex('#0000ff'), expected)
    assert.deepEqual(light.color_hex('00f'), expected)
    assert.equal(light.color_hex('#zzzzzz'), false)
  })

  it('rejects non-numeric temperatures', () => {
    const sensor = getValidators('TEMPERATURE_SENSOR')
    assert.deepEqual(sensor.temperature(23.456), {
      key: 'temperature',
      value: 23.5,
    })
    assert.deepEqual(sensor.temperature('21.04'), {
      key: 'temperature',
      value: 21,
    })
    assert.equal(sensor.temperature('warm'), false)
    assert.equal(sensor.temperature(null), false)
    assert.equal(sensor.temperature(Infinity), false)
  })

  it('maps wrapped validators to their output key', () => {
    const thermostat = getValidators('THERMOSTAT')
    assert.deepEqual(thermostat.targetTemperature(20), {
      key: 'targetTemperature',
      value: 20,
    })
    assert.deepEqual(thermostat.targetScale('fahrenheit'), {
      key: 'targetScale',
      value: 'FAHRENHEIT',
    })
  })
})

describe('getDefaultState', () => {
  it('includes template and source', () => {
    assert.deepEqual(getDefaultState('PLUG'), {
      powerState: 'OFF',
      template: 'PLUG',
      source: 'alexa',
    })
  })

  it('returns independent copies (no shared nested objects)', () => {
    const a = getDefaultState('COLOR_CHANGING_LIGHT_BULB')
    a.color!.hue = 300
    a.powerState = 'ON'
    const b = getDefaultState('COLOR_CHANGING_LIGHT_BULB')
    assert.equal(b.color!.hue, 60)
    assert.equal(b.powerState, 'OFF')
  })
})

describe('decorators', () => {
  it('default decorator adds name/type and drops template', () => {
    const decorate = getDecorator('PLUG', false)
    const out = decorate({
      localState: { ...getDefaultState('PLUG') },
      template: 'PLUG',
      friendlyName: 'Kettle',
    })
    assert.equal(out.name, 'Kettle')
    assert.equal(out.type, 'PLUG')
    assert.equal(out.template, undefined)
  })

  it('color light decorator adds converted color formats', () => {
    const decorate = getDecorator('COLOR_CHANGING_LIGHT_BULB', false)
    const out = decorate({
      localState: {
        ...getDefaultState('COLOR_CHANGING_LIGHT_BULB'),
        color: { hue: 0, saturation: 1, brightness: 1 },
      },
      template: 'COLOR_CHANGING_LIGHT_BULB',
      friendlyName: 'Lamp',
    })
    assert.deepEqual(out.color_rgb, [255, 0, 0])
    assert.equal(out.color_hex, '#FF0000')
    assert.equal((out.color_xy as number[]).length, 2)
  })

  it('diff decorator keeps only attributes relevant to the directive', () => {
    const decorate = getDecorator('DIMMABLE_LIGHT_BULB', true)
    const out = decorate({
      localState: {
        ...getDefaultState('DIMMABLE_LIGHT_BULB'),
        directive: 'SetBrightness',
        brightness: 42,
      },
      template: 'DIMMABLE_LIGHT_BULB',
      friendlyName: 'Lamp',
    })
    assert.deepEqual(Object.keys(out).sort(), [
      'brightness',
      'directive',
      'name',
      'source',
    ])
    assert.equal(out.brightness, 42)
  })
})
