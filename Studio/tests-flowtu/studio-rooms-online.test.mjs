import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {request} from 'node:http'
import {mkdir,mkdtemp,rm,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createStudioOnline} from '../server/studio-online.mjs'

async function online(t,origin){
    const tmp=await mkdtemp(join(tmpdir(),'flowtu-rooms-'))
    const dist=join(tmp,'dist')
    t.after(()=>rm(tmp,{recursive:true,force:true}))
    for(const path of ['assets','wasm-engine/wasm','flowtu-simple'])
        await mkdir(join(dist,path),{recursive:true})
    const fixture={
        'index.html':'Studio','assets/project-7.js':'runtime','assets/project-7.js.map':'map',
        'wasm-engine/wasm/engine.wasm':'wasm','flowtu-simple/lead.mp3':'sample',
        'source.html':'source','flowtu-source.tar.gz':'archive','.env':'hidden','../outside.js':'outside'
    }
    for(const [path,data] of Object.entries(fixture))await writeFile(join(dist,path),data)
    await symlink(join(tmp,'outside.js'),join(dist,'assets/alias.js'))
    const server=createStudioOnline({origin,dist}).listen(0,'127.0.0.1')
    await once(server,'listening')
    t.after(()=>{server.shutdown();server.closeAllConnections()})
    return (path,headers={},body,method=body?'POST':'GET')=>new Promise((resolve,reject)=>{
        const req=request({hostname:'127.0.0.1',port:server.address().port,path,headers,method},res=>{
            let text=''
            res.on('data',chunk=>{text+=chunk})
            res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text}))
            res.on('error',reject)
        })
        req.on('error',reject)
        req.end(body&&JSON.stringify(body))
    })
}

test('standalone server serves isolated Studio, runtime binaries and seekable audio only',async t=>{
    const get=await online(t)
    for(const path of ['/','/?mode=simple','/create?mode=pro','/index.html']){
        const page=await get(path)
        assert.equal(page.status,200)
        assert.equal(page.text,'Studio')
        assert.equal(page.headers['cross-origin-opener-policy'],'same-origin')
        assert.equal(page.headers['cross-origin-embedder-policy'],'require-corp')
        assert.equal(page.headers['cross-origin-resource-policy'],'same-origin')
        assert.equal(page.headers['x-content-type-options'],'nosniff')
    }
    assert.equal((await get('/assets/project-7.js')).text,'runtime')
    assert.equal((await get('/wasm-engine/wasm/engine.wasm')).headers['content-type'],'application/wasm')
    const audio='/flowtu-simple/lead.mp3'
    const part=await get(audio,{Range:'bytes=1-3'})
    assert.equal(part.status,206)
    assert.equal(part.text,'amp')
    assert.equal(part.headers['content-range'],'bytes 1-3/6')
    assert.equal((await get(audio,{Range:'bytes=4-'})).text,'le')
    assert.equal((await get(audio,{Range:'bytes=-2'})).text,'le')
    assert.equal((await get(audio,{Range:'bytes=6-'})).status,416)
    assert.equal((await get(audio,{},undefined,'HEAD')).text,'')
    assert.equal((await get('/',{Host:'wrong.invalid'})).status,403)
    for(const path of ['/source.html','/flowtu-source.tar.gz','/assets/project-7.js.map',
        '/assets/alias.js','/assets/../../outside.js','/assets/%2e%2e/%2e%2e/outside.js',
        '/%2eenv','/.env','/src/main.ts','/server/studio-rooms.mjs','/@vite/client',
        '/api/flowtu/music','/api/flowtu/agent','/api/flowtu/score-vision','/dist/','//index.html']){
        assert.equal((await get(path)).status,404,path)
    }
    assert.equal((await get('/api/flowtu/agent',{},{})).status,404)
})

test('HTTPS reverse proxy must preserve host and exact origin for all writes',async t=>{
    const origin='https://studio.invalid'
    const get=await online(t,origin)
    const headers={Host:'studio.invalid',Origin:origin,'Content-Type':'application/json'}
    const post=(path,more={})=>get('/api/flowtu/rooms/'+path,{...headers,...more},{name:'A'})
    assert.equal((await get('/')).status,403)
    assert.equal((await get('/',{Host:headers.Host})).status,200)
    assert.equal((await post('create',{Origin:'http://studio.invalid'})).status,403)
    assert.equal((await post('create',{'Sec-Fetch-Site':'cross-site'})).status,403)
    assert.equal((await post('create',{Host:'127.0.0.1'})).status,403)
    const owner=await post('create')
    assert.equal(owner.status,201)
    assert.match(owner.headers['cache-control'],/no-store/)
    assert.equal((await post('end',{Authorization:'Bearer '+JSON.parse(owner.text).token})).status,200)
})

