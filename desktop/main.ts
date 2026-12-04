import type { Plugin } from "@opencode/plugin/gui"
import { Monitor } from "./contract"
import type { MonitorState } from "./contract"
import { remoteOptions } from "../src/strata"
import { startStrataPolling } from "../src/strata-poll"

export const main: Plugin.MainSetup = (ctx) => {
  let state: MonitorState = { status: "Connecting", snapshot: null }
  const provider = ctx.provide(Monitor, { state: () => state })
  const publish = (next: MonitorState) => {
    if (ctx.signal.aborted) return
    state = next
    provider.changed()
  }
  try {
    const options = remoteOptions(ctx.options)
    if (!options) {
      publish({ status: "Configure source: strata", snapshot: null })
      return
    }
    // Main is an application-wide singleton; no network calls or secrets in window code.
    const stop = startStrataPolling(options, publish)
    return stop
  } catch {
    publish({ status: "Invalid remote config", snapshot: null })
  }
}
