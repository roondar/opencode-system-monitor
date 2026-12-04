const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const telemetry = require("./telemetry");

function fmt(n, digits = 0) { return n == null ? "—" : n.toFixed(digits); }
function percent(n) { return n == null ? "—" : fmt(n, 1) + "%"; }
function gib(n) { return n == null ? "—" : fmt(n / 1073741824, 1); }
function tokens(n) { return n == null ? "—" : String(Math.round(n)); }
function ratio(n, total) { return n != null && total != null && total > 0 && n <= total ? 100 * n / total : null; }
function row(name, value) {
    return ui.row({ w: "full", gap: 8, justify: "between", align: "center" }, [
        ui.text(name, { size: 12, color: "text-weak", shrink: true }),
        ui.text(value, { size: 12, tabular: true, shrink: true, textAlign: "end" }),
    ]);
}
function bar(name, value, detail) {
    const children = [row(name, percent(value))];
    if (value != null) {
        const color = value >= 92 ? "status-danger" : value >= 80 ? "status-warning" : "accent";
        /** @type {`${number}%`} */
        const width = `${Math.max(0, Math.min(100, value))}%`;
        children.push(ui.box({ w: "full", h: 6, radius: 3, fill: "surface-3", clip: true },
            [ui.box({ w: width, h: 6, radius: 3, fill: color }, [])]));
    }
    if (detail) children.push(ui.text(detail, { color: "text-weak", size: 11, tabular: true }));
    return ui.col({ w: "full", gap: 3 }, children);
}
function section(children) {
    return ui.col({ w: "full", pad: 10, gap: 8, fill: "surface-1", border: "border-weak", radius: 8 }, children);
}
function rate(n) { return n == null ? "—" : fmt(n, 1) + " tok/s"; }

module.exports = plugin.defineWindow((ctx) => {
    const Store = ctx.GetService("Store");
    const Secrets = ctx.GetService("Secrets");
    const Dialog = ctx.GetService("Dialog");
    const Toast = ctx.GetService("Toast");
    const Layout = ctx.GetService("Layout");
    const state = Store.Memory("snapshot", telemetry.unavailable("Connecting"));
    const endpoint = Store.Value("endpoint-hint", "http://127.0.0.1:18080/metrics");
    const revision = Store.Value("connection-revision", 0);
    const compact = Store.Value("compact", false);
    const strip = Store.Value("status-strip", true);
    const interval = Store.Value("refresh-ms", 2000);

    const invalidate = () => {
        revision.Set(revision.Get() + 1);
        state.Set(telemetry.unavailable("Connecting"));
    };
    async function configure() {
        try {
            if (!Secrets.Available()) { Toast.Error("Strata", "OS keyring unavailable. No plaintext fallback."); return; }
            const input = await Dialog.PromptAsync({ title: "Strata telemetry endpoint", body: "Use HTTPS or a loopback SSH tunnel. Select /metrics for CPU and cache statistics.", initial: endpoint.Get() });
            if (input == null) return;
            const info = telemetry.endpointInfo(input.trim());
            if (!info) { Toast.Error("Strata", "Invalid telemetry endpoint."); return; }
            if (info.insecure && !await Dialog.ConfirmAsync({ title: "Use unencrypted HTTP?", body: "The API key and metrics will be sent unencrypted over the network. Use only on a trusted LAN.", confirmLabel: "Allow HTTP", cancelLabel: "Cancel" })) return;
            const key = await Dialog.PromptAsync({ title: "Strata API key", body: info.metrics ? "Enter the key authorized for /metrics. It will be saved in the OS keyring." : "Enter the dedicated telemetry key.", secret: true, confirmLabel: "Save" });
            if (key == null) return;
            if (!telemetry.validKey(key.trim())) { Toast.Error("Strata", "Invalid API key."); return; }
            const ok = await Secrets.SetAsync("connection", JSON.stringify({ endpoint: info.endpoint, key: key.trim(), allowInsecureHttp: info.insecure }));
            if (!ok) { Toast.Error("Strata", "Could not save the key in the OS keyring."); return; }
            endpoint.Set(info.endpoint);
            invalidate();
            Toast.Success("Strata", "Connection saved.");
        } catch { Toast.Error("Strata", "Could not configure the connection."); }
    }
    async function disconnect() {
        try {
            if (!await Dialog.ConfirmAsync({ title: "Forget Strata connection?", body: "Deletes only the native monitor credential from the OS keyring." })) return;
            if (!await Secrets.DeleteAsync("connection")) { Toast.Error("Strata", "Could not delete the keyring entry."); return; }
            invalidate();
        } catch { Toast.Error("Strata", "Could not forget the connection."); }
    }
    async function refreshInterval() {
        const value = await Dialog.PromptAsync({ title: "Refresh interval (milliseconds)", initial: String(interval.Get()) });
        if (value == null) return;
        const ms = Number(value);
        if (!Number.isInteger(ms) || ms < 1000 || ms > 60000) { Toast.Error("Strata", "Enter an integer from 1000 to 60000."); return; }
        interval.Set(ms);
    }
    ctx.AddCommand({ id: "open", title: "Strata: Open monitor", requiresSession: true, run: () => Layout.OpenPanel("main") });
    ctx.AddCommand({ id: "configure", title: "Strata: Configure connection", run: configure });
    ctx.AddCommand({ id: "disconnect", title: "Strata: Forget connection", run: disconnect });
    ctx.AddSetting({ id: "connection", title: "Strata connection", description: "Endpoint and credential are bound together in the OS keyring.", render: () => ui.button({ text: "Configure", onPress: configure }) });
    ctx.AddSetting({ id: "interval", title: "Strata refresh interval", render: () => ui.button({ text: String(interval.Get()) + " ms", onPress: refreshInterval }) });
    ctx.AddSetting({ id: "strip", title: "Strata bottom status strip", render: () => ui.button({ text: strip.Get() ? "Enabled" : "Disabled", onPress: () => strip.Set(!strip.Get()) }) });
    ctx.AddPanel({ id: "main", title: "Strata", description: "Remote hardware and inference telemetry", pane: "side", width: 340,
        render: (view) => view.Memo("strata-main", String(state.Version()) + ":" + String(compact.Version()), () => {
            const result = state.Get();
            const s = result.snapshot;
            const children = [ui.row({ w: "full", gap: 6, justify: "between", align: "center" }, [
                ui.text("Strata · Remote", { weight: "semibold", size: 15 }),
                ui.button({ text: compact.Get() ? "Details" : "Compact", size: "small", onPress: () => compact.Set(!compact.Get()) }),
            ]), ui.text(result.status + (s && (s.phase || s.state) ? " · " + (s.phase || s.state) : ""), { color: s ? "status-success" : "status-warning", size: 12 })];
            if (!s) {
                children.push(ui.text("Check the remote endpoint and credential.", { color: "text-weak", size: 12 }));
                children.push(ui.button({ text: "Configure connection", onPress: configure }));
            } else {
                children.push(ui.text(s.model || "Model unavailable", { size: 12, wrap: true, weight: "semibold" }));
                const hardware = [];
                if (s.source === "metrics") hardware.push(bar("CPU", s.cpu));
                hardware.push(bar("RAM", s.ram.percent, gib(s.ram.used) + " / " + gib(s.ram.total) + " GiB"));
                for (const d of s.devices.slice(0, 4)) {
                    hardware.push(ui.text("GPU " + d.index + " · " + (d.name || "Unknown"), { size: 12, wrap: true }));
                    hardware.push(bar("GPU", d.util));
                    hardware.push(bar("VRAM", d.vram.percent, gib(d.vram.used) + " / " + gib(d.vram.total) + " GiB"));
                    hardware.push(row("Temperature / power", fmt(d.temp) + " °C / " + fmt(d.power) + " W"));
                }
                if (!s.devices.length) hardware.push(ui.text("Per-device GPU telemetry unavailable", { size: 11, color: "text-weak" }));
                if (s.devices.length > 4) hardware.push(ui.text("+" + (s.devices.length - 4) + " devices", { size: 11, color: "text-weak" }));
                children.push(section(hardware));
                const work = [row("Generation", rate(s.decode)), row("Prefill", rate(s.prefill)), row("Context limit", tokens(s.context))];
                if (s.prompt != null) {
                    work.push(bar("Live prompt / limit", ratio(s.prompt, s.context), tokens(s.prompt) + " / " + tokens(s.context)));
                    work.push(row("Prompt reuse", percent(ratio(s.reused, s.prompt))));
                }
                work.push(row("Queued", fmt(s.queued)));
                if (!compact.Get()) {
                    work.push(row("Active requests", fmt(s.active)), row("Mean generation", rate(s.decodeMean)), row("Engine version", s.version || "—"), row("Drafting", s.drafting || "—"));
                    if (s.source === "metrics") {
                        work.push(ui.text("Last completed request", { size: 11, color: "text-weak" }), row("Expert cache hit", percent(s.expertHit)), row("DFlash2 acceptance", percent(s.draftAccept)));
                    }
                }
                children.push(section(work));
                children.push(ui.text(s.source === "metrics" ? "/metrics · generation live, prefill mean" : "/v1/telemetry · engine-reported rates", { size: 11, color: "text-weak" }));
            }
            return ui.col({ w: "full", h: "full", pad: 12, gap: 10, scrollY: true }, children);
        })
    });
    ctx.AddSlot({ id: "status-strip", at: "window.bottom", order: 20,
        render: (view) => view.Memo("strata-strip", String(state.Version()) + ":" + String(strip.Version()), () => {
            if (!strip.Get()) return null;
            const result = state.Get(), s = result.snapshot;
            const children = [ui.button({ text: "Strata", size: "small", onPress: () => Layout.OpenPanel("main") }), ui.text(result.status, { size: 11, color: s ? "status-success" : "status-warning" })];
            if (s) {
                if (s.source === "metrics") children.push(ui.text("CPU " + percent(s.cpu), { size: 11, tabular: true }));
                children.push(ui.text("RAM " + percent(s.ram.percent), { size: 11, tabular: true }));
                if (s.devices.length === 1) children.push(ui.text("GPU " + percent(s.devices[0].util), { size: 11, tabular: true }), ui.text("VRAM " + percent(s.devices[0].vram.percent), { size: 11, tabular: true }));
                children.push(ui.text(rate(s.decode), { size: 11, tabular: true }));
            }
            return ui.row({ w: "full", px: 12, py: 3, gap: 10, align: "center", wrap: true }, children);
        })
    });
});
