import type { NodeAPI, NodeMessage, NodeStatus } from 'node-red'

export type { NodeMessage }

/**
 * The Node-RED runtime API as passed to node modules.
 *
 * `@types/node-red` declares `version()` as async, but the runtime returns
 * the version string synchronously.
 */
export type NodeRED = Omit<NodeAPI, 'version'> & { version(): string }

export type LogLevel = 'log' | 'warn' | 'error' | 'trace' | 'debug'

export type Logger = (
  logMessage: string,
  variable?: unknown,
  logLevel?: LogLevel
) => void

export type Template =
  | 'BLINDS'
  | 'COLOR_CHANGING_LIGHT_BULB'
  | 'CONTACT_SENSOR'
  | 'DIMMABLE_LIGHT_BULB'
  | 'DIMMER_SWITCH'
  | 'DOORBELL_EVENT_SOURCE'
  | 'ENTERTAINMENT_DEVICE'
  | 'FAN'
  | 'GARAGE_DOOR_OPENER'
  | 'LOCK'
  | 'MOTION_SENSOR'
  | 'PLUG'
  | 'SCENE'
  | 'SWITCH'
  | 'TEMPERATURE_SENSOR'
  | 'THERMOSTAT'
  | 'THERMOSTAT_2'

export interface HsbColor {
  hue: number
  saturation: number // 0..1
  brightness: number // 0..1
}

export type TemperatureScale = 'CELSIUS' | 'FAHRENHEIT' | 'KELVIN'

/** Union of all state attributes any device template can have. */
export interface DeviceAttributes {
  powerState?: 'ON' | 'OFF'
  brightness?: number
  color?: HsbColor
  colorTemperatureInKelvin?: number
  lightMode?: 'hsb' | 'temp'
  detectionState?: 'DETECTED' | 'NOT_DETECTED'
  lockState?: 'LOCKED' | 'UNLOCKED' | 'JAMMED'
  percentage?: number
  speed?: number
  mode?: string
  instance?: string
  input?: string
  channel?: number
  volume?: number
  muted?: boolean
  isActivated?: boolean
  temperature?: number
  scale?: TemperatureScale
  targetTemperature?: number
  targetScale?: TemperatureScale
  lowerSetpoint?: number
  upperSetpoint?: number
  lowerSetpointScale?: TemperatureScale
  upperSetpointScale?: TemperatureScale
  thermostatMode?: string
}

/** Device state as stored in the virtual device node's context. */
export interface DeviceState extends DeviceAttributes {
  template: Template
  source?: 'alexa' | 'device'
  /** name of the directive that caused the last state change */
  directive?: string
}

/** Partial state produced by a directive or by validated device input. */
export type StateUpdate = Partial<DeviceState>

export interface DirectiveRequest {
  directive: {
    header: {
      namespace: string
      name: string
      payloadVersion: string
      correlationToken?: string
      instance?: string
    }
    endpoint: { endpointId: string }
    // The payload shape depends on the directive; it is untrusted backend JSON.
    payload: any
  }
}

export interface AlexaProperty {
  namespace: string
  name: string
  value: unknown
  instance?: string
  changed?: boolean
}

export interface DeviceConfig {
  friendlyName: string
  template: Template
  retrievable: boolean
}

/**
 * Callbacks a virtual device node registers at its connection node. This is
 * the contract between the two node types.
 */
export interface DeviceCallbacks {
  setStatus(status: NodeStatus, force?: boolean): void
  setActive(isActive: boolean): void
  isActive(): boolean
  getLocalState(): DeviceState
  setLocalState(targetState: StateUpdate): DeviceState
  emitLocalState(options: {
    topic?: string | null
    rawDirective?: DirectiveRequest | null
  }): void
  getDeviceConfig(): DeviceConfig
}

/** The part of the connection node's API that virtual device nodes use. */
export interface ConnectionNodeApi {
  getLogger(): Logger
  getPlan(): string
  registerChildNode(nodeId: string, callbacks: DeviceCallbacks): void
  unregisterChildNode(nodeId: string): Promise<void>
  handleLocalDeviceStateChange(change: {
    deviceId: string
    oldState: DeviceState
    newState: DeviceState
  }): void
}
