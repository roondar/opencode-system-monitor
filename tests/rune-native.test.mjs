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
