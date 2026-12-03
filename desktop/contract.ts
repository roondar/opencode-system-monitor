import { Schema } from "effect"
import { Ipc } from "@opencode/plugin/gui"

const Metric = Schema.NullOr(Schema.Number)
const Memory = Schema.Struct({ used: Metric, total: Metric, percent: Metric })
const Device = Schema.Struct({ index: Schema.Number, name: Schema.String, util: Metric, vram: Memory, temp: Metric, power: Metric })
const Snapshot = Schema.Struct({
  source: Schema.String, state: Schema.String, phase: Schema.String, model: Schema.String,
  version: Schema.String, drafting: Schema.String, loaded: Schema.NullOr(Schema.Boolean),
  cpu: Metric, ram: Memory, devices: Schema.Array(Device), context: Metric, prompt: Metric,
  reused: Metric, decode: Metric, decodeMean: Metric, prefill: Metric, active: Metric, queued: Metric,
  expertHit: Metric, draftAccept: Metric,
})
export const MonitorState = Schema.Struct({ status: Schema.String, snapshot: Schema.NullOr(Snapshot) })
export type MonitorState = typeof MonitorState.Type

// Only normalized telemetry crosses IPC. No URL, headers, raw response, credentials or file paths.
export const Monitor = Ipc.define({
  id: "opencode-system-monitor.strata",
  state: MonitorState,
  methods: {},
})
