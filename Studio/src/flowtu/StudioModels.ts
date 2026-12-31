import {studioJson, studioRoutes, StudioSessionError} from './studio-api.ts'
import {glyph} from './WorkbenchShell'
import './studio-models.css'
import {auditStatusEvent,type AuditStatus} from './studio-audit-items'
import {localStemHeaders} from './music-separation'

const thoughts={flowtu:'FlowTU',auto:'本机',gpt:'GPT',deepseek:'DeepSeek'}
const sounds={flowtu:'FlowTU',lyria:'Lyria',mureka:'Mureka'}
const labels={...thoughts,...sounds}
export type Thinking=keyof typeof thoughts
export type Music=keyof typeof sounds
type Id=Thinking|Music
type KeyId='gpt'|'deepseek'
type ModelRoute='models'|'models/verify'|'agent/status'|'music/status'|'suno/status'
const descriptions:Record<Id,string>={
    auto:'本地编曲、分析和操作',gpt:'对话、MIDI、听音与制作复听',deepseek:'编曲、MIDI 和对话',flowtu:'平台默认 · 对话和工程操作，无需个人 Key',
    lyria:'生成、扩写与音频编辑',mureka:'哼唱成歌、续写与分轨'
}
function preference<T extends Record<string,string>>(slot:string,options:T,fallback:keyof T):keyof T{
    try{const v=localStorage.getItem('studio.model.'+slot);if(v&&Object.hasOwn(options,v))return v as keyof T}catch{}
    return fallback
}
// FlowTU in the music menu is a local workflow, independent of the
// optional FlowTU conversation endpoint. Never gate it on that endpoint.
const autoDescription='按选区与指令匹配 Lyria 或 Mureka'
export const preferredMusic=():Music=>preference('music',sounds,'flowtu')
export function modelRequest<T>(route:ModelRoute,signal:AbortSignal,body?:{provider:KeyId,key?:string}):Promise<T>{
    if(body && (route!=='models'&&route!=='models/verify'||!['gpt','deepseek'].includes(body.provider)))
        throw Error('仅可配置 GPT 或 DeepSeek 个人密钥。')
    return studioJson<T>(studioRoutes[route],{signal,headers:route==='music/status'?localStemHeaders:undefined,...(body?{
        method:'POST',headers:{'Content-Type':'application/json',...(route==='models/verify'?localStemHeaders:{})},body:JSON.stringify(body)
    }:{})})
}
function optionalStatus(error:unknown){
    if(error instanceof StudioSessionError)throw error
    return null
}
function modelDialog(label:string,html:string){
    const d=document.createElement('dialog')
    d.className='ft-accounts'
    d.ariaLabel=label
    d.innerHTML=`<header><h2>${label}</h2><button type="button" aria-label="关闭">×</button></header>${html}<output role="status"></output>`
    d.querySelector('header button')!.addEventListener('click',()=>d.close())
    d.onkeydown=e=>e.stopPropagation()
    return d
}

export function createStudioModels(host:HTMLElement,life:AbortSignal,onChange:(id:Music)=>void,chat=host){
    const slot=host.querySelector('.fa-models')!,menu=host.querySelector<HTMLElement>('.fa-choices')!
    let preferred=preference('thinking',thoughts,'flowtu'),thinking=preferred,music=preferredMusic()
    let checking:Promise<void>|undefined,platformIssue='',platformGPT=false
    let draftMusic:Music|undefined
    let personal:Partial<Record<KeyId,boolean>>={},online=false,version=0
    let configured:Partial<Record<Id,boolean>>={auto:true}
    const unavailable=new Set<Id>()
    let group:'thinking'|'music'='thinking',locked=false
    let needsChoice=false
    try{needsChoice=localStorage.getItem('studio.model.music')==='suno'}catch{}
    const panel=modelDialog('模型与账号',`
        <p>OLA 默认使用 FlowTU 平台模型，无需个人密钥。</p>
        <button type="button" data-platform>使用 FlowTU 对话</button>
        <section><h3>其他对话模型 <small>可选</small></h3>
            <p data-gpt-source hidden>平台 GPT 已开通，无需填写密钥。保存个人 GPT 密钥后优先使用个人账号。</p>
            <p>GPT 听音和复听会发送选区及工程的音频摘要。调用音乐生成工具前需另行确认。</p>
            <p>个人密钥仅在当前登录会话中有效。切换会话、空闲八小时或服务重启后需要重新设置。调用可能产生供应商费用。</p></section>
        <section><h3>音乐模型 <small>由平台账号授权，使用平台积分</small></h3>
            <p data-music="lyria"></p><p data-music="mureka"></p></section>`)
    const out=panel.querySelector('output')!
    const platform=panel.querySelector<HTMLButtonElement>('[data-platform]')!
    platform.onclick=()=>{
        if(!configured.flowtu||brain.disabled)return
        chooseThinking('flowtu');panel.close();chat.querySelector<HTMLTextAreaElement>('textarea')?.focus()
    }
    const musicBadges={lyria:panel.querySelector<HTMLElement>('[data-music="lyria"]')!,mureka:panel.querySelector<HTMLElement>('[data-music="mureka"]')!}
    const items=new Map<KeyId,{input:HTMLInputElement,badge:HTMLElement,clear:HTMLButtonElement,save:HTMLButtonElement,test:HTMLButtonElement}>()
    const error=(e:unknown)=>{out.textContent=e instanceof Error?e.message:'连接失败，请重试。'}
    for(const id of ['gpt','deepseek'] as const){
        const line=document.createElement('form')
        line.autocomplete='off'
        line.innerHTML=`<label for="fm-${id}">${labels[id]}<small></small></label>
            <input id="fm-${id}" type="password" aria-label="${labels[id]} API Key" autocomplete="new-password" placeholder="API Key" spellcheck="false" maxlength="4096" required>
            <button type="submit">保存</button><button type="button" aria-label="验证 ${labels[id]} 连接">验证</button><button type="button" aria-label="移除 ${labels[id]} 密钥">移除</button>`
        const input=line.querySelector('input')!,badge=line.querySelector('small')!
        const [save,test,clear]=line.querySelectorAll('button')
        items.set(id,{input,badge,save,test,clear})
        test.onclick=()=>void operation(async()=>{
            if(input.value){out.textContent='请先保存输入的密钥再验证。';return}
            try{
                await modelRequest('models/verify',life,{provider:id})
                out.textContent=labels[id]+' 连接验证通过。未发起生成，实际额度以供应商为准。'
            }finally{await check()}
        })
        line.onsubmit=e=>{e.preventDefault();const key=input.value.trim();if(key){input.value='';void change(id,key)}}
        clear.onclick=()=>{input.value='';void change(id,'')}
        panel.querySelector('section')!.append(line)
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
    function chooseThinking(id:Thinking){
        preferred=thinking=id
        try{localStorage.setItem('studio.model.thinking',id)}catch{}
        closeMenu();render()
    }
    function chooseMusic(id:Music){
        if(!Object.hasOwn(sounds,id))return
        const changed=needsChoice||id!==(draftMusic??music)
        needsChoice=false
        music=id
        draftMusic=undefined
        try{localStorage.setItem('studio.model.music',id)}catch{}
        closeMenu();render();if(changed)onChange(music)
    }
    function render(){
        chat.dataset.planner=thinking
        panel.querySelector<HTMLElement>('[data-gpt-source]')!.hidden=!platformGPT
        const detailFor=(id:Id)=>id==='gpt'&&platformGPT?'平台提供 · '+descriptions[id]:descriptions[id]
        platform.disabled=!configured.flowtu||brain.disabled||locked||thinking==='flowtu'
        platform.textContent=!configured.flowtu?'FlowTU · '+(platformIssue||'正在检查…'):
            thinking==='flowtu'?'FlowTU · 当前对话模型':'使用 FlowTU 对话'
        for(const [b,id,name,active] of [[brain,thinking,'对话模型',group==='thinking'],[sound,draftMusic??music,'音乐模型',group==='music']] as const){
            const label=b===sound&&needsChoice?'请选择模型':labels[id]
            b.querySelector('span')!.textContent=label
            b.ariaLabel=name+' · '+label
            b.title=b.ariaLabel+' · '+(b===sound&&id==='flowtu'?autoDescription:detailFor(id))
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
                button.setAttribute('aria-checked',String(isMusic?!needsChoice&&id===(draftMusic??music):id===thinking))
                const detail=smart?autoDescription:configured[id]?detailFor(id):
                    !online||unavailable.has(id)?'状态不可用':id==='flowtu'?'服务端未配置':isMusic?'当前账号未开通':'配置 Key'
                button.innerHTML=`<strong>${smart?'FlowTU 智能':labels[id]}</strong><small>${detail}</small>`
                button.onclick=()=>{
                    if(!smart&&!configured[id]){open(id);return}
                    if(isMusic)chooseMusic(id as Music)
                    else if(configured[id])chooseThinking(id as Thinking)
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
            item.badge.textContent=!online||unavailable.has(id)?'状态不可用':personal[id]?'个人 Key':id==='gpt'&&platformGPT?'平台 GPT':configured[id]?'已开通':'未配置'
            item.badge.dataset.ready=String(!!configured[id])
            item.save.disabled=!online||locked
            item.test.disabled=!online||locked||!personal[id]
            item.clear.disabled=!personal[id]||locked
            item.save.textContent=personal[id]?'更新':'保存'
        }
        for(const id of ['lyria','mureka'] as const){
            const state=!online||unavailable.has(id)?'状态不可用':configured[id]?'已开通':'当前账号未开通'
            musicBadges[id].textContent=labels[id]+' · '+state
        }
    }
    function check(){
        const current=discover().finally(()=>{if(checking===current)checking=undefined})
        checking=current
        return current
    }
    async function waitForStatus(signal:AbortSignal){
        while(checking&&!signal.aborted)await checking
    }
    async function discover(){
        const serial=++version
        let status:AuditStatus|null=null
        try{
            // 个人密钥接口异常不影响平台对话。任何接口返回登录过期时仍清除全部可用状态。
            const timeout=AbortSignal.any([life,AbortSignal.timeout(8000)])
            const [s,agent,audio]=await Promise.all([
                modelRequest<{personal:typeof personal}>('models',timeout).catch(optionalStatus),
                modelRequest<Record<Thinking,boolean>&{gptPlatform?:boolean}>('agent/status',timeout).catch(optionalStatus),
                modelRequest<Pick<AuditStatus,'reserved'|'separation'>&{configured:boolean,mureka?:{configured:boolean}}>('music/status',timeout).catch(optionalStatus),
                modelRequest('suno/status',timeout).catch(optionalStatus)
            ])
            if(serial!==version||life.aborted)return
            online=true;personal={gpt:!!s?.personal?.gpt,deepseek:!!s?.personal?.deepseek}
            unavailable.clear()
            if(!agent){unavailable.add('gpt');unavailable.add('deepseek');unavailable.add('flowtu')}
            platformIssue=agent?.flowtu?'':agent?'平台对话暂未开通。':'暂时无法获取平台对话状态。'
            if(!audio){unavailable.add('lyria');unavailable.add('mureka')}
            platformGPT=!!agent?.gptPlatform
            configured={gpt:agent?.gpt,deepseek:agent?.deepseek,flowtu:agent?.flowtu,auto:true,lyria:!!audio?.configured,mureka:!!audio?.mureka?.configured}
            const split=audio?.separation
            if(audio)status={configured,reserved:audio.reserved,separation:split&&{
                configured:split.configured,instrumentalOnly:split.instrumentalOnly
            }}
        }catch(e){
            if(serial!==version||life.aborted)return
            online=false;platformGPT=false;personal={};configured={auto:true};error(e)
            platformIssue=e instanceof StudioSessionError?e.message:'暂时无法获取平台对话状态。'
        }
        // 仅临时使用本机，不覆盖用户偏好，也不自动改用个人密钥。
        thinking=preferred==='flowtu'&&!configured.flowtu?'auto':preferred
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
            if(online)out.textContent=labels[id]+(key?' 个人密钥已保存，尚未验证。请在助手中选择模型。':' 个人密钥已移除。')
        })
    }
    function open(focus?:Id){
        closeMenu()
        if(!panel.isConnected)host.closest('.ft-simple')!.append(panel)
        if(!panel.open)panel.showModal()
        out.textContent=needsChoice?'Suno 暂不可用，请在音乐菜单重新选择模型。':
            focus==='flowtu'?'平台对话模型暂不可用。':''
        if(focus==='gpt'||focus==='deepseek')items.get(focus)?.input.focus()
        void check()
    }
    panel.onclose=()=>{for(const item of items.values())item.input.value=''}
    life.addEventListener('abort',()=>{panel.close();panel.remove()},{once:true})
    render();void check()
    return {open,closeMenu,check,get thinking(){return thinking},get music(){return draftMusic??music},get defaultMusic(){return music},
        get platformIssue(){return preferred==='flowtu'?platformIssue:''},
        get pending(){return preferred==='auto'?undefined:checking},
        waitForStatus,
        chooseMusic,
        preferForDraft(id:Music){
            if(!needsChoice&&Object.hasOwn(sounds,id)&&(draftMusic??music)!==id){
                draftMusic=id;render();onChange(id)
            }
        },
        clearDraft(){if(draftMusic){draftMusic=undefined;render();onChange(music)}},
        get needsChoice(){return needsChoice},ready:(id:Id)=>!!configured[id],
        busy(on:boolean,scope:'thinking'|'music'='thinking'){
            const button=scope==='thinking'?brain:sound
            button.disabled=on
            if(on&&group===scope)closeMenu()
        }}
}
