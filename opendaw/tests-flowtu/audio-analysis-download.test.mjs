import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {realpathSync,mkdtempSync,rmSync} from 'node:fs'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const require=createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json',import.meta.url))))
const dir=mkdtempSync(join(tmpdir(),'flowtu-analysis-wave-')),outfile=join(dir,'audio.mjs')
require('esbuild').buildSync({entryPoints:[fileURLToPath(new URL('../src/flowtu/analysis-audio.ts',import.meta.url))],outfile,bundle:true,format:'esm',platform:'browser',logLevel:'silent'})
const {downloadAnalysisStems,stemWaveInfo,encodeAnalysisWav}=await import(pathToFileURL(outfile).href)
test.after(()=>rmSync(dir,{recursive:true,force:true}))
function wav(frames=100,rate=44100){const b=new ArrayBuffer(44+frames*2),v=new DataView(b),w=(o,s)=>[...s].forEach((c,i)=>v.setUint8(o+i,c.charCodeAt(0)));w(0,'RIFF');v.setUint32(4,b.byteLength-8,true);w(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);w(36,'data');v.setUint32(40,frames*2,true);return b}
const names=['vocals','other','drums','bass'],stems=()=>names.map(name=>({name,audioBytes:244,downloadUrl:name==='drums'?'/api/e/me/stems/drums.wav':'https://cdn.example/stems/'+name+'.wav'}))
async function fixture(fn){const {fetch,location,localStorage}=globalThis;globalThis.location={href:'https://test.example/studio/create',origin:'https://test.example'};globalThis.localStorage={getItem:()=> 'qa-token'};try{await fn()}finally{globalThis.fetch=fetch;if(location===undefined)delete globalThis.location;else globalThis.location=location;if(localStorage===undefined)delete globalThis.localStorage;else globalThis.localStorage=localStorage}}
test('download four stems in canonical order; auth only reaches same-origin gateway',()=>fixture(async()=>{
 const requests=[];globalThis.fetch=async(url,init)=>{requests.push({url:url.href,init});return new Response(wav(),{headers:{'content-type':'audio/wav'}})}
 const result=await downloadAnalysisStems({stems:stems()},new AbortController().signal)
 assert.deepEqual(result.map(s=>s.name),['drums','bass','other','vocals']);assert.equal(requests[0].init.headers.Authorization,'Bearer qa-token');assert.equal(requests[0].init.credentials,'same-origin')
 for(const r of requests.slice(1)){assert.equal(r.init.headers.Authorization,undefined);assert.equal(r.init.credentials,'omit')}
 assert.deepEqual(stemWaveInfo(result[0].audio),{frames:100,channels:1})
}))
test('missing stems, wrong size, non-WAV, unsupported rate and misalignment reject before import',()=>fixture(async()=>{
 await assert.rejects(downloadAnalysisStems({stems:stems().slice(0,3)},new AbortController().signal),/four stems/)
 for(const buffer of [new ArrayBuffer(44),wav(99),wav(100,48000)]){
  globalThis.fetch=async()=>new Response(buffer,{headers:{'content-type':'audio/wav'}})
  await assert.rejects(downloadAnalysisStems({stems:stems()},new AbortController().signal))
 }
 let n=0;const list=stems();list.find(s=>s.name==='bass').audioBytes=246;globalThis.fetch=async()=>new Response(wav(++n===2?101:100),{headers:{'content-type':'audio/wav'}})
 await assert.rejects(downloadAnalysisStems({stems:list},new AbortController().signal),/aligned/)
}))
test('PCM16 encoding preserves duration and rejects invalid samples or cancellation',async()=>{
 const signal=new AbortController().signal,encoded=await encodeAnalysisWav([new Float32Array(4410).fill(.1)],44100,signal)
 assert.deepEqual(stemWaveInfo(encoded),{frames:4410,channels:1})
 await assert.rejects(encodeAnalysisWav([new Float32Array([NaN])],44100,signal),/Invalid/)
 const c=new AbortController();c.abort();await assert.rejects(encodeAnalysisWav([new Float32Array(4)],44100,c.signal),e=>e.name==='AbortError')
})
