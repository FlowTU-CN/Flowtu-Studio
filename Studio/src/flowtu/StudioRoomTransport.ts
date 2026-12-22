import {platformFetch, studioPath} from './studio-transport.mjs'
export type RoomRole='owner'|'editor'|'viewer'
export type GuestRole=Exclude<RoomRole,'owner'>
export type RoomCursor={x:number,y:number,trackId?:string,time?:number}
export type RoomPeer={id:string,role:RoomRole,name:string,color:string,cursor?:RoomCursor,recording:boolean,online:boolean}
export type RoomStatus='online'|'reconnecting'|'ended'
type Credentials={id:string,token:string}
export type RoomInvite={token:string,id?:string,code?:string,ttl?:number,origin?:string}

// Never navigate to a pasted address or send a request to it. Extract only
// its invitation fragment, then contact this Studio's same-origin relay.
export function parseRoomInvitation(value:string){
    const input=value.trim()
    if(/^[A-Za-z0-9_-]{43}$/.test(input))return {token:input}
    const code=input.replace(/[\s-]+/g,'').toUpperCase()
    if(/^[A-HJ-NP-Z2-9]{12}$/.test(code))return {code}
    try{
        const url=new URL(input)
        const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname)
        const token=url.hash.match(/^#join=([A-Za-z0-9_-]{43})$/)?.[1]
        if(token&&!url.username&&!url.password&&(url.protocol==='https:'||local&&url.protocol==='http:'))return {token}
    }catch{}
    return undefined
}
export function roomInvitationLink(invite:RoomInvite,current:string){
    if(!/^[A-Za-z0-9_-]{43}$/.test(invite.token))throw Error('无效的协作地址。')
    let origin=current
    if(invite.origin)try{
        const url=new URL(invite.origin)
        if(url.protocol==='https:'&&url.origin===invite.origin)origin=url.origin
    }catch{}
    return origin+studioPath('create#join=')+invite.token
}
type UpdateListener=(bytes:Uint8Array)=>void|Promise<void>
type StreamEvent=
    |{type:'state',peers:RoomPeer[],head:number,invitationIds?:string[]}
    |{type:'head',head:number,by:string}
    |{type:'cursor',id:string,cursor?:RoomCursor,recording:boolean}
    |{type:'ping'}
    |{type:'ended',reason:string}

const base='/api/flowtu/rooms/'
class RoomError extends Error {
    readonly status:number
    constructor(message:string,status=0){super(message);this.status=status}
}
function makeKey(){
    return Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('')
}
function notify(listeners:Set<()=>void>){
    for(const cb of listeners){
        try{cb()} catch(error){console.error('协作显示更新失败',error)}
    }
}
function assetPath(id:string){
    if(!/^[a-zA-Z0-9_-]{1,128}$/.test(id))throw Error('无效的协作资源编号。')
    return 'assets/'+id
}
async function request(path:string,auth:string,data?:unknown,signal?:AbortSignal,keepalive=false){
    const headers:Record<string,string>={}
    if(auth)headers.Authorization='Bearer '+auth
    const binary=data instanceof Uint8Array
    if(data!==undefined)headers['Content-Type']=binary?'application/octet-stream':'application/json'
    let res:Response
    try{
        res=await platformFetch(base+path,{method:data===undefined?'GET':binary?'PUT':'POST',cache:'no-store',
            headers,redirect:'error',mode:'same-origin',credentials:'same-origin',referrerPolicy:'same-origin',
            body:data===undefined?undefined:binary?data as Uint8Array<ArrayBuffer>:JSON.stringify(data),signal,keepalive})
    }catch{throw new RoomError('无法连接协作服务。')}
    if(!res.ok){
        const detail=await res.json().catch(()=>null)
        throw new RoomError(typeof detail?.error==='string'?detail.error:'协作服务不可用。',res.status)
    }
    return res
}
function retryable(error:unknown){
    return !(error instanceof RoomError)||[0,502,503,504].includes(error.status)
}
function explain(error:unknown){return error instanceof Error?error.message:'协作服务异常。'}
function wait(ms:number){return new Promise<void>(resolve=>setTimeout(resolve,ms))}
async function enter(path:'create'|'join',name:string,value=''){
    const invite=path==='join'?parseRoomInvitation(value):undefined
    if(path==='join'&&!invite)throw Error('请输入有效的邀请码或邀请链接。')
    const res=await request(path,'',{name,...invite},AbortSignal.timeout(20000))
    if(!res.headers.get('content-type')?.startsWith('application/json'))throw Error('此站点未启用协作服务。')
    return StudioRoom.connect(await res.json())
}

export const createStudioRoom=(name:string)=>enter('create',name)
export const joinStudioRoom=(token:string,name:string)=>enter('join',name,token)

/** A session stays in memory only. Reopen the event stream by its current log position, not by replaying edits into the UI. */
export class StudioRoom {
    readonly id:string
    readonly #token:string
    readonly #abort=new AbortController()
    readonly #changes=new Set<()=>void>()
    readonly #cursors=new Set<()=>void>()
    #invitationIds?:Set<string>
    #role:RoomRole='viewer'
    #peers:RoomPeer[]=[]
    #status:RoomStatus='reconnecting'
    #reason=''
    #head=0
    #position=0
    #listener?:UpdateListener
    #draining?:Promise<void>
    #pending:Promise<void>=Promise.resolve()
    #own=new Set<number>()
    #queued=false
    #sending=false
    #pointer?:RoomCursor
    #recording=false
    #timer?:ReturnType<typeof setTimeout>

    private constructor({id,token}:Credentials){this.id=id;this.#token=token}
    static async connect(data:Credentials){
        const room=new StudioRoom(data)
        const connected=new Promise<void>((resolve,reject)=>{
            const timeout=setTimeout(()=>{stop();room.leave();reject(Error('协作连接超时，请重试。'))},20000)
            const stop=room.onChange(()=>{
                if(room.status==='reconnecting')return
                stop()
                clearTimeout(timeout)
                if(room.connected)resolve()
                else reject(Error(room.reason))
            })
        })
        void room.#listen()
        await connected
        return room
    }
    get role(){return this.#role}
    get connected(){return this.#status==='online'}
    get status(){return this.#status}
    get peers(){return this.#peers}
    get reason(){return this.#reason}
    onChange(fn:()=>void){this.#changes.add(fn);return ()=>{this.#changes.delete(fn)}}
    onCursors(fn:()=>void){this.#cursors.add(fn);return ()=>{this.#cursors.delete(fn)}}
    onUpdate(fn:UpdateListener){
        if(this.#listener)throw Error('此房间已绑定工程。')
        this.#listener=fn
        this.#pump()
        return ()=>{if(this.#listener===fn)this.#listener=undefined}
    }
    async ready(){
        const until=this.#head
        if(until>this.#position&&!this.#listener)throw Error('请先绑定协作工程。')
        while(this.#position<until){
            if(this.status==='ended'||!this.#listener)throw Error(this.reason||'协作已停止。')
            this.#pump()
            await this.#draining
        }
        if(this.status==='ended')throw Error(this.reason)
    }
    async #retry<T>(fn:(signal:AbortSignal)=>Promise<T>){
        const start=Date.now(),signal=this.#abort.signal
        let attempt=0
        for(;;){
            if(signal.aborted)throw Error(this.reason)
            try{return await fn(AbortSignal.any([signal,AbortSignal.timeout(90000)]))}
            catch(error){
                if(!retryable(error)||Date.now()-start>45000||signal.aborted)throw error
                await wait(Math.min(4000,400*2**attempt++))
            }
        }
    }
    #put(path:string,bytes:Uint8Array){
        return this.#retry(async signal=>{
            if(this.role==='viewer')throw new RoomError('当前为只读权限。',403)
            const res=await request(path,this.#token,bytes,signal)
            await res.arrayBuffer()
        })
    }
    #download(path:string){
        return this.#retry(async signal=>{
            const res=await request(path,this.#token,undefined,signal)
            if(res.headers.get('content-type')!=='application/octet-stream')throw new RoomError('工程数据类型异常。',400)
            return {bytes:new Uint8Array(await res.arrayBuffer()),sender:res.headers.get('X-FlowTU-Sender'),
                batch:res.headers.get('X-FlowTU-Batch')==='1'}
        })
    }
    putSnapshot(bytes:Uint8Array){return this.#put('snapshot',bytes)}
    async getSnapshot(){return (await this.#download('snapshot')).bytes}
    putAsset(id:string,bytes:Uint8Array){return this.#put(assetPath(id),bytes)}
    async getAsset(id:string){return (await this.#download(assetPath(id))).bytes}
    publish(bytes:Uint8Array){
        const path='updates/'+makeKey()
        const next=this.#pending.then(()=>this.#put(path,bytes))
        this.#pending=next.catch(()=>{})
        return next
    }
    #pump(){
        if(this.#draining||!this.#listener||this.#position>=this.#head||this.#abort.signal.aborted)return
        this.#draining=this.#drain().catch(error=>this.#finish(explain(error))).finally(()=>{
            this.#draining=undefined
            this.#pump()
        })
    }
    async #drain(){
        while(this.#listener&&this.#position<this.#head&&!this.#abort.signal.aborted){
            const index=this.#position+1
            if(this.#own.delete(index)){this.#position=index;continue}
            const take=Math.min(256,this.#head-this.#position)
            const {bytes,sender,batch}=await this.#download('updates/'+index+(take>1?'?take='+take:''))
            if(!this.#listener||this.#abort.signal.aborted)return
            if(!batch){
                if(sender!==this.id)await this.#listener(bytes)
                this.#position=index
                continue
            }
            const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
            if(!bytes.length)throw Error('协作记录为空。')
            for(let offset=0;offset<bytes.length;){
                if(!this.#listener||this.#abort.signal.aborted)return
                const length=view.getUint32(offset)
                offset+=4
                if(offset+length>bytes.length||this.#position>=index+take-1)throw Error('协作记录不完整。')
                if(length)await this.#listener(bytes.slice(offset,offset+length))
                this.#own.delete(++this.#position)
                offset+=length
            }
        }
    }
    async #post(path:string,data:unknown={}){
        const res=await request(path,this.#token,data,AbortSignal.timeout(15000))
        return res.json()
    }
    async inviteDetails(role:GuestRole):Promise<RoomInvite>{
        const grant:RoomInvite=await this.#post('invite',{role})
        if(grant.id)this.#invitationIds?.add(grant.id)
        return grant
    }
    async invite(role:GuestRole):Promise<string>{return (await this.inviteDetails(role)).token}
    hasInvite(id:string){return this.#invitationIds?.has(id)??true}
    async revokeInvites(){await this.#post('revoke')}
    async setRole(id:string,role:GuestRole){await this.#post('role',{id,role})}
    async remove(id:string){await this.#post('remove',{id})}
    async end(){await this.#post('end');this.#finish('协作已结束。')}
    leave(){
        if(this.status==='ended')return
        void request('leave',this.#token,{},AbortSignal.timeout(8000),true).catch(()=>{})
        this.#finish('已退出协作。')
    }
    presence(cursor?:RoomCursor,recording?:boolean){
        if(this.status==='ended')return
        this.#pointer=cursor
        if(recording!==undefined)this.#recording=recording
        this.#queued=true
        if(!this.#sending&&this.connected)void this.#flushCursor()
    }
    async #flushCursor(){
        this.#sending=true
        this.#queued=false
        try{
            await this.#post('presence',{cursor:this.#pointer,recording:this.#recording})
        }catch{/* Presence is ephemeral, the stream handles connectivity. */}
        this.#timer=setTimeout(()=>{
            this.#sending=false
            if(this.#queued&&this.connected)void this.#flushCursor()
        },46)
    }
    #finish(reason:string){
        if(this.#abort.signal.aborted)return
        this.#abort.abort()
        clearTimeout(this.#timer)
        this.#reason=reason
        this.#status='ended'
        this.#peers=[]
        this.#listener=undefined
        notify(this.#changes)
        notify(this.#cursors)
        this.#changes.clear()
        this.#cursors.clear()
    }
    #receive(event:StreamEvent){
        if(this.#abort.signal.aborted)return
        switch(event.type){
            case 'state':{
                const me=event.peers.find(m=>m.id===this.id)
                if(!me){this.#finish('访问已被撤销。');return}
                this.#peers=event.peers
                this.#role=me.role
                if(event.invitationIds)this.#invitationIds=new Set(event.invitationIds)
                this.#head=event.head
                this.#status='online'
                this.#reason=''
                this.#pump()
                notify(this.#changes);notify(this.#cursors)
                if(this.#queued&&!this.#sending)void this.#flushCursor()
                break
            }
            case 'head':
                if(event.by===this.id)this.#own.add(event.head)
                this.#head=event.head
                this.#pump()
                break
            case 'cursor':{
                const who=this.#peers.find(m=>m.id===event.id)
                if(!who)return
                const changed=who.recording!==event.recording
                who.cursor=event.cursor
                who.recording=event.recording
                if(changed)notify(this.#changes)
                notify(this.#cursors)
                break
            }
            case 'ended':this.#finish(event.reason);break
        }
    }
    async #listen(){
        let interruptedAt=Date.now(),attempt=0
        // Some proxies buffer newline-delimited responses until the connection
        // closes. Do not wait for an initial stream timeout on the public tunnel.
        let polling=typeof location!=='undefined'&&location.hostname.endsWith('.trycloudflare.com')
        const signal=this.#abort.signal
        while(!signal.aborted){
            const attemptAbort=new AbortController()
            const heartbeat=()=>setTimeout(()=>attemptAbort.abort(),30000)
            let timeout=polling?heartbeat():setTimeout(()=>{
                polling=true
                attemptAbort.abort()
            },3500)
            try{
                const connection=AbortSignal.any([signal,attemptAbort.signal])
                if(polling){
                    let revision=0
                    while(!signal.aborted){
                        const response=await request('poll/'+revision,this.#token,undefined,connection)
                        const event:StreamEvent & {revision?:number}=await response.json()
                        if(event.type!=='ended'&&(event.type!=='state'||!Number.isSafeInteger(event.revision)))
                            throw new RoomError('协作服务连接失败，请重试。',400)
                        revision=event.revision??0
                        this.#receive(event)
                        attempt=0
                        clearTimeout(timeout);timeout=heartbeat()
                    }
                    return
                }
                const res=await request('stream',this.#token,undefined,connection)
                if(!res.body||!res.headers.get('content-type')?.includes('ndjson'))
                    throw new RoomError('未启用协作服务。',404)
                const reader=res.body.pipeThrough(new TextDecoderStream()).getReader()
                let buffer=''
                for(;;){
                    const {value,done}=await reader.read()
                    if(done||signal.aborted)break
                    clearTimeout(timeout);timeout=heartbeat()
                    attempt=0
                    buffer+=value
                    let end
                    while((end=buffer.indexOf('\n'))!==-1){
                        this.#receive(JSON.parse(buffer.slice(0,end)))
                        buffer=buffer.slice(end+1)
                    }
                }
            }catch(error){
                if(signal.aborted)return
                if(!retryable(error)){this.#finish(explain(error));return}
            }finally{
                clearTimeout(timeout)
                attemptAbort.abort()
            }
            if(signal.aborted)return
            if(this.connected){
                this.#status='reconnecting'
                this.#reason='连接中断，正在同步…'
                interruptedAt=Date.now()
                notify(this.#changes)
            }
            if(Date.now()-interruptedAt>65000){this.#finish('无法恢复协作连接，请保存本机工程。');return}
            await wait(Math.min(5000,350*2**attempt++))
        }
    }
}
