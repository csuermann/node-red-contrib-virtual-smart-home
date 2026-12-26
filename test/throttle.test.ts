import { describe, it, beforeEach, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { throttle } from '../src/lib/throttle'

describe('throttle', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }))
  afterEach(() => mock.timers.reset())

  it('runs a single call exactly once', () => {
    const fn = mock.fn()
    const t = throttle(fn, 1000)
    t('a')
    mock.timers.tick(5000)
    assert.equal(fn.mock.callCount(), 1)
    assert.deepEqual(fn.mock.calls[0].arguments, ['a'])
  })

  it('runs the leading call and only the latest trailing call', () => {
    const fn = mock.fn()
    const t = throttle(fn, 1000)
    t(1)
    t(2)
    t(3)
    assert.equal(fn.mock.callCount(), 1)
    mock.timers.tick(1000)
    assert.equal(fn.mock.callCount(), 2)
    assert.deepEqual(
      fn.mock.calls.map((c) => c.arguments[0]),
      [1, 3]
    )
    mock.timers.tick(5000)
    assert.equal(fn.mock.callCount(), 2)
  })

  it('limits continuous calls to once per window', () => {
    const fn = mock.fn()
    const t = throttle(fn, 1000)
    for (let ms = 0; ms < 3000; ms += 100) {
      t(ms)
      mock.timers.tick(100)
    }
    mock.timers.tick(5000)
    // leading + one per elapsed window + final trailing
    assert.ok(fn.mock.callCount() <= 4, `called ${fn.mock.callCount()} times`)
    assert.equal(fn.mock.calls.at(-1)?.arguments[0], 2900)
  })

  it('preserves `this`', () => {
    interface Obj {
      value: number
      seen: number[]
      fn: () => void
    }
    const obj: Obj = {
      value: 42,
      seen: [],
      fn: throttle(function (this: Obj) {
        this.seen.push(this.value)
      }, 1000),
    }
    obj.fn()
    assert.deepEqual(obj.seen, [42])
  })
})
