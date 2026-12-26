import deepEql from 'deep-eql'
import type {
  AlexaProperty,
  DeviceState,
  DirectiveRequest,
  StateUpdate,
} from './types'

type DirectiveHandler = (
  request: DirectiveRequest,
  currentState: DeviceState
) => StateUpdate

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max)

// warm white -> cool white
const SUPPORTED_COLOR_TEMPERATURES = [
  2200, // warm, warm white
  2700, // incandescent, soft white
  4000, // white
  5500, // daylight, daylight white
  7000, // cool, cool white
]

const keepState: DirectiveHandler = (_request, currentState) => currentState

const directives: Record<string, DirectiveHandler> = {
  TurnOn: (_request, currentState) => {
    const newState: StateUpdate = { powerState: 'ON' }

    if (
      currentState.template === 'COLOR_CHANGING_LIGHT_BULB' ||
      currentState.template === 'DIMMABLE_LIGHT_BULB' ||
      currentState.template === 'DIMMER_SWITCH'
    ) {
      newState.brightness =
        currentState.brightness === 0 ? 100 : currentState.brightness
    }

    return newState
  },
  TurnOff: () => ({ powerState: 'OFF' }),
  SetBrightness: (request) => ({
    brightness: request.directive.payload.brightness,
    powerState: request.directive.payload.brightness > 0 ? 'ON' : 'OFF',
  }),
  ChangeChannel: (request) => ({
    channel: request.directive.payload.channel.number
      ? parseInt(request.directive.payload.channel.number)
      : 1,
  }),
  Play: keepState,
  Pause: keepState,
  Stop: keepState,
  StartOver: keepState,
  Previous: keepState,
  Next: keepState,
  Rewind: keepState,
  FastForward: keepState,
  SkipChannels: (request, currentState) => {
    const newChannel =
      (currentState.channel ?? 1) + request.directive.payload.channelCount
    return {
      channel: newChannel <= 1 ? 999 : newChannel % 999,
    }
  },
  SetPercentage: (request, currentState) => {
    const newState: StateUpdate = {
      percentage: request.directive.payload.percentage,
    }

    if (currentState.template === 'BLINDS') {
      newState.instance = 'Blinds.Position'
      newState.mode =
        request.directive.payload.percentage == 100
          ? 'Position.Up'
          : 'Position.Down'
    }
    return newState
  },
  SetVolume: (request) => ({
    volume: request.directive.payload.volume,
  }),
  AdjustVolume: (request, currentState) => ({
    volume: clamp(
      (currentState.volume ?? 0) + request.directive.payload.volume,
      0,
      100
    ),
  }),
  SetMute: (request) => ({
    muted: request.directive.payload.mute,
  }),
  AdjustBrightness: (request, currentState) => {
    const newBrightness = clamp(
      (currentState.brightness ?? 0) +
        request.directive.payload.brightnessDelta,
      0,
      100
    )
    return {
      brightness: newBrightness,
      powerState: newBrightness > 0 ? 'ON' : 'OFF',
    }
  },
  SetColor: (request) => ({
    color: request.directive.payload.color,
    lightMode: 'hsb',
    powerState: 'ON',
  }),
  SetColorTemperature: (request) => ({
    colorTemperatureInKelvin:
      request.directive.payload.colorTemperatureInKelvin,
    lightMode: 'temp',
    powerState: 'ON',
  }),
  IncreaseColorTemperature: (_request, currentState) => {
    const currentTemp = currentState.colorTemperatureInKelvin ?? 0
    const newTemp =
      SUPPORTED_COLOR_TEMPERATURES.find((t) => t > currentTemp) || 10000
    return {
      colorTemperatureInKelvin: newTemp,
      lightMode: 'temp',
    }
  },
  DecreaseColorTemperature: (_request, currentState) => {
    const currentTemp = currentState.colorTemperatureInKelvin ?? 0
    const newTemp =
      [...SUPPORTED_COLOR_TEMPERATURES]
        .reverse()
        .find((t) => t < currentTemp) || 1000
    return {
      colorTemperatureInKelvin: newTemp,
      lightMode: 'temp',
    }
  },
  Lock: () => ({
    lockState: 'LOCKED',
  }),
  Unlock: () => ({
    lockState: 'UNLOCKED',
  }),
  SetMode: (request, currentState) => {
    const newState: StateUpdate = {
      mode: request.directive.payload.mode,
      instance: request.directive.header.instance,
    }
    if (currentState.template === 'BLINDS') {
      newState.percentage =
        request.directive.payload.mode === 'Position.Up' ? 100 : 0
    }
    return newState
  },
  Activate: () => ({
    isActivated: true,
  }),
  Deactivate: () => ({
    isActivated: false,
  }),
  AdjustTargetTemperature: (request, currentState) => ({
    targetTemperature:
      (currentState.targetTemperature ?? 0) +
      request.directive.payload.targetSetpointDelta.value,
  }),
  SelectInput: (request) => ({
    input: request.directive.payload.input,
  }),
  SetTargetTemperature: (request, currentState) => {
    const payload = request.directive.payload
    const newState: StateUpdate = {
      powerState: 'ON',
    }

    if (currentState.template === 'THERMOSTAT') {
      newState.targetTemperature = payload.targetSetpoint.value
      newState.targetScale = payload.targetSetpoint.scale
    } else if (currentState.template === 'THERMOSTAT_2') {
      newState.lowerSetpoint = payload.lowerSetpoint.value
      newState.lowerSetpointScale = payload.lowerSetpoint.scale
      newState.upperSetpoint = payload.upperSetpoint.value
      newState.upperSetpointScale = payload.upperSetpoint.scale
    }

    return newState
  },
  SetThermostatMode: (request) => {
    const mode = request.directive.payload.thermostatMode.value
    const newState: StateUpdate = {
      thermostatMode: mode,
    }
    if (mode === 'COOL' || mode === 'HEAT' || mode === 'ECO') {
      newState.powerState = 'ON'
    } else if (mode === 'OFF') {
      newState.powerState = 'OFF'
    }
    return newState
  },
  AdjustRangeValue: (request, currentState) => {
    const delta = request.directive.payload.rangeValueDelta

    if (currentState.template === 'FAN') {
      const newSpeed = clamp((currentState.speed ?? 0) + delta, 0, 10)
      return {
        speed: newSpeed,
        powerState: newSpeed > 0 ? 'ON' : 'OFF',
      }
    } else if (currentState.template === 'BLINDS') {
      return {
        percentage: clamp((currentState.percentage ?? 0) + delta, 0, 100),
      }
    } else {
      return {}
    }
  },
  SetRangeValue: (request, currentState) => {
    const rangeValue = request.directive.payload.rangeValue

    if (currentState.template === 'FAN') {
      return {
        speed: rangeValue,
        powerState: rangeValue > 0 ? 'ON' : 'OFF',
      }
    } else if (currentState.template === 'BLINDS') {
      return {
        percentage: rangeValue,
        mode: rangeValue == 100 ? 'Position.Up' : 'Position.Down',
      }
    } else {
      return {}
    }
  },
}

function makeProperty(
  namespace: string,
  name: string,
  value: unknown,
  instance: string | null = null
): AlexaProperty {
  const property: AlexaProperty = {
    namespace,
    name,
    value,
  }

  if (instance) {
    property.instance = instance
  }

  return property
}

export function annotateChanges(
  newProperties: AlexaProperty[],
  oldProperties: AlexaProperty[]
): AlexaProperty[] {
  return newProperties.map((newProp) => {
    const foundOldProp = oldProperties.find(
      (oldProp) =>
        oldProp.namespace === newProp.namespace &&
        oldProp.name === newProp.name &&
        oldProp.instance === newProp.instance
    )

    newProp.changed =
      !foundOldProp || !deepEql(foundOldProp.value, newProp.value)

    return newProp
  })
}

export function buildNewStateForDirectiveRequest(
  request: DirectiveRequest,
  currentState: DeviceState
): StateUpdate {
  const directiveName = request.directive.header.name

  if (!Object.prototype.hasOwnProperty.call(directives, directiveName)) {
    throw new Error(`unsupported directive ${directiveName}`)
  }

  const newState = directives[directiveName](request, currentState)

  newState.directive = directiveName
  newState.source = 'alexa'

  return newState
}

const has = (state: object, key: string) =>
  Object.prototype.hasOwnProperty.call(state, key)

export function buildPropertiesFromState(state: StateUpdate): AlexaProperty[] {
  const properties: AlexaProperty[] = []

  if (has(state, 'brightness')) {
    properties.push(
      makeProperty('Alexa.BrightnessController', 'brightness', state.brightness)
    )
  }

  if (has(state, 'detectionState')) {
    const namespaceMap: Record<string, string> = {
      CONTACT_SENSOR: 'Alexa.ContactSensor',
      MOTION_SENSOR: 'Alexa.MotionSensor',
      DOORBELL_EVENT_SOURCE: 'Alexa.DoorbellEventSource',
    }

    properties.push(
      makeProperty(
        namespaceMap[state.template as string],
        'detectionState',
        state.detectionState
      )
    )
  }

  if (has(state, 'channel')) {
    properties.push(
      makeProperty('Alexa.ChannelController', 'channel', {
        number: `${state.channel}`, //must be string
      })
    )
  }

  if (state.color && state.lightMode == 'hsb') {
    properties.push(
      makeProperty('Alexa.ColorController', 'color', {
        hue: state.color.hue,
        saturation: state.color.saturation,
        brightness: state.color.brightness,
      })
    )
  }

  if (has(state, 'colorTemperatureInKelvin') && state.lightMode == 'temp') {
    properties.push(
      makeProperty(
        'Alexa.ColorTemperatureController',
        'colorTemperatureInKelvin',
        state.colorTemperatureInKelvin
      )
    )
  }

  if (has(state, 'input')) {
    properties.push(makeProperty('Alexa.InputController', 'input', state.input))
  }

  if (has(state, 'lockState')) {
    properties.push(
      makeProperty('Alexa.LockController', 'lockState', state.lockState)
    )
  }

  if (has(state, 'mode')) {
    properties.push(
      makeProperty('Alexa.ModeController', 'mode', state.mode, state.instance)
    )
  }

  if (has(state, 'thermostatMode')) {
    properties.push(
      makeProperty(
        'Alexa.ThermostatController',
        'thermostatMode',
        state.thermostatMode
      )
    )
  }

  if (has(state, 'muted')) {
    properties.push(
      makeProperty('Alexa.Speaker', 'muted', {
        muted: state.muted,
      })
    )
  }

  if (has(state, 'percentage')) {
    properties.push(
      makeProperty(
        'Alexa.RangeController',
        'rangeValue',
        state.percentage,
        'Blind.Lift'
      )
    )

    if (state.template === 'BLINDS') {
      properties.push(
        makeProperty(
          'Alexa.ModeController',
          'mode',
          state.percentage == 100 ? 'Position.Up' : 'Position.Down',
          'Blinds.Position'
        )
      )
    }
  }

  if (has(state, 'powerState')) {
    properties.push(
      makeProperty('Alexa.PowerController', 'powerState', state.powerState)
    )
  }

  if (has(state, 'speed')) {
    properties.push(
      makeProperty(
        'Alexa.RangeController',
        'rangeValue',
        state.speed,
        'Fan.Speed'
      )
    )
  }

  if (has(state, 'targetTemperature')) {
    properties.push(
      makeProperty('Alexa.ThermostatController', 'targetSetpoint', {
        value: state.targetTemperature,
        scale: state.targetScale,
      })
    )
  }

  if (has(state, 'lowerSetpoint')) {
    properties.push(
      makeProperty('Alexa.ThermostatController', 'lowerSetpoint', {
        value: state.lowerSetpoint,
        scale: state.lowerSetpointScale,
      })
    )
  }

  if (has(state, 'upperSetpoint')) {
    properties.push(
      makeProperty('Alexa.ThermostatController', 'upperSetpoint', {
        value: state.upperSetpoint,
        scale: state.upperSetpointScale,
      })
    )
  }

  if (has(state, 'temperature')) {
    properties.push(
      makeProperty('Alexa.TemperatureSensor', 'temperature', {
        value: state.temperature,
        scale: state.scale,
      })
    )
  }

  if (has(state, 'volume')) {
    properties.push(
      makeProperty('Alexa.Speaker', 'volume', {
        volume: state.volume,
      })
    )
  }

  return properties
}
