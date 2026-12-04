const plugin = require("@opencode/plugin");
const telemetry = require("./telemetry");

module.exports = plugin.defineApp((ctx) => {
    const Store = ctx.GetService("Store");
    const Secrets = ctx.GetService("Secrets");
    const Process = ctx.GetService("Process");
    const state = Store.Memory("snapshot", telemetry.unavailable("Connecting"));
    const revision = Store.Value("connection-revision", 0);
    const interval = Store.Value("refresh-ms", 2000);
    let disposed = false;
    state.Set(telemetry.unavailable("Connecting"));

    const worker = task.spawn(async () => {
        while (!disposed) {
            const generation = revision.Version();
            let next;
            try {
                if (!Secrets.Available()) next = telemetry.unavailable("OS keyring unavailable");
                else {
                    const saved = await Secrets.GetAsync("connection");
                    if (disposed) return;
                    let config = null;
                    if (saved) {
                        try { config = telemetry.connection(JSON.parse(saved)); } catch {}
                    }
                    if (!config) next = telemetry.unavailable(saved ? "Invalid connection" : "Configure Strata");
                    else if (generation === revision.Version()) {
                        const result = await Process.RunAsync(telemetry.requestSpec(config));
                        next = telemetry.parseResponse(result, config.metrics);
                    }
                }
            } catch {
                next = telemetry.unavailable("Offline / transport error");
            }
            if (disposed) return;
            if (next && generation === revision.Version()) state.Set(next);
            const ms = interval.Get();
            await task.wait(typeof ms === "number" && Number.isFinite(ms) ? Math.min(60, Math.max(1, ms / 1000)) : 2);
        }
    });
    ctx.Disposing.Connect(() => {
        disposed = true;
        task.cancel(worker);
        state.Set(telemetry.unavailable("Stopped"));
    });
});
