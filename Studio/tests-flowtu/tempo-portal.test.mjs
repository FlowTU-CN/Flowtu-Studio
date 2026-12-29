import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {tempoPortalMiddleware} from '../analysis-local/tempo-portal.mjs'

test('development tempo uses platform jobs only for local direct tempo sessions',async t=>{
    const dir=await mkdtemp(join(tmpdir(),'studio-tempo-'))
    const file=join(dir,'session.json')
    await writeFile(file,JSON.stringify({Authorization:'Bearer fixture-user'}))
    const bridge=tempoPortalMiddleware(file)
    const server=createServer((req,res)=>bridge(req,res,()=>res.writeHead(404).end()))
    t.after(async()=>{server.close();await unlink(file);await rmdir(dir)})
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    const origin='http://127.0.0.1:'+server.address().port
    const client=globalThis.fetch
    const root='/api/e/me/studio/',session='/api/flowtu/analysis/tempo-session'
    const audioKey='au-1234567890abcdef',analysisKey='aa-0123456789abcdef'
    const task={audioKey,clientRequestId:'9c786edd-28ab-4456-aa89-aeb8108eca77',kind:'tempo',mode:'direct'}
    const calls=[]
    const wav=Buffer.alloc(64,42)
    t.mock.method(globalThis,'fetch',async(url,options)=>{
        assert.ok(url.startsWith('https://test0629.flowtu.cn'+root))
        assert.equal(options.headers.Authorization,'Bearer fixture-user')
        assert.equal(options.redirect,'error')
        const path=new URL(url).pathname.slice(root.length)
        calls.push(path)
        const ok=data=>Response.json({ok:true,data})
        if(path==='analysis-capabilities')return ok({kinds:[{...task,enabled:true,creditCost:0}],upload:{maxBytes:1024}})
        if(path==='analysis-audios'){
            const parts=[]
            for await(const part of options.body)parts.push(part)
            assert.deepEqual(Buffer.concat(parts),wav)
            assert.equal(options.headers['Content-Type'],'audio/wav')
            return ok({audioKey})
        }
        if(path==='audio-analyses'){
            assert.deepEqual(JSON.parse(options.body),task)
            return ok({kind:'tempo',analysisKey})
        }
        assert.equal(path,'audio-analyses/'+analysisKey)
        return ok({analysisKey,kind:'tempo',status:'succeeded',result:{beats:[0,.5],bpm:120}})
    })
    let id='start'
    const send=(path,body,extra={})=>client(origin+path,{method:body?'POST':'GET',body,
        headers:{origin,'sec-fetch-site':'same-origin','x-flowtu-tempo':id,
            'content-type':body===wav?'audio/wav':'application/json',...extra}})
    assert.equal((await send(session,undefined,{'sec-fetch-site':'cross-site'})).status,403)
    const hello=await (await send(session)).json()
    assert.deepEqual(Object.keys(hello),['id'])
    id=hello.id
    assert.equal((await send(root+'analysis-audios',wav)).status,400)
    assert.equal((await send(root+'analysis-capabilities')).status,200)
    assert.equal((await send(root+'analysis-audios',wav)).status,200)
    assert.equal((await send(root+'audio-analyses',JSON.stringify({...task,kind:'chords'}))).status,403)
    assert.equal((await send(root+'audio-analyses/'+analysisKey)).status,403)
    assert.equal((await send(root+'audio-analyses',JSON.stringify(task))).status,200)
    const result=await (await send(root+'audio-analyses/'+analysisKey)).json()
    assert.deepEqual(result.data.result,{beats:[0,.5],bpm:120})
    await writeFile(file,JSON.stringify({Authorization:'Bearer changed-user'}))
    assert.equal((await send(root+'audio-analyses/'+analysisKey)).status,401)
    assert.deepEqual(calls,['analysis-capabilities','analysis-audios','audio-analyses','audio-analyses/'+analysisKey])
})
