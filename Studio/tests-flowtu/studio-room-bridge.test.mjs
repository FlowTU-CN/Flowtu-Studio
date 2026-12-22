import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer,request} from 'node:http'
import {createInterface} from 'node:readline'
import {bridgeRooms,studioRoomBridgePlugin} from '../server/studio-room-bridge.mjs'
import {createStudioRooms} from '../server/studio-rooms.mjs'

const base='/api/flowtu/rooms/',local='127.0.0.1:4189',origin='https://studio.invalid'
async function listen(t,handler) {
    const server=createServer(handler).listen(0,'127.0.0.1')
    await once(server,'listening')
    t.after(()=>{server.close();server.closeAllConnections()})
    return server.address().port
}

// Connect solely to ephemeral loopback ports. Host/Origin simulate the two Studio entry points.
async function setup(t,{resolve=()=>origin,response}={}) {
    const calls=[],streams=[]
    const rooms=createStudioRooms({origin,inviteOrigin:origin})
    t.after(rooms.close)
    const gateway=await listen(t,(req,res)=>{
        calls.push({path:req.url,headers:req.headers})
        if(req.url===base+'stream')streams.push(res)
        if(response)return response(req,res)
        rooms(req,res,()=>res.writeHead(404).end())
    })
    const bridge=bridgeRooms(resolve,gateway)
    const studio=await listen(t,(req,res)=>{
        bridge(req,res,()=>res.writeHead(404,{'x-local-fallback':'1'}).end()).catch(()=>res.writeHead(500).end())
    })
    function send(path,{direct=false,member,data,headers={},method}={}){
        const binary=Buffer.isBuffer(data)
        const body=binary?data:JSON.stringify(data)
        method??=body===undefined?'GET':binary?'PUT':'POST'
        const fields={
            host:direct?new URL(origin).host:local,
            'sec-fetch-site':'same-origin',
            ...(method!=='GET'&&{origin:direct?origin:'http://'+local}),
            ...(member&&{authorization:'Bearer '+member.token}),
            ...(body!==undefined&&{'content-type':binary?'application/octet-stream':'application/json','content-length':Buffer.byteLength(body)}),
            ...headers
        }
        return new Promise((resolve,reject)=>{
            const req=request({hostname:'127.0.0.1',port:direct?gateway:studio,method,
                path:path.startsWith('/')?path:base+path,headers:fields},resolve)
            req.on('error',reject)
            req.setTimeout(4500,()=>req.destroy(Error('local test timed out')))
            req.end(body)
        })
    }
    async function call(path,opts,status=200){
        const res=await send(path,opts),chunks=[]
        for await(const chunk of res)chunks.push(chunk)
        assert.equal(res.statusCode,status,path)
        const bytes=Buffer.concat(chunks)
        const data=res.headers['content-type']?.includes('application/json')?JSON.parse(bytes):bytes
        return {data,headers:res.headers}
    }
    return {call,send,calls,streams}
}

test('a bridged Studio and a gateway guest share one room, project bytes and ordered updates',async t=>{
    const {call,send,calls,streams}=await setup(t)
    const {data:owner}=await call('create',{data:{name:'本机主持人'}},201)
    const snapshot=Buffer.from([0,255,0,34,8]),asset=Buffer.alloc(160*1024+1,218)
    await call('snapshot',{member:owner,data:snapshot},201)
    await call('assets/clip_A-6',{member:owner,data:asset},201)
    const {data:invite}=await call('invite',{member:owner,data:{role:'editor'}},201)
    assert.equal(invite.origin,origin)
    const data={name:'Guest',token:invite.token}
    const {data:guest}=await call('join',{direct:true,data})
    await call('join',{data},403)
    assert.deepEqual((await call('snapshot',{member:guest,direct:true})).data,snapshot)
    assert.deepEqual((await call('assets/clip_A-6',{member:guest})).data,asset)
    const {data:view}=await call('invite',{member:owner,data:{role:'viewer'}},201)
    const {data:viewer}=await call('join',{data:{name:'Listener',code:view.code}})
    await call('updates/forbidden',{member:viewer,data:snapshot},403)

    const stream=await send('stream',{member:owner})
    assert.equal(stream.statusCode,200)
    assert.match(stream.headers['content-type'],/application\/x-ndjson/)
    assert.equal(stream.headers['x-accel-buffering'],'no')
    const lines=createInterface({input:stream})[Symbol.asyncIterator]()
    const read=async()=>JSON.parse((await lines.next()).value)
    const first=await read()
    assert.equal(first.type,'state')
    assert.deepEqual(first.peers.map(p=>p.role),['owner','editor','viewer'])
    await call('presence',{member:guest,direct:true,data:{cursor:{x:2,y:3,time:4},recording:true}})
    assert.deepEqual(await read(),{type:'cursor',id:guest.id,cursor:{x:2,y:3,time:4},recording:true})
    const bytes=Buffer.from([1,2,253])
    await call('updates/u_1',{member:guest,direct:true,data:bytes},201)
    assert.deepEqual(await read(),{type:'head',head:1,by:guest.id})
    await call('updates/u_2',{member:owner,data:snapshot},201)
    assert.deepEqual(await read(),{type:'head',head:2,by:owner.id})
    const single=await call('updates/1',{member:owner})
    assert.equal(single.headers['x-flowtu-sender'],guest.id)
    assert.deepEqual(single.data,bytes)
    const batch=await call('updates/1?take=64',{member:owner})
    assert.equal(calls.at(-1).path,base+'updates/1?take=64')
    assert.equal(batch.headers['x-flowtu-batch'],'1')
    assert.deepEqual(batch.data,Buffer.concat([Buffer.from([0,0,0,3]),bytes,Buffer.alloc(4)]))
    const closed=once(streams[0],'close',{signal:AbortSignal.timeout(2500)})
    stream.destroy()
    await closed
    await call('end',{member:owner,data:{}})
    await call('snapshot',{member:guest},403)
})

test('the relay rebuilds origin and passes only room headers, never browser or gateway cookies',async t=>{
    const {call,calls}=await setup(t,{response:(req,res)=>{
        req.resume()
        res.writeHead(429,{'cache-control':'private, no-store','retry-after':'10','set-cookie':'private=other',
            'location':'https://elsewhere.invalid/','x-private-config':'test'}).end()
    }})
    const member={token:'a'.repeat(43)}
    const {headers}=await call('snapshot',{member,headers:{cookie:'private=test','x-api-key':'ignored',
        'x-forwarded-for':'192.0.2.1','x-forwarded-proto':'http',referer:'http://'+local+'/create'}},429)
    const sent=calls[0].headers
    assert.equal(sent.host,new URL(origin).host)
    assert.equal(sent.origin,origin)
    assert.equal(sent['sec-fetch-site'],'same-origin')
    assert.equal(sent['x-forwarded-proto'],'https')
    assert.equal(sent.authorization,'Bearer '+member.token)
    for(const name of ['cookie','x-api-key','x-forwarded-for','referer'])assert.equal(sent[name],undefined)
    assert.equal(headers['retry-after'],'10')
    assert.match(headers['cache-control'],/no-store/)
    for(const name of ['set-cookie','location','x-private-config'])assert.equal(headers[name],undefined)
})

test('unrelated URLs fall through and other origins cannot post to the gateway',async t=>{
    const {call,calls}=await setup(t)
    for(const path of ['/api/flowtu/models','/api/flowtu/agent','/api/flowtu/music/generate',
        'snapshot?token=invalid','assets/a/b','updates/2?take=3&extra=1']){
        assert.equal((await call(path,{},404)).headers['x-local-fallback'],'1')
    }
    for(const headers of [{host:'localhost:4190'},{origin:'https://unrelated.invalid'},
        {'sec-fetch-site':'cross-site'},{origin:''}]){
        await call('create',{data:{name:'A'},headers},403)
    }
    await call('snapshot',{method:'DELETE'},403)
    assert.equal(calls.length,0)
})

test('absent gateway falls through, disconnected gateway fails without a second local room',async t=>{
    const absent=await setup(t,{resolve:()=>undefined})
    const {headers}=await absent.call('create',{data:{name:'A'}},404)
    assert.equal(headers['x-local-fallback'],'1')
    assert.equal(absent.calls.length,0)
    const offline=await setup(t,{response:req=>req.socket.destroy()})
    assert.equal((await offline.call('create',{data:{name:'A'}},502)).headers['x-local-fallback'],undefined)
    assert.equal(offline.calls.length,1)
})

test('development and preview middleware leave private test ports alone',()=>{
    const plugin=studioRoomBridgePlugin()
    for(const install of [plugin.configureServer,plugin.configurePreviewServer]){
        let middleware,passed=false
        install({middlewares:{use(fn){middleware=fn}}})
        middleware({url:base+'create',socket:{localPort:4198}},null,()=>{passed=true})
        assert.ok(passed)
    }
})
