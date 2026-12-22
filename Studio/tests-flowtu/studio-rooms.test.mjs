import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer,request} from 'node:http'
import {setTimeout as delay} from 'node:timers/promises'
import {createStudioRooms,studioRoomsPlugin} from '../server/studio-rooms.mjs'
import {createStudioRoom,joinStudioRoom} from '../src/flowtu/StudioRoomTransport.ts'

async function waitFor(predicate,reason){
    const expires=Date.now()+4500
    while(!predicate()){
        if(Date.now()>expires)assert.fail(reason)
        await delay(10)
    }
}
const bytes=(...data)=>Uint8Array.from(data)
async function setup(t,options){
    const rooms=createStudioRooms(options)
    const streams=[]
    const reads=[]
    const server=createServer((req,res)=>{
        if(req.url.endsWith('/stream'))streams.push(res)
        if(req.method==='GET'&&req.url.includes('/updates/'))reads.push(req.url)
        rooms(req,res,()=>{res.writeHead(404);res.end()})
    }).listen(0,'127.0.0.1')
    await once(server,'listening')
    const base='http://127.0.0.1:'+server.address().port
    const fetchOriginal=global.fetch
    // Node's fetch has no window URL. Supply the exact same origin a browser would.
    global.fetch=(path,init={})=>{
        const headers={...init.headers}
        if(init.method!=='GET')headers.Origin=base
        return fetchOriginal(base+path,{...init,headers})
    }
    t.after(()=>{
        global.fetch=fetchOriginal
        rooms.close()
        server.close()
        server.closeAllConnections()
    })
    async function api(path,data,member,origin=base){
        const binary=data instanceof Uint8Array
        const headers={Origin:origin}
        if(member)headers.Authorization='Bearer '+member.token
        if(data)headers['Content-Type']=binary?'application/octet-stream':'application/json'
        const r=await fetchOriginal(base+'/api/flowtu/rooms/'+path,{
            method:data?binary?'PUT':'POST':'GET',headers,body:binary?data:JSON.stringify(data)
        })
        const result=r.headers.get('content-type').includes('json')?await r.json():new Uint8Array(await r.arrayBuffer())
        return {status:r.status,data:result}
    }
    return {api,base,streams,reads}
}

test('room capabilities are one-time, expire, and restrict access server-side',async t=>{
    let now=1000
    const {api}=await setup(t,{clock:()=>now,inviteTTL:300})
    assert.equal((await api('create',{name:'Guest'},null,'https://elsewhere.invalid')).status,403)
    assert.equal((await api('create',{name:'  '})).status,400)
    const owner=(await api('create',{name:'A'})).data
    assert.equal((await api('snapshot')).status,403)
    assert.equal((await api('invite',{role:'editor'},owner)).status,409)
    assert.equal((await api('snapshot',bytes(1),owner)).status,201)
    assert.equal((await api('snapshot',bytes(1),owner)).status,200)
    assert.equal((await api('snapshot',bytes(2),owner)).status,409)
    assert.equal((await api('invite',{role:'owner'},owner)).status,400)
    const invite=async role=>(await api('invite',{role},owner)).data.token
    const join=token=>api('join',{name:'B',token,role:'owner'})
    const expired=await invite('viewer')
    now+=310
    assert.equal((await join(expired)).status,403)
    const revoked=await invite('editor')
    assert.equal((await api('revoke',{},owner)).status,200)
    assert.equal((await join(revoked)).status,403)
    const valid=await invite('viewer')
    assert.match(valid,/^[\w-]{43}$/)
    const viewer=(await join(valid)).data
    assert.equal((await join(valid)).status,403)
    assert.deepEqual((await api('snapshot',undefined,viewer)).data,bytes(1))
    for(const op of ['snapshot','updates/change','assets/song']){
        assert.equal((await api(op,bytes(2),viewer)).status,403,op)
    }
    for(const op of ['remove','role','invite','revoke','end']){
        assert.equal((await api(op,{id:owner.id,role:'editor'},viewer)).status,403,op)
    }
    const second=(await api('create',{name:'Other'})).data
    assert.equal((await api('role',{id:viewer.id,role:'editor'},second)).status,400)
    assert.equal((await api('role',{id:viewer.id,role:'editor'},owner)).status,200)
    assert.equal((await api('snapshot',bytes(1),viewer)).status,403)
    assert.equal((await api('assets/song',bytes(3),viewer)).status,201)
    assert.equal((await api('assets/song',undefined,second)).status,404)
    assert.equal((await api('assets/song',bytes(4),owner)).status,409)
    assert.deepEqual((await api('assets/song',undefined,owner)).data,bytes(3))
    assert.equal((await api('updates/change',bytes(5),viewer)).data.index,1)
    assert.equal((await api('updates/change',bytes(5),viewer)).data.index,1)
    assert.equal((await api('updates/change',bytes(7),viewer)).status,409)
    assert.equal((await api('updates/2',undefined,owner)).status,404)
    assert.equal((await api('updates/change',bytes(6),owner)).data.index,2)
    assert.equal((await api('role',{id:viewer.id,role:'viewer'},owner)).status,200)
    assert.equal((await api('updates/new',bytes(1),viewer)).status,403)
    assert.equal((await api('remove',{id:viewer.id},owner)).status,200)
    assert.equal((await api('snapshot',undefined,viewer)).status,403)
    const outstanding=await invite('editor')
    await api('leave',{},owner)
    assert.equal((await join(outstanding)).status,403)
    assert.equal((await api('snapshot',undefined,owner)).status,403)
})

test('revoking write permission during upload still blocks the commit',async t=>{
    const {api,base}=await setup(t)
    const host=(await api('create',{name:'A'})).data
    await api('snapshot',bytes(1),host)
    const token=(await api('invite',{role:'editor'},host)).data.token
    const guest=(await api('join',{token,name:'B'})).data
    const req=request(base+'/api/flowtu/rooms/assets/long',{
        method:'PUT',headers:{Origin:base,Authorization:'Bearer '+guest.token,'Content-Type':'application/octet-stream','Content-Length':'10'}
    })
    const response=once(req,'response')
    req.write('start')
    await delay(20)
    assert.equal((await api('role',{id:guest.id,role:'viewer'},host)).status,200)
    req.end('final')
    const [res]=await response
    res.resume()
    assert.equal(res.statusCode,403)
    assert.equal((await api('assets/long',undefined,host)).status,404)
})

test('memory limits reject excess data and release space on owner exit',async t=>{
    const {api}=await setup(t,{maxRoomBytes:5,maxTotalBytes:7})
    const owner=(await api('create',{name:'A'})).data
    const second=(await api('create',{name:'B'})).data
    assert.equal((await api('snapshot',bytes(1,2,3,4),owner)).status,201)
    assert.equal((await api('assets/audio',bytes(1,2),owner)).status,507)
    assert.equal((await api('snapshot',bytes(1,2,3,4),second)).status,507)
    await api('end',{},owner)
    assert.equal((await api('snapshot',bytes(1,2,3,4),second)).status,201)
})

test('browser transport synchronizes recording, cursors, ordered edits, replay, and transient disconnects',async t=>{
    const {streams}=await setup(t)
    const owner=await createStudioRoom('  主持人\t ')
    t.after(()=>owner.leave())
    assert.equal(owner.role,'owner')
    assert.equal(owner.connected,true)
    assert.equal(owner.peers[0].name,'主持人')
    const material='a12345678-1234-1234-1234-123456789abc'
    await owner.putAsset(material,bytes(71,72))
    await owner.putSnapshot(bytes(1,2,3))
    const editToken=await owner.invite('editor')
    const editor=await joinStudioRoom(editToken,'贝斯手')
    t.after(()=>editor.leave())
    await assert.rejects(joinStudioRoom(editToken,'重复访客'),/邀请/)
    assert.equal(editor.role,'editor')
    assert.deepEqual(await editor.getAsset(material),bytes(71,72))
    assert.deepEqual(await editor.getSnapshot(),bytes(1,2,3))
    await waitFor(()=>owner.peers.length===2,'editor never arrived')
    assert.notEqual(owner.peers[0].color,owner.peers[1].color)
    assert.ok(owner.peers.every(p=>!Object.hasOwn(p,'token')))
    let cursorUpdates=0,changes=0
    owner.onChange(()=>changes++)
    owner.onCursors(()=>cursorUpdates++)
    editor.presence({x:0.1,y:0.2,time:3,trackId:'left-1'},true)
    const musician=()=>owner.peers.find(p=>p.id===editor.id)
    await waitFor(()=>musician().recording,'recording flag missing')
    assert.deepEqual(musician().cursor,{x:0.1,y:0.2,time:3,trackId:'left-1'})
    assert.ok(cursorUpdates>0&&changes>0)
    editor.presence(undefined,false)
    await waitFor(()=>!musician().recording,'recording flag stuck')
    assert.equal(musician().cursor,undefined)
    const fromOwner=[],fromEditor=[],history=[]
    editor.onUpdate(data=>{fromOwner.push(data[0])})
    owner.onUpdate(async data=>{await delay(5);fromEditor.push(data[0])})
    await Promise.all([owner.publish(bytes(11)),owner.publish(bytes(12)),owner.publish(bytes(13))])
    await Promise.all([editor.publish(bytes(21)),editor.publish(bytes(22))])
    await waitFor(()=>fromOwner.length===3&&fromEditor.length===2,'missing incremental edits')
    assert.deepEqual(fromOwner,[11,12,13])
    assert.deepEqual(fromEditor,[21,22])
    const viewer=await joinStudioRoom(await owner.invite('viewer'),'旁听')
    t.after(()=>viewer.leave())
    viewer.onUpdate(data=>{history.push(data[0])})
    await viewer.ready()
    assert.deepEqual(history,[11,12,13,21,22])
    await assert.rejects(viewer.publish(bytes(100)),/只读/)
    await assert.rejects(editor.invite('editor'),/主持人/)
    streams[1].destroy()
    await waitFor(()=>editor.status==='reconnecting','disconnect not detected')
    await owner.publish(bytes(14))
    await waitFor(()=>editor.connected&&fromOwner.includes(14),'replay on resume failed')
    assert.deepEqual(fromOwner,[11,12,13,14])
    await owner.setRole(editor.id,'viewer')
    await waitFor(()=>editor.role==='viewer','permission downgrade missing')
    await assert.rejects(editor.putAsset('take',bytes(3)),/只读/)
    await owner.setRole(editor.id,'editor')
    await waitFor(()=>editor.role==='editor','permission upgrade missing')
    await editor.putAsset('take',bytes(3))
    assert.deepEqual(await viewer.getAsset('take'),bytes(3))
    await owner.remove(editor.id)
    await waitFor(()=>editor.status==='ended','removed editor did not leave')
    await assert.rejects(editor.getSnapshot(),/撤销/)
    await owner.end()
    await waitFor(()=>viewer.status==='ended','viewer was not notified of shutdown')
    assert.equal(owner.status,'ended')
})

test('dev and preview register the same local-only middleware',()=>{
    const plugin=studioRoomsPlugin()
    for(const register of [plugin.configureServer,plugin.configurePreviewServer]){
        let relay
        register({middlewares:{use:fn=>{relay=fn}}})
        assert.equal(typeof relay,'function')
        relay.close()
    }
})

test('late join replays hundreds of sequential edits in two ordered batches',async t=>{
    const {reads}=await setup(t)
    const owner=await createStudioRoom('A')
    t.after(()=>owner.leave())
    await owner.putSnapshot(bytes(1))
    const edits=Array.from({length:269},(_,i)=>i)
    await Promise.all(edits.map(i=>owner.publish(bytes(i>>8,i&255))))
    const guest=await joinStudioRoom(await owner.invite('viewer'),'B')
    t.after(()=>guest.leave())
    const replay=[]
    guest.onUpdate(data=>{replay.push(data[0]*256+data[1])})
    await guest.ready()
    assert.deepEqual(replay,edits)
    assert.equal(reads.length,2)
    assert.match(reads[0],/updates\/1\?take=256$/)
    assert.match(reads[1],/updates\/257\?take=13$/)
    await owner.end()
})

test('invite codes and links use the same single-use permission, TTL and revocation',async t=>{
    let now=500
    const {api}=await setup(t,{clock:()=>now,inviteTTL:100,inviteOrigin:()=>'https://studio.example.org'})
    const owner=(await api('create',{name:'Host'})).data
    await api('snapshot',bytes(1),owner)
    const invite=async (role='viewer')=>(await api('invite',{role},owner)).data
    const join=data=>api('join',{name:'Drummer',role:'owner',...data})
    const first=await invite()
    assert.equal(first.origin,'https://studio.example.org')
    assert.match(first.code,/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){2}$/)
    const guest=await join({code:first.code.toLowerCase().replaceAll('-',' ')})
    assert.equal(guest.status,200)
    assert.equal((await api('assets/x',bytes(1),guest.data)).status,403)
    assert.equal((await join({token:first.token})).status,403)
    const edit=await invite('editor')
    const editor=await join({token:edit.token})
    assert.equal((await api('assets/x',bytes(1),editor.data)).status,201)
    assert.equal((await join({code:edit.code})).status,403)
    const race=await invite()
    const both=await Promise.all([join({code:race.code}),join({token:race.token})])
    assert.deepEqual(both.map(r=>r.status).sort(),[200,403])
    const revoked=await invite()
    await api('revoke',{},owner)
    assert.equal((await join({code:revoked.code})).status,403)
    const expired=await invite()
    now+=101
    assert.equal((await join({code:expired.code})).status,403)
    const last=await invite()
    await api('end',{},owner)
    assert.equal((await join({code:last.code})).status,403)
})

test('failed short code guesses are throttled temporarily without disabling full invites',async t=>{
    let now=100
    const {api}=await setup(t,{clock:()=>now,inviteOrigin:'http://example.org'})
    const host=(await api('create',{name:'A'})).data
    await api('snapshot',bytes(1),host)
    const issue=async ()=>(await api('invite',{role:'editor'},host)).data
    const a=await issue(),b=await issue()
    assert.equal(a.origin,undefined)
    for(let n=0;n<12;n++)assert.equal((await api('join',{name:'B',code:'000000000000'})).status,403)
    assert.equal((await api('join',{name:'B',code:a.code})).status,429)
    assert.equal((await api('join',{name:'B',token:b.token})).status,200)
    now+=30001
    assert.equal((await api('join',{name:'B',code:a.code})).status,200)
})

test('transport accepts pasted links and grouped codes, and clears used invitations for the host',async t=>{
    const {base}=await setup(t,{inviteOrigin:'https://studio.example.org'})
    const owner=await createStudioRoom('Host')
    t.after(()=>owner.leave())
    await owner.putSnapshot(bytes(3))
    const {roomInvitationLink,parseRoomInvitation}=await import('../src/flowtu/StudioRoomTransport.ts')
    const a=await owner.inviteDetails('viewer'),b=await owner.inviteDetails('editor')
    assert.equal(roomInvitationLink(a,base),'https://studio.example.org/create#join='+a.token)
    for(const origin of ['https://other.example/path','https://bad@other.example','http://other.example','javascript:alert(1)'])
        assert.equal(roomInvitationLink({...a,origin},base),base+'/create#join='+a.token)
    assert.deepEqual(parseRoomInvitation(base+'/#join='+b.token),{token:b.token})
    assert.equal(parseRoomInvitation('https://studio.example.org/?join='+a.token),undefined)
    const guest=await joinStudioRoom(a.code.toLowerCase(),'Guest')
    assert.equal(guest.role,'viewer')
    await waitFor(()=>!owner.hasInvite(a.id),'the used code should disappear')
    assert.equal(owner.hasInvite(b.id),true)
    const editor=await joinStudioRoom(roomInvitationLink(b,base),'Piano')
    assert.equal(editor.role,'editor')
    await waitFor(()=>!owner.hasInvite(b.id),'the used link should disappear')
    await owner.end()
})

test('buffered relay polls resume by revision, enforce access and end outstanding waits',async t=>{
    const {api}=await setup(t)
    const host=(await api('create',{name:'H'})).data
    await api('snapshot',bytes(1),host)
    const invite=(await api('invite',{role:'viewer'},host)).data
    const guest=(await api('join',{name:'G',code:invite.code})).data
    assert.equal((await api('poll/0')).status,403)
    const initial=(await api('poll/0',undefined,guest)).data
    assert.equal(initial.peers.find(p=>p.id===guest.id).online,true)
    assert.equal(initial.invitationIds,undefined)
    assert.ok(initial.revision>0)
    const pending=api('poll/'+initial.revision,undefined,guest)
    await api('role',{id:guest.id,role:'editor'},host)
    const changed=(await pending).data
    assert.equal(changed.peers.find(p=>p.id===guest.id).role,'editor')
    assert.ok(changed.revision>initial.revision)
    await api('updates/a',bytes(2),host)
    const updated=(await api('poll/'+changed.revision,undefined,guest)).data
    assert.equal(updated.head,1)
    const last=api('poll/'+updated.revision,undefined,guest)
    await delay(50)
    await api('end',{},host)
    assert.equal((await last).data.type,'ended')
    assert.equal((await api('poll/0',undefined,guest)).status,403)
})

test('public tunnel transport syncs via long poll with a streaming host',async t=>{
    const {streams}=await setup(t)
    const owner=await createStudioRoom('H')
    t.after(()=>owner.leave())
    await owner.putSnapshot(bytes(1))
    const token=await owner.invite('viewer')
    const original=global.location
    global.location={hostname:'qa.trycloudflare.com'}
    t.after(()=>{if(original)global.location=original;else delete global.location})
    const guest=await joinStudioRoom(token,'G')
    t.after(()=>guest.leave())
    assert.equal(streams.length,1)
    assert.equal(guest.role,'viewer')
    await owner.setRole(guest.id,'editor')
    await waitFor(()=>guest.role==='editor','promotion was not visible via poll')
    const toOwner=[],toGuest=[]
    guest.onUpdate(data=>toGuest.push(data[0]))
    owner.onUpdate(data=>toOwner.push(data[0]))
    await owner.publish(bytes(2))
    await guest.publish(bytes(3))
    await waitFor(()=>toOwner.length&&toGuest.length,'updates not received')
    assert.deepEqual(toGuest,[2])
    assert.deepEqual(toOwner,[3])
    owner.presence({x:.3,y:.2,time:2})
    await waitFor(()=>guest.peers.find(m=>m.id===owner.id)?.cursor?.time===2,'no cursor')
    await owner.end()
    await waitFor(()=>guest.status==='ended','poll not released on room end')
})
