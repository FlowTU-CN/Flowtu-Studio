import type {StudioService} from '../service/StudioService'
import {createStudioRoom,joinStudioRoom,roomInvitationLink,type StudioRoom,type RoomCursor,type GuestRole} from './StudioRoomTransport'
import {consumeRoomLink,readOnlyDialogs} from './room-link'
import {drawInvitationQR} from './StudioInvitationQR'
import {caption} from './workbench-copy'
import {watchStudioLanguage} from './studio-language'
import {connectCollabProject} from './CollabProject'
import type {createSimpleTimeline} from './SimpleTimeline'
import './studio-room.css'

type Hooks={
    tell:(s:string)=>void, refresh:()=>void, lock:()=>void,
    timeline:ReturnType<typeof createSimpleTimeline>
}
const roles={viewer:'只读',editor:'可编辑',owner:'主持人'}
const playback='[data-do=collaborate],[data-do=portal],[data-do=play],[data-do=start],[data-do=zoom],[data-do=shrink],[data-do=fit]'
const failure=(e:unknown)=>e instanceof Error?e.message:'协作服务连接失败，请重试。'

export function createStudioCollaboration(root:HTMLElement,service:StudioService,api:Hooks){
    const life=new AbortController(),signal=life.signal
    const control=root.querySelector<HTMLButtonElement>('.wb-actions [data-do=collaborate]')!
    const badge=control.querySelector('span')!
    const dialog=document.createElement('dialog')
    const overlay=document.createElement('div')
    dialog.className='ft-room';dialog.ariaLabel='实时协作'
    overlay.className='ft-room-cursors';overlay.ariaHidden='true'
    const copyIcon='<svg viewBox="0 0 24 24" aria-hidden="true" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M5 16H4a1 1 0 0 1-1-1V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>'
    dialog.innerHTML=`<header><div><small>FLOWTU　/　LIVE</small><h2>实时协作</h2></div><button data-r="close" aria-label="关闭协作面板">×</button></header>
      <form>
        <div class="fr-choices"><button data-r="host" type="button">开启协作</button><button data-r="join" type="button">加入协作</button></div>
        <label>你的显示名<input aria-label="你的显示名" name="display" placeholder="输入名字" maxlength="48" required autocomplete="off"></label>
        <div class="fr-found" hidden><span>已读取邀请链接</span><button type="button" data-r="change-code">换一个邀请码</button></div>
        <label class="fr-redeem" hidden>邀请码或链接<input aria-label="邀请码或链接" name="invite" placeholder="输入邀请码或粘贴邀请链接" spellcheck="false" maxlength="2048" autocomplete="off"></label>
        <p class="fr-tip"></p><p>视频画面仅保留在本机，协作同步工程和音频。</p>
        <button class="fr-primary" type="submit"></button>
      </form>
      <section hidden><div class="fr-people"></div>
        <div class="fr-invite" hidden>
          <label>邀请权限<select aria-label="邀请权限"><option value="viewer">只读</option><option value="editor">可编辑与录音</option></select></label>
          <button data-r="invite" class="fr-primary">生成邀请</button>
          <div class="fr-link" hidden>
            <div class="fr-pass">
              <div class="fr-fields">
                <label class="fr-code">一次性邀请码<span><input readonly aria-label="一次性邀请码"><button type="button" data-r="copy-code" title="复制邀请码" aria-label="复制邀请码">${copyIcon}</button></span></label>
                <label class="fr-url">一次性邀请链接<span><input readonly aria-label="一次性邀请链接"><button type="button" data-r="copy-link" title="复制邀请链接" aria-label="复制邀请链接">${copyIcon}</button></span></label>
              </div>
              <canvas hidden role="img" aria-label="扫码加入协作"></canvas>
            </div>
            <small>邀请在 10 分钟内有效，仅限一人使用。</small>
            <small class="fr-local" hidden>本机链接仅在这台电脑有效。</small>
          </div>
          <button data-r="revoke">撤销全部未使用的邀请</button>
        </div>
        <p class="fr-limit">主持人退出即结束协作。请在结束前保存工程。</p><button data-r="leave"></button></section>
      <output role="status" aria-live="polite"></output>`
    root.append(dialog,overlay)
    const get=<T extends HTMLElement=HTMLElement>(sel:string)=>dialog.querySelector<T>(sel)!
    const btn=(id:string)=>get<HTMLButtonElement>('[data-r='+id+']')
    const form=get<HTMLFormElement>('form'), guest=get<HTMLInputElement>('input[name=display]'), section=get('section')
    const people=get('.fr-people'),out=get('output'),link=get<HTMLInputElement>('.fr-url input')
    const code=get<HTMLInputElement>('.fr-code input'),qr=get<HTMLCanvasElement>('.fr-link canvas')
    const redeem=get<HTMLInputElement>('input[name=invite]')
    const start=get<HTMLButtonElement>('[type=submit]')
    let token=consumeRoomLink(),room:StudioRoom|undefined,session:AbortController|undefined,sync:{dispose():void,flush():Promise<void>}|undefined
    let mode:'host'|'join'=token?'join':'host',inviteId:string|undefined,expiry:number|undefined
    let busy=false,joining=false,recording=false,previousRole='',cursor:RoomCursor|undefined,frame=0
    let members='',readyProject:StudioService['project']|undefined
    const names=new Map<string,HTMLElement>()
    const viewed = new WeakSet<StudioService['project']>()
    function canEdit(){return !joining&&(!room||room.connected&&room.role!=='viewer')}
    function lock(){
        const on=!canEdit()
        if(on&&!root.hasAttribute('data-readonly'))api.lock()
        root.toggleAttribute('data-readonly',on)
        control.setAttribute('aria-haspopup','dialog')
        const mic=root.querySelector<HTMLButtonElement>('.fs-transport [data-do=rec]')!
        mic.disabled=on
        mic.title=on?'只读期间无法录音':recording?'结束录音':'麦克风录音'
        for(const el of root.querySelectorAll<HTMLElement>('.ft-agent,.wb-nav,.wb-rail,.wb-center,.wb-project,.fs-side,.fs-dock,.wb-detail,.fs-picture'))
            el.inert=on
        for(const el of root.querySelectorAll<HTMLElement>('.wb-actions button,.fs-transport button'))
            if(!el.matches(playback))el.inert=on
    }
    function show(){
        out.textContent=''
        render()
        if(!dialog.open)dialog.showModal()
        if(!room)guest.focus()
    }
    function clearInvite(){
        clearTimeout(expiry);expiry=undefined;inviteId=undefined
        link.value='';code.value='';qr.width=qr.height=0;qr.hidden=true
        get('.fr-link').hidden=true
    }
    function reset(){
        const prior=room
        // Leaving a read-only room makes the retained graph editable. Do not turn
        // that change of permission itself into an automatic local export.
        if (prior?.role === 'viewer' && readyProject && service.hasProfile && service.project === readyProject) {
            const project = readyProject
            viewed.add(project)
            const edited = () => {if (canEdit()) viewed.delete(project)}
            project.own(project.editing.subscribe(edited))
            project.own(service.profile.subscribeMetaData(edited))
        }
        room=undefined;joining=false;readyProject=undefined
        session?.abort();session=undefined;sync?.dispose();sync=undefined
        if(prior&&prior.status!=='ended')prior.leave()
        members='';previousRole='';cursor=undefined;names.clear();overlay.replaceChildren()
        clearInvite()
        render()
    }
    function end(message:string){
        if(signal.aborted)return
        if(recording)api.lock()
        reset()
        if(dialog.open)dialog.close()
        api.tell(message+' 当前保留本地副本，后续改动不再同步。')
    }
    async function guard(fn:()=>Promise<void>){
        if(busy)return
        busy=true;out.textContent=''
        dialog.setAttribute('aria-busy','true')
        try{await fn()}catch(e){out.textContent=failure(e);if(!dialog.open)api.tell(failure(e))}
        finally{busy=false;dialog.removeAttribute('aria-busy');render()}
    }
    function render(){
        if(signal.aborted)return
        const r=room
        if(r?.status==='ended'){end(r.reason||'协作已结束。');return}
        lock()
        const live=!!r&&!joining
        control.dataset.live=String(live)
        control.dataset.readonly=String(!canEdit())
        const status=r&&!r.connected?'重连中':r?.role==='viewer'?'只读':'协作'
        badge.textContent=live?(status==='协作'?'':caption(status)+' ')+r!.peers.length:'协作'
        control.title=live?caption(status)+' · '+r!.peers.map(p=>p.name+(p.recording?' '+caption('正在录音'):'')).join(', '):'邀请成员一起编曲和录音'
        control.ariaLabel=live?caption('实时协作')+' · '+badge.textContent:'实时协作'
        form.hidden=live;section.hidden=!live
        get('h2').textContent=live?'一起创作':'实时协作'
        const join=mode==='join'
        btn('host').setAttribute('aria-pressed',String(!join))
        btn('join').setAttribute('aria-pressed',String(join))
        btn('host').disabled=btn('join').disabled=guest.disabled=redeem.disabled=joining
        get('.fr-redeem').hidden=!join||!!token
        get('.fr-found').hidden=!join||!token
        btn('change-code').disabled=joining
        redeem.required=join&&!token
        start.disabled=joining;start.textContent=joining?'正在同步工程…':join?'进入共享工程':'共享当前工程'
        get('.fr-tip').textContent=join?'你将接收共享工程和音频。加入后会显示你的名字、指针与录音状态。':
            '开启后，工程与音频会上传到当前协作服务，在房间内临时保存。只邀请信任的成员。'
        if(!r||!live)return
        if(inviteId&&!r.hasInvite(inviteId)){
            clearInvite();out.textContent='邀请下一位成员时，请生成新邀请。'
        }
        if(previousRole&&previousRole!==r.role)api.tell('你的权限已变更为'+roles[r.role]+'。')
        previousRole=r.role
        get('.fr-invite').hidden=r.role!=='owner'
        btn('invite').disabled=btn('revoke').disabled=!r.connected
        btn('leave').textContent=r.role==='owner'?'结束协作':'退出协作'
        const key=r.peers.map(p=>[p.id,p.online,p.role,p.recording].join()).join('|')
        if(members===key)return
        members=key;people.replaceChildren()
        for(const peer of r.peers){
            const row=document.createElement('div'),dot=document.createElement('i'),label=document.createElement('span')
            dot.style.backgroundColor=peer.color;dot.textContent=Array.from(peer.name)[0]
            label.textContent=[peer.name,peer.id===r.id?caption('你'):'',peer.recording?caption('录音中'):!peer.online?caption('重连中'):''].filter(Boolean).join(' · ')
            row.append(dot,label)
            if(r.role==='owner'&&peer.id!==r.id){
                const role=document.createElement('select'),remove=document.createElement('button')
                role.ariaLabel=peer.name+' 的权限'
                role.add(new Option('只读','viewer'));role.add(new Option('可编辑与录音','editor'));role.value=peer.role
                role.onchange=()=>{const next=role.value as GuestRole;role.value=peer.role;void guard(()=>r.setRole(peer.id,next))}
                remove.textContent='移除';remove.ariaLabel='移除 '+peer.name
                remove.onclick=()=>void guard(()=>r.remove(peer.id))
                row.append(role,remove)
            }else{
                const role=document.createElement('small');role.textContent=roles[peer.role];row.append(role)
            }
            people.append(row)
        }
        paint()
    }
    const paint=()=>{
        if(frame||!room)return
        frame=requestAnimationFrame(()=>{
            frame=0
            const r=room
            if(!r)return
            const active=new Set<string>()
            for(const peer of r.peers){
                const c=peer.cursor
                if(!peer.online||!c||peer.id===r.id)continue
                const pos=c.trackId&&c.time!==undefined?api.timeline.locate(c.trackId,c.time,c.y):{x:c.x*innerWidth,y:c.y*innerHeight}
                if(!pos)continue
                active.add(peer.id)
                let el=names.get(peer.id)
                if(!el){
                    el=document.createElement('div');el.style.setProperty('--peer',peer.color)
                    el.textContent=peer.name
                    overlay.append(el);names.set(peer.id,el)
                }
                el.style.transform=`translate3d(${pos.x}px,${pos.y}px,0)`
            }
            for(const [id,el] of names)if(!active.has(id)){el.remove();names.delete(id)}
        })
    }
    function presence(next?:RoomCursor){
        cursor=next;room?.presence(cursor,recording)
    }
    let lastMove=0
    root.addEventListener('pointermove',e=>{
        if(!room||joining||dialog.open||performance.now()-lastMove<32)return
        lastMove=performance.now()
        presence({x:e.clientX/innerWidth,y:e.clientY/innerHeight,...api.timeline.point(e.clientX,e.clientY)})
    },{signal,passive:true})
    root.addEventListener('pointerleave',()=>presence(),{signal})
    window.addEventListener('blur',()=>presence(),{signal})
    window.addEventListener('resize',paint,{signal})
    root.addEventListener('scroll',paint,{signal,capture:true,passive:true})
    const block=(e:Event)=>{
        if(canEdit()||!(e.target instanceof Element)||e.target.closest(readOnlyDialogs+','+playback))return
        e.preventDefault();e.stopImmediatePropagation()
    }
    for(const name of ['pointerdown','mousedown','touchstart','click','dblclick','contextmenu','drop','paste','cut','beforeinput','dragover','dragstart','input','change'])
        window.addEventListener(name,block,{signal,capture:true,passive:false})
    for(const action of ['host','join'] as const)btn(action).onclick=()=>{
        if(joining||room)return
        mode=action;out.textContent='';render()
        if(action==='join'&&guest.value.trim()&&!token)redeem.focus()
        else guest.focus()
    }
    btn('change-code').onclick=()=>{
        if(joining||room)return
        token=undefined;redeem.value='';out.textContent=''
        render();redeem.focus()
    }
    form.onsubmit=e=>{
        e.preventDefault()
        const name=guest.value.trim()
        if(!name){out.textContent='请输入显示名。';return}
        if(!service.hasProfile)return
        const join=mode==='join'?(token??redeem.value.trim()):undefined
        if(mode==='join'){
            if(!join){out.textContent='请输入有效的邀请码或邀请链接。';redeem.focus();return}
            // Match connectCollabProject's guard before consuming a single-use invite.
            if(service.projectProfileService.hasUnsavedChanges()||service.profile.saved()||
                service.project.rootBoxAdapter.audioUnits.adapters().some(unit=>!unit.isOutput)){
                out.textContent='当前窗口已有工程或未保存的修改。请在新的空白窗口打开分享链接。'
                return
            }
        }
        void guard(async()=>{
            joining=true;render()
            const connection=session=new AbortController()
            try{
                const r=join?await joinStudioRoom(join,name):await createStudioRoom(name)
                if(signal.aborted||connection.signal.aborted){r.leave();return}
                room=r
                token=undefined;redeem.value=''
                const handle=await connectCollabProject(service,r,{signal:connection.signal,refresh:api.refresh,tell:api.tell,
                    onError:error=>{if(room===r)end(failure(error))}})
                if(connection.signal.aborted||signal.aborted){handle.dispose();return}
                sync=handle;joining=false;readyProject=service.project
                r.onChange(render)
                r.onCursors(()=>{paint();if(r.peers.map(p=>[p.id,p.online,p.role,p.recording].join()).join('|')!==members)render()})
                render()
                if(!room)return
                if(join)dialog.close()
                api.refresh();api.tell(join?'已加入协作 · '+roles[r.role]:'协作已开启，请选择权限并生成邀请。')
            }catch(error){reset();throw error}
        })
    }
    get<HTMLSelectElement>('.fr-invite select').onchange=()=>{clearInvite();out.textContent=''}
    btn('invite').onclick=()=>void guard(async()=>{
        const r=room
        if(!r||!r.connected)return
        const invite=await r.inviteDetails(get<HTMLSelectElement>('.fr-invite select').value as GuestRole)
        if(r!==room)return
        clearInvite()
        inviteId=invite.id
        link.value=roomInvitationLink(invite,location.origin)
        code.value=invite.code??''
        get('.fr-code').hidden=!code.value
        const url=new URL(link.value)
        const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname)
        get('.fr-local').hidden=!local
        if(!local&&url.protocol==='https:'&&!url.username&&!url.password){
            try{drawInvitationQR(qr,link.value);qr.hidden=false}catch{qr.hidden=true}
        }
        get('.fr-link').hidden=false
        expiry=window.setTimeout(()=>{clearInvite();out.textContent='这份邀请已失效。'},invite.ttl??600000)
    })
    function copyField(field:HTMLInputElement,action:string,success:string,fallback:string){
        field.onclick=()=>field.select()
        btn(action).onclick=()=>void guard(async()=>{
            const value=field.value
            if(!value)return
            try{await navigator.clipboard.writeText(value);if(field.value===value)out.textContent=success}
            catch{if(field.value===value){field.focus();field.select();out.textContent=fallback}}
        })
    }
    copyField(code,'copy-code','已复制邀请码。','邀请码已选中，请复制后分享。')
    copyField(link,'copy-link','已复制一次性邀请链接。','链接已选中，请复制后分享。')
    btn('revoke').onclick=()=>void guard(async()=>{
        await room?.revokeInvites();clearInvite();out.textContent='待使用的邀请已作废。'
    })
    async function leave(r:StudioRoom,role=r.role){
        if(recording)throw Error('请先停止录音，等待音频同步后再退出。')
        await sync?.flush()
        if(recording||r!==room||r.role!==role||signal.aborted)throw Error('协作状态已变化，请重新确认。')
        if(r.role==='owner')await r.end()
        else end('你已退出协作。')
    }
    btn('leave').onclick=()=>void guard(async()=>{
        if(room)await leave(room)
    })
    btn('close').onclick=()=>{if(!joining)dialog.close()}
    dialog.oncancel=e=>{if(joining)e.preventDefault()}
    dialog.addEventListener('keydown',e=>e.stopPropagation())
    const stopLanguage=watchStudioLanguage(()=>{if(room){members='';render()}})
    signal.addEventListener('abort',stopLanguage,{once:true})
    // Pasting a link into an already open /create changes only its hash.
    // Do not reload a project or leave a current room for an incoming link.
    window.addEventListener('hashchange',()=>{
        const incoming=consumeRoomLink()
        if(!incoming)return
        if(room||joining||busy||recording){
            api.tell('当前窗口已有工程或未保存的修改。请在新的空白窗口打开分享链接。')
            return
        }
        token=incoming
        mode='join'
        redeem.value=''
        if(service.hasProfile)show()
    },{signal})
    window.addEventListener('pagehide',reset,{signal})
    return {show,canEdit,canAutosave:()=>canEdit() && service.hasProfile && !viewed.has(service.project),get active(){return !!room||joining},
        portalState(){
            const session=room,role=session?.role
            return {
                blocked:busy||joining||!!session&&!session.connected,
                readOnly:role==='viewer'||service.hasProfile&&viewed.has(service.project),
                room:session&&role?{session,role,leave:async()=>{
                    if(busy||session!==room||role!==session.role)throw Error('协作状态已变化，请重新确认。')
                    busy=true
                    try{await leave(session,role)}finally{busy=false;render()}
                }}:undefined
            }
        },
        projectChanged(){
            if(readyProject&&(!service.hasProfile||service.project!==readyProject))end('工程已切换。')
            if(token&&service.hasProfile&&!dialog.open)show()
        },
        recording(on:boolean){recording=on;presence(cursor)},
        dispose(){life.abort();reset();cancelAnimationFrame(frame);overlay.remove();dialog.remove()}}
}
