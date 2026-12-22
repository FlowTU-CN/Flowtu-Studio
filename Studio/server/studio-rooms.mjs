import {randomBytes} from 'node:crypto'

const base='/api/flowtu/rooms'
const MiB=1024*1024
const caps={snapshot:24*MiB,assets:128*MiB,updates:12*MiB}
const palette=['#efab69','#83badd','#8ed5ac','#d6a0d9','#ea967d','#b3addf','#b6c679','#77c4c9','#d995ad','#dec181','#92b3e7','#82c5af']
const token=()=>randomBytes(32).toString('base64url')
// 60 random bits. No 0/O or 1/I, so a musician can read the code aloud.
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
function makeCode(){
    return Array.from(randomBytes(12),byte=>alphabet[byte&31]).join('')
}
function shareOrigin(value){
    try {
        const source=typeof value==='function'?value():value
        if(!source)return
        const url=new URL(source)
        if(url.protocol==='https:'&&url.origin===source)return source
    }catch{}
}
const uid=()=>randomBytes(12).toString('hex')
const role=r=>r==='editor'||r==='viewer'
const loopback=/^(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?$/
const localSocket=socket=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(socket.remoteAddress)
const keyPattern=/^[a-zA-Z0-9_-]{1,128}$/
const secureHeaders={'Cache-Control':'private, no-store, no-transform','Cross-Origin-Resource-Policy':'same-origin',
    'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Vary':'Origin'}
class Fault extends Error {
    constructor(status,message){super(message);this.status=status}
}
function requireThat(ok,status,message){if(!ok)throw new Fault(status,message)}
function send(res,status,data,extra={}){
    if(res.destroyed||res.writableEnded)return
    const binary=Buffer.isBuffer(data)
    const body=binary?data:Buffer.from(JSON.stringify(data))
    res.writeHead(status,{...secureHeaders,'Content-Type':binary?'application/octet-stream':'application/json; charset=utf-8','Content-Length':body.length,...extra})
    res.end(body)
}
function write(res,value){
    if(!res||res.destroyed||res.writableEnded)return
    if(res.writableLength>MiB){res.destroy();return}
    res.write(JSON.stringify(value)+'\n')
}
function cleanName(value){
    requireThat(typeof value==='string',400,'请输入协作昵称。')
    const name=value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,'').trim()
    requireThat(name&&name.length<=48,400,'昵称需要 1 到 48 个字符。')
    return name
}
function cleanCursor(obj){
    if(obj==null)return undefined
    requireThat([obj.x,obj.y].every(n=>Number.isFinite(n)&&Math.abs(n)<=1e7),400,'无效的光标坐标。')
    const cursor={x:obj.x,y:obj.y}
    if(typeof obj.trackId==='string'&&keyPattern.test(obj.trackId))cursor.trackId=obj.trackId
    if(Number.isFinite(obj.time)&&obj.time>=0&&obj.time<=1e8)cursor.time=obj.time
    return cursor
}
async function read(req,limit,binary=false){
    const mime=req.headers['content-type']?.split(';')[0].trim()
    requireThat(mime===(binary?'application/octet-stream':'application/json'),415,'请求格式不支持。')
    const len=Number(req.headers['content-length']??0)
    requireThat(Number.isSafeInteger(len)&&len>=0&&len<=limit,413,'协作内容超出大小限制。')
    const chunks=[]
    let received=0
    for await(const chunk of req){
        received+=chunk.length
        requireThat(received<=limit,413,'协作内容超出大小限制。')
        chunks.push(chunk)
    }
    const bytes=Buffer.concat(chunks,received)
    requireThat(received>0,400,'没有收到数据。')
    if(binary)return bytes
    try {
        const data=JSON.parse(bytes.toString('utf8'))
        if(data&&typeof data==='object'&&!Array.isArray(data))return data
    }catch{}
    throw new Fault(400,'请求内容无效。')
}

/**
 * Host as same-origin middleware. The relay only knows opaque project snapshots,
 * immutable assets and append-only Yjs updates. No disk or upstream calls.
 */
export function createStudioRooms({origin,inviteOrigin,clock=Date.now,inviteTTL=600000,grace=90000,maxRoomBytes=512*MiB,maxTotalBytes=1024*MiB}={}){
    if(origin){
        const url=new URL(origin)
        if(url.origin!==origin||!(url.protocol==='https:'||(url.protocol==='http:'&&loopback.test(url.host))))
            throw Error('协作服务只接受精确的 HTTPS 来源或本机回环地址。')
    }
    const rooms=new Set(),sessions=new Map(),tickets=new Map(),codes=new Map()
    // The gateway may be shared. Limit guesses against short codes separately,
    // so a burst of typos can never lock anyone out of a full-length link.
    const failedCodes=new Map()
    function resolveGrant(req,data){
        if(typeof data.token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(data.token))return tickets.get(data.token)
        const addr=req.socket.remoteAddress??'', now=clock()
        const failures=failedCodes.get(addr)
        requireThat((failures?.count??0)<12&&(failures!==undefined||failedCodes.size<1024),429,'邀请码尝试过于频繁，请稍后再试或使用完整邀请链接。')
        const raw=data.code??data.token
        const code=typeof raw==='string'?raw.replace(/[\s-]+/g,'').toUpperCase():''
        const grant=codes.get(code)
        if(!grant)failedCodes.set(addr,{count:(failures?.count??0)+1,until:failures?.until??now+30000})
        return grant
    }
    function discard(grant){
        tickets.delete(grant.token)
        codes.delete(grant.code)
        grant.room.invitations.delete(grant.id)
    }
    let stored=0,reserved=0,closed=false
    function peer(m){
        return {id:m.id,name:m.name,role:m.role,color:m.color,online:!!(m.stream||m.polling),cursor:m.cursor,recording:m.recording}
    }
    function broadcast(room,data,skip){
        for(const m of room.members.values())if(m!==skip){
            write(m.stream,data)
            if(data.type!=='ping')wake(m)
        }
    }
    function currentState(m){
        const data={type:'state',peers:Array.from(m.room.members.values(),peer),head:m.room.log.length}
        return m.role==='owner'?{...data,invitationIds:[...m.room.invitations.keys()]}:data
    }
    function state(room){
        for(const m of room.members.values()){
            if(m.stream)write(m.stream,currentState(m))
            wake(m)
        }
    }
    // A buffering proxy may deliver headers without any live events. Polls
    // describe the latest state only. The same ordered edit log serves both paths.
    function wake(m){
        m.revision=(m.revision??0)+1
        m.pending?.()
    }
    function poll(res,m,id){
        requireThat(/^\d{1,15}$/.test(id??''),400,'无效的协作地址。')
        m.pending?.()
        const old=m.stream
        m.stream=undefined
        old?.end()
        m.lastSeen=clock()
        if(!m.polling){m.polling=true;state(m.room)}
        const finish=event=>{
            cleanup()
            send(res,200,event??{...currentState(m),revision:m.revision})
        }
        const cleanup=()=>{
            clearTimeout(timer)
            if(m.pending===finish)m.pending=undefined
            res.off('close',cleanup)
        }
        const timer=setTimeout(finish,9000)
        m.pending=finish
        res.once('close',cleanup)
        if(Number(id)!==m.revision)finish()
    }
    function invalidate(m,message){
        const res=m.stream
        sessions.delete(m.token)
        m.room.members.delete(m.id)
        m.stream=undefined
        m.pending?.({type:'ended',reason:message})
        write(res,{type:'ended',reason:message})
        res?.end()
    }
    function revoke(room){
        for(const grant of room.invitations.values())discard(grant)
    }
    function end(room,reason){
        if(!rooms.delete(room))return
        revoke(room)
        for(const m of room.members.values())invalidate(m,reason)
        stored-=room.stored
        room.assets.clear()
        room.keys.clear()
        room.log.length=0
        room.snapshot=undefined
    }
    function leave(m,reason){
        if(m.role==='owner')end(m.room,reason)
        else {invalidate(m,reason);state(m.room)}
    }
    function sweep(){
        const now=clock()
        for(const [addr,entry] of failedCodes)if(entry.until<=now)failedCodes.delete(addr)
        const changed=new Set()
        for(const grant of tickets.values())if(grant.expires<=now){
            discard(grant);changed.add(grant.room)
        }
        for(const room of changed)state(room)
        for(const room of rooms)for(const m of room.members.values()){
            if(m.polling&&now-m.lastSeen>25000){
                m.polling=false
                m.cursor=undefined
                m.recording=false
                state(room)
            }
            if(!m.stream&&now-m.lastSeen>grace)leave(m,m.role==='owner'?'主持人离线，协作已结束。':'连接已过期。')
        }
    }
    const heartbeat=setInterval(()=>{
        sweep()
        for(const room of rooms)broadcast(room,{type:'ping'})
    },12000)
    heartbeat.unref()
    function member(room,name,permission){
        const colors=new Set(Array.from(room.members.values(),m=>m.color))
        const color=palette.find(c=>!colors.has(c))??palette[room.members.size%palette.length]
        const m={room,id:uid(),name,role:permission,color,token:token(),lastSeen:clock(),recording:false}
        sessions.set(m.token,m)
        room.members.set(m.id,m)
        return {id:m.id,token:m.token}
    }
    function authorize(m,writeAccess=false,owner=false){
        requireThat(m&&sessions.has(m.token),403,'协作已结束或访问已被撤销。')
        requireThat(!owner||m.role==='owner',403,'需要主持人权限。')
        requireThat(!writeAccess||m.role!=='viewer',403,'当前为只读权限。')
    }
    function stream(req,res,m){
        // One stream per member. Requests authenticate via Authorization, never query strings.
        const old=m.stream
        m.pending?.()
        m.polling=false
        m.stream=res
        old?.end()
        res.writeHead(200,{...secureHeaders,'Content-Type':'application/x-ndjson; charset=utf-8','X-Accel-Buffering':'no'})
        res.on('close',()=>{
            if(m.stream!==res)return
            m.stream=undefined
            m.lastSeen=clock()
            m.cursor=undefined
            m.recording=false
            state(m.room)
        })
        state(m.room)
    }
    // Joining or recovering clients often need hundreds of tiny edits. Keep one
    // round trip per page and preserve the original order and resource boundaries.
    function updates(res,m,index,take){
        const log=m.room.log
        const first=log[index]
        requireThat(first,404,'该工程数据暂不可用。')
        if(take<=1||first.bytes.length>=MiB){
            return send(res,200,first.bytes,{'X-FlowTU-Sender':first.by})
        }
        const end=Math.min(log.length,index+Math.min(take,256))
        const page=[]
        let size=0
        for(let i=index;i<end;i++){
            const entry=log[i]
            const length=entry.by===m.id?0:entry.bytes.length
            if(size&&size+4+length>MiB)break
            const header=Buffer.alloc(4)
            header.writeUInt32BE(length)
            page.push(header)
            if(length)page.push(entry.bytes)
            size+=4+length
        }
        send(res,200,Buffer.concat(page,size),{'X-FlowTU-Batch':'1'})
    }
    async function put(req,res,m,kind,id){
        authorize(m,true,kind==='snapshot')
        const {room}=m
        const amount=Number(req.headers['content-length']??caps[kind])
        requireThat(Number.isSafeInteger(amount)&&amount>0&&amount<=caps[kind],413,'文件过大，请缩短音频或精简工程。')
        requireThat(stored+reserved+amount<=maxTotalBytes,507,'协作服务容量不足，未保存这次更改。')
        reserved+=amount
        let bytes
        try{bytes=await read(req,amount,true)}
        finally{reserved-=amount}
        // A role downgrade or removal must also block in-flight uploads.
        authorize(m,true,kind==='snapshot')
        const key=m.id+'-'+id
        const prior=kind==='snapshot'?room.snapshot:kind==='assets'?room.assets.get(id):room.keys.get(key)
        if(prior){
            requireThat((prior.bytes??prior).equals(bytes),409,'此编号已有不同内容，请重新加入协作。')
            send(res,200,{ok:true,index:prior.index})
            return
        }
        requireThat(room.stored+bytes.length<=maxRoomBytes,507,'协作工程容量不足，请本地保存后新建房间。')
        let index
        if(kind==='snapshot')room.snapshot=bytes
        else if(kind==='assets'){
            requireThat(room.assets.size<4096,507,'房间素材数量已达上限。')
            room.assets.set(id,bytes)
        }else{
            requireThat(room.snapshot,409,'请先发布工程快照。')
            requireThat(room.log.length<100000,507,'协作记录已满，请本地保存后新建房间。')
            index=room.log.length+1
            const record={index,bytes,by:m.id}
            room.log.push(record)
            room.keys.set(key,record)
            broadcast(room,{type:'head',head:index,by:m.id})
        }
        stored+=bytes.length
        room.stored+=bytes.length
        send(res,201,{ok:true,index})
    }
    async function handle(req,res,next){
        const path=req.url?.split('?')[0]??''
        if(path!==base&&!path.startsWith(base+'/'))return next()
        try{
            requireThat(!closed,503,'协作服务已停止。')
            const {host,'sec-fetch-site':site}=req.headers
            const permitted=origin?host===new URL(origin).host:loopback.test(host)&&localSocket(req.socket)
            const from=req.headers.origin
            const sameOrigin=origin?from===origin:from==='http://'+host||from==='https://'+host
            requireThat(permitted&&(!site||site==='same-origin'||site==='none')&&
                (sameOrigin||(!from&&req.method==='GET')),403,'仅允许同源协作请求。')
            const [op,id,extra]=path.slice(base.length+1).split('/')
            requireThat(op&&extra===undefined&&(!id||keyPattern.test(id)),400,'无效的协作地址。')
            const post=req.method==='POST'
            if(post&&(op==='create'||op==='join')){
                const data=await read(req,2048),name=cleanName(data.name)
                requireThat(!closed,503,'协作服务已停止。')
                sweep()
                if(op==='create'){
                    requireThat(rooms.size<24,503,'协作服务当前房间已满。')
                    const room={members:new Map(),invitations:new Map(),assets:new Map(),keys:new Map(),log:[],stored:0}
                    rooms.add(room)
                    send(res,201,member(room,name,'owner'))
                }else{
                    const grant=resolveGrant(req,data)
                    requireThat(grant,403,'邀请已使用、过期或被撤销，请向主持人获取新的邀请。')
                    requireThat(grant.room.members.size<12,409,'协作人数已满。')
                    discard(grant)
                    send(res,200,member(grant.room,name,grant.role))
                    state(grant.room)
                }
                return
            }
            const auth=req.headers.authorization??''
            const m=auth.startsWith('Bearer ')?sessions.get(auth.slice(7)):null
            authorize(m)
            const room=m.room
            if(req.method==='GET'){
                if(op==='stream')return stream(req,res,m)
                if(op==='poll')return poll(res,m,id)
                if(op==='snapshot'&&room.snapshot)return send(res,200,room.snapshot)
                if(op==='assets'&&room.assets.has(id))return send(res,200,room.assets.get(id))
                if(op==='updates'&&/^[1-9]\d{0,6}$/.test(id)){
                    const count=/\?take=(\d{1,3})$/.exec(req.url)
                    return updates(res,m,Number(id)-1,count?Number(count[1]):1)
                }
                throw new Fault(404,'该工程数据暂不可用。')
            }
            if(req.method==='PUT'&&Object.hasOwn(caps,op)&&((op==='snapshot'&&!id)||(op!=='snapshot'&&id)))
                return await put(req,res,m,op,id)
            requireThat(post,405,'无效的操作。')
            const data=await read(req,2048)
            authorize(m)
            if(op==='leave'){
                leave(m,m.role==='owner'?'主持人已结束协作。':'已退出协作。')
            }else if(op==='presence'){
                const now=clock()
                if(!m.lastPointer||now-m.lastPointer>=22){
                    m.cursor=cleanCursor(data.cursor)
                    m.recording=m.role!=='viewer'&&data.recording===true
                    m.lastPointer=now
                    broadcast(room,{type:'cursor',id:m.id,cursor:m.cursor,recording:m.recording},m)
                }
            }else{
                authorize(m,false,true)
                if(op==='invite'){
                    requireThat(room.snapshot,409,'请等待共享工程准备完成。')
                    requireThat(role(data.role),400,'请选择编辑或只读权限。')
                    sweep()
                    authorize(m,false,true)
                    requireThat(room.invitations.size<48,429,'未使用邀请过多，请先撤销旧邀请。')
                    let code=makeCode()
                    while(codes.has(code))code=makeCode()
                    const grant={room,role:data.role,id:uid(),token:token(),code,expires:clock()+inviteTTL}
                    tickets.set(grant.token,grant)
                    codes.set(code,grant)
                    room.invitations.set(grant.id,grant)
                    state(room)
                    return send(res,201,{token:grant.token,id:grant.id,code:code.match(/.{4}/g).join('-'),
                        ttl:inviteTTL,origin:shareOrigin(inviteOrigin)})
                }else if(op==='revoke'){revoke(room);state(room)}
                else if(op==='end')end(room,'主持人已结束协作。')
                else if(op==='role'||op==='remove'){
                    const peer=room.members.get(data.id)
                    requireThat(peer&&peer!==m,400,'请选择其他在线成员。')
                    if(op==='remove')leave(peer,'主持人已撤销你的访问权限。')
                    else{
                        requireThat(role(data.role),400,'请选择编辑或只读权限。')
                        peer.role=data.role
                        if(peer.role==='viewer')peer.recording=false
                        state(room)
                    }
                }else throw new Fault(404,'未知的协作操作。')
            }
            send(res,200,{ok:true})
        }catch(error){
            if(!res.headersSent)send(res,error instanceof Fault?error.status:500,{error:error instanceof Fault?error.message:'协作服务处理失败。'})
            else if(!res.writableEnded)res.end()
        }
    }
    handle.close=()=>{
        closed=true
        clearInterval(heartbeat)
        for(const room of rooms)end(room,'协作服务已停止。')
    }
    return handle
}

export function studioRoomsPlugin(){
    function install(server){
        const relay=createStudioRooms()
        server.middlewares.use(relay)
        server.httpServer?.once('close',relay.close)
    }
    return {name:'flowtu-studio-rooms',configureServer:install,configurePreviewServer:install}
}
