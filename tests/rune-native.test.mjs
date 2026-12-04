import { test } from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { parseMetrics, parseSnapshot } from "../src/strata.ts"

const require = createRequire(import.meta.url)
const native = require("../rune-native/strata-monitor/telemetry.js")
const legacy = {"engine":{"model":"example","max_context":524288,"version":"0.1.72","drafting":"dflash2"},"live":{"state":"generating","phase":"thinking","prompt_tokens":200000,"reused":199000,"tok_s":64,"tok_s_mean":54,"prefill_tok_s_mean":618,"queued":0},"hardware":{"cpu":58.7,"gpu_util":98,"gpu_mem_used":15,"gpu_mem_total":16,"ram_used":48,"ram_total":64,"gpu_temp":59,"gpu_power":175},"hardware_static":{"gpu_count":1,"gpu_name":"AMD"},"requests":[{"time":1,"finish":"stop","hit_rate":0.91,"drafts_offered":10,"drafts_accepted":7}]}
const v1 = { schema_version: 1, model: { id: "example", loaded: true, context: 524288 }, devices: [{ index: 0, name: "AMD", util: 0, mem_used: 15, mem_total: 16 }], ram: { used: 48, total: 64 }, rates: { answer_tok_s: 64, prefill_tok_s: 618 }, work: { active: 1, queued: 0 } }
const response = (data, status=200, type="application/json") => ({ ok: true, stdout: JSON.stringify(data) + "\n" + status + "\n" + type })
test("native normalization agrees with the TUI contract", () => {
  assert.deepEqual(native.parseMetrics(legacy), parseMetrics(legacy))
  assert.deepEqual(native.parseSnapshot(v1), parseSnapshot(v1))
  assert.deepEqual(native.parseMetrics({...legacy, live: {state: "idle"}}), parseMetrics({...legacy, live: {state: "idle"}}))
})
test("native rejects unknown schemas and does not invent multi-GPU sensors", () => {
  assert.throws(() => native.parseSnapshot({schema_version: 2}))
  assert.throws(() => native.parseMetrics({}))
  assert.equal(native.parseMetrics({...legacy, hardware_static: {gpu_count: 2}}).devices.length, 0)
  assert.equal(native.parseSnapshot({...v1, devices: [v1.devices[0], v1.devices[0]]}).devices.length, 0)
})
test("native validates endpoint and requires explicit direct HTTP", () => {
  assert.ok(native.connection({endpoint:"https://host/metrics",key:"fixture"}))
  assert.ok(native.connection({endpoint:"http://127.0.0.1:18080/metrics",key:"fixture"}))
  assert.equal(native.connection({endpoint:"http://host/metrics",key:"fixture"}),null)
  assert.ok(native.connection({endpoint:"http://host/metrics",key:"fixture",allowInsecureHttp:true}))
  for (const url of ["https://user@host/metrics","https://host/metrics?key=x","https://host/../metrics","https://host/metrics#secret","file:///metrics"]) assert.equal(native.endpointInfo(url),null)
  assert.equal(native.validKey("x\nX: y"),false)
})
test("native curl transport does not pass credentials in argv and refuses redirects", () => {
  const spec = native.requestSpec({endpoint:"https://host/metrics",key:"fixture-secret"})
  assert.equal(spec.args[0],"-q")
  assert.equal(spec.args.includes("--location"),false)
  assert.ok(spec.args.includes("--max-redirs"))
  assert.ok(spec.args.includes("--max-filesize"))
  assert.equal(spec.args.join(" ").includes("fixture-secret"),false)
  assert.match(spec.stdin,/Authorization: Bearer fixture-secret/)
  assert.equal(native.parseResponse(response({},302),true).status,"Redirect refused")
})
test("native transport parses only bounded successful JSON", () => {
  assert.equal(native.parseResponse(response(legacy),true).snapshot.cpu,58.7)
  assert.equal(native.parseResponse(response(v1),false).snapshot.devices[0].util,0)
  for(const status of [401,403,404,500]) assert.equal(native.parseResponse(response({},status),true).snapshot,null)
  assert.equal(native.parseResponse(response(legacy,200,"text/html"),true).snapshot,null)
  assert.equal(native.parseResponse({ok:false,timedOut:true},true).status,"Timeout")
  assert.equal(native.parseResponse({ok:true,stdout:"x".repeat(2097665)},true).status,"Response too large")
})

test("native transport reports authentication, timeout and missing metrics", () => {
  assert.equal(native.parseResponse(response({}, 401), true).status, "Auth denied")
  assert.equal(native.parseResponse(response({}, 404), true).status, "Metrics unavailable")
  assert.equal(native.parseResponse({ ok: false, code: 7 }, true).status, "Offline / transport error")
  assert.equal(native.parseResponse({ ok: false, code: 28 }, true).status, "Timeout")
  assert.equal(native.parseResponse({ ok: false, code: 63 }, true).status, "Response too large")
  assert.equal(native.supportsCurl({ ok: true, stdout: "curl 8.3.0" }), false)
  assert.equal(native.supportsCurl({ ok: true, stdout: "curl 8.4.0" }), true)
  assert.equal(native.parseMetrics({ ...legacy, hardware: {}, live: { state: "idle" } }).cpu, null)
})

test("app polling is single-flight, ignores stale connections and cleans up on reload", async () => {
  const { readFileSync } = await import("node:fs")
  const { runInNewContext } = await import("node:vm")
  const source = readFileSync(new URL("../rune-native/strata-monitor/app.js", import.meta.url), "utf8")
  const turn = () => new Promise(resolve => setImmediate(resolve))
  const pending = []
  const sleeps = []
  const published = []
  let revision = 0
  let dispose
  let canceled = 0
  let saved = JSON.stringify({ endpoint: "https://host/metrics", key: "fixture-secret" })
  const worker = {}
  const ctx = {
    GetService(name) {
      return {
        Store: {
          Memory: () => ({ Set: value => published.push(value) }),
          Value: key => ({ Version: () => revision, Get: () => key === "refresh-ms" ? 2000 : revision }),
        },
        Secrets: { Available: () => true, GetAsync: async () => saved },
        Process: {
          RunAsync: spec => spec.args.includes("--version")
            ? Promise.resolve({ ok: true, stdout: "curl 8.18.0" })
            : new Promise(resolve => pending.push({ spec, resolve })),
        },
      }[name]
    },
    Disposing: { Connect: fn => { dispose = fn } },
  }
  const module = { exports: null }
  runInNewContext(source, {
    module,
    require: name => name === "@opencode/plugin" ? { defineApp: setup => setup } : native,
    task: {
      spawn: run => { void run(); return worker },
      cancel: handle => { assert.equal(handle, worker); canceled++ },
      wait: seconds => new Promise(resolve => sleeps.push({ seconds, resolve })),
    },
  })
  module.exports(ctx)
  await turn()
  assert.equal(pending.length, 1)
  assert.equal(sleeps.length, 0)
  assert.equal(pending[0].spec.args.includes("fixture-secret"), false)
  revision++
  saved = JSON.stringify({ endpoint: "https://other-host/metrics", key: "replacement" })
  pending.shift().resolve(response(legacy))
  await turn()
  assert.deepEqual(published.map(value => value.status), ["Connecting"])
  assert.equal(sleeps[0].seconds, 2)
  sleeps.shift().resolve()
  await turn()
  assert.equal(pending[0].spec.args.at(-1), "https://other-host/metrics")
  dispose()
  pending.shift().resolve(response(legacy))
  await turn()
  assert.deepEqual(published.map(value => value.status), ["Connecting", "Stopped"])
  assert.equal(canceled, 1)
  assert.equal(JSON.stringify(published).includes("fixture-secret"), false)
  module.exports(ctx)
  await turn()
  assert.equal(pending.length, 1)
  pending.shift().resolve(response(legacy))
  await turn()
  assert.equal(published.at(-1).snapshot.cpu, 58.7)
  dispose()
  sleeps.shift().resolve()
  await turn()
  assert.equal(pending.length, 0)
})

test("multiple windows register UI without starting a worker or reading a credential", async () => {
  const { readFileSync } = await import("node:fs")
  const { runInNewContext } = await import("node:vm")
  const source = readFileSync(new URL("../rune-native/strata-monitor/init.js", import.meta.url), "utf8")
  const module = { exports: null }
  runInNewContext(source, {
    module,
    require: name => {
      if (name === "./telemetry") return native
      if (name === "@opencode/plugin") return { defineWindow: setup => setup }
      return {}
    },
  })
  const stores = new Map()
  const value = (key, initial) => {
    if (!stores.has(key)) {
      let current = initial
      stores.set(key, { Get: () => current, Set: next => { current = next } })
    }
    return stores.get(key)
  }
  let confirmed = false
  let secureWrites = 0
  const toasts = []
  const services = {
    Store: { Memory: value, Value: value },
    Layout: { OpenPanel: id => assert.equal(id, "main") },
    Toast: { Error: (_, message) => toasts.push(message), Success: () => {} },
    Secrets: {
      Available: () => true,
      SetAsync: async (_, encoded) => {
        secureWrites++
        assert.deepEqual(JSON.parse(encoded), {
          endpoint: "http://192.168.1.1/metrics", key: "fixture-secret", allowInsecureHttp: true,
        })
        return true
      },
    },
    Dialog: {
      PromptAsync: async options => {
        if (options.title === "Strata API key") {
          assert.equal(options.secret, true)
          return "fixture-secret"
        }
        return "http://192.168.1.1/metrics"
      },
      ConfirmAsync: async () => confirmed,
    },
  }
  const registerWindow = () => {
    const commands = new Map()
    const counts = { panel: 0, slot: 0, setting: 0 }
    module.exports({
      GetService: name => {
        assert.ok(name in services, `Unexpected window service ${name}`)
        return services[name]
      },
      AddCommand: command => commands.set(command.id, command),
      AddPanel: panel => { assert.equal(panel.pane, "side"); counts.panel++ },
      AddSlot: slot => { assert.equal(slot.at, "window.bottom"); counts.slot++ },
      AddSetting: () => { counts.setting++ },
    })
    assert.deepEqual(counts, { panel: 1, slot: 1, setting: 3 })
    return commands
  }
  const first = registerWindow()
  const second = registerWindow()
  assert.equal(secureWrites, 0)
  first.get("open").run()
  await first.get("configure").run()
  assert.equal(secureWrites, 0)
  confirmed = true
  await second.get("configure").run()
  assert.equal(secureWrites, 1)
  assert.equal(stores.get("connection-revision").Get(), 1)
  assert.equal(stores.get("snapshot").Get().status, "Connecting")
  assert.equal(JSON.stringify([...stores.values()].map(store => store.Get())).includes("fixture-secret"), false)
  assert.deepEqual(toasts, [])
})
