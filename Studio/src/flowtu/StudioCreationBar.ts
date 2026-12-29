import {actions,lyriaAction,requestedSplitParts} from './lyria-actions'
import {smartTasks,specialTask,type StudioAction} from './smart-music'
import {freeSongPrompt} from './FreeSong'
import {genIcon} from './generation-styles'
import {glyph} from './WorkbenchShell'
import {musicSlots,musicMenuRoute,modelLabel,confirmMusicSwitch,partActions,creationNotice,creationParts,isAudioMode,modeForPart,needsReference,partName,murekaModes,murekaParts,murekaForm,workbenchEntry,originalSongNotice,
    barIntent,smartForm,smartNotice,namedMusic,lyriaHumIntent,lyriaHumForm,lyriaHumTip,lyriaHumCost,type CreationMode,type SeparationOptions} from './studio-creation'

const modes:Record<CreationMode,[string,Parameters<typeof glyph>[0],string]>={
    auto:['自动','spark','输入创作想法或工程指令…'],
    midi:['MIDI','midi','描述乐器、节奏或音符…'],
    hum:[smartTasks.hum[0],'mic','描述歌词主题，或输入「歌词：…」'],
    backing:[smartTasks.backing[0],'band','描述伴奏风格，或直接跟随演唱…'],
    remix:[smartTasks.remix[0],'mix','描述新的编曲风格…'],
    lyrics:[smartTasks.lyrics[0],'pen','在工作台填写替换歌词…'],
    stem:[actions['stem'][0],'addWave','描述新声部的音色和演奏方式…'],
    replace:['Replace','clip','描述选区改法，如「让吉他再松弛一点」'],
    'song-gen':['原创歌曲','note','描述风格、段落或歌词…'],
    sample:['循环采样','loop','描述节奏和音色…'],
    extend:['续写','redo','描述下一句，或直接沿用当前风格…'],
    'add-part':[actions['add-part'][0],'duplicate','想在伴奏上加什么？'],
    inspire:['参考创作','spark','描述新的主题和编配…'],
    arrange:['重新编曲','mix','描述新的编曲风格…'],
    edit:['自由编辑','pen','描述对音频或歌词的修改…'],
    separate:['音频分轨','separateWave','打开乐器菜单，可多选声部'],
    isolate:[actions['isolate'][0],'isolate','选择或输入需要保留的声部…'],
    remove:[actions['remove'][0],'trash','选择或输入需要移除的声部…'],
    swap:[actions['swap'][0],'guitar','先选原乐器，再描述新的音色…']
}
const murekaLabels:Partial<typeof modes>={
    arrange:['哼唱成歌','mic','描述歌曲风格，在工作台填写歌词…'],
    replace:['局部改词','pen','在工作台填写替换歌词…'],
    extend:['尾部续写','redo','描述从选区结尾延续的段落…'],
    edit:['Remix','mix','描述新的编曲风格…'],
    stem:['新增声部','addWave','选择要加入的乐器或声部…']
}
function partIcon(id:string){
    if(id==='Vocals')return glyph('mic')
    if(id==='FX')return glyph('sliders')
    if(id==='Instrumental')return glyph('band')
    if(id==='Song')return glyph('note')
    if(id==='Piano')return genIcon('Keys')
    if(id==='Flute')return genIcon('Woodwinds')
    return genIcon(creationParts.some(part=>part===id)?id as Parameters<typeof genIcon>[0]:'Others')
}
type Options={
    scoreLock:HTMLInputElement
    separation:(choice?:SeparationOptions['choice'])=>Promise<SeparationOptions>
    producer?:()=>boolean
    freeSong?:(text:string)=>boolean
    music:()=>string
    chooseMusic:(id:'mureka'|'lyria')=>void
    ready:()=>void
    clearDraft?:()=>void
    details:(kind:StudioAction)=>void
    effects:(prompt:string)=>void
    history:()=>void
}
export function createCreationBar(host:HTMLElement,signal:AbortSignal,api:Options){
    const get=<T extends HTMLElement=HTMLElement>(selector:string)=>host.querySelector<T>(selector)!
    const action=get<HTMLButtonElement>('.fa-mode'),instrument=get<HTMLButtonElement>('.fa-part')
    const menu=get('.fa-picker'),input=get<HTMLInputElement>('.fa-prompt'),cost=get('.fa-cost')
    const review=get<HTMLInputElement>('.fa-lock input'),music=get('.fa-models')
    let mode:CreationMode='auto',parts:string[]=[],split:SeparationOptions|undefined
    let phase=''
    let revision=0,occupied=false,audio=false,ranged=false,locked=false,refreshSplit=false
    const mureka=()=>api.music()==='mureka'
    const smart=()=>api.music()==='flowtu'
    const lyriaHum=()=>lyriaHumIntent(mode,api.music(),input.value)
    function preview(hum=lyriaHum()):StudioAction|undefined{
        if(hum)return 'hum'
        if(mode!=='auto')return
        if(!ranged&&api.music()!=='suno'&&(api.freeSong??freeSongPrompt)(input.value))return 'song-gen'
        const action=barIntent(input.value,audio)
        return smart()||mureka()&&action==='backing'?action:undefined
    }
    const messages=(id:CreationMode)=>mureka()?murekaLabels[id]??modes[id]:modes[id]
    const partAction=(id:CreationMode)=>!mureka()&&api.music()!=='suno'&&
        (id==='stem'||id==='add-part'||id==='isolate'||id==='remove'||id==='swap')?lyriaAction(id,occupied):undefined
    const name=(id:CreationMode)=>id==='stem'&&api.music()==='suno'?'新增声部':
        !mureka()&&id==='replace'?'Replace · 局部重绘':partAction(id)?.[0]??messages(id)[0]
    function hint(button:HTMLButtonElement,tip:ReturnType<typeof partAction>,fallback=''){
        if(tip){
            button.title=''
            button.dataset.studioTipTitle=tip[0]
            button.dataset.studioTip=tip[1]
        }else{
            delete button.dataset.studioTipTitle
            delete button.dataset.studioTip
            button.title=fallback
        }
    }
    function refresh(){
        const [base,icon,placeholder]=messages(mode),tip=partAction(mode)
        const label=mode==='stem'?name(mode):mode==='replace'&&!mureka()?'局部重绘':base
        const vocal=parts[0]==='Vocals'&&tip&&(mode==='add-part'||mode==='stem')
        const prompt=vocal?'描述唱法，或粘贴歌词…':mode==='auto'&&occupied?'描述选区改法，或为这一段配器…':placeholder
        if(input.dataset.prompt!==prompt){input.dataset.prompt=prompt;input.placeholder=prompt}
        input.readOnly=locked||mode==='separate'
        const part=parts.length>1?parts.length+' 个声部':partName(parts[0]||'乐器')
        if(action.dataset.mode!==mode||action.dataset.music!==api.music()||action.dataset.label!==label){
            action.dataset.label=label
            action.dataset.mode=mode
            action.dataset.music=api.music()
            action.innerHTML=glyph(icon)+'<span>'+label+'</span>'+glyph('up')
            action.ariaLabel='创作功能 · '+name(mode)
            hint(action,tip,action.ariaLabel)
        }
        const title=parts.length?parts.map(partName).join('、'):'选择乐器'
        if(instrument.dataset.partTitle!==title){
            instrument.dataset.partTitle=title
            instrument.title=title;instrument.ariaLabel='乐器 · '+title
            instrument.innerHTML=(parts.length?partIcon(parts[0]):glyph('wave'))+'<span></span>'+glyph('up')
            instrument.querySelector('span')!.textContent=part
        }
        instrument.dataset.active=String(!!parts.length)
        review.checked=api.scoreLock.checked
        review.parentElement!.hidden=mode!=='replace'||mureka()
        const hum=lyriaHum(),task=preview(hum)??mode
        instrument.hidden=isAudioMode(mode)&&specialTask(mode)||mureka()&&mode!=='separate'&&!murekaParts(mode).length
        music.hidden=mode==='midi'||mode==='separate'||api.music()==='suno'&&needsReference(mode)
        const hasSource=audio||occupied&&isAudioMode(task)&&!specialTask(task)
        const advance=mode==='lyrics'||(hum?lyriaHumForm(audio,input.value):mureka()&&murekaForm(mode)||(smart()||mureka()&&task==='backing')&&smartForm(task,hasSource))
        const send=get<HTMLButtonElement>('.fa-send')
        if(!locked&&(send.dataset.advance!==String(advance)||send.dataset.studioTip!==tip?.[1])){
            send.dataset.advance=String(advance)
            send.querySelector('span')!.textContent=advance?'下一步':'创建'
            send.ariaLabel=advance?'下一步':'创建'
            hint(send,tip,advance?'音乐工作台':'创建 · 回车')
        }
        const notice=phase||(
            hum?(audio?lyriaHumCost:lyriaHumTip):
            tip?'':
            task==='song-gen'&&!ranged&&api.music()!=='suno'?originalSongNotice(mode==='auto'?namedMusic(input.value)??api.music():api.music()):
            api.producer?.()&&mode==='auto'&&input.value.trim()?'GPT · 按需发送选区与工程试听片段，生成与复听可能计费':
            (smart()||mureka()&&task==='backing'?smartNotice(task,hasSource,input.value):undefined)??(
                mode==='inspire'&&!occupied?'请先选择音频。':
                mode==='stem'&&mureka()&&!occupied?'Mureka · 仅发送文字与音乐参数 · 可能产生费用':
                creationNotice(mode,api.music()==='suno',review.checked,split,parts.length,mureka())))
        cost.hidden=!notice
        if(cost.dataset.notice!==notice){cost.dataset.notice=notice;cost.querySelector('span')!.textContent=notice}
        host.dataset.creation=mode
    }
    function close(){
        menu.hidden=true
        action.setAttribute('aria-expanded','false');instrument.setAttribute('aria-expanded','false')
    }
    function choose(id:CreationMode,selected:string[]=[],splitBrief='',choice?:SeparationOptions['choice']){
        close()
        if(id==='auto'||id==='midi')api.clearDraft?.()
        mode=id
        parts=isAudioMode(mode)&&specialTask(mode)?[]:mureka()&&mode!=='separate'?selected.filter(part=>murekaParts(id).includes(part)):[...selected]
        split=undefined;refreshSplit=false
        refresh()
        const request=++revision
        if(mode==='separate')void api.separation(choice).catch(()=>({provider:'',parts:[] as string[],configured:false})).then(options=>{
            if(request!==revision||signal.aborted)return
            split=options
            const requested=splitBrief?requestedSplitParts(splitBrief,options.provider):parts
            // A partial match could pay for only a subset of the requested instruments.
            parts=requested.every(id=>options.parts.includes(id))?requested:[]
            refresh()
            if(!menu.hidden&&menu.dataset.list==='parts')draw('parts')
        })
    }
    function button(label:string,icon:string,choose:()=>void,checked?:boolean){
        const b=document.createElement('button')
        b.type='button'
        b.innerHTML=icon+'<span></span>'
        b.querySelector('span')!.textContent=label
        if(checked===undefined)b.setAttribute('role','menuitem')
        else{
            b.setAttribute('role',mode==='separate'&&menu.dataset.list==='parts'?'menuitemcheckbox':'menuitemradio')
            b.setAttribute('aria-checked',String(checked))
        }
        b.onclick=choose;menu.append(b)
        return b
    }
    function draw(list:'modes'|'parts'){
        menu.replaceChildren()
        menu.dataset.list=list
        menu.ariaLabel=list==='modes'?'创作功能':mode==='separate'?'分轨声部，可多选':'乐器'
        if(list==='modes'){
            const slots:readonly [CreationMode,string][]=[['auto','自动'],['midi','MIDI'],...musicSlots]
            for(const [slot,title] of slots){
                const provider=api.music()
                const route=isAudioMode(slot)?musicMenuRoute(slot,provider):{action:slot,switchTo:undefined,alias:undefined}
                const id=route?.action??slot,family=partActions(id,provider)
                const checked=!!route&&!route.switchTo&&!route.alias&&(mode===id||family.some(([item])=>item===mode))
                const display=slot==='add-part'?(mureka()?'添加声部 · 独立轨':occupied?title:'生成单声部'):
                    slot==='extend'&&mureka()?'续写 · 仅尾部':title
                const b=button(display,glyph(modes[slot][1]),()=>{
                    if(!route||locked||signal.aborted||api.music()!==provider)return
                    const to=route.switchTo
                    if(to){
                        close()
                        confirmMusicSwitch(host,title,to,()=>{
                            if(signal.aborted||locked||api.music()!==provider)return
                            api.chooseMusic(to)
                            if(api.music()===to){choose(id);input.focus()}
                        })
                        return
                    }
                    const next=slot==='add-part'&&!occupied?'stem':id
                    const keep=mode===next||next!=='auto'&&mode!=='separate'&&next!=='separate'&&
                        (['Instrumental','Song'].includes(parts[0])===(next==='song-gen'))
                    choose(next,keep?parts:[])
                    if(next==='separate'||slot==='add-part')open('parts')
                    else input.focus()
                },checked)
                b.dataset.slot=slot
                if(!route){b.disabled=true;continue}
                if(route.switchTo||route.alias){
                    b.dataset.reason=route.switchTo?'切换 '+modelLabel(route.switchTo):'使用 '+route.alias
                    b.title=b.ariaLabel=title+' · '+b.dataset.reason
                    continue
                }
                b.dataset.kind=id
                if(isAudioMode(id))hint(b,partAction(id),id==='song-gen'&&!ranged?'从播放头开始创作完整歌曲，或框选时间范围。':
                    id==='hum'&&!smart()?lyriaHumTip:specialTask(id)?smartTasks[id][1]:mureka()?messages(id)[2]:actions[id][1])
            }
            button('音效 · SkyAudio',glyph('sample'),()=>{close();api.effects(input.value)}).dataset.kind='sound-effects'
            button('生成设置',glyph('sliders'),()=>{close();api.details(preview()??(isAudioMode(mode)?mode:workbenchEntry(mureka()?'song-gen':'stem',occupied)))}).className='fa-secondary'
            button('生成记录',glyph('history'),()=>{close();api.history()}).className='fa-secondary'
        }else{
            const multi=mode==='separate'
            const sub=partActions(mode,api.music())
            if(sub.length&&(occupied||!['stem','add-part'].includes(mode))){
                for(const [id,label] of sub){
                    const entry=button(label,glyph(modes[id][1]),()=>{
                        const selected=parts.filter(id=>id!=='Song'&&id!=='Instrumental')
                        choose(id,id==='separate'?selected:selected.slice(0,1))
                        open('parts')
                    },id===mode)
                    entry.dataset.subaction=id
                    entry.setAttribute('role','menuitemradio')
                    entry.title=actions[id as keyof typeof actions][1]
                }
            }
            const choices=multi?split?.parts??[]:mureka()?murekaParts(mode):
                ['stem','add-part','isolate','remove','swap','replace','extend'].includes(mode)
                    ?creationParts.filter(id=>id!=='Song'&&id!=='Instrumental'):creationParts
            if(multi&&split?.providers){
                const row=document.createElement('div')
                row.className='fa-stem-source'
                row.setAttribute('role','group')
                row.ariaLabel='分轨服务'
                for(const choice of ['auto','Lyria','Mureka'] as const){
                    const pick=document.createElement('button')
                    pick.type='button'
                    pick.dataset.provider=choice
                    pick.textContent=choice==='auto'?'自动':choice
                    pick.disabled=choice!=='auto'&&!split.providers[choice]
                    pick.setAttribute('aria-checked',String(choice===split.choice))
                    pick.setAttribute('role','menuitemradio')
                    pick.onclick=()=>{choose('separate',parts,'',choice);open('parts')}
                    row.append(pick)
                }
                const note=document.createElement('small')
                note.textContent=split.blocked??split.reason??''
                menu.append(row);menu.append(note)
            }
            if(!choices.length){
                const note=document.createElement('small')
                note.textContent=split?'当前音源没有可用的分轨声部':'正在检查分轨服务…'
                menu.append(note)
            }
            for(const id of choices){
                const b=button(partName(id),partIcon(id),()=>{
                    if(multi){
                        if(parts.includes(id))parts=parts.filter(part=>part!==id)
                        else parts.push(id)
                        b.setAttribute('aria-checked',String(parts.includes(id)));refresh()
                    }else{
                        choose(mureka()&&mode==='stem'?mode:modeForPart(mode,id),[id]);input.focus()
                    }
                },parts.includes(id))
                b.dataset.instrument=id
                if(id==='Vocals'&&(mode==='auto'||mode==='stem'||mode==='add-part')){
                    const tip=partAction(modeForPart(mode,id))
                    if(tip)hint(b,tip)
                }
            }
            button('清除选择',glyph('x'),()=>{parts=[];refresh();close();input.focus()}).className='fa-secondary'
            if(multi)button('完成',genIcon('check'),()=>{close();instrument.focus()}).className='fa-secondary'
        }
    }
    function open(list:'modes'|'parts'){
        const hide=!menu.hidden&&menu.dataset.list===list
        api.ready()
        if(hide)return
        draw(list)
        menu.hidden=false;menu.scrollTop=0
        const trigger=list==='modes'?action:instrument
        trigger.setAttribute('aria-expanded','true')
    }
    input.addEventListener('input',()=>{
        if(!locked&&api.music()!=='suno'&&(mode==='auto'||mode==='hum'))refresh()
    },{signal})
    action.onclick=()=>open('modes')
    instrument.onclick=()=>open('parts')
    review.onchange=()=>{api.scoreLock.checked=review.checked;refresh()}
    api.scoreLock.addEventListener('change',refresh,{signal})
    choose('auto')
    return {
        choose,close,refresh,
        musicChanged(){
            close()
            // 'arrange' and 'replace' have different input contracts for each provider.
            if(mode==='separate')choose(mode,parts)
            else if(mode==='hum'&&api.music()==='lyria')refresh()
            else if(isAudioMode(mode)&&specialTask(mode)||murekaForm(mode)||mode==='edit'||mureka()&&!murekaModes.includes(mode)){
                mode='auto';parts=[];refresh()
            }else if(mureka()) {
                parts=parts.filter(id=>murekaParts(mode).includes(id))
                refresh()
            }else refresh()
        },
        refreshAfterSplitError(completed:ReadonlySet<string>){
            if(mode==='separate'&&!refreshSplit)
                choose('separate',parts.filter(id=>!completed.has(id)),'',split?.choice)
        },
        progress(next:string){
            if(!locked||phase===next)return
            phase=next
            refresh()
        },
        busy(value:boolean){
            phase=''
            if(value){
                const send=get('.fa-send')
                delete send.dataset.advance
                delete send.dataset.studioTip
                delete send.dataset.studioTipTitle
            }
            locked=value;action.disabled=instrument.disabled=review.disabled=value
            if(!locked&&refreshSplit)choose('separate')
            else refresh()
        },
        target(value:boolean,changed:boolean,hasAudio=value,hasRange=value){
            const updateList=(occupied!==value||ranged!==hasRange)&&!menu.hidden&&menu.dataset.list==='modes'
            occupied=value
            ranged=hasRange
            audio=hasRange&&hasAudio
            if(updateList)draw('modes')
            if(changed&&mode==='separate'){
                if(locked)refreshSplit=true
                else choose(mode)
            }else refresh()
        },
        get mode(){return mode},get parts(){return [...parts]},get split(){return split},get lyriaHum(){return lyriaHum()}
    }
}
