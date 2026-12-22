import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'

test('Standalone analysis preserves manual edits, applies tempo maps and imports multi-part MIDI with GM instruments and undo',()=>{
    const require=createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json',import.meta.url))))
    const {buildSync}=require('esbuild'),dir=mkdtempSync(join(tmpdir(),'studio-analysis-'))
    try {
        const outfile=join(dir,'lanes.mjs')
        buildSync({entryPoints:[fileURLToPath(new URL('./studio-analysis.fixture.ts',import.meta.url))],
            define:{'import.meta.env.BASE_URL':'"/"'},outfile,bundle:true,platform:'node',format:'esm',loader:{'.css':'empty'},logLevel:'silent'})
        assert.match(execFileSync(process.execPath,[outfile],{encoding:'utf8'}),/STUDIO_ANALYSIS_OK/)
    } finally {rmSync(dir,{recursive:true,force:true})}
})

import {createServer} from 'node:http'
import {studioAnalysisMiddleware} from '../analysis-local/studio-analysis.mjs'

test('local analysis restricts origin, input type, file size, HTTP method and paths',async()=>{
    const middleware=studioAnalysisMiddleware()
    const server=createServer((req,res)=>middleware(req,res,()=>{res.writeHead(404).end()}))
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    const origin='http://127.0.0.1:'+server.address().port
    const url=origin+'/api/chord-analysis'
    const post=(headers,body='not a wav')=>fetch(url,{method:'POST',headers,body})
    try{
        const status=await (await fetch(origin+'/api/flowtu/analysis/status')).json()
        assert.deepEqual(Object.keys(status),['chord-analysis','beat-calibration','dettato'])
        assert.equal((await fetch(url)).status,405)
        assert.equal((await fetch(url+'/analyze.py')).status,404)
        assert.equal((await post({origin:'https://example.org'})).status,403)
        assert.equal((await post({})).status,403)
        assert.equal((await post({origin,'x-forwarded-host':'example.org'})).status,403)
        assert.equal((await post({origin})).status,415)
        if(status['chord-analysis'])assert.equal((await post({origin,'Content-Type':'audio/wav'})).status,400)
        const req={url:'/api/dettato',method:'POST',headers:{host:origin.slice(7),origin,'content-length':String(200*1024*1024),'content-type':'audio/wav'},socket:{remoteAddress:'127.0.0.1'}}
        let statusCode
        const res={setHeader(){},writeHead(status){statusCode=status},end(){}}
        await middleware(req,res,()=>{})
        assert.equal(statusCode,413)
        req.socket.remoteAddress='192.168.1.1'
        await middleware(req,res,()=>{})
        assert.equal(statusCode,403)
    }finally{server.close()}
})

import {detectTempo} from '../src/flowtu/analysis/tempo-detection.js'

test('browser-side tempo detection measures anti-phase stereo, distinguishes waltz accents and refuses silence',()=>{
    const rate=8000,raw=new ArrayBuffer(44+rate*12*4)
    const header=new DataView(raw)
    header.setUint16(22,2,true)
    header.setUint32(24,rate,true)
    assert.throws(()=>detectTempo(raw,120),/稳定拍点/)
    const data=new Int16Array(raw,44)
    for(let i=0;i<20;i++){
        const amplitude=i%3===0?22000:7600
        for(let j=0;j<80;j++){
            const at=2*(i*4800+j)
            data[at]=Math.sin(j*.27)*amplitude
            data[at+1]=-data[at]
        }
    }
    const detected=detectTempo(raw,120)
    assert.equal(detected.bpm,100)
    assert.equal(detected.meters[0].numerator,3)
    assert.equal(detected.meters[0].denominator,4)
    assert.deepEqual(detected.beats.slice(0,4),[0,.6,1.2,1.8])
})
