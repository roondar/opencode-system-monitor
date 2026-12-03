import { collectStrata } from "./strata"
import type { RemoteOptions, Result } from "./strata"

/** Single-flight polling shared by TUI and the desktop main process. */
export function startStrataPolling(
  options: RemoteOptions,
  publish: (result: Result) => void,
  collect: typeof collectStrata = collectStrata,
): () => void {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const tick = async () => {
    let next: Result
    try {
      next = await collect(options, controller.signal)
    } catch {
      next = { status: "Offline / invalid data", snapshot: null }
    }
    if (controller.signal.aborted) return
    try {
      publish(next)
    } finally {
      if (!controller.signal.aborted) timer = setTimeout(fire, options.refreshMs)
    }
  }
  const fire = () => { void tick().catch(() => { /* Host disposal must not create unhandled rejections. */ }) }
  fire()
  return () => {
    controller.abort()
    if (timer !== undefined) clearTimeout(timer)
  }
}
