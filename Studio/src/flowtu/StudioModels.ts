import {glyph} from './WorkbenchShell'
import './studio-models.css'
import {auditStatusEvent,type AuditStatus} from './studio-audit-items'
import {localStemHeaders} from './music-separation'

const thoughts={auto:'本机',gpt:'GPT',deepseek:'DeepSeek',flowtu:'FlowTU'}
const sounds={flowtu:'FlowTU',lyria:'Lyria',mureka:'Mureka',suno:'Suno'}
const labels={...thoughts,...sounds}
export type Thinking=keyof typeof thoughts
export type Music=keyof typeof sounds
type Id=Thinking|Music
type KeyId=Exclude<Id,'auto'|'flowtu'>
type Account={configured:boolean,connected:boolean,mode:'oauth'|'key'|'none',pending?:boolean,error?:string}
const descriptions:Record<Id,string>={
    auto:'本地编曲、分析和操作',gpt:'编曲、MIDI 和对话',deepseek:'编曲、MIDI 和对话',flowtu:'自有模型服务',
    lyria:'生成、扩写与音频编辑',mureka:'哼唱成歌、续写与分轨',suno:'文字与和声引导生成'
}
const path='/api/flowtu/'
function preference<T extends Record<string,string>>(slot:string,options:T,fallback:keyof T):keyof T{
    try{const v=localStorage.getItem('studio.model.'+slot);if(v&&Object.hasOwn(options,v))return v as keyof T}catch{}
    return fallback
}
// FlowTU in the music menu is a local workflow, independent of the
// optional FlowTU conversation endpoint. Never gate it on that endpoint.
const autoDescription='按选区与指令匹配 Lyria 或 Mureka'
export const preferredMusic=():Music=>preference('music',sounds,'flowtu')
export async function modelRequest<T>(route:string,signal:AbortSignal,body?:unknown):Promise<T>{
    const r=await fetch(path+route,{cache:'no-store',signal,headers:route==='music/status'?localStemHeaders:undefined,...(body?{
        method:'POST',headers:{'Content-Type':'application/json',...(route==='models/verify'?localStemHeaders:{})},body:JSON.stringify(body)
    }:{})})
    if(!r.headers.get('content-type')?.includes('application/json'))throw Error('请在本机 Studio 服务中连接模型。')
    const data=await r.json()
    if(!r.ok)throw Error(data.error||'连接失败。')
    return data as T
}
export function modelDialog(label:string,html:string){
    const d=document.createElement('dialog')
    d.className='ft-accounts'
    d.ariaLabel=label
    d.innerHTML=`<header><h2>${label}</h2><button type="button" aria-label="关闭">×</button></header>${html}<output role="status"></output>`
    d.querySelector('header button')!.addEventListener('click',()=>d.close())
    d.onkeydown=e=>e.stopPropagation()
    return d
}

export function createStudioModels(host:HTMLElement,life:AbortSignal,refreshMusic:()=>Promise<void>,onChange:(id:Music)=>void,chat=host){
    const slot=host.querySelector('.fa-models')!,menu=host.querySelector<HTMLElement>('.fa-choices')!
    let thinking=preference('thinking',thoughts,'auto'),music=preferredMusic()
    let draftMusic:Music|undefined
    let personal:Partial<Record<KeyId,boolean>>={},online=false,version=0
    let configured:Partial<Record<Id,boolean>>={auto:true}
    const unavailable=new Set<KeyId>()
    let account:Account={connected:false,configured:false,mode:'none'}
    let group:'thinking'|'music'='thinking',locked=false
    let waiting=0
    const panel=modelDialog('模型与账号',`
        <p>个人密钥仅保存在本机服务内存中，服务重启或会话过期后清除。协作者看不到密钥。</p>
        <section><h3>对话模型 <small>指令、对话与选区分析结果</small></h3></section>
        <section><h3>音乐模型 <small>生成前确认内容与计费账号</small></h3></section>
        <div class="fm-login"><button>登录 Suno</button><a target="_blank" rel="noopener noreferrer" hidden>前往 Suno 授权 ↗</a></div>
        <p>登录后优先使用 Suno 账号，退出后可用 Suno Platform Key。本机模式可直接生成 MIDI。</p>`)
    const out=panel.querySelector('output')!,link=panel.querySelector('a')!
    const login=panel.querySelector<HTMLButtonElement>('.fm-login button')!
    const items=new Map<KeyId,{input:HTMLInputElement,badge:HTMLElement,clear:HTMLButtonElement,save:HTMLButtonElement,test:HTMLButtonElement}>()
    const error=(e:unknown)=>{out.textContent=e instanceof Error?e.message:'连接失败，请重试。'}
    for(const id of ['gpt','deepseek','lyria','mureka','suno'] as const){
        const line=document.createElement('form')
        line.autocomplete='off'
        line.innerHTML=`<label for="fm-${id}">${labels[id]}<small></small></label>
            <input id="fm-${id}" type="password" aria-label="${labels[id]} API Key" autocomplete="new-password" placeholder="${id==='suno'?'Platform Key':'API Key'}" spellcheck="false" maxlength="4096" required>
            <button type="submit">保存</button><button type="button" aria-label="验证 ${labels[id]} 连接">验证</button><button type="button" aria-label="移除 ${labels[id]} 密钥">移除</button>`
        const input=line.querySelector('input')!,badge=line.querySelector('small')!
        const [save,test,clear]=line.querySelectorAll('button')
        items.set(id,{input,badge,save,test,clear})
        test.onclick=()=>void operation(async()=>{
            if(input.value){out.textContent='请先保存输入的密钥再验证。';return}
            try{
                if(id==='suno')await modelRequest('suno/verify',life,{})
                else await modelRequest('models/verify',life,{provider:id})
                out.textContent=labels[id]+' 连接验证通过。未发起生成，实际额度以供应商为准。'
            }finally{await check()}
        })
        line.onsubmit=e=>{e.preventDefault();const key=input.value.trim();if(key){input.value='';void change(id,key)}}
        clear.onclick=()=>{input.value='';void change(id,'')}
        panel.querySelectorAll('section')[id in thoughts?0:1].append(line)
    }
    function engine(type:typeof group){
        const b=document.createElement('button')
        b.className='fa-engine';b.type='button';b.setAttribute('aria-haspopup','menu')
        b.innerHTML=`<span></span>${glyph('up')}`
        b.onclick=()=>{
            if(!menu.hidden&&group===type){closeMenu();return}
            group=type
            menu.ariaLabel=type==='thinking'?'对话模型':'音乐模型'
            // Keep a single menu and anchor it in the surface that opened it.
            if(chat!==host)(type==='thinking'?container:host).append(menu)
            menu.hidden=false;render();void check()
        }
        const container=type==='thinking'?chat.querySelector('.fa-chat-model')!:slot
        container.append(b)
        return b
    }
    const brain=engine('thinking'),sound=engine('music')
    function closeMenu(){
        menu.hidden=true;brain.setAttribute('aria-expanded','false');sound.setAttribute('aria-expanded','false')
    }
    function chooseMusic(id:Music){
        const changed=id!==(draftMusic??music)
        music=id
        draftMusic=undefined
        try{localStorage.setItem('studio.model.music',id)}catch{}
        closeMenu();render();if(changed)onChange(music)
    }
    function render(){
        chat.dataset.planner=thinking
        for(const [b,id,name,active] of [[brain,thinking,'对话模型',group==='thinking'],[sound,draftMusic??music,'音乐模型',group==='music']] as const){
            b.querySelector('span')!.textContent=labels[id]
            b.ariaLabel=name+' · '+labels[id]
            b.title=b.ariaLabel+' · '+(b===sound&&id==='flowtu'?autoDescription:descriptions[id])
            b.setAttribute('aria-expanded',String(active&&!menu.hidden))
        }
        if(!menu.hidden){
            menu.replaceChildren()
            menu.dataset.group=group
            for(const id of Object.keys(group==='thinking'?thoughts:sounds) as Id[]){
                const button=document.createElement('button')
                button.type='button';button.dataset.provider=id;button.setAttribute('role','menuitemradio')
                const isMusic=group==='music'
                const smart=isMusic&&id==='flowtu'
                button.setAttribute('aria-checked',String(id===(isMusic?draftMusic??music:thinking)))
                const detail=smart?autoDescription:configured[id]?descriptions[id]:id==='flowtu'?'服务端未配置':id==='suno'?'登录或配置 Key':'配置 Key'
                button.innerHTML=`<strong>${smart?'FlowTU 智能':labels[id]}</strong><small>${detail}</small>`
                button.onclick=()=>{
                    if(isMusic)chooseMusic(id as Music)
                    else if(configured[id]){
                        thinking=id as Thinking
                        try{localStorage.setItem('studio.model.thinking',id)}catch{}
                        closeMenu();render()
                    }
                    if(!smart&&!configured[id]){open(id);return}
                    if(isMusic||chat===host)host.querySelector<HTMLInputElement>('.fa-prompt')!.focus()
                    else chat.querySelector<HTMLTextAreaElement>('textarea')!.focus()
                }
                menu.append(button)
            }
            const settings=document.createElement('button')
            settings.type='button';settings.textContent='管理模型与账号…'
            settings.onclick=()=>open()
            menu.append(settings)
        }
        for(const [id,item] of items){
            item.badge.textContent=!online||unavailable.has(id)?'本机服务离线':id==='suno'&&account.connected?'账号已授权':personal[id]?'个人 Key':configured[id]?'本机默认':'未配置'
            item.badge.dataset.ready=String(!!configured[id])
            item.save.disabled=!online||locked
            item.test.disabled=!online||locked||!configured[id]
            item.clear.disabled=!personal[id]||locked
            item.save.textContent=personal[id]?'更新':'保存'
        }
        login.disabled=!online||locked
        login.textContent=account.connected?'退出 Suno':account.pending?'取消授权':'登录 Suno'
    }
    async function check(){
        const serial=++version
        let status:AuditStatus|null=null
        try{
            const s=await modelRequest<{personal:typeof personal}>('models',life)
            // A failed account check for one service must not hide the other providers.
            const timeout=AbortSignal.any([life,AbortSignal.timeout(8000)])
            const [agent,audio,suno]=await Promise.all([
                modelRequest<Record<Thinking,boolean>&{preferred?:'gpt'}>('agent/status',timeout).catch(()=>null),
                modelRequest<Pick<AuditStatus,'reserved'|'separation'>&{configured:boolean,mureka?:{configured:boolean}}>('music/status',timeout).catch(()=>null),
                modelRequest<Account>('suno/status',timeout).catch(()=>null)
            ])
            if(serial!==version||life.aborted)return
            online=true;personal=s.personal
            unavailable.clear()
            if(!agent){unavailable.add('gpt');unavailable.add('deepseek')}
            if(!audio){unavailable.add('lyria');unavailable.add('mureka')}
            if(!suno)unavailable.add('suno')
            account=suno??{connected:false,configured:false,mode:'none'}
            if(agent?.preferred==='gpt' && agent.gpt && !personal.gpt &&
                ['127.0.0.1','localhost','[::1]'].includes(location.hostname)){
                thinking=preference('thinking',thoughts,'gpt')
            }
            configured={gpt:agent?.gpt,deepseek:agent?.deepseek,flowtu:agent?.flowtu,auto:true,lyria:!!audio?.configured,mureka:!!audio?.mureka?.configured,suno:account.configured}
            const split=audio?.separation
            if(audio)status={configured,reserved:audio.reserved,separation:split&&{
                configured:split.configured,instrumentalOnly:split.instrumentalOnly
            }}
        }catch(e){
            if(serial!==version||life.aborted)return
            online=false;configured={auto:true};error(e)
        }
        render()
        host.dispatchEvent(new CustomEvent(auditStatusEvent,{bubbles:true,detail:status}))
    }
    async function operation(fn:()=>Promise<void>){
        if(locked)return
        locked=true;out.textContent='正在连接…';render()
        try{await fn()}catch(e){error(e)}
        finally{locked=false;render()}
    }
    function change(id:KeyId,key:string){
        return operation(async()=>{
            await modelRequest('models',life,{provider:id,key})
            await check()
            if(id==='lyria'||id==='mureka')await refreshMusic()
            if(online)out.textContent=labels[id]+(key?' 个人密钥已保存，尚未验证。请在助手中选择模型。':' 个人密钥已移除。')
        })
    }
    function watch(){
        clearTimeout(waiting)
        if(!panel.open||life.aborted||!account.pending)return
        waiting=window.setTimeout(async()=>{
            await check()
            if(account.connected||!account.pending){
                link.hidden=true;link.removeAttribute('href')
                out.textContent=account.connected?'Suno 已连接，可在音乐菜单中选择。':account.error||'授权未完成。'
            }else watch()
        },1800)
    }
    login.onclick=()=>void operation(async()=>{
        if(account.connected||account.pending){
            await modelRequest('suno/logout',life,{})
            clearTimeout(waiting);link.hidden=true;link.removeAttribute('href')
            await check();out.textContent='已断开 Suno 账号。';return
        }
        const tab=window.open('about:blank','_blank')
        if(tab)tab.opener=null
        try{
            const {url}=await modelRequest<{url:string}>('suno/login',life,{})
            const dest=new URL(url)
            if(dest.protocol!=='https:')throw Error('授权地址无效。')
            link.href=dest.href;link.hidden=false
            if(tab&&!tab.closed)tab.location.replace(dest.href)
            await check()
            out.textContent='请在 Suno 页面确认授权，完成后返回这里。'
            watch()
        }catch(e){tab?.close();throw e}
    })
    function open(focus?:Id){
        closeMenu()
        if(!panel.isConnected)host.closest('.ft-simple')!.append(panel)
        if(!panel.open)panel.showModal()
        out.textContent=focus==='flowtu'?'自有模型请在本机配置 FLOWTU_AGENT_URL。':''
        if(focus==='suno')login.focus()
        else if(focus&&focus!=='auto'&&focus!=='flowtu')items.get(focus)!.input.focus()
        void check().then(()=>{if(account.pending)watch()})
    }
    panel.onclose=()=>{
        clearTimeout(waiting)
        for(const item of items.values())item.input.value=''
        link.hidden=true;link.removeAttribute('href')
    }
    life.addEventListener('abort',()=>{clearTimeout(waiting);panel.close();panel.remove()},{once:true})
    render();void check()
    return {open,closeMenu,check,get thinking(){return thinking},get music(){return draftMusic??music},
        chooseMusic,
        preferForDraft(id:Music){
            if((draftMusic??music)!==id){
                draftMusic=id;render();onChange(id)
            }
        },
        clearDraft(){if(draftMusic){draftMusic=undefined;render();onChange(music)}},
        get account(){return account},ready:(id:Id)=>!!configured[id],
        busy(on:boolean){brain.disabled=sound.disabled=on;if(on)closeMenu()}}
}
