import { EventEmitter } from 'node:events'
import { connect as mqttConnect } from 'mqtt'
import type { IClientOptions, MqttClient as MqttJsClient } from 'mqtt'

export type MqttClientOptions = IClientOptions & {
  host: string
  /** IP stack version, passed through to the TLS socket */
  family?: 0 | 4 | 6
}

export interface MqttClientEvents {
  connect: [conAck: unknown]
  offline: []
  close: []
  error: [error: Error & { code?: string | number }]
  message: [topic: string, message: any]
  invalidMessage: [topic: string, rawMessage: string]
  subscribed: [result: unknown]
}

export class MqttClient extends EventEmitter<MqttClientEvents> {
  options: MqttClientOptions
  client: MqttJsClient | null = null

  constructor(options: MqttClientOptions) {
    super()

    this.options = {
      ...options,
      reconnectPeriod: 60_000, //in milliseconds, interval between two reconnections.
      connectTimeout: 30_000, //in milliseconds, time to wait before a CONNACK is received
      keepalive: 90, //in seconds
      rejectUnauthorized: true,
      resubscribe: false,
      clean: true,
      protocolVersion: 5,
      family: 4, //Version of IP stack. Must be 4, 6, or 0. The value 0 indicates that both IPv4 and IPv6 addresses are allowed. Default: 0.
    }
  }

  /**
   * Parses an MQTT payload as JSON. Returns undefined instead of throwing
   * so that a malformed message can't crash the Node-RED runtime.
   */
  static parseMessage(message: Buffer | string): unknown {
    try {
      return JSON.parse(message.toString())
    } catch (err) {
      return undefined
    }
  }

  connect(): void {
    const client = mqttConnect(`mqtts://${this.options.host}`, this.options)
    this.client = client

    client.on('connect', (conAck) => {
      this.emit('connect', conAck)
    })

    client.on('offline', () => {
      this.emit('offline')
    })

    client.on('close', () => {
      this.emit('close')
    })

    client.on('error', (error) => {
      this.emit('error', error)
    })

    client.on('message', (topic, message, _packet) => {
      const parsedMsg = MqttClient.parseMessage(message)
      if (parsedMsg === undefined) {
        this.emit('invalidMessage', topic, message.toString())
        return
      }
      this.emit('message', topic, parsedMsg)
    })
  }

  async end(): Promise<boolean | void> {
    try {
      return await this.client!.endAsync()
    } catch (err) {
      return false
    }
  }

  async publish(topic: string, json: unknown): Promise<unknown> {
    const client = this.client
    if (!client) {
      throw new Error('MQTT client is not connected')
    }

    return new Promise((resolve, reject) => {
      const message = JSON.stringify(json)

      client.publish(topic, message, { qos: 1 }, (err, result) => {
        if (err) {
          reject(err)
        } else {
          resolve(result)
        }
      })
    })
  }

  async subscribe(topics: string[]): Promise<unknown> {
    const client = this.client
    if (!client) {
      throw new Error('MQTT client is not connected')
    }

    return new Promise((resolve, reject) => {
      client.subscribe(topics, { qos: 1 }, (err, result) => {
        if (err) {
          console.log('Error during subscribe()', err)
          reject(err)
        } else {
          this.emit('subscribed', result)
          resolve(result)
        }
      })
    })
  }

  isConnected(): boolean {
    return !!this.client && this.client.connected
  }

  isReconnecting(): boolean {
    return !!this.client && this.client.reconnecting
  }
}
