import merge from 'deepmerge'
import deepEql from 'deep-eql'
import type { Node, NodeDef, NodeMessage } from 'node-red'
import { getValidators, getDecorator, getDefaultState } from './lib/device-types'
import type {
  ConnectionNodeApi,
  DeviceCallbacks,
  DeviceState,
  DirectiveRequest,
  Logger,
  NodeRED,
  StateUpdate,
  Template,
} from './lib/types'

interface VirtualDeviceNodeDef extends NodeDef {
  connection: string
  template: Template
  topic: string
  /** only emit attributes affected by the directive */
  diff: boolean
  retrievable: boolean
  /** ignore input unless msg.payload.name matches the device name */
  filter: boolean
  /** ignore input unless msg.topic matches the configured topic */
  filterTopic: boolean
  /** emit the new state when it was changed via input */
  passthrough: boolean
  /** JSON string, emitted as msg.metadata */
  metadata?: string
}

const init = (RED: NodeRED): void => {
  function VirtualDeviceNode(this: Node, config: VirtualDeviceNodeDef) {
    RED.nodes.createNode(this, config)

    const that = this

    const deviceId = 'vshd-' + that.id.replace('.', '')

    const getConnectionNode = () =>
      RED.nodes.getNode(config.connection) as unknown as ConnectionNodeApi | undefined

    const validators = getValidators(config.template)
    const decorator = getDecorator(config.template, config.diff)

    let isActive = false

    // default logger. Will be overridden by connection node if available
    let logger: Logger = (logMessage, variable = undefined, logLevel = 'log') => {
      if (variable) {
        logMessage = logMessage + ': ' + JSON.stringify(variable)
      }
      that[logLevel](logMessage)
    }

    const getLocalState = (): DeviceState => {
      let contextState = that.context().get('state') as DeviceState | undefined

      if (!contextState) {
        contextState = getDefaultState(config.template)
      }

      return { ...contextState }
    }

    const setLocalState = (targetState: StateUpdate): DeviceState => {
      const oldLocalState = getLocalState()
      const newLocalState = merge<DeviceState>(oldLocalState, targetState)

      that.context().set('state', newLocalState)

      return newLocalState
    }

    const emitLocalState = ({
      topic = null,
      rawDirective = null,
    }: {
      topic?: string | null
      rawDirective?: DirectiveRequest | null
    }) => {
      const payload = decorator({
        localState: getLocalState(),
        template: config.template,
        friendlyName: config.name,
      })

      let metadata: unknown

      try {
        metadata = JSON.parse(config.metadata ?? '{}')
      } catch (e) {
        metadata = {}
      }

      if (Object.keys(payload).length > 0) {
        const msg: NodeMessage = {
          topic: topic ? topic : config.topic,
          metadata,
          payload,
        }

        if (rawDirective) {
          payload.rawDirective = rawDirective
        }

        that.send(msg)
      }
    }

    const validateState = (state: Record<string, unknown>): StateUpdate => {
      const approvedState: Record<string, unknown> = {}

      for (const key in state) {
        if (validators[key]) {
          const validatorResult = validators[key](state[key])

          if (false !== validatorResult) {
            approvedState[validatorResult.key] = validatorResult.value
          }
        }
      }

      return approvedState as StateUpdate
    }

    const connectionNode = getConnectionNode()

    if (connectionNode) {
      //connection is configured

      logger = connectionNode.getLogger()

      //register callbacks. This way connectionNode can communicate with us:
      const callbacks: DeviceCallbacks = {
        setStatus: (status, force = false) => {
          if (isActive || force) {
            that.status(status)
          }
        },
        setActive: (isActiveToggle) => {
          isActive = isActiveToggle
        },
        isActive: () => isActive,
        getLocalState,
        setLocalState,
        emitLocalState,
        getDeviceConfig: () => {
          return {
            friendlyName: config.name || config.template.toLowerCase(),
            template: config.template,
            retrievable: config.retrievable,
          }
        },
      }

      connectionNode.registerChildNode(deviceId, callbacks)
    }

    that.on('input', function (msg, _send, done) {
      const connectionNode = getConnectionNode()

      if (!connectionNode || !isActive) {
        logger(`ignoring inbound msg for device ID ${deviceId}'`)
        if (done) {
          done()
        }
        return
      }

      const payload = msg.payload

      if (
        typeof payload !== 'object' ||
        payload === null ||
        Array.isArray(payload)
      ) {
        logger(
          `ignoring inbound msg for device ID ${deviceId} because msg.payload is not an object`,
          null,
          'warn'
        )
        if (done) {
          done()
        }
        return
      }

      const inputState = payload as Record<string, unknown>

      const ignoreBecauseOfNameFilter =
        config.filter && inputState.name !== config.name
      if (ignoreBecauseOfNameFilter) {
        if (done) {
          done()
        }
        logger(
          `ignoring inbound msg for device ID ${deviceId} because msg.payload.name (${
            inputState.name ? `'${inputState.name}'` : '<undefined>'
          }) does not match '${config.name}'`
        )
        return
      }

      const ignoreBecauseOfTopicFilter =
        config.filterTopic && msg.topic !== config.topic
      if (ignoreBecauseOfTopicFilter) {
        if (done) {
          done()
        }
        logger(
          `ignoring inbound msg for device ID ${deviceId} because msg.topic (${
            msg.topic ? `'${msg.topic}'` : '<undefined>'
          }) does not match '${config.topic}'`
        )
        return
      }

      const oldLocalState = getLocalState()
      const approvedState = validateState(inputState)
      approvedState.directive = 'OverrideLocalState'
      const mergedState = merge<DeviceState>(oldLocalState, approvedState)
      const newLocalState: DeviceState = { ...mergedState, source: 'device' }
      const confirmedNewLocalState = setLocalState(newLocalState)

      if (!deepEql(oldLocalState, newLocalState)) {
        connectionNode.handleLocalDeviceStateChange({
          deviceId,
          oldState: oldLocalState,
          newState: confirmedNewLocalState,
        })
      }

      if (config.passthrough && Object.keys(approvedState).length > 0) {
        emitLocalState({ topic: msg.topic })
      }

      if (done) {
        done()
      }
    })

    that.on('close', async function (_removed: boolean, done: () => void) {
      const connectionNode = getConnectionNode()
      if (connectionNode) {
        await connectionNode.unregisterChildNode(deviceId)
      }
      that.status({})
      return done()
    })
  }

  RED.nodes.registerType('vsh-virtual-device', VirtualDeviceNode as any)
}

export = init
