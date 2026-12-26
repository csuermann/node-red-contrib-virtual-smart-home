/**
 * Returns a throttled version of `func` that runs at most once per `delay` ms.
 *
 * - The first call runs immediately (leading edge).
 * - Calls made during the cooldown are collapsed: only the most recent one
 *   runs, once, when the cooldown ends (trailing edge).
 * - A single isolated call runs exactly once.
 */
export function throttle<This, Args extends unknown[]>(
  func: (this: This, ...args: Args) => unknown,
  delay: number
): (this: This, ...args: Args) => void {
  let timeoutId: NodeJS.Timeout | null = null
  let pending: { context: This; args: Args } | null = null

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

  return function (this: This, ...args: Args) {
    if (timeoutId) {
      pending = { context: this, args }
      return
    }

    func.apply(this, args)
    startCooldown()
  }
}
