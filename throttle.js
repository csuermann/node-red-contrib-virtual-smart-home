/**
 * Returns a throttled version of `func` that runs at most once per `delay` ms.
 *
 * - The first call runs immediately (leading edge).
 * - Calls made during the cooldown are collapsed: only the most recent one
 *   runs, once, when the cooldown ends (trailing edge).
 * - A single isolated call runs exactly once.
 */
module.exports = function throttle(func, delay) {
  let timeoutId = null
  let pending = null // { context, args } of the latest call during cooldown

  const startCooldown = () => {
    timeoutId = setTimeout(() => {
      if (pending) {
        const { context, args } = pending
        pending = null
        func.apply(context, args)
        startCooldown()
      } else {
        timeoutId = null
      }
    }, delay)
  }

  return function (...args) {
    if (timeoutId) {
      pending = { context: this, args }
      return
    }

    func.apply(this, args)
    startCooldown()
  }
}
