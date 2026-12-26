import type BottleneckType from 'bottleneck'
import type { Logger, Template } from './types'

// The ES5 build is used at runtime; it has no type declarations of its own.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Bottleneck: typeof BottleneckType = require('bottleneck/es5')

type StrategyName = keyof typeof BottleneckType.strategy

export type ProfileConfig = Omit<
  BottleneckType.ConstructorOptions,
  'strategy'
> & {
  strategy?: StrategyName
}

export interface MsgRateLimiterConfig {
  profiles?: Record<string, ProfileConfig>
  profileMapping?: Record<string, string>
}

export interface Classification {
  causeType: string
  template: Template
  endpointId: string
}

export class MsgRateLimiter {
  profileConfigs: Record<string, ProfileConfig> = {
    DEFAULT: {
      maxConcurrent: 1,
      minTime: 1000, //1 sec
      highWater: 0,
      strategy: 'BLOCK',
      penalty: 30 * 1000, //30 sec
      reservoir: 60,
      reservoirIncreaseInterval: 60 * 1000, //60 sec
      reservoirIncreaseAmount: 1,
      reservoirIncreaseMaximum: 60,
    },
  }

  profileMapping: Record<string, string> = {}

  rateLimiters: Record<string, BottleneckType> = {}

  constructor(private logger: Logger) {}

  /**
   * returns the most specific rate limiter profile for a given classication
   *
   * the following search cascade is applied:
   * 1. <causeType>_<template>    i.e. PHYSICAL_INTERACTION_DIMMER_SWITCH
   * 2. <causeType>_DEFAULT       i.e. PHYSICAL_INTERACTION_DEFAULT
   * 3. DEFAULT                   i.e. DEFAULT
   */
  getProfileForClassification({
    causeType,
    template,
  }: Pick<Classification, 'causeType' | 'template'>): string {
    const specific = this.profileMapping[`${causeType}_${template}`]
    if (specific && this.profileConfigs[specific]) {
      return specific
    }

    const causeDefault = this.profileMapping[`${causeType}_DEFAULT`]
    if (causeDefault && this.profileConfigs[causeDefault]) {
      return causeDefault
    }

    return 'DEFAULT'
  }

  getRateLimiterForClassification(
    classification: Classification
  ): BottleneckType {
    const { causeType, template, endpointId } = classification

    const key = `${endpointId}-${causeType}`

    if (!this.rateLimiters[key]) {
      const profileName = this.getProfileForClassification({
        causeType,
        template,
      })
      const profile = this.profileConfigs[profileName]

      const bottleneckConfig: BottleneckType.ConstructorOptions = {
        maxConcurrent: 1,
        minTime: 0,
        highWater: 1,
        ...profile,
        strategy: profile.strategy
          ? Bottleneck.strategy[profile.strategy]
          : undefined,
      }

      const logger = this.logger

      const rateLimiter = new Bottleneck(bottleneckConfig)

      rateLimiter.on('dropped', () => {
        logger(
          `MsgRateLimiter: dropping ${template}:${endpointId}:${causeType}`,
          null,
          'warn'
        )
      })
      rateLimiter.on('error', (error) => {
        logger('ERROR', error)
      })

      this.rateLimiters[key] = rateLimiter
    }

    return this.rateLimiters[key]
  }

  async destroyAllRateLimiters(): Promise<void> {
    const promises = Object.values(this.rateLimiters).map((rateLimiter) =>
      rateLimiter.stop()
    )
    await Promise.all(promises)
    this.rateLimiters = {}
  }

  execute(
    classification: Classification,
    callback: (doneCb: () => void) => void,
    jobId = '<no-id>'
  ): void {
    const rateLimiter = this.getRateLimiterForClassification(classification)
    rateLimiter.submit(
      { id: jobId },
      (done: BottleneckType.Callback<unknown>) => callback(() => done(null, undefined)),
      () => {}
    )
  }

  async overrideConfig(config: MsgRateLimiterConfig): Promise<void> {
    this.logger(
      'MsgRateLimiter.overrideConfig: ' + JSON.stringify(config, null, 2)
    )
    const { profiles, profileMapping } = config
    this.profileConfigs = { ...this.profileConfigs, ...profiles } //merge
    this.profileMapping = profileMapping ?? {} //override
    await this.destroyAllRateLimiters()
  }

  async destroy(): Promise<void> {
    await this.destroyAllRateLimiters()
  }
}
