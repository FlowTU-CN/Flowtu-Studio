import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {realpathSync,mkdtempSync,rmSync} from 'node:fs'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const require=createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json',import.meta.url))))
const dir=mkdtempSync(join(tmpdir(),'flowtu-analysis-api-')),outfile=join(dir,'api.mjs')
require('esbuild').buildSync({entryPoints:[fileURLToPath(new URL('../src/flowtu/studio-audio-analysis.ts',import.meta.url))],outfile,bundle:true,format:'esm',platform:'browser',logLevel:'silent'})
const {runAudioAnalysis,fetchAnalysisCapabilities,analysisEnabled}=await import(pathToFileURL(outfile).href)
test.after(()=>rmSync(dir,{recursive:true,force:true}))
const kinds=[{kind:'chords'},{kind:'tempo'},{kind:'midi',mode:'direct'},{kind:'midi',mode:'stems'},{kind:'stem_separation',model:'htdemucs'},{kind:'stem_separation',model:'htdemucs-jx'},{kind:'bpm_detection'}]
const caps={capabilities:kinds.map(s=>({...s,enabled:true})),limits:{maxAudioBytes:10000,maxWaitSeconds:1,pollIntervalMs:250}}
const liveCaps={
 kinds:[
  {kind:'chords',mode:'direct',maxDurationSeconds:900,minSampleRate:8000,enabled:false},
  {kind:'tempo',mode:'direct',maxDurationSeconds:900,minSampleRate:8000,enabled:false},
  {kind:'midi',mode:'direct',maxDurationSeconds:900,minSampleRate:8000,enabled:false},
  {kind:'midi',mode:'stems',maxDurationSeconds:600,minSampleRate:8000,enabled:false},
  {kind:'stem_separation',mode:'direct',models:['htdemucs','htdemucs-jx'],maxDurationSeconds:900,minSampleRate:8000,enabled:false},
  {kind:'bpm_detection',mode:'direct',maxDurationSeconds:900,minSampleRate:11025,enabled:false}
 ],
 limits:{maxActivePerAccount:2,maxRunSeconds:2100,pollIntervalMs:1000},
 upload:{contentType:'audio/wav',maxBytes:268435456,maxDurationSeconds:900}
}
const env=data=>Response.json({ok:true,data})
const key='aa-qa-fixture'
const wav=new ArrayBuffer(48),view=new DataView(wav)
const ascii=(o,s)=>[...s].forEach((c,i)=>view.setUint8(o+i,c.charCodeAt(0)))
ascii(0,'RIFF');view.setUint32(4,40,true);ascii(8,'WAVEfmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,44100,true);view.setUint32(28,88200,true);view.setUint16(32,2,true);view.setUint16(34,16,true);ascii(36,'data');view.setUint32(40,4,true)
async function fixture(fn){
 const fetch=globalThis.fetch,storage=globalThis.localStorage
 globalThis.localStorage={getItem:()=> 'fixture-token'}
 const calls=[]
 try {await fn(calls)}finally{await new Promise(setImmediate);globalThis.fetch=fetch;if(storage===undefined)delete globalThis.localStorage;else globalThis.localStorage=storage}
}
function mock(calls,handler){globalThis.fetch=async(path,init={})=>{
 assert.ok(path.startsWith('/api/e/me/studio/'));assert.equal(init.credentials,'same-origin');assert.equal(init.headers.Authorization,'Bearer fixture-token');assert.ok(init.signal)
 calls.push({path,init})
 if(path.endsWith('/analysis-capabilities'))return env(caps)
 if(path.endsWith('/analysis-audios'))return env({audioKey:'au-qa-fixture'})
 if(init.method==='DELETE')return env({analysisKey:key,status:'cancelled',cancelled:true})
 return handler(path,init)
}}
const opts=()=>({signal:new AbortController().signal,wait:async()=>{}})
test('the deployed capability shape preserves flags, upload limits and polling settings',()=>fixture(async calls=>{
 globalThis.fetch=async(path,init)=>{calls.push({path,init});return env(liveCaps)}
 const parsed=await fetchAnalysisCapabilities()
 assert.deepEqual(parsed.limits,{maxAudioBytes:268435456,maxDurationSeconds:900,maxWaitSeconds:2100,pollIntervalMs:1000})
 assert.equal(parsed.capabilities.length,6)
 for(const spec of kinds){
  assert.equal(analysisEnabled(parsed,spec),false)
  await assert.rejects(runAudioAnalysis(spec,wav,{...opts(),capabilities:parsed}),e=>e.code==='unavailable')
 }
 assert.equal(calls.length,1)
 assert.equal(calls[0].path,'/api/e/me/studio/analysis-capabilities')
}))
test('a live mode enforces its own duration and a live stem row enables both configured models',()=>fixture(async calls=>{
 const active={...liveCaps,kinds:liveCaps.kinds.map(c=>({...c,enabled:c.kind==='midi'&&c.mode==='stems'||c.kind==='stem_separation'}))}
 globalThis.fetch=async(path,init)=>{calls.push({path,init});return env(active)}
 const parsed=await fetchAnalysisCapabilities()
 assert.equal(analysisEnabled(parsed,{kind:'midi',mode:'direct'}),false)
 for(const model of ['htdemucs','htdemucs-jx'])assert.equal(analysisEnabled(parsed,{kind:'stem_separation',model}),true)
 await assert.rejects(runAudioAnalysis({kind:'midi',mode:'stems'},wav,{...opts(),durationSeconds:650,capabilities:parsed}),e=>e.code==='audio_too_long')
 const highRate={capabilities:[{kind:'bpm_detection',enabled:true,minSampleRate:48000}]}
 assert.equal(analysisEnabled(highRate,{kind:'bpm_detection'}),false)
 await assert.rejects(runAudioAnalysis({kind:'bpm_detection'},wav,{...opts(),capabilities:highRate}),e=>e.code==='unavailable')
 assert.equal(calls.length,1)
}))
for(const spec of kinds)test('upload, submit and poll '+JSON.stringify(spec),()=>fixture(async calls=>{
 let polls=0,submitted,states=[]
 mock(calls,(path,init)=>{
  if(init.method==='POST'){submitted=JSON.parse(init.body);return env({analysisKey:key,status:'queued'})}
  return env({analysisKey:key,status:++polls===1?'running':'succeeded',result:{kind:spec.kind}})
 })
 const result=await runAudioAnalysis(spec,wav,{...opts(),onState:s=>states.push(s.status)})
 assert.deepEqual(result,{kind:spec.kind});assert.equal(submitted.audioKey,'au-qa-fixture');assert.equal(submitted.clientRequestId.length,36)
 for(const [k,v] of Object.entries(spec))assert.equal(submitted[k],v)
 assert.equal(submitted.mode,spec.mode??'direct')
 assert.deepEqual(states,['queued','running','succeeded']);assert.equal(calls.filter(c=>c.init.method==='DELETE').length,0)
 assert.equal(calls.filter(c=>c.path.endsWith('/analysis-audios')).length,1)
}))
test('submit retry reuses exact body and request id without re-uploading',()=>fixture(async calls=>{
 const bodies=[]
 mock(calls,(_,init)=>{bodies.push(init.body);if(bodies.length===1)throw new TypeError('network');return env({analysisKey:key,status:'succeeded',result:{bpm:90}})})
 assert.deepEqual(await runAudioAnalysis({kind:'bpm_detection'},wav,opts()),{bpm:90})
 assert.equal(bodies.length,2);assert.equal(bodies[0],bodies[1]);assert.equal(calls.filter(c=>c.path.endsWith('/analysis-audios')).length,1)
}))
test('cancellation during accepted submit learns the key and DELETE uses independent live signal',()=>fixture(async calls=>{
 const controller=new AbortController()
 mock(calls,(_,init)=>{if(init.method==='POST'){controller.abort();return env({analysisKey:key,status:'queued'})}throw Error('unexpected poll')})
 await assert.rejects(runAudioAnalysis({kind:'chords'},wav,{signal:controller.signal,wait:async()=>{}}),e=>e.name==='AbortError')
 const cancelled=calls.filter(c=>c.init.method==='DELETE');assert.equal(cancelled.length,1);assert.equal(cancelled[0].init.signal.aborted,false)
}))
test('abort in queue stops polling and sends only one DELETE',()=>fixture(async calls=>{
 const controller=new AbortController()
 mock(calls,()=>env({analysisKey:key,status:'queued'}))
 await assert.rejects(runAudioAnalysis({kind:'tempo'},wav,{signal:controller.signal,wait:async()=>controller.abort()}),e=>e.name==='AbortError')
 assert.equal(calls.filter(c=>c.init.method==='DELETE').length,1);assert.equal(calls.filter(c=>c.path.endsWith(key)&&c.init.method!=='DELETE').length,0)
}))
test('changed project or account discards result and retires running task',()=>fixture(async calls=>{
 let valid=true
 mock(calls,(_,init)=>{if(init.method==='POST'){valid=false;return env({analysisKey:key,status:'running'})}throw Error('unexpected')})
 await assert.rejects(runAudioAnalysis({kind:'chords'},wav,{...opts(),valid:()=>valid}),e=>e.code==='stale_context')
 assert.equal(calls.filter(c=>c.init.method==='DELETE').length,1)
}))
test('terminal failure/cancel and malformed task never write results or keep polling',()=>fixture(async calls=>{
 for(const status of ['failed','cancelled','unknown']){
  calls.length=0;mock(calls,()=>env({analysisKey:key,status,errorCode:'worker_failed',message:'failed'}))
  await assert.rejects(runAudioAnalysis({kind:'tempo'},wav,opts()),e=>status==='failed'?e.code==='worker_failed':status==='cancelled'?e.name==='AbortError':e.code==='invalid_task')
  assert.equal(calls.filter(c=>c.path.endsWith(key)).length,0)
 }
}))
test('missing capability or upload limits block POST; malformed capabilities stay unavailable',()=>fixture(async calls=>{
 mock(calls,()=>{throw Error('must not submit')})
 for(const options of [{capabilities:{capabilities:[]}},{capabilities:{...caps,limits:{maxAudioBytes:44}}},{durationSeconds:100,capabilities:{...caps,limits:{maxDurationSeconds:2}}}])
  await assert.rejects(runAudioAnalysis({kind:'chords'},wav,{...opts(),...options}))
 assert.equal(calls.filter(c=>c.init.method==='POST').length,0)
 globalThis.fetch=async()=>env({models:[]});await assert.rejects(fetchAnalysisCapabilities(),e=>e.code==='invalid_capabilities')
 globalThis.fetch=async()=>env({...liveCaps,upload:{contentType:'audio/ogg'}})
 await assert.rejects(fetchAnalysisCapabilities(),e=>e.code==='invalid_capabilities')
 assert.equal(analysisEnabled(caps,{kind:'midi',mode:'direct'}),true)
}))
test('plain 401 and JSON 402 preserve semantic errors and do not retry',()=>fixture(async calls=>{
 for(const status of [401,402]){
  let count=0;globalThis.fetch=async()=>{count++;return status===401?new Response('unauthorized',{status}):Response.json({ok:false,error:'insufficient_credits',message:'credits'},{status})}
  await assert.rejects(runAudioAnalysis({kind:'chords'},wav,opts()),e=>e.status===status)
  assert.equal(count,1)
 }
}))
test('bounded queue timeout retires task instead of leaving background work',()=>fixture(async calls=>{
 mock(calls,()=>env({analysisKey:key,status:'running'}))
 await assert.rejects(runAudioAnalysis({kind:'chords'},wav,opts()),e=>e.code==='analysis_timeout')
 assert.equal(calls.filter(c=>c.init.method==='DELETE').length,1)
}))

test('pagehide cancels polling and sends a keepalive DELETE',()=>fixture(async calls=>{
 const add=globalThis.addEventListener,remove=globalThis.removeEventListener,target=new EventTarget()
 globalThis.addEventListener=target.addEventListener.bind(target);globalThis.removeEventListener=target.removeEventListener.bind(target)
 try{
  mock(calls,()=>env({analysisKey:key,status:'running'}))
  await assert.rejects(runAudioAnalysis({kind:'chords'},wav,{...opts(),wait:async()=>target.dispatchEvent(new Event('pagehide'))}),e=>e.name==='AbortError')
  const deletes=calls.filter(c=>c.init.method==='DELETE');assert.equal(deletes.length,1);assert.equal(deletes[0].init.keepalive,true);assert.equal(deletes[0].init.signal.aborted,false)
 }finally{if(add===undefined)delete globalThis.addEventListener;else globalThis.addEventListener=add;if(remove===undefined)delete globalThis.removeEventListener;else globalThis.removeEventListener=remove}
}))

test('invalid WAV headers never reach upload',()=>fixture(async calls=>{
 mock(calls,()=>{throw Error('must not submit')})
 await assert.rejects(runAudioAnalysis({kind:'chords'},new ArrayBuffer(48),opts()),/PCM16 WAV/)
 assert.equal(calls.filter(c=>c.init.method==='POST').length,0)
}))
