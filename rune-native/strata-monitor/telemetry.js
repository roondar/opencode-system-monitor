// Native Rune 1.15 telemetry normalization and bounded transport.
function obj(v){return v && typeof v==="object" && !Array.isArray(v)?v:{}}

function num(v){return typeof v==="number"&&Number.isFinite(v)&&v>=0?v:null}

function pct(v){const n=num(v);return n!==null&&n<=100?n:null}

function label(v,limit=100){return typeof v==="string"?v.replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g," ").trim().slice(0,limit):""}

function memory(u,t){const used=num(u),total=num(t);return {used,total,percent:used!==null&&total!==null&&total>0&&used<=total?100*used/total:null}}

function blank(source){return {source,state:"",phase:"",model:"",version:"",drafting:"",loaded:null,cpu:null,ram:memory(null,null),devices:[],context:null,prompt:null,reused:null,decode:null,decodeMean:null,prefill:null,active:null,queued:null,expertHit:null,draftAccept:null}}

function parseMetrics(raw){
  const d=obj(raw);
  if ("schema_version" in d || !d.hardware || !d.engine || !d.live || Array.isArray(d.hardware)||Array.isArray(d.engine)||Array.isArray(d.live)||typeof d.hardware!=="object"||typeof d.engine!=="object"||typeof d.live!=="object") throw Error("Unsupported metrics payload");
  const h=obj(d.hardware),hs=obj(d.hardware_static),e=obj(d.engine),l=obj(d.live);
  const generating=["generating","reading","prefill","thinking"].includes(l.state);
  let last={},lastTime=-1;
  if(Array.isArray(d.requests)) for(const item of d.requests){const r=obj(item),t=num(r.time);if(typeof r.finish==="string"&&t!==null&&t>lastTime){last=r;lastTime=t}}
  const hit=num(last.hit_rate),offered=num(last.drafts_offered),accepted=num(last.drafts_accepted),prompt=generating?num(l.prompt_tokens):null,reused=generating?num(l.reused):null;
  const s=blank("metrics");
  s.state=label(l.state,24);s.phase=label(l.phase,24);s.model=label(e.model);s.version=label(e.version,32);s.drafting=label(e.drafting,32);
  s.loaded=generating?true:null;s.cpu=pct(h.cpu);s.ram=memory(h.ram_used,h.ram_total);
  if(hs.gpu_count===1)s.devices=[{index:0,name:label(hs.gpu_name),util:pct(h.gpu_util),vram:memory(h.gpu_mem_used,h.gpu_mem_total),temp:num(h.gpu_temp),power:num(h.gpu_power)}];
  s.context=num(e.max_context);if(s.context===null)s.context=num(e.context);
  s.prompt=prompt;s.reused=prompt!==null&&reused!==null&&reused<=prompt?reused:null;
  s.decode=generating?num(l.tok_s):null;s.decodeMean=generating?num(l.tok_s_mean):null;s.prefill=generating?num(l.prefill_tok_s_mean):null;s.queued=num(l.queued);
  s.expertHit=hit!==null&&hit<=1?hit*100:null;s.draftAccept=offered!==null&&offered>0&&accepted!==null&&accepted<=offered?100*accepted/offered:null;
  return s
}

function parseSnapshot(raw){
  const d=obj(raw);
  if(d.schema_version!==1)throw Error("Unsupported schema");
  if(obj(d.quality).telemetry==="unavailable"||d.source==="status-only")throw Error("Telemetry unavailable");
  const m=obj(d.model),r=obj(d.ram),rates=obj(d.rates),w=obj(d.work),s=blank("v1"),rows=Array.isArray(d.devices)?d.devices.slice(0,16).map(obj):[];
  const devices=[];
  for(const row of rows){const i=num(row.index);if(i===null||!Number.isSafeInteger(i)||rows.filter(x=>x.index===i).length!==1)continue;devices.push({index:i,name:label(row.name),util:pct(row.util),vram:memory(row.mem_used,row.mem_total),temp:num(row.temp),power:num(row.power)})}
  const selected=obj(d.topology).selected_devices;
  if(Array.isArray(selected)&&selected.length>0){for(const i of selected.slice(0,16)){if(!Number.isSafeInteger(i)||i<0||s.devices.some(x=>x.index===i))continue;s.devices.push(devices.find(x=>x.index===i)||{index:i,name:"",util:null,vram:memory(null,null),temp:null,power:null})}}else s.devices=devices;
  s.model=label(m.id);s.loaded=typeof m.loaded==="boolean"?m.loaded:null;s.context=num(m.context);s.ram=memory(r.used,r.total);
  s.decode=num(rates.answer_tok_s);s.prefill=num(rates.prefill_tok_s);s.active=num(w.active);s.queued=num(w.queued);
  return s
}

function endpointInfo(value){
  if(typeof value!=="string"||value.length>2048)return null;
  // Conservative URL grammar; no credentials, query, fragments, encoded or dot segments.
  const m=/^(https?):\/\/([A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::([0-9]{1,5}))?(\/[A-Za-z0-9._~/-]+)$/.exec(value);
  if(!m||m[4].split("/").some(x=>x==="."||x==="..")||m[4].includes("//")||(m[3]&&(Number(m[3])<1||Number(m[3])>65535)))return null;
  const path=m[4],metrics=path.endsWith("/metrics");
  if(!metrics&&!path.endsWith("/v1/telemetry"))return null;
  const host=m[2].toLowerCase(),loopback=host==="127.0.0.1"||host==="localhost"||host==="[::1]";
  return {endpoint:value,metrics,insecure:m[1]==="http"&&!loopback}
}

function validKey(key){return typeof key==="string"&&key.length>0&&key.length<=2048&&/^[\x21-\x7e]+$/.test(key)}

function connection(raw){
  const data=obj(raw),info=endpointInfo(data.endpoint);
  return info&&validKey(data.key)&&(!info.insecure||data.allowInsecureHttp===true)?{endpoint:info.endpoint,key:data.key,metrics:info.metrics}:null
}

function supportsCurl(output) {
  const match = output && output.ok && /^curl (\d+)\.(\d+)\.\d+\b/.exec(output.stdout);
  return !!match && (Number(match[1]) > 8 || Number(match[1]) === 8 && Number(match[2]) >= 4);
}

function requestSpec(config){
  // curl reads headers from stdin; credentials never become command arguments.
  return {program:"curl",args:["-q","--silent","--show-error","--globoff","--noproxy","*","--proto","=http,https","--max-redirs","0","--connect-timeout","2","--max-time","3","--max-filesize","2097152","--request","GET","--header","@-","--write-out","\n%{http_code}\n%{content_type}","--url",config.endpoint],stdin:"Accept: application/json\nAuthorization: Bearer "+config.key+"\n",timeout:4}
}

function unavailable(status){return {status,snapshot:null}}

function parseResponse(output,metrics){
  if(!output||!output.ok)return unavailable(output&&(output.timedOut||output.code===28)?"Timeout":output&&output.code===63?"Response too large":"Offline / transport error");
  const stdout=output.stdout;
  if(typeof stdout!=="string"||stdout.length>2097152+512)return unavailable("Response too large");
  const last=stdout.lastIndexOf("\n"),prev=stdout.lastIndexOf("\n",last-1);
  if(prev<0||last<=prev)return unavailable("Invalid response");
  const status=Number(stdout.slice(prev+1,last)),type=stdout.slice(last+1).toLowerCase(),body=stdout.slice(0,prev);
  if(status===401||status===403)return unavailable("Auth denied");
  if(status>=300&&status<400)return unavailable("Redirect refused");
  if(status===404)return unavailable(metrics?"Metrics unavailable":"API v1 unavailable");
  if(status<200||status>=300||!Number.isInteger(status))return unavailable("HTTP "+(Number.isInteger(status)?status:"error"));
  if(body.length>2097152||!type.includes("application/json"))return unavailable("Invalid response");
  try{return {status:"Online",snapshot:metrics?parseMetrics(JSON.parse(body)):parseSnapshot(JSON.parse(body))}}catch{return unavailable("Offline / invalid data")}
}

module.exports = { parseMetrics, parseSnapshot, endpointInfo, validKey, connection, supportsCurl, requestSpec, unavailable, parseResponse };
