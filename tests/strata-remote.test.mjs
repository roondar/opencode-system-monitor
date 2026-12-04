import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSnapshot, parseMetrics, remoteOptions, collectStrata } from '../src/strata.ts'
const GiB = 2 ** 30
const fixture = { schema_version: 1, model: { id: 'qwen\u001b[31m', loaded: true, context: 524288 }, ram: { used: 32*GiB, total: 64*GiB }, devices: [{ index: 0, name: 'AMD', util: 0, mem_used: 12*GiB, mem_total: 16*GiB, temp: 65, power: 120 }], rates: { answer_tok_s: 38.5, prefill_tok_s: 900 }, work: { active: 1, queued: 0 } }
const options = remoteOptions({ source: 'strata' }, {})
const env = { STRATA_MONITOR_KEY: 'test-only' }
const json = (v, status=200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })
test('real contract names and zero semantics', () => { const s = parseSnapshot(fixture); assert.equal(s.ram.percent, 50); assert.equal(s.devices[0].vram.percent, 75); assert.equal(s.devices[0].util, 0); assert.equal(s.decode, 38.5); assert.equal(s.queued, 0); assert.ok(!s.model.includes('\u001b')) })
test('missing metrics are not zero', () => { const s = parseSnapshot({schema_version:1}); assert.equal(s.ram.percent,null); assert.equal(s.decode,null); assert.deepEqual(s.devices,[]) })
test('schema mismatch/status only rejected', () => { assert.throws(()=>parseSnapshot({schema_version:2})); assert.throws(()=>parseSnapshot({schema_version:1,source:'status-only'})) })
test('selected device order and duplicate readings', () => { const s = parseSnapshot({...fixture, topology:{selected_devices:[3,0]}, devices:[fixture.devices[0],fixture.devices[0]]}); assert.deepEqual(s.devices.map(d=>[d.index,d.util]), [[3,null],[0,null]]) })
test('remote config safe defaults and no cleartext remote', () => { assert.equal(remoteOptions({},{}),null); assert.equal(options.refreshMs,2000); assert.throws(()=>remoteOptions({source:'strata',endpoint:'http://192.168.1.142:8080/v1/telemetry'},{})); assert.throws(()=>remoteOptions({source:'strata',endpoint:'https://x/v1/telemetry?secret=a'},{})); assert.equal(remoteOptions({source:'strata',endpoint:'https://x/v1/telemetry',refreshMs:50},{}).refreshMs,1000) })
test('authenticated GET; redirects blocked', async()=>{const r=await collectStrata(options,undefined,async(url,init)=>{assert.equal(url,options.endpoint);assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,'Bearer test-only');return json(fixture)},env);assert.equal(r.status,'Online');assert.equal(r.snapshot.decode,38.5)})
test('401, 403, 404 no fallback', async()=>{for(const status of [401,403,404]){let calls=0;const r=await collectStrata(options,undefined,async()=>{calls++;return json({},status)},env);assert.equal(calls,1);assert.equal(r.snapshot,null);assert.equal(r.status,status===404?'API v1 unavailable':'Auth denied')}})
test('missing key does not call server',async()=>{let calls=0;const r=await collectStrata(options,undefined,async()=>{calls++;return json(fixture)},{});assert.equal(calls,0);assert.equal(r.snapshot,null)})
test('malformed and oversized payloads',async()=>{for(const response of [new Response('not json',{headers:{'content-type':'application/json'}}),new Response('x'.repeat(2*1024*1024+1),{headers:{'content-type':'application/json'}})]){assert.equal((await collectStrata(options,undefined,async()=>response,env)).snapshot,null)}})
test('failed connection and cancellation clear snapshot',async()=>{const c=new AbortController();c.abort();assert.equal((await collectStrata(options,c.signal,async()=>{throw Error('private detail')},env)).snapshot,null);assert.equal((await collectStrata(options,undefined,async()=>{throw Error('private detail')},env)).status,'Offline / invalid data')})

const legacy = { engine: { model: 'example-model', max_context: 524288 }, live: { state: 'generating', phase: 'thinking', queued: 0, prompt_tokens: 200000, reused: 199000, tok_s: 64, prefill_tok_s_mean: 618 }, hardware: { cpu: 58.7, gpu_util: 98, gpu_mem_used: 15*GiB, gpu_mem_total: 16*GiB, gpu_temp: 59, gpu_power: 175, ram_used: 48*GiB, ram_total: 64*GiB }, hardware_static: { gpu_count: 1, gpu_name: 'AMD' } }
test('legacy dashboard CPU, prompt and cache reuse', () => { const s=parseMetrics(legacy); assert.equal(s.cpu,58.7); assert.equal(s.prompt,200000); assert.equal(s.reused,199000); assert.equal(s.context,524288); assert.equal(s.ram.percent,75); assert.equal(s.devices[0].util,98); assert.equal(s.decode,64); assert.equal(s.prefill,618); assert.equal(s.active,null) })
test('legacy idle does not show stale live rates', () => { const s=parseMetrics({...legacy,live:{...legacy.live,state:'idle'}}); assert.equal(s.prompt,null); assert.equal(s.reused,null); assert.equal(s.decode,null); assert.equal(s.prefill,null) })
test('legacy aggregate is not attributed to multi-GPU or unknown count', () => { for(const count of [2,undefined]) assert.deepEqual(parseMetrics({...legacy,hardware_static:{gpu_count:count}}).devices,[]) })
test('explicit legacy endpoint chooses inference credential and parser', async()=>{ const o=remoteOptions({source:'strata',endpoint:'http://127.0.0.1:18080/metrics'},{}); assert.equal(o.keyEnv,'STRATA_API_KEY'); const r=await collectStrata(o,undefined,async(url,init)=>{assert.equal(url,o.endpoint);assert.equal(init.headers.Authorization,'Bearer fixture-key');return json(legacy)},{STRATA_API_KEY:'fixture-key'}); assert.equal(r.snapshot.cpu,58.7) })
test('legacy invalid payload and v1 schema cannot masquerade as metrics',()=>{assert.throws(()=>parseMetrics({}));assert.throws(()=>parseMetrics({...legacy,schema_version:1}));assert.equal(parseMetrics({...legacy,hardware:{cpu:101}}).cpu,null)})

test('last completed request statistics are distinct from prompt reuse', () => {
  const s = parseMetrics({ ...legacy, requests: [
    { time: 4, finish: 'stop', hit_rate: 0.911, drafts_offered: 100, drafts_accepted: 69 },
    { time: 3, finish: 'stop', hit_rate: 0.5, drafts_offered: 10, drafts_accepted: 5 },
  ] })
  assert.equal(s.expertHit, 91.10000000000001)
  assert.equal(s.draftAccept, 69)
  assert.equal(s.reused, 199000)
})

test('missing or inconsistent completed request statistics remain unknown', () => {
  const s = parseMetrics({ ...legacy, requests: [{ time: 4, finish: 'stop', hit_rate: 2, drafts_offered: 5, drafts_accepted: 6 }] })
  assert.equal(s.expertHit, null)
  assert.equal(s.draftAccept, null)
})

test('can read the existing OpenCode credential without leaking it', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = await mkdtemp(join(tmpdir(), 'strata-test-'))
  try {
    const path = join(dir, 'config.json')
    await writeFile(path, JSON.stringify({ providers: { strata: { settings: { apiKey: 'fixture-only' } } } }), { mode: 0o600 })
    const opts = remoteOptions({source:'strata',endpoint:'http://127.0.0.1:18080/metrics',keyConfig:path},{})
    const result = await collectStrata(opts, undefined, async (_, init) => { assert.equal(init.headers.Authorization,'Bearer fixture-only'); return json(legacy) }, {})
    assert.equal(result.status, 'Online')
  } finally { await rm(dir, {recursive:true,force:true}) }
})


test('remote HTTP requires an explicit opt-in', () => {
  const endpoint = 'http://192.168.1.142:8080/metrics'
  assert.throws(() => remoteOptions({source:'strata',endpoint},{}))
  assert.equal(remoteOptions({source:'strata',endpoint,allowInsecureHttp:true},{}).endpoint, endpoint)
  assert.throws(() => remoteOptions({source:'strata',endpoint:'http://user:pass@192.168.1.142:8080/metrics',allowInsecureHttp:true},{}))
})
