import axios from 'axios'
import debounce from 'debounce'
import semver from 'semver'
import type { Node, NodeDef, NodeStatus, NodeStatusFill } from 'node-red'
import { throttle } from './lib/throttle'
import { MqttClient, type MqttClientOptions } from './lib/MqttClient'
import {
  MsgRateLimiter,
  type MsgRateLimiterConfig,
} from './lib/MsgRateLimiter'
import { VSH_VERSION } from './lib/version'
import {
  buildNewStateForDirectiveRequest,
  buildPropertiesFromState,
  annotateChanges,
} from './lib/directives'
import type {
  AlexaProperty,
  ConnectionNodeApi,
  DeviceCallbacks,
  DeviceConfig,
  DeviceState,
  DirectiveRequest,
  Logger,
  NodeRED,
  Template,
} from './lib/types'

interface ConnectionNodeDef extends NodeDef {
  debug: boolean
  backendUrl: string
  port: number
}

interface ConnectionCredentials {
  vshJwt?: string
  refreshToken?: string
  accessToken?: string
  email?: string
  cert?: string
  thingId?: string
  caCert?: string
  server?: string
  privateKey?: string
}

interface VersionCheckResponse {
  isAllowedVersion: boolean
  isLatestVersion: boolean
  updateHint?: string
  allowedDeviceCount?: number
}

/** Messages the backend sends on the `.../service` topics. */
interface ServiceMessage {
  operation: string
  semverExpr?: string
  reason?: string
  msgRateLimiter?: MsgRateLimiterConfig
  userIdToken?: string
  allowedDeviceCount?: number
  plan?: string
  status?: string
  color?: string
  devices?: string[]
}

interface ShadowGetAcceptedMessage {
  state?: {
    reported?: {
      devices?: Record<string, DeviceConfig>
    }
  }
}

type CauseType = 'PHYSICAL_INTERACTION' | 'VOICE_INTERACTION' | 'STATE_REPORT'

const DEVICE_LIMIT_STATUS: NodeStatus = {
  shape: 'dot',
  fill: 'grey',
  text: 'Device limit reached! Upgrade your VSH subscription to get more devices!',
}

function decodeBase64(str: string | undefined): string {
  if (str === undefined) {
    throw new Error('missing credential')
  }
  return Buffer.from(str, 'base64').toString('utf-8')
}

function timeout(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function stringifyForLog(variable: unknown): string {
  if (variable instanceof Error) {
    const code = (variable as Error & { code?: unknown }).code
    const codeText = code ? ` (code: ${code})` : ''
    return `${variable.name}: ${variable.message}${codeText}`
  }
  try {
    return JSON.stringify(variable)
  } catch (e) {
    return String(variable)
  }
}

function buildLogger(node: Node, isEnabled: boolean): Logger {
  if (!isEnabled) {
    return () => {}
  }
  return (logMessage, variable = undefined, logLevel = 'log') => {
    if (variable !== undefined && variable !== null) {
      logMessage = logMessage + ': ' + stringifyForLog(variable)
    }
    node[logLevel](logMessage)
  }
}

// set when Node-RED loads this module
let RED: NodeRED

// Members inherited from Node-RED's Node (on, warn, credentials, ...)
interface ConnectionNode extends Node<ConnectionCredentials> {}

class ConnectionNode implements ConnectionNodeApi {
  config: ConnectionNodeDef
  plan = 'unknown'
  logger: Logger
  rater: MsgRateLimiter
  mqttClient: MqttClient | null | undefined = undefined
  childNodes: Record<string, DeviceCallbacks> = {}
  isDisconnecting = false
  isSubscribed = false
  isInitializing = false
  isError = false
  errorCode = ''
  isKilled = false
  killedStatusText = 'KILLED'
  allowedDeviceCount = 200
  userIdToken = ''
  stats = {
    lastStartup: new Date().getTime(),
    connectionCount: 0,
    inboundMsgCount: 0,
    outboundMsgCount: 0,
  }
  /** jobs return false while they can't run yet and are retried every second */
  jobQueue: Array<() => boolean | void> = []
  jobQueueExecutor: NodeJS.Timeout
  isClosed = false
  pendingTimers = new Set<NodeJS.Timeout>()

  constructor(config: ConnectionNodeDef) {
    this.config = config

    RED.nodes.createNode(this, config)

    this.logger = buildLogger(this, this.config.debug)

    this.rater = new MsgRateLimiter(this.logger)

    this.jobQueueExecutor = setInterval(() => {
      this.jobQueue = this.jobQueue.filter((job) => job() == false)
    }, 1000)

    this.on('close', async (_removed: boolean, done: () => void) => {
      this.isClosed = true
      clearInterval(this.jobQueueExecutor)
      this.jobQueue = []
      this.clearPendingTimers()
      this.requestConfigDebounced.clear()
      this.markShadowAsConnectedDebounced.clear()

      await this.rater.destroy()

      if (!this.credentials?.thingId) {
        this.logger(
          'no thingId present while closing vsh-connection',
          null,
          'warn'
        )
        return done()
      }

      try {
        await this.disconnect()
      } catch (e) {
        this.logger('disconnect() failed', e, 'error')
      }

      done()
    })
  }

  /**
   * setTimeout() that is automatically cancelled when this node is closed,
   * so that a redeployed (old) connection node can't reconnect.
   */
  setManagedTimeout(fn: () => void, ms: number): NodeJS.Timeout {
    const handle = setTimeout(() => {
      this.pendingTimers.delete(handle)
      if (!this.isClosed) {
        fn()
      }
    }, ms)
    this.pendingTimers.add(handle)
    return handle
  }

  clearPendingTimers(): void {
    for (const handle of this.pendingTimers) {
      clearTimeout(handle)
    }
    this.pendingTimers.clear()
  }

  connectAndSubscribeSafely(): Promise<void> {
    return this.connectAndSubscribe().catch((e) => {
      this.logger('connectAndSubscribe() failed', e, 'error')
      this.errorCode = 'Connection failed'
      this.isError = true
      this.refreshChildrenNodeStatus()
    })
  }

  isConnected(): boolean {
    return !!this.mqttClient && this.mqttClient.isConnected()
  }

  isReconnecting(): boolean {
    return !!this.mqttClient && this.mqttClient.isReconnecting()
  }

  setPlan(newPlan: string): void {
    this.plan = newPlan
  }

  getPlan(): string {
    return this.plan
  }

  execOrQueueJob(job: () => boolean | void): void {
    if (job() == false) {
      this.jobQueue.push(job)
    }
  }

  refreshChildrenNodeStatus(statusText: string | null = null): void {
    let fill: NodeStatusFill, text: string

    if (this.isError) {
      fill = 'red'
      text = `ERROR: ${this.errorCode}. ${
        this.isReconnecting() ? 'Periodically retrying...' : ''
      }`
    } else if (this.isKilled) {
      fill = 'red'
      text = this.killedStatusText
    } else if (this.isInitializing) {
      fill = 'yellow'
      text = 'Initializing...'
    } else if (statusText === 'Reconnecting...') {
      fill = 'yellow'
      text = statusText
    } else if (this.isConnected()) {
      fill = 'green'
      text = 'Online'
    } else if (this.isReconnecting()) {
      fill = 'red'
      text = 'Disconnected. Periodically retrying...'
    } else {
      fill = 'red'
      text = 'Offline'
    }

    this.setStatusForAllThrottled({ shape: 'dot', fill, text })
  }

  setStatusForAllThrottled = throttle((status: NodeStatus) => {
    this.execCallbackForAll('setStatus', status)
  }, 1000)

  getLogger(): Logger {
    return this.logger
  }

  registerChildNode(nodeId: string, callbacks: DeviceCallbacks): void {
    if (Object.keys(this.childNodes).length >= this.allowedDeviceCount) {
      callbacks.setActive(false)
      callbacks.setStatus(DEVICE_LIMIT_STATUS, true /* force */)
    } else {
      callbacks.setActive(true)
    }

    this.childNodes[nodeId] = callbacks

    if (Object.keys(this.childNodes).length == 1) {
      //first child node is registering!
      this.connectAndSubscribeSafely()
    }

    this.execOrQueueJob(this.requestConfigJob)
  }

  async unregisterChildNode(nodeId: string): Promise<void> {
    delete this.childNodes[nodeId]

    if (Object.keys(this.childNodes).length == 0) {
      //last child node is unregistering!
      await this.disconnect()
    }
  }

  getLocalDevices(): Record<string, DeviceConfig> {
    const localDevices: Record<string, DeviceConfig> = {}

    for (const nodeId in this.childNodes) {
      localDevices[nodeId] = this.childNodes[nodeId].getDeviceConfig()
    }

    return localDevices
  }

  execCallbackForAll<K extends keyof DeviceCallbacks>(
    eventName: K,
    ...args: Parameters<DeviceCallbacks[K]>
  ): Record<string, ReturnType<DeviceCallbacks[K]>> {
    const result: Record<string, ReturnType<DeviceCallbacks[K]>> = {}
    for (const nodeId in this.childNodes) {
      const callback = this.childNodes[nodeId][eventName] as (
        ...args: Parameters<DeviceCallbacks[K]>
      ) => ReturnType<DeviceCallbacks[K]>
      if (callback) {
        result[nodeId] = callback(...args)
      }
    }
    return result
  }

  execCallbackForOne<K extends keyof DeviceCallbacks>(
    nodeId: string,
    eventName: K,
    ...args: Parameters<DeviceCallbacks[K]>
  ): ReturnType<DeviceCallbacks[K]> | undefined {
    if (!this.childNodes[nodeId]) {
      this.logger(
        `execCallbackForOne() failed because node ${nodeId} has not been registered at this connection node!`,
        null,
        'warn'
      )
      return
    }

    const callback = this.childNodes[nodeId][eventName] as (
      ...args: Parameters<DeviceCallbacks[K]>
    ) => ReturnType<DeviceCallbacks[K]>

    if (callback) {
      return callback(...args)
    }
  }

  requestConfig(): void {
    this.isInitializing = true
    this.refreshChildrenNodeStatus()
    this.publish(`vsh/${this.credentials.thingId}/requestConfig`, {
      vshVersion: VSH_VERSION,
    })
  }

  requestConfigDebounced = debounce(() => this.requestConfig(), 1000)

  /** requests the config as soon as the MQTT subscriptions are in place */
  requestConfigJob = (): boolean | void => {
    if (!this.isSubscribed) {
      return false
    }
    this.requestConfigDebounced()
  }

  markShadowAsConnected(): boolean | void {
    if (!this.isConnected()) {
      this.logger(
        `skipping markShadowAsConnected() because isConnected() is false`
      )
      return false
    }

    this.publish(`$aws/things/${this.credentials.thingId}/shadow/update`, {
      state: {
        reported: {
          connected: true,
          vsh_version: VSH_VERSION,
          nr_version: RED.version(),
        },
      },
    })
  }

  // trailing edge only, to mitigate a race condition with the LWT setting the
  // device shadow to disconnected
  markShadowAsConnectedDebounced = debounce(
    () => this.markShadowAsConnected(),
    5000,
    false
  )

  async markShadowAsDisconnected(): Promise<unknown> {
    return await this.publish(
      `$aws/things/${this.credentials.thingId}/shadow/update`,
      {
        state: { reported: { connected: false } },
      }
    )
  }

  async publish(topic: string, message: unknown): Promise<unknown> {
    if (!this.mqttClient) {
      return
    }

    this.stats.outboundMsgCount++

    this.logger(`MQTT: publish to topic ${topic}`, message)

    try {
      return await this.mqttClient.publish(topic, message)
    } catch (err) {
      this.warn(`MQTT: publish to ${topic} failed: ${(err as Error).message}`)
    }
  }

  triggerChangeReport({
    template,
    endpointId,
    properties,
    causeType,
    correlationToken = '',
  }: {
    template: Template
    endpointId: string
    properties: AlexaProperty[]
    causeType: CauseType
    correlationToken?: string
  }): void {
    const changes = properties.filter((prop) => prop.changed).length

    if (changes == 0 && causeType == 'PHYSICAL_INTERACTION') {
      this.logger(`skipping ChangeReport - no properties changed`)
      return
    }

    const publishCb = (doneCb: () => void) => {
      if (!this.isDisconnecting) {
        this.publish(`vsh/${this.credentials.thingId}/changeReport`, {
          template,
          endpointId,
          properties,
          correlationToken,
          causeType,
          vshVersion: VSH_VERSION,
          userIdToken: this.userIdToken,
        })
      }
      doneCb()
    }

    this.rater.execute({ causeType, template, endpointId }, publishCb)
  }

  bulkDiscover(
    devices: Record<string, DeviceConfig | null>,
    mode: 'discover' | 'undiscover' = 'discover'
  ): void {
    const payload: { devices: Array<DeviceConfig & { deviceId: string }> } = {
      devices: [],
    }

    for (const deviceId in devices) {
      const device = devices[deviceId]
      if (device !== null) {
        payload.devices.push({
          deviceId,
          friendlyName: device.friendlyName,
          template: device.template,
          retrievable: device.retrievable,
        })
      }
    }

    if (payload.devices.length > 0) {
      this.publish(`vsh/${this.credentials.thingId}/bulk${mode}`, payload)
    }
  }

  handleGetAccepted(message: ShadowGetAcceptedMessage): void {
    const localDevices = this.getLocalDevices()
    const shadowDevices = message?.state?.reported?.devices || {}

    const toBeDiscoveredDevices: Record<string, DeviceConfig | null> = {}

    for (const deviceId in localDevices) {
      const local = localDevices[deviceId]
      const shadow = shadowDevices[deviceId]
      if (
        !Object.prototype.hasOwnProperty.call(shadowDevices, deviceId) ||
        shadow.template !== local.template ||
        shadow.friendlyName !== local.friendlyName ||
        shadow.retrievable !== local.retrievable
      ) {
        toBeDiscoveredDevices[deviceId] = local
      }
    }

    const toBeUndiscoveredDevices: Record<string, DeviceConfig> = {}

    for (const deviceId in shadowDevices) {
      if (!Object.prototype.hasOwnProperty.call(localDevices, deviceId)) {
        toBeUndiscoveredDevices[deviceId] = shadowDevices[deviceId]
        toBeDiscoveredDevices[deviceId] = null
      }
    }

    if (Object.keys(toBeDiscoveredDevices).length > 0) {
      this.publish(`$aws/things/${this.credentials.thingId}/shadow/update`, {
        state: { reported: { devices: toBeDiscoveredDevices } },
      })

      this.bulkDiscover(toBeDiscoveredDevices)
    }

    this.bulkDiscover(toBeUndiscoveredDevices, 'undiscover')
  }

  handleLocalDeviceStateChange({
    deviceId,
    oldState,
    newState,
  }: {
    deviceId: string
    oldState: DeviceState
    newState: DeviceState
  }): void {
    const oldProperties = buildPropertiesFromState(oldState)
    let newProperties = buildPropertiesFromState(newState)

    // annotate whether properties changed or not
    newProperties = annotateChanges(newProperties, oldProperties)

    // tell Alexa about new device properties
    this.triggerChangeReport({
      template: newState.template,
      endpointId: deviceId,
      properties: newProperties,
      causeType: 'PHYSICAL_INTERACTION',
    })
  }

  handleReportState(deviceId: string, directiveRequest: DirectiveRequest): void {
    // EXAMPLE directiveRequest:
    // {
    //   directive: {
    //     header: {
    //       namespace: 'Alexa',
    //       name: 'ReportState',
    //       payloadVersion: '3',
    //       correlationToken: 'AAAAAAAAAQAwOfXmbhm...',
    //     },
    //     endpoint: {
    //       endpointId: 'vshd-xxxxxxxxxxxxx',
    //     },
    //     payload: {},
    //   },
    // }
    const isActive = this.execCallbackForOne(deviceId, 'isActive')

    if (!isActive) {
      this.logger(
        `ignoring handleReportState for non-active device ID ${deviceId}`,
        null,
        'warn'
      )
      return
    }

    const currentState = this.execCallbackForOne(deviceId, 'getLocalState')

    if (!currentState) {
      this.logger(
        `no local state found for device ID ${deviceId}`,
        null,
        'warn'
      )
      return
    }

    const currentProperties = buildPropertiesFromState(currentState).map(
      (prop) => {
        prop.changed = false
        return prop
      }
    )

    this.triggerChangeReport({
      template: currentState.template,
      endpointId: deviceId,
      properties: currentProperties,
      causeType: 'STATE_REPORT',
      correlationToken: directiveRequest.directive.header.correlationToken,
    })
  }

  handleDirectiveFromAlexa(
    deviceId: string,
    directiveRequest: DirectiveRequest
  ): void {
    // EXAMPLE directiveRequest:
    // {
    //   directive: {
    //     header: {
    //       namespace: 'Alexa.PowerController',
    //       name: 'TurnOn',
    //       payloadVersion: '3',
    //       correlationToken: 'AAAAAAAAAQAwOfXmbhm...',
    //     },
    //     endpoint: {
    //       endpointId: 'vshd-xxxxxxxxxxxxx',
    //     },
    //     payload: {},
    //   },
    // }
    const isActive = this.execCallbackForOne(deviceId, 'isActive')

    if (!isActive) {
      return
    }

    // get current device state
    const oldState = this.execCallbackForOne(deviceId, 'getLocalState')

    if (!oldState) {
      this.logger(
        `no local state found for device ID ${deviceId}`,
        null,
        'warn'
      )
      return
    }

    // memorize old properties so that we can find out what changed
    const oldProperties = buildPropertiesFromState(oldState)

    // apply directive to local device state
    try {
      const newState = buildNewStateForDirectiveRequest(
        directiveRequest,
        oldState
      )

      // update local device state
      const newConfirmedState = this.execCallbackForOne(
        deviceId,
        'setLocalState',
        newState
      ) as DeviceState

      // emit msg obj
      this.execCallbackForOne(deviceId, 'emitLocalState', {
        rawDirective: directiveRequest,
      })

      let newProperties = buildPropertiesFromState(newConfirmedState)

      // annotate whether properties changed or not
      newProperties = annotateChanges(newProperties, oldProperties)

      // tell Alexa about new device properties
      this.triggerChangeReport({
        template: oldState.template,
        endpointId: deviceId,
        properties: newProperties,
        causeType: 'VOICE_INTERACTION',
        correlationToken: directiveRequest.directive.header.correlationToken,
      })
    } catch (e) {
      this.logger((e as Error).message, null, 'error')
      return
    }
  }

  handlePing({ semverExpr }: ServiceMessage): void {
    if (!semverExpr || !semver.satisfies(VSH_VERSION, semverExpr)) {
      return
    }

    this.publish(`vsh/${this.credentials.thingId}/pong`, {
      thingId: this.credentials.thingId,
      email: this.credentials.email,
      vsh_version: VSH_VERSION,
      nr_version: RED.version(),
      secondsSinceStartup: Math.floor(
        (new Date().getTime() - this.stats.lastStartup) / 1000
      ),
      ...this.stats,
      deviceCount: Object.keys(this.childNodes).length,
      devices: this.execCallbackForAll('getDeviceConfig'),
    })
  }

  handleOverrideConfig(message: ServiceMessage): void {
    this.publish(`$aws/things/${this.credentials.thingId}/shadow/get`, {})

    if (message.msgRateLimiter) {
      this.rater.overrideConfig(message.msgRateLimiter)
    }

    if (message.userIdToken) {
      this.userIdToken = message.userIdToken
    }

    // a missing allowedDeviceCount means "no limit"
    this.allowedDeviceCount = message.allowedDeviceCount ?? Infinity
    this.disableUnallowedDevices(this.allowedDeviceCount)

    this.setPlan(message.plan ?? 'unknown')

    this.isInitializing = false
    this.refreshChildrenNodeStatus()
  }

  async handleRestart({ semverExpr }: ServiceMessage): Promise<void> {
    if (semverExpr && !semver.satisfies(VSH_VERSION, semverExpr)) {
      return
    }

    this.logger('RECEIVED REQUEST TO RESTART VSH...')

    await this.disconnect()

    this.execCallbackForAll('setActive', true)

    this.setManagedTimeout(() => {
      this.connectAndSubscribeSafely()
      this.execOrQueueJob(this.requestConfigJob)
    }, 5000)
  }

  async handleKill({ reason, semverExpr }: ServiceMessage): Promise<void> {
    if (semverExpr && !semver.satisfies(VSH_VERSION, semverExpr)) {
      return
    }

    this.logger('CONNECTION KILLED! Reason:', reason || 'undefined', 'warn')
    this.isKilled = true
    this.killedStatusText = reason ? reason : 'KILLED'
    this.isInitializing = false
    await this.disconnect()
  }

  handleSetDeviceStatus({ status, color, devices }: ServiceMessage): void {
    if (!Array.isArray(devices)) {
      return
    }
    devices.forEach((deviceId) => {
      this.execCallbackForOne(deviceId, 'setStatus', {
        shape: 'dot',
        fill: color as NodeStatusFill,
        text: status,
      })
    })
  }

  async handleService(message: ServiceMessage): Promise<void> {
    switch (message.operation) {
      case 'ping':
        this.handlePing(message)
        break
      case 'overrideConfig':
        this.handleOverrideConfig(message)
        break
      case 'restart':
        await this.handleRestart(message)
        break
      case 'kill':
        await this.handleKill(message)
        break
      case 'setDeviceStatus':
        this.handleSetDeviceStatus(message)
        break
      default:
        this.logger(
          `received service request (${message.operation}) that is not supported by this VSH version. Updating to the latest version might fix this!`,
          null,
          'warn'
        )
    }
  }

  async checkVersion(): Promise<VersionCheckResponse> {
    try {
      const response = await axios.get<VersionCheckResponse>(
        `${
          this.config.backendUrl
        }/check_version?version=${VSH_VERSION}&nr_version=${RED.version()}&thingId=${
          this.credentials.thingId
        }`
      )

      // EXAMPLE response.data:
      // {
      //   "isAllowedVersion": false,
      //   "isLatestVersion": false,
      //   "updateHint": "Please update to the latest version of VSH!",
      //   "allowedDeviceCount": 5,
      // }
      return response.data
    } catch (error) {
      this.logger('checkVersion() failed', error, 'error')
      const response = axios.isAxiosError(error) ? error.response : undefined
      throw new Error(
        `HTTP Error Response: ${response?.status || 'n/a'} ${
          response?.statusText || 'n/a'
        }`
      )
    }
  }

  disableUnallowedDevices(allowedDeviceCount: number): void {
    let i = 0

    for (const nodeId in this.childNodes) {
      i++
      if (i > allowedDeviceCount) {
        this.execCallbackForOne(nodeId, 'setActive', false)
        this.execCallbackForOne(
          nodeId,
          'setStatus',
          DEVICE_LIMIT_STATUS,
          true // force
        )
      }
    }
  }

  async connectAndSubscribe(): Promise<void> {
    if (this.isClosed || !this.credentials?.server) {
      return
    }

    try {
      const { isAllowedVersion, isLatestVersion, updateHint } =
        await this.checkVersion()

      if (!isLatestVersion) {
        this.logger(
          `A newer version of VSH is available! Please update to ensure compatibility`,
          null,
          'warn'
        )
      }

      if (!isAllowedVersion) {
        this.logger(
          `connection to backend refused: ${updateHint}`,
          null,
          'error'
        )
        this.errorCode = updateHint ?? ''
        this.isError = true
        this.refreshChildrenNodeStatus()
        return
      }
    } catch (e) {
      this.errorCode = 'Connection failed'
      this.isError = true
      this.refreshChildrenNodeStatus()

      //retry again in 30s:
      this.setManagedTimeout(() => this.connectAndSubscribeSafely(), 30_000)

      return this.logger(
        `version check failed! ${(e as Error).message}`,
        null,
        'error'
      )
    }

    if (this.isClosed) {
      // node was closed while the version check was in flight
      return
    }

    this.isDisconnecting = false

    const thingId = this.credentials.thingId

    const options: MqttClientOptions = {
      host: this.credentials.server,
      port: this.config.port,
      key: decodeBase64(this.credentials.privateKey),
      cert: decodeBase64(this.credentials.cert),
      ca: decodeBase64(this.credentials.caCert),
      clientId: thingId,
      log: (message: string) => {
        this.logger('mqtt.js: ' + message, null, 'debug')
      },
      will: {
        topic: `vsh/${thingId}/update`,
        payload: JSON.stringify({
          state: { reported: { connected: false } },
        }),
        qos: 1,
      },
    }

    const mqttClient = new MqttClient(options)
    this.mqttClient = mqttClient

    // register event listeners:

    mqttClient.on('connect', (_conAck) => {
      this.stats.connectionCount++
      this.logger(
        `MQTT: connected to ${options.host}:${options.port}, connection #${this.stats.connectionCount}`
      )
      this.isError = false
      this.refreshChildrenNodeStatus()

      const topicsToSubscribe = [
        `$aws/things/${thingId}/shadow/get/accepted`,
        `vsh/${thingId}/+/directive`,
        `vsh/service`,
        `vsh/version/${VSH_VERSION}/+`,
        `vsh/${thingId}/service`,
      ]

      this.logger('MQTT: subscribe to topics', topicsToSubscribe)

      mqttClient.subscribe(topicsToSubscribe).catch((error) => {
        this.logger('MQTT: subscription failed', error, 'error')
      })

      this.markShadowAsConnectedDebounced()
    })

    mqttClient.on('offline', () => {
      this.logger('MQTT: connection offline')
      this.refreshChildrenNodeStatus()
    })

    mqttClient.on('close', () => {
      this.logger('MQTT: connection closed')
      this.isSubscribed = false
      this.refreshChildrenNodeStatus()
    })

    mqttClient.on('error', (error) => {
      this.logger('MQTT: error', error)
      this.isError = true
      this.errorCode = String(error.code)
      this.refreshChildrenNodeStatus()
    })

    mqttClient.on('message', (topic, message) => {
      this.handleMqttMessage(topic, message)
    })

    mqttClient.on('invalidMessage', (topic, rawMessage) => {
      this.logger(
        `MQTT: ignoring non-JSON message on topic ${topic}`,
        rawMessage,
        'warn'
      )
    })

    mqttClient.on('subscribed', () => {
      this.isSubscribed = true
    })

    this.logger(
      `MQTT: attempting connection: ${options.host}:${options.port} (clientId: ${options.clientId})`
    )

    mqttClient.connect()
  }

  async handleMqttMessage(topic: string, message: any): Promise<void> {
    this.logger(`MQTT: message received on topic ${topic}`, message)
    this.stats.inboundMsgCount++

    try {
      switch (topic) {
        case `$aws/things/${this.credentials.thingId}/shadow/get/accepted`:
          this.handleGetAccepted(message)
          break
        case `vsh/service`:
        case `vsh/version/${VSH_VERSION}/service`:
        case `vsh/${this.credentials.thingId}/service`:
          await this.handleService(message)
          break
        default: {
          const match = topic.match(/vshd-[^/]+/)
          if (!match) {
            this.logger(
              'received thing-related message that is not supported yet!',
              { topic, message },
              'warn'
            )
            break
          }

          const deviceId = match[0]

          if (!topic.includes('/directive')) {
            this.logger(
              'received device-related message that is not supported yet!',
              { topic, message },
              'warn'
            )
            break
          }

          const directiveName = message?.directive?.header?.name

          if (!directiveName) {
            this.logger(
              'ignoring malformed directive',
              { topic, message },
              'warn'
            )
            break
          }

          if (directiveName == 'ReportState') {
            this.handleReportState(deviceId, message)
          } else {
            this.handleDirectiveFromAlexa(deviceId, message)
          }
        }
      }
    } catch (e) {
      this.logger(`failed to handle message on topic ${topic}`, e, 'error')
    }
  }

  async disconnect(): Promise<void> {
    if (this.isDisconnecting) {
      this.logger('ignoring disconnect() as already disconnecting')
      return
    }

    this.logger('MQTT: disconnecting')

    this.isDisconnecting = true

    if (this.isConnected()) {
      // publish() will block forever when not connected. Use of Promise.race() as an additional precaution
      await Promise.race([this.markShadowAsDisconnected(), timeout(1000)])
    }

    if (this.mqttClient) {
      await this.mqttClient.end()
      this.mqttClient = null
    }

    this.isSubscribed = false
    this.isInitializing = false
    this.isError = false
  }
}

const init = (red: NodeRED): void => {
  RED = red

  RED.httpAdmin.get(
    `/vsh-connection/:nodeId`,
    RED.auth.needsPermission('vsh-virtual-device.read'),
    (req, res) => {
      const connectionNode = RED.nodes.getNode(String(req.params.nodeId)) as
        | ConnectionNode
        | undefined
      res.json({ plan: connectionNode?.getPlan() ?? 'unknown' })
    }
  )

  RED.nodes.registerType(
    'vsh-connection',
    // Node-RED instantiates node classes with `new` and wires up the Node prototype
    ConnectionNode as any,
    {
      credentials: {
        vshJwt: { type: 'text' },
        refreshToken: { type: 'text' },
        accessToken: { type: 'text' },
        email: { type: 'text' },
        cert: { type: 'text' },
        thingId: { type: 'text' },
        caCert: { type: 'text' },
        server: { type: 'text' },
        privateKey: { type: 'text' },
      },
      settings: {
        vshConnectionVersion: {
          //= RED.settings.vshConnectionVersion, sent to the backend by the editor
          value: VSH_VERSION,
          exportable: true,
        },
        vshConnectionShowSettings: {
          //= RED.settings.vshConnectionShowSettings
          value: false,
          exportable: true,
        },
        vshConnectionDefaultBackendUrl: {
          //= RED.settings.vshConnectionDefaultBackendUrl
          value: 'https://kfd5m4a21f.execute-api.eu-west-1.amazonaws.com/dev',
          exportable: true,
        },
        vshConnectionDefaultLwaClientId: {
          //= RED.settings.vshConnectionDefaultLwaClientId
          value:
            'amzn1.application-oa2-client.3f1bb07133854b078261ad43f2484c18',
          exportable: true,
        },
      },
    }
  )
}

export = init
