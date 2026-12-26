import convert from 'color-convert'
import type {
  DeviceAttributes,
  DeviceState,
  HsbColor,
  Template,
} from './types'

//---VALIDATORS---

export interface ValidationResult {
  key: string
  value: unknown
}

/** Returns the normalized value and its target state key, or false if invalid. */
export type Validator = (val: unknown) => ValidationResult | false

const wrapValidator = (
  validatorFn: Validator,
  outputStateKey: keyof DeviceAttributes
): Validator => {
  return (val) => {
    const validationResult = validatorFn(val)

    if (!validationResult) {
      return false
    }

    return { key: outputStateKey, value: validationResult.value }
  }
}

/** Builds a validator for case-insensitive string enums. */
const enumValidator =
  (key: string, allowed: readonly string[]): Validator =>
  (val) => {
    if (typeof val !== 'string') {
      return false
    }
    const upper = val.toUpperCase()
    if (!allowed.includes(upper)) {
      return false
    }
    return { key, value: upper }
  }

/** Builds a validator for integers within [min, max]. */
const integerValidator =
  (key: string, min: number, max: number): Validator =>
  (val) => {
    const isValid = Number.isInteger(val) && Number(val) >= min && Number(val) <= max
    if (!isValid) {
      return false
    }
    return { key, value: val }
  }

const isIntegerTuple = (
  val: unknown,
  length: number,
  min: number,
  max: number
): val is number[] =>
  Array.isArray(val) &&
  val.length === length &&
  val.every((v) => Number.isInteger(v) && v >= min && v <= max)

const hsvToColor = ([h, s, v]: [number, number, number]): ValidationResult => ({
  key: 'color',
  value: {
    hue: h,
    saturation: s / 100,
    brightness: v / 100,
  },
})

const booleanValidator: Validator = (val) => {
  if (val !== true && val !== false) {
    return false
  }
  return { key: 'boolean', value: val }
}

const powerState = enumValidator('powerState', ['ON', 'OFF'])

const lockState = enumValidator('lockState', ['LOCKED', 'UNLOCKED', 'JAMMED'])

const brightness = integerValidator('brightness', 0, 100)

const detectionState = enumValidator('detectionState', [
  'DETECTED',
  'NOT_DETECTED',
])

const percentage = integerValidator('percentage', 0, 100)

const speed = integerValidator('speed', 1, 10)

const channel = integerValidator('channel', 1, 999)

const colorTemperatureInKelvin = integerValidator(
  'colorTemperatureInKelvin',
  1000,
  10000
)

const color: Validator = (val) => {
  if (typeof val !== 'object' || val === null) {
    return false
  }

  const { hue, saturation, brightness } = val as Partial<
    Record<keyof HsbColor, unknown>
  >

  const isValid =
    typeof hue == 'number' &&
    hue >= 0 &&
    hue <= 360 &&
    typeof saturation == 'number' &&
    saturation >= 0 &&
    saturation <= 1 &&
    typeof brightness == 'number' &&
    brightness >= 0 &&
    brightness <= 1

  if (!isValid) {
    return false
  }

  return {
    key: 'color',
    value: { hue, saturation, brightness },
  }
}

const color_rgb: Validator = (val) => {
  if (!isIntegerTuple(val, 3, 0, 255)) {
    return false
  }
  return hsvToColor(convert.rgb.hsv([val[0], val[1], val[2]]))
}

const color_cmyk: Validator = (val) => {
  if (!isIntegerTuple(val, 4, 0, 100)) {
    return false
  }
  return hsvToColor(convert.cmyk.hsv([val[0], val[1], val[2], val[3]]))
}

const color_hex: Validator = (val) => {
  const match = `${val}`.match(/^#?([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/)

  if (!match) {
    return false
  }

  return hsvToColor(convert.hex.hsv(match[1]))
}

const color_xyz: Validator = (val) => {
  if (!isIntegerTuple(val, 3, 0, 100)) {
    return false
  }
  return hsvToColor(convert.xyz.hsv([val[0], val[1], val[2]]))
}

const color_lab: Validator = (val) => {
  if (!isIntegerTuple(val, 3, -100, 100)) {
    return false
  }
  return hsvToColor(convert.lab.hsv([val[0], val[1], val[2]]))
}

const input = enumValidator('input', [
  'AUX 1',
  'AUX 2',
  'AUX 3',
  'BLURAY',
  'CABLE',
  'CD',
  'COAX 1',
  'COAX 2',
  'COMPOSITE 1',
  'DVD',
  'GAME',
  'HD RADIO',
  'HDMI 1',
  'HDMI 2',
  'HDMI 3',
  'HDMI ARC',
  'INPUT 1',
  'INPUT 2',
  'INPUT 3',
  'IPOD',
  'LINE 1',
  'LINE 2',
  'LINE 3',
  'MEDIA PLAYER',
  'OPTICAL 1',
  'OPTICAL 2',
  'PHONO',
  'PLAYSTATION',
  'PLAYSTATION 3',
  'PLAYSTATION 4',
  'SATELLITE',
  'SMARTCAST',
  'TUNER',
  'TV',
  'USB DAC',
  'VIDEO 1',
  'VIDEO 2',
  'VIDEO 3',
  'XBOX',
])

const lightMode: Validator = (val) => {
  if (typeof val !== 'string') {
    return false
  }
  const lower = val.toLowerCase()
  if (lower !== 'hsb' && lower !== 'temp') {
    return false
  }
  return { key: 'lightMode', value: lower }
}

const position: Validator = (val) => {
  if (typeof val !== 'string') {
    return false
  }

  const acceptableValues: Record<string, string> = {
    'POSITION.UP': 'Position.Up',
    'POSITION.DOWN': 'Position.Down',
  }

  const value = acceptableValues[val.toUpperCase()]
  if (!value) {
    return false
  }
  return { key: 'position', value }
}

const temperatureValue: Validator = (val) => {
  const floatValue = Number.parseFloat(val as string)
  if (!Number.isFinite(floatValue)) {
    return false
  }
  return { key: 'temperature', value: Math.round(floatValue * 10) / 10 } //23.456789 --> 23.5
}

const temperatureScale = enumValidator('scale', [
  'CELSIUS',
  'FAHRENHEIT',
  'KELVIN',
])

const thermostatMode = enumValidator('thermostatMode', [
  'AUTO',
  'HEAT',
  'COOL',
  'ECO',
  'OFF',
])

//---DECORATORS---

/** State as emitted in msg.payload of a virtual device node. */
export type DecoratedState = Record<string, unknown>

export interface DecoratorParams {
  localState: DeviceState
  template: Template
  friendlyName: string
  isPassthrough?: boolean
}

export type Decorator = (params: DecoratorParams) => DecoratedState

const diffDecoratorFactory = (anotherDecorator: Decorator): Decorator => {
  const directiveToAttributesMap: Record<string, string[]> = {
    TurnOn: ['powerState'],
    TurnOff: ['powerState'],
    AdjustBrightness: ['brightness'],
    SetBrightness: ['brightness'],
    SetColor: [
      'color',
      'lightMode',
      'color_rgb',
      'color_hex',
      'color_cmyk',
      'color_lab',
      'color_xyz',
    ],
    SetColorTemperature: ['colorTemperatureInKelvin', 'lightMode'],
    IncreaseColorTemperature: ['colorTemperatureInKelvin', 'lightMode'],
    DecreaseColorTemperature: ['colorTemperatureInKelvin', 'lightMode'],
    SetPercentage: ['percentage'],
    Lock: ['lockState'],
    Unlock: ['lockState'],
    SetMode: ['mode', 'instance'],
    AdjustRangeValue: ['speed'],
    SetRangeValue: ['speed'],
    Activate: ['isActivated'],
    Deactivate: ['isActivated'],
    SetTargetTemperature: ['targetTemperature', 'targetScale'],
    AdjustTargetTemperature: ['targetTemperature', 'targetScale'],
  }

  return (decoratorParams) => {
    const decoratedState = anotherDecorator(decoratorParams)
    const directive =
      decoratorParams.localState.directive || 'OverrideLocalState'

    if (!directiveToAttributesMap[directive]) {
      return decoratedState
    }

    const attribsToKeep = [
      'directive',
      'name',
      'source',
      ...directiveToAttributesMap[directive],
    ]

    return attribsToKeep.reduce<DecoratedState>((acc, attrib) => {
      acc[attrib] = decoratedState[attrib]
      return acc
    }, {})
  }
}

const defaultDecorator: Decorator = ({
  localState,
  template,
  friendlyName,
  isPassthrough = false,
}) => {
  const decorated: DecoratedState = {
    ...localState,
    name: friendlyName,
    type: template,
  }

  delete decorated.template

  if (isPassthrough) {
    delete decorated.directive
  }

  return decorated
}

/** Converts RGB (0..255) to CIE xy as used by e.g. Philips Hue. */
function rgbToXy(red: number, green: number, blue: number): [number, number] {
  //apply a gamma correction to the RGB values, which makes the color more vivid and more the like the color displayed on the screen of your device
  const gamma = (c: number) =>
    c > 0.04045 ? Math.pow((c + 0.055) / (1.0 + 0.055), 2.4) : c / 12.92

  red = gamma(red)
  green = gamma(green)
  blue = gamma(blue)

  //RGB values to XYZ using the Wide RGB D65 conversion formula
  const X = red * 0.664511 + green * 0.154324 + blue * 0.162028
  const Y = red * 0.283881 + green * 0.668433 + blue * 0.047685
  const Z = red * 0.000088 + green * 0.07231 + blue * 0.986039

  //Calculate the xy values from the XYZ values
  let x = X / (X + Y + Z)
  let y = Y / (X + Y + Z)

  x = isNaN(x) ? 0 : x
  y = isNaN(y) ? 0 : y

  return [x, y]
}

const colorChangingLightDecorator: Decorator = (params) => {
  const decorated = defaultDecorator(params)
  const color = params.localState.color as HsbColor

  const hsv: [number, number, number] = [
    color.hue,
    color.saturation * 100,
    color.brightness * 100,
  ]

  const rgb = convert.hsv.rgb(hsv)

  decorated.color_rgb = rgb
  decorated.color_hex = '#' + convert.hsv.hex(hsv)
  decorated.color_cmyk = convert.hsv.cmyk(hsv)
  decorated.color_lab = convert.hsv.lab(hsv)
  decorated.color_xyz = convert.hsv.xyz(hsv)
  decorated.color_xy = rgbToXy(rgb[0], rgb[1], rgb[2])

  return decorated
}

//---TYPES---

interface DeviceType {
  defaultState: DeviceAttributes
  validators: Record<string, Validator>
  decorator: Decorator
}

const types: Record<Template, DeviceType> = {
  BLINDS: {
    defaultState: {
      percentage: 100,
    },
    validators: {
      percentage,
    },
    decorator: defaultDecorator,
  },
  COLOR_CHANGING_LIGHT_BULB: {
    defaultState: {
      powerState: 'OFF',
      brightness: 100,
      colorTemperatureInKelvin: 2200,
      lightMode: 'temp',
      color: { hue: 60, saturation: 1, brightness: 1 },
    },
    validators: {
      powerState,
      brightness,
      colorTemperatureInKelvin,
      color_hex: wrapValidator(color_hex, 'color'),
      color_rgb: wrapValidator(color_rgb, 'color'),
      color_cmyk: wrapValidator(color_cmyk, 'color'),
      color_lab: wrapValidator(color_lab, 'color'),
      color_xyz: wrapValidator(color_xyz, 'color'),
      color,
      lightMode,
    },
    decorator: colorChangingLightDecorator,
  },
  CONTACT_SENSOR: {
    defaultState: {
      detectionState: 'NOT_DETECTED',
    },
    validators: {
      detectionState,
    },
    decorator: defaultDecorator,
  },
  DIMMABLE_LIGHT_BULB: {
    defaultState: {
      powerState: 'OFF',
      brightness: 100,
    },
    validators: {
      powerState,
      brightness,
    },
    decorator: defaultDecorator,
  },
  DIMMER_SWITCH: {
    defaultState: {
      powerState: 'OFF',
      brightness: 100,
    },
    validators: {
      powerState,
      brightness,
    },
    decorator: defaultDecorator,
  },
  DOORBELL_EVENT_SOURCE: {
    defaultState: {
      detectionState: 'NOT_DETECTED',
    },
    validators: {
      detectionState,
    },
    decorator: defaultDecorator,
  },
  ENTERTAINMENT_DEVICE: {
    defaultState: {
      powerState: 'OFF',
      input: 'TV',
      channel: 1,
      volume: 50,
      muted: false,
    },
    validators: {
      powerState,
      input,
      channel,
      volume: wrapValidator(percentage, 'volume'),
      muted: wrapValidator(booleanValidator, 'muted'),
    },
    decorator: defaultDecorator,
  },
  FAN: {
    defaultState: {
      powerState: 'OFF',
      speed: 1,
    },
    validators: {
      powerState,
      speed,
    },
    decorator: defaultDecorator,
  },
  GARAGE_DOOR_OPENER: {
    defaultState: {
      mode: 'Position.Up',
      instance: 'GarageDoor.Position',
    },
    validators: {
      mode: wrapValidator(position, 'mode'),
    },
    decorator: defaultDecorator,
  },
  LOCK: {
    defaultState: {
      lockState: 'UNLOCKED',
    },
    validators: {
      lockState,
    },
    decorator: defaultDecorator,
  },
  MOTION_SENSOR: {
    defaultState: {
      detectionState: 'NOT_DETECTED',
    },
    validators: {
      detectionState,
    },
    decorator: defaultDecorator,
  },
  PLUG: {
    defaultState: {
      powerState: 'OFF',
    },
    validators: {
      powerState,
    },
    decorator: defaultDecorator,
  },
  SCENE: {
    defaultState: {
      isActivated: false,
    },
    validators: {},
    decorator: defaultDecorator,
  },
  SWITCH: {
    defaultState: {
      powerState: 'OFF',
    },
    validators: {
      powerState,
    },
    decorator: defaultDecorator,
  },
  TEMPERATURE_SENSOR: {
    defaultState: {
      temperature: 0,
      scale: 'CELSIUS',
    },
    validators: {
      temperature: temperatureValue,
      scale: temperatureScale,
    },
    decorator: defaultDecorator,
  },
  THERMOSTAT: {
    defaultState: {
      temperature: 0,
      scale: 'CELSIUS',
      targetTemperature: 0,
      targetScale: 'CELSIUS',
      thermostatMode: 'OFF',
      powerState: 'OFF',
    },
    validators: {
      temperature: temperatureValue,
      scale: temperatureScale,
      thermostatMode,
      targetTemperature: wrapValidator(temperatureValue, 'targetTemperature'),
      targetScale: wrapValidator(temperatureScale, 'targetScale'),
      powerState,
    },
    decorator: defaultDecorator,
  },
  THERMOSTAT_2: {
    defaultState: {
      temperature: 0,
      scale: 'CELSIUS',
      lowerSetpoint: 0,
      upperSetpoint: 0,
      lowerSetpointScale: 'CELSIUS',
      upperSetpointScale: 'CELSIUS',
      thermostatMode: 'OFF',
      powerState: 'OFF',
    },
    validators: {
      temperature: temperatureValue,
      scale: temperatureScale,
      thermostatMode,
      lowerSetpoint: wrapValidator(temperatureValue, 'lowerSetpoint'),
      upperSetpoint: wrapValidator(temperatureValue, 'upperSetpoint'),
      lowerSetpointScale: wrapValidator(temperatureScale, 'lowerSetpointScale'),
      upperSetpointScale: wrapValidator(temperatureScale, 'upperSetpointScale'),
      powerState,
    },
    decorator: defaultDecorator,
  },
}

//---HELPERS---

export function getValidators(template: Template): Record<string, Validator> {
  return types[template].validators
}

export function getDecorator(
  template: Template,
  isDiffEnabled: boolean
): Decorator {
  const decorator = types[template].decorator

  if (isDiffEnabled) {
    return diffDecoratorFactory(decorator)
  } else {
    return decorator
  }
}

export function getDefaultState(template: Template): DeviceState {
  return {
    ...JSON.parse(JSON.stringify(types[template].defaultState)),
    template,
    source: 'alexa',
  }
}
