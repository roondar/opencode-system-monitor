# Remote Strata monitor (OpenCode V2)

Opt-in remote mode; local mode is unchanged. Uses authenticated GET /v1/telemetry (schema v1) by default, or explicitly configured GET /metrics for the legacy dashboard payload. No inference or local metrics. Displays remote RAM, up to four selected GPUs, VRAM, temperature, power, answer/prefill rates, context capacity, active and queued requests. Missing readings are not zero; failed polls clear the panel. CPU and live prompt/cache reuse are available only in /metrics mode; disk/swap and expert-cache statistics are omitted.

## Install

Clone this fork, check out the desired revision and run:

```sh
bun install --frozen-lockfile
bun test
bun run typecheck
bun run build
```

Use HTTPS with a valid certificate or an SSH tunnel, for example:

```sh
ssh -N -L 127.0.0.1:18080:127.0.0.1:8080 USER@STRATA_HOST
```

In the terminal launching OpenCode, set a dedicated read-only monitor credential without committing it:

```sh
read -rsp 'Strata monitor key: ' STRATA_MONITOR_KEY; echo
export STRATA_MONITOR_KEY
```

Add an entry to ~/.config/opencode/cli.json, retaining your other plugins:

```json
{"plugins":[{"package":"/absolute/path/to/opencode-system-monitor","options":{"source":"strata","endpoint":"http://127.0.0.1:18080/v1/telemetry","keyEnv":"STRATA_MONITOR_KEY","refreshMs":2000}}]}
```

Endpoint defaults to STRATA_TELEMETRY_URL or the loopback URL above. Restart OpenCode and open a session with a visible sidebar. Remote cleartext HTTP requires the explicit `allowInsecureHttp: true` option; credentials and metrics then travel unencrypted. URL credentials, query strings and redirects are rejected. The collector limits responses to 2 MiB and applies a 3-second timeout. Polls do not overlap. HTTP 404 is shown explicitly; no automatic legacy fallback or local metrics substitution.

### Legacy dashboard metrics (CPU and live prompt)

For older Strata servers or to display CPU, set `endpoint` to `http://127.0.0.1:18080/metrics` and `keyEnv` to `STRATA_API_KEY`. Export the inference API key in the launching shell; the restricted telemetry monitor key may not authorize this endpoint. This is a deliberate opt-in to broader access. The plugin discards request history and never displays request IDs. It shows the live prompt token count relative to context capacity, prompt reuse percentage, CPU, RAM, phase, current generation rate and mean prefill rate. Aggregate GPU metrics are shown only when `hardware_static.gpu_count` is exactly 1; for multi-GPU use v1. No active request count is invented.

## Validation

```sh
node --experimental-strip-types --test tests/strata-remote.test.mjs
bun test
bun run typecheck
bun run build
```

Tests use synthetic telemetry; live TUI and server integration still require validation. The model context is capacity; legacy live prompt length is not full KV occupancy. Legacy generation speed uses live.tok_s; prefill uses live.prefill_tok_s_mean. V1 rates retain their engine-reported meaning. Neither is aggregate output.

Upstream: https://github.com/Caio2a7/opencode-system-monitor (MIT).
Contract: https://github.com/Niko1221/Strata/blob/v0.2.21/docs/TERMINAL_TELEMETRY_FIELDS.md

### Reusing an existing OpenCode credential

Set `keyConfig` to the absolute path of an owner-readable OpenCode V2 configuration containing `providers.strata.settings.apiKey`. The file is read at each poll and the key is never printed. The environment variable remains the first choice. Restrict the config to mode 0600. Use a loopback SSH tunnel or HTTPS when possible; remote HTTP requires explicit `allowInsecureHttp: true`.

The `Last expert hit` and `Last draft accept` values refer to the most recent completed request. They are distinct from live prompt reuse. An absent, inconsistent or zero-denominator reading is unavailable, not zero.

## OpenCode Desktop GUI (experimental)

The Solid/CJS bundle targets the experimental `@opencode/plugin/gui` host. Native Rune `0.0.0-dev-528` ships a separate plugin contract (1.15), exported by `opencode-rune --write-plugin-types <directory>`. Its native plugin entry points use `plugin.toml`, `plugin.defineWindow` and `plugin.defineApp`. The bundled CLI version identifies the SDK dependency used for the CJS build. It does not establish compatibility with the native Rune plugin host. The separate native plugin under `rune-native/strata-monitor` has been rendered and tested on Rune `0.0.0-dev-528`. Do not register the experimental CJS export in native Rune.

The desktop uses its own GUI SDK and does not render the TUI slot. The GUI contributes a pinned Strata tab in the session side region and an optional bottom-of-window status strip. A single main-process collector broadcasts only normalized snapshots through typed IPC, so multiple windows do not create multiple fetch loops. The renderer never receives the API key or raw response. The TUI and desktop share the collector and poll lifecycle; a separate running TUI still polls independently.

Build from the repository root:

```sh
bun install --frozen-lockfile
bun run build
cd desktop
bun install --frozen-lockfile
bun run typecheck
bun run build
cd ..
```

The desktop build dependencies are isolated to keep the existing TUI lockfile and build working. The desktop lockfile pins the dependencies for the experimental GUI SDK `@opencode/plugin@0.0.0-dev-1391`, which matches the CLI bundled with native Rune `0.0.0-dev-528` on Linux. The package exports `./gui-experimental` from `desktop/dist/gui-experimental.cjs` and `./tui` from `dist/tui.js`. Build both artifacts before packaging (no npm publishing is required).

In the global `opencode.json` or `opencode.jsonc` (not just `cli.json`), retain existing entries and add:

```json
{"plugins":[{"package":"/absolute/path/to/opencode-system-monitor","options":{"source":"strata","endpoint":"http://127.0.0.1:18080/metrics","keyConfig":"/absolute/path/to/opencode.json","refreshMs":2000,"compact":false,"showStatusStrip":true}}]}
```

Start the SSH tunnel described above or configure a valid HTTPS endpoint. Existing explicit `allowInsecureHttp` behavior is preserved, but not enabled by default. For `keyConfig`, the shared collector currently accepts a plain JSON file with `providers.strata.settings.apiKey`; it does not parse JSONC or resolve secret references. Alternatively supply the appropriate environment variable to the desktop process. No secret belongs in plugin options. The desktop does not automatically infer a provider URL: supply the endpoint explicitly.

On a desktop host that implements the experimental GUI SDK, open the session side region and select Strata, or click Strata in the bottom status strip. Compact/detailed modes can be switched in the panel. The strip stays visible while other tabs are selected and may be disabled using `showStatusStrip: false`. CPU and last-request statistics require `/metrics`; unsupported fields remain blank. No server changes are required.

CI builds and type-checks both targets and checks package export resolution. The synthetic tests cover telemetry normalization, authentication errors, connection errors and single-flight polling. Verify the panel and status strip in the target Rune build with an open session and a reachable Strata endpoint.

## Native Rune 0.0.0-dev-528 (contract 1.15)

This is a third target, distinct from the TUI and experimental Solid GUI. The exact [tagged plugin guide](https://github.com/anomalyco/opencode-rune/blob/v0.0.0-dev-528/crates/opencode-plugin-spec/docs/writing-a-plugin.md) describes CommonJS Psychoscript source and a plugin.toml manifest. The native plugin uses the app half to poll once per process, Store.Memory to share only normalized snapshots, and window contributions AddPanel, AddSlot, AddCommand and AddSetting. No bundle or npm dependency is required for this target. It requires curl 8.4 or newer for a streaming response-size bound and an available OS keyring. On Linux, Rune 1.15 uses the `secret-tool` executable (package `libsecret-tools` on Debian and Ubuntu) and an unlocked desktop Secret Service.

### Trial and installation on Linux

From a clean checkout, first confirm the installed executable's flags with `opencode-rune --help` and export its types with `opencode-rune --write-plugin-types <directory>`. Test the manifest with the documented plugin directory option:

```sh
opencode-rune --plugin-dir "$PWD/rune-native/strata-monitor" --plugin-index
```

If this build uses a different binary name or flag, follow its own help. Avoid launching a second instance if the current one would intercept the command; stop/restart only Rune, never Strata. After a successful trial, install the plugin folder under the native data directory, backing up any existing same-id folder first:

```sh
target="${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugins/strata-monitor"
test ! -e "$target" && mkdir -p "$target" && cp rune-native/strata-monitor/{plugin.toml,init.js,app.js,telemetry.js} "$target/"
```

Approve the plugin trust prompt after checking the source. Use the command palette **Strata: Configure connection** (or Settings › Extensions › Plugins). Enter a HTTPS or loopback tunnel endpoint and paste the appropriate key into the masked prompt. The endpoint and credential are saved together in the plugin's OS keyring; no plaintext fallback or automatic import from OpenCode config. Direct LAN HTTP requires explicit confirmation. No changes to `cli.json` or `opencode.json` are needed. Rune stores trust for the installed plugin contents. Approve the prompt in the normal desktop on first launch and after changes to installed files. Open a session and select **Strata: Open monitor**, or click Strata in the bottom status strip. The side tab is a normal native panel, not guaranteed pinned; the strip remains in window.bottom and can be disabled. The mode toggle and refresh interval are stored by Rune.

The native HTTP service in this pinned host follows redirects and allows up to 16 MiB of text; the native adapter instead uses supervised curl with no redirect following, no proxy, default TLS verification, a 3 s transfer timeout and a 2 MiB response limit (curl 8.4+ enforces the limit for unknown lengths). Authorization is supplied via stdin, not process arguments. HTTP failures clear the snapshot. No raw responses, headers, keys or request IDs are published to Store.Memory. The masked configuration handler briefly receives the entered key in the window plugin context to store it; render callbacks never receive it. A separate TUI process can still poll independently.

Run the native regressions and type-check against the installed Rune declarations:

```sh
bun test tests/rune-native.test.mjs
sdk_dir="$(mktemp -d)"
opencode-rune --write-plugin-types "$sdk_dir"
cp -R rune-native/strata-monitor "$sdk_dir/"
bun run tsc -p "$sdk_dir" --checkJs true
```

The regression suite covers parser parity, masked keyring configuration, HTTP opt-in, transport failures, single-flight polling, stale connection results, disposal and multiple windows. CI runs the same native type check on Linux using the pinned Rune release. The JavaScript deployed in Rune has no Node runtime dependency.

On Rune `0.0.0-dev-528` (Linux), offscreen session renders verified the sidebar, bottom strip, detailed and compact modes, and live authenticated idle metrics. Isolated loopback telemetry exercised generation, authentication denial, connection loss, recovery and hot reload. The production check used read-only requests and did not generate inference traffic.
