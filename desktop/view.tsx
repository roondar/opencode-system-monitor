import { createSignal, For, Show } from "solid-js"
import type { JSX } from "solid-js"
import type { MonitorState } from "./contract"

type Metric = number | null
const fmt = (n: Metric, digits = 0) => n === null ? "—" : n.toFixed(digits)
const percent = (n: Metric) => n === null ? "—" : fmt(n, 1) + "%"
const tokens = (n: Metric) => n === null ? "—" : n.toLocaleString("en-US")
const gib = (n: Metric) => n === null ? "—" : fmt(n / 2**30, 1)
const ratio = (used: Metric, total: Metric): Metric =>
  used !== null && total !== null && total > 0 && used <= total ? 100 * used / total : null
const row: JSX.CSSProperties = { display: "flex", "justify-content": "space-between", gap: "8px", "align-items": "baseline" }
const group: JSX.CSSProperties = { display: "grid", gap: "8px", padding: "10px", border: "1px solid color-mix(in srgb, currentColor 18%, transparent)", "border-radius": "8px" }

function Line(props: { label: string; value: string }) {
  return <div style={row}><span style={{ opacity: 0.75 }}>{props.label}</span><span style={{ "text-align": "right", "overflow-wrap": "anywhere", "font-variant-numeric": "tabular-nums" }}>{props.value}</span></div>
}
function Bar(props: { label: string; value: Metric; detail?: string }) {
  return <div style={{ display: "grid", gap: "3px" }}>
    <Line label={props.label} value={percent(props.value)} />
    <Show when={props.value !== null}>
      <progress aria-label={props.label} value={props.value ?? 0} max={100} style={{ width: "100%", height: "7px", "accent-color": "currentColor" }} />
    </Show>
    <Show when={props.detail}><small style={{ opacity: 0.75 }}>{props.detail}</small></Show>
  </div>
}
export function DesktopMonitor(props: { state: () => MonitorState; compact: boolean }) {
  const [detail, setDetail] = createSignal(!props.compact)
  return <section aria-label="Strata remote monitor" style={{ display: "grid", gap: "10px", padding: "12px", "overflow-y": "auto", "font-size": "12px", color: "inherit", "box-sizing": "border-box", "min-width": "0", "align-content": "start" }}>
    <div style={row}><strong style={{ "font-size": "14px" }}>Strata · Remote</strong>
      <button type="button" aria-pressed={detail()} onClick={() => setDetail(v => !v)} style={{ color: "inherit", background: "transparent", border: "1px solid currentColor", "border-radius": "5px", padding: "3px 7px", cursor: "pointer" }}>{detail() ? "Compact" : "Details"}</button>
    </div>
    <div role="status">{props.state().status}{props.state().snapshot?.phase ? " · " + props.state().snapshot?.phase : props.state().snapshot?.state ? " · " + props.state().snapshot?.state : ""}</div>
    <Show when={props.state().snapshot} fallback={<p style={{ opacity: 0.75 }}>Remote telemetry is unavailable. Check the endpoint, transport and credential configuration.</p>}>{s => <>
      <strong style={{ "overflow-wrap": "anywhere" }}>{s().model || "Model unavailable"}</strong>
      <div style={group}>
        <Show when={s().source === "metrics"}><Bar label="CPU" value={s().cpu} /></Show>
        <Bar label="RAM" value={s().ram.percent} detail={gib(s().ram.used) + " / " + gib(s().ram.total) + " GiB"} />
        <For each={s().devices.slice(0, 4)}>{d => <div style={{ display: "grid", gap: "7px" }}>
          <strong>{d.name || "GPU"} #{d.index}</strong>
          <Bar label="GPU" value={d.util} />
          <Bar label="VRAM" value={d.vram.percent} detail={gib(d.vram.used) + " / " + gib(d.vram.total) + " GiB"} />
          <Line label="Temperature / power" value={fmt(d.temp) + " °C / " + fmt(d.power) + " W"} />
        </div>}</For>
        <Show when={s().devices.length === 0}><small>Per-device GPU telemetry unavailable</small></Show>
        <Show when={s().devices.length > 4}><small>+{s().devices.length - 4} devices</small></Show>
      </div>
      <div style={group}>
        <Line label="Generation" value={fmt(s().decode, 1) + " tok/s"} />
        <Line label="Prefill" value={fmt(s().prefill, 1) + " tok/s"} />
        <Line label="Context limit" value={tokens(s().context)} />
        <Show when={s().prompt !== null}><Bar label="Live prompt / limit" value={ratio(s().prompt, s().context)} detail={tokens(s().prompt) + " / " + tokens(s().context)} /><Line label="Prompt reuse" value={percent(ratio(s().reused, s().prompt))} /></Show>
        <Line label="Queued" value={fmt(s().queued)} />
        <Show when={detail()}>
          <Line label="Active requests" value={fmt(s().active)} />
          <Line label="Mean generation" value={fmt(s().decodeMean, 1) + " tok/s"} />
          <Line label="Engine version" value={s().version || "—"} />
          <Line label="Drafting" value={s().drafting || "—"} />
          <Line label="Model loaded" value={s().loaded === null ? "—" : s().loaded ? "Yes" : "No"} />
          <Show when={s().source === "metrics"}>
            <small style={{ opacity: 0.75 }}>Last completed request</small>
            <Line label="Expert cache hit" value={percent(s().expertHit)} />
            <Line label="Draft acceptance" value={percent(s().draftAccept)} />
          </Show>
        </Show>
      </div>
      <small style={{ opacity: 0.75 }}>{s().source === "metrics" ? "/metrics · generation live, prefill mean" : "/v1/telemetry · engine-reported rates"}</small>
    </>}</Show>
  </section>
}

export function MonitorStrip(props: { state: () => MonitorState; open: () => void; canOpen: boolean }) {
  return <div style={{ display: "flex", "align-items": "center", gap: "10px", padding: "3px 12px", "font-size": "11px", "flex-wrap": "wrap", color: "inherit" }}>
    <button type="button" onClick={props.open} disabled={!props.canOpen} style={{ color: "inherit", background: "transparent", border: "none", padding: "0", cursor: props.canOpen ? "pointer" : "default", "font-weight": "600" }}>Strata</button>
    <span>{props.state().status}</span>
    <Show when={props.state().snapshot}>{s => <>
      <span>CPU {percent(s().cpu)}</span><span>RAM {percent(s().ram.percent)}</span>
      <Show when={s().devices.length === 1}><span>GPU {percent(s().devices[0]?.util ?? null)}</span><span>VRAM {percent(s().devices[0]?.vram.percent ?? null)}</span></Show>
      <span>{fmt(s().decode, 1)} tok/s</span>
    </>}</Show>
  </div>
}
