import {displayNames} from './NightFerryLabels'
import {caption} from './workbench-copy'
import {Terminator, UUID} from '@opendaw/lib-std'
import {meterBars,watchStudioMeter} from './StudioMeters'
import {installUnity} from './StudioUnity'
import {AudioUnitBoxAdapter, Devices, type AudioEffectDeviceAdapter} from '@opendaw/studio-adapters'
import {EffectFactories, type Project} from '@opendaw/studio-core'
import type {StudioService} from '@/service/StudioService'
import {liteTracks} from './lite-track-edit'
import {clearAudioRange,setTimelineSelection} from './timeline-selection'
import {timelinePosition} from './timeline-seek'
import {createToolbarMenu} from './ToolbarMenu'
import {mountRoutingDevice} from './routing-device'
import {airNames, insertAirwindows, type AirId} from './Airwindows'
import type {SimpleSelection} from './simple-types'
import {balanceChannels, choices, masterLimiter, mixSettings, setMasterLimit, setMixSetting, type MixSetting} from './mix-presets'
import {audioInserts as graph, clearInserts, compareInsert, comparisonSlot, moveInsert, supportsComparison, toggleInserts} from './effect-chain'
import './mix-master.css'
import {chooseTrackSound} from './TrackSoundMenu'
import './effect-chain.css'

type Options = {tell:(message:string)=>void, close:()=>void, export:()=>void, select?:(selection:SimpleSelection)=>void}
type Channel = {unit:AudioUnitBoxAdapter, name:string, lanes:string[], position:number}
const idOf = (adapter:AudioUnitBoxAdapter|AudioEffectDeviceAdapter) => UUID.toString(adapter.uuid)
const channelName = (unit:AudioUnitBoxAdapter) => unit.isOutput ? caption('Master') : unit.label
const db = (value:number) => !Number.isFinite(value) || value <= -96 ? '−∞' : (value > 0 ? '+' : '') + value.toFixed(1)
const mapping = AudioUnitBoxAdapter.VolumeMapper
const fieldLabels = {preset:'Auto Mix',role:'Instrument',presence:'Presence',pan:'Pan',room:'Reverb'}
const keys = Object.keys(fieldLabels) as MixSetting[]
const svg = (path:string) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+path+'"/></svg>'
const glyphs:Record<string,string> = {
    Drums:'M3 11c0-4 18-4 18 0s-18 4-18 0v6c0 4 18 4 18 0v-6M6 14l3 5 3-5 3 5 3-5M3 3l7 8m10-8-6 8',
    Keys:'M2 5h20v14H2zM6 5v7m6-7v7m6-7v7M9 13v6m6-6v6',
    Vocals:'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5 11a7 7 0 1 0 14 0m-7 7v4m-3 0h6',
    Dialogue:'M3 5h18v12H9l-5 4v-4H3zM7 11h.5m4 0h.5m4 0h.5',
    Guitar:'M20 2l2 2-3 3-1-1-6 7c4 7-5 12-9 6-3-4 0-8 3-8 0-3 3-4 5-2l6-5-1-1zM7 16l1 1',
    Master:'M4 2h16v20H4z M6.8 14a5.2 5.2 0 1 0 10.4 0 5.2 5.2 0 0 0-10.4 0 M10 6h4 M11 14a1 1 0 1 0 2 0 1 1 0 0 0-2 0',
    Other:'M3 10v4m4-8v12m5-16v20m5-15v10m4-7v4'
}
glyphs.Bass = glyphs.Guitar
function el<K extends keyof HTMLElementTagNameMap>(tag:K, name:string, text?:string) {
    const node = document.createElement(tag)
    node.className = 'mm-' + name
    if (text) node.textContent = text
    return node
}
function button(name:string, label:string, onClick:()=>void, caption?:string) {
    const control = el('button',name,caption)
    control.type = 'button'
    control.ariaLabel = control.title = label
    control.onclick = onClick
    return control
}
function describe(p:Project): Channel[] {
    // A MIDI track may have multiple lanes backed by the same audio unit and fader.
    const groups = new Map<AudioUnitBoxAdapter,Channel>(),display=displayNames(p)
    liteTracks(p).forEach(({id,unit,label},position) => {
        const group = groups.get(unit)
        if (group) {group.lanes.push(id); group.name = display(group.lanes[0],channelName(unit))}
        else groups.set(unit,{unit, name:display(id,label), lanes:[id],position})
    })
    for (const unit of p.rootBoxAdapter.audioUnits.adapters()) {
        if (!groups.has(unit) && (unit.isBus || unit.isOutput)) groups.set(unit,{unit,name:channelName(unit),lanes:[],position:groups.size})
    }
    return [...groups.values()]
}

export function createMixMaster(service:StudioService, options:Options) {
    const element = el('section','panel')
    element.ariaLabel = 'Mix and Master'
    element.hidden = true
    const header = el('div','header'), title = el('strong','title','MIX AND MASTER')
    const back = button('back','返回混音台',closeFX)
    back.insertAdjacentHTML('afterbegin',svg('M14 6l-6 6 6 6'))
    const share = button('export','Export mix',options.export,'Export')
    share.insertAdjacentHTML('afterbegin',svg('M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6'))
    const close = button('close','Close Mix and Master',options.close)
    close.innerHTML = svg('M5 5l14 14M5 19 19 5')
    const tools = el('div','fx-tools'), target = el('select','fx-target'), add = el('select','add')
    const status = el('span','fx-count')
    const bypass = button('bypass','旁通整条效果链',()=>editChain(toggleInserts))
    bypass.innerHTML = svg('M12 3v8m-5-6a9 9 0 1 0 10 0')+'<span>旁通</span>'
    const clear = button('clear','清空本轨效果器，可撤销',()=>editChain(clearInserts))
    clear.innerHTML = svg('M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7')+'<span>清空</span>'
    target.ariaLabel = '效果器目标轨道'
    target.onchange = ()=>{
        const channel = channels.find(c=>idOf(c.unit)===target.value)
        if (!channel || !project) return
        if(selection.end<=selection.start)selectChannel(project,channel)
        openFX(channel.unit)
    }
    const page = (dir:number)=>rack.scrollBy({left:dir*rack.clientWidth*.8})
    const left = button('page','向左浏览效果器',()=>page(-1)), right = button('page','向右浏览效果器',()=>page(1))
    left.innerHTML = svg('M15 6l-6 6 6 6')
    right.innerHTML = svg('M9 6l6 6-6 6')
    const sound=button('bypass','为当前 MIDI 轨选择乐器音色',()=>{
        if(fxUnit)chooseTrackSound(service,fxUnit)
    },'乐器音色')
    tools.append(target,sound,add,status,left,right,bypass,clear)
    header.append(back,title,tools,share,close)
    const mixer = el('div','mixer'), names = el('div','strip'), tracks = el('div','tracks'), output = el('div','output')
    const collapse = button('collapse','Show or hide Auto Mix settings',()=>{
        const collapsed = element.classList.toggle('mm-compact')
        collapse.setAttribute('aria-expanded',String(!collapsed))
    },'Auto Mix')
    collapse.setAttribute('aria-expanded','true')
    collapse.insertAdjacentHTML('beforeend',svg('M6 9l6 6 6-6'))
    names.classList.add('mm-labels')
    names.append(el('div','identity'),collapse)
    for (const key of keys.slice(1)) names.append(el('span','setting',fieldLabels[key]))
    names.append(el('span','effect-label','Effects'),el('span','pan-label','Pan'),el('span','volume-label','Volume'))
    mixer.append(names,tracks,output)
    const rack = el('div','rack'), chain = el('div','chain')
    rack.tabIndex = 0
    rack.role = 'region'
    rack.ariaLabel = '音频效果器，从左至右依次处理'
    rack.append(chain)
    const scrollState = ()=>{
        const limit = rack.scrollWidth - rack.clientWidth
        left.hidden = right.hidden = limit < 2
        left.disabled = rack.scrollLeft < 1
        right.disabled = rack.scrollLeft >= limit-1
    }
    const size = new ResizeObserver(scrollState)
    size.observe(rack)
    size.observe(chain)
    rack.onscroll = scrollState
    rack.addEventListener('wheel',e=>{
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented || e.deltaX || !e.deltaY ||
            rack.scrollWidth <= rack.clientWidth || rack.scrollHeight > rack.clientHeight ||
            (e.target instanceof Element && e.target.closest('input,select,textarea,[contenteditable],canvas,[data-ft-knob]'))) return
        e.preventDefault()
        rack.scrollLeft += e.deltaY*(e.deltaMode===1 ? 18 : e.deltaMode===2 ? rack.clientWidth : 1)
    },{passive:false})
    rack.onkeydown = e=>{
        if (e.target!==rack || !['ArrowLeft','ArrowRight'].includes(e.key)) return
        e.stopPropagation(); e.preventDefault()
        page(e.key==='ArrowLeft' ? -1 : 1)
    }
    back.hidden = tools.hidden = rack.hidden = true
    element.append(header,mixer,rack)
    element.addEventListener('keydown',e => {
        if (e.key === 'Escape' && !(e.target instanceof HTMLSelectElement)) {
            e.stopPropagation()
            if (rack.hidden) options.close()
            else closeFX()
        } else if ((e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) && !e.metaKey && !e.ctrlKey) e.stopPropagation()
    })
    let disposed = false, project:Project|undefined, selection:SimpleSelection = {start:0,end:0}
    let channels:Channel[] = [], strips:ReturnType<typeof createStrip>[] = []
    let fxUnit:AudioUnitBoxAdapter|undefined, reveal = ''
    const mounted = new Map<AudioEffectDeviceAdapter,ReturnType<typeof createCard>>()
    const lifetime = new Terminator()
    const source = () => service.hasProfile ? service.project : undefined
    const attempt = (fn:()=>void) => {
        try {fn()} catch (error) { options.tell(error instanceof Error ? error.message : String(error)) }
    }
    const edit = (unit:AudioUnitBoxAdapter, fn:()=>void, mark=true) => {
        if (!project || project !== source() || !unit.box.isAttached() || disposed) return
        attempt(()=>project!.editing.modify(fn,mark))
    }
    function finish() {
        if (project && source() === project) project.editing.mark()
    }
    function presetMenu(label:string, description:string) {
        const menu = createToolbarMenu(label)
        menu.element.classList.add('mm-menu')
        menu.panel.classList.add('mm-options')
        menu.panel.append(el('p','info',description))
        lifetime.own({terminate:()=>menu.dispose()})
        return menu
    }
    function masterButtons(p:Project, unit:AudioUnitBoxAdapter) {
        const master = presetMenu('Mastering','本地母带限制器 · 选择压限阈值')
        const auto = presetMenu('Auto Mix','自动调整可听音轨的音量和声像。播放后按峰值计算，其余轨道按乐器类型设置。')
        for (const [name,value] of [['Gentle',-1],['Balanced',-3],['Punch',-5],['Bypass',undefined]] as const) {
            const caption = name + (value === undefined ? '' : '  ·  '+value+' dB')
            master.panel.append(button('option',caption,()=>edit(unit,()=>setMasterLimit(p,unit,value)),caption))
        }
        master.panel.append(button('option','Edit master effects',()=>showFX(),'Edit effects…'))
        for (const style of ['Balanced','Vocal focus','Wide'] as const) {
            auto.panel.append(button('option',style,()=>{
                const inputs = strips.filter(s => s.unit.isInstrument)
                const anySolo = inputs.some(s => s.unit.box.solo.getValue())
                const active = inputs.filter(s => !s.unit.box.mute.getValue() && (!anySolo || s.unit.box.solo.getValue()) && s.unit.box.volume.getValue() > -96)
                if (!active.length) return options.tell('请先加入一条可听音轨。')
                edit(unit,()=>balanceChannels(active,style))
                active.forEach(s=>s.reset())
                options.tell('已按 '+style+' 调整 '+active.length+' 条音轨，可撤销。')
            },style))
        }
        return {master,auto}
    }
    function selectChannel(p:Project, channel:Channel) {
        if (source() !== p || !channel.lanes.length || channel.lanes.includes(selection.trackId ?? '')) return
        const row = liteTracks(p).find(row=>row.unit === channel.unit)
        if (!row) return
        const now = p.tempoMap.ppqnToSeconds(timelinePosition(p))
        p.regionSelection.deselectAll()
        p.timelineFocus.focusTrack(row.track)
        if(selection.end>selection.start){
            const {start,end}=selection
            setTimelineSelection(p,{start:p.tempoMap.secondsToPPQN(start),end:p.tempoMap.secondsToPPQN(end)},row.track)
            options.select?.({trackId:row.id,start,end})
            return
        }
        clearAudioRange(p)
        options.select?.({trackId:row.id,start:now,end:now})
    }
    function createStrip(p:Project, channel:Channel) {
        const {unit,name,position} = channel, {volume,panning,mute,solo} = unit.box
        const strip = el('div','strip'), icon = el('span','icon')
        const identity = channel.lanes.length && options.select
            ? button('identity','Select '+name,()=>selectChannel(p,channel)) : el('div','identity')
        strip.style.setProperty('--mm-track',unit.isOutput?'var(--a)':'#adadad')
        strip.classList.toggle('mm-master',unit.isOutput)
        const text = el('strong','name',name)
        text.title = name
        identity.append(icon,text)
        strip.append(identity)
        const fields = new Map<MixSetting,HTMLSelectElement>()
        const menus = unit.isOutput ? masterButtons(p,unit) : undefined
        if (menus) {
            const actions = el('div','actions')
            actions.append(menus.master.element,menus.auto.element)
            strip.append(actions)
        } else for (const key of keys) {
            const select = el('select',key === 'preset' ? 'preset' : 'setting')
            select.ariaLabel = name+' · '+fieldLabels[key]
            for (const value of choices[key]) {
                const option = new Option(value,value)
                option.disabled = value === 'Custom'
                select.add(option)
            }
            select.onchange = () => edit(unit,()=>setMixSetting(p,unit,position,key,select.value))
            fields.set(key,select)
            strip.append(select)
        }
        const fx = button('fx',name+' · Effects',()=>{if(selection.end<=selection.start)selectChannel(p,channel);openFX(unit)},'Fx')
        const panArea = el('div','pan-area')
        const knob = el('label','knob'), pan = el('input','pan')
        pan.type = 'range'
        pan.min = '-1'
        pan.max = '1'
        pan.step = '.01'
        pan.ariaLabel = name+' · Pan'
        pan.oninput = () => edit(unit,()=>panning.setValue(pan.valueAsNumber),false)
        pan.onchange = finish
        pan.ondblclick = () => edit(unit,()=>panning.setValue(0))
        installUnity(pan,()=>{if(panning.getValue()!==0)edit(unit,()=>panning.setValue(0))})
        knob.append(pan)
        panArea.append('L',knob,'R')
        const values = el('div','values'), value = el('input','db')
        value.type = 'number'
        value.min = '-96'
        value.max = '6'
        value.step = '.1'
        value.ariaLabel = name+' · Volume in dB'
        value.onchange = () => {
            const number = value.valueAsNumber
            if (Number.isFinite(number)) edit(unit,()=>volume.setValue(Math.max(-96,Math.min(6,number))))
            value.value = String(Math.max(-96,volume.getValue()).toFixed(1))
        }
        value.onkeydown = e=>{
            if (e.key === 'Escape') {e.stopPropagation(); value.value = String(Math.max(-96,volume.getValue()).toFixed(1)); value.blur()}
            if (e.key === 'Enter') value.blur()
        }
        const peak = button('peak',name+' · Reset peak',reset,'−∞')
        values.append(value,peak)
        const levels = el('div','levels'), scale = el('div','scale'), slider = el('input','slider')
        for (const mark of [6,0,-6,-12,-24,-48,-96]) {
            const tick = el('span','tick',mark === -96 ? '−∞' : mark > 0 ? '+'+mark : String(mark))
            tick.style.bottom = mapping.x(mark)*100+'%'
            scale.append(tick)
        }
        slider.type = 'range'
        slider.ariaLabel = name+' · Volume'
        slider.min = '0'
        slider.max = '1'
        slider.step = '.001'
        slider.oninput = () => {
            const raw = mapping.y(slider.valueAsNumber)
            const next = Math.abs(raw) < .15 ? 0 : Math.max(-96,Math.round(raw*10)/10)
            edit(unit,()=>volume.setValue(next),false)
        }
        slider.onchange = finish
        slider.ondblclick = () => edit(unit,()=>volume.setValue(0))
        installUnity(slider,()=>{if(volume.getValue()!==0)edit(unit,()=>volume.setValue(0))})
        const meter = el('div','meter'), bars = [el('i','bar'),el('i','bar')]
        meter.append(...bars)
        levels.append(scale,slider,meter)
        const switches = el('div','switches')
        const m = button('mute',name+' · Mute',()=>edit(unit,()=>mute.setValue(!mute.getValue())),'M')
        const s = button('solo',name+' · Solo',()=>edit(unit,()=>solo.setValue(!solo.getValue())),'S')
        switches.append(m)
        if (!unit.isOutput) switches.append(s)
        strip.append(fx,panArea,values,levels,switches)
        let high = -Infinity, previous = volume.getValue()
        function reset() {
            high = -Infinity
            peak.textContent = '−∞'
            peak.classList.remove('mm-over')
        }
        peak.title = name+' · 峰值保持（dBFS），点击清除'
        const draw = meterBars(bars[0],bars[1],true)
        lifetime.own(watchStudioMeter(p,unit,(left,right,level)=>{
            draw(left,right)
            if (level > high) {
                high = level
                peak.textContent = db(high)
                peak.classList.toggle('mm-over',high > 0)
            }
        }))
        lifetime.own(service.subscribeSignal(reset,'reset-peaks'))
        const renderValues = () => {
            const current = unit.namedParameter.volume.getControlledValue(), balance = unit.namedParameter.panning.getControlledValue()
            if (volume.getValue() !== previous) {previous = volume.getValue();reset()}
            if (document.activeElement !== value) value.value = Math.max(-96,current).toFixed(1)
            slider.value = String(mapping.x(current))
            slider.ariaValueText = slider.title = db(current)+' dB'
            pan.value = String(balance)
            pan.ariaValueText = pan.title = balance === 0 ? 'Center' : (balance < 0 ? 'L ' : 'R ')+Math.round(Math.abs(balance)*100)
            knob.style.setProperty('--mm-rotation',balance*135+'deg')
            m.setAttribute('aria-pressed',String(unit.namedParameter.mute.getControlledValue()))
            s.setAttribute('aria-pressed',String(unit.namedParameter.solo.getControlledValue()))
        }
        for (const parameter of Object.values(unit.namedParameter)) lifetime.own(parameter.subscribe(renderValues))
        const update = () => {
            renderValues()
            const settings = mixSettings(unit)
            const role = unit.isOutput ? 'Master' : settings.role
            if (icon.dataset.role !== role) {
                icon.dataset.role = role
                icon.innerHTML = svg(glyphs[role] ?? glyphs.Other)
            }
            const frozen = unit.isInstrument && p.audioUnitFreeze.isFrozen(unit)
            for (const [key,select] of fields) {
                select.value = settings[key]
                select.disabled = frozen
            }
            const effects = graph(unit)
            fx.classList.toggle('mm-enabled',effects.some(d=>d.enabledField.getValue()))
            fx.title = name+' · '+(effects.map(d=>d.labelField.getValue()).join(' → ') || 'Add effect')
            menus?.master.trigger.classList.toggle('mm-active',!!masterLimiter(unit)?.enabled.getValue())
        }
        return {unit,strip,update,get peak(){return high},reset}
    }
    function editChain(fn:(unit:AudioUnitBoxAdapter)=>void) {
        const unit = fxUnit
        if (!unit || !project || (unit.isInstrument && project.audioUnitFreeze.isFrozen(unit))) return
        edit(unit,()=>fn(unit))
    }
    function closeFX() {
        for (const card of mounted.values()) card.dispose()
        mounted.clear()
        fxUnit = undefined
        reveal = ''
        chain.replaceChildren()
        back.hidden = tools.hidden = rack.hidden = true
        mixer.hidden = share.hidden = false
        element.classList.remove('mm-inserts')
        title.textContent = 'MIX AND MASTER'
        close.title = close.ariaLabel = 'Close Mix and Master'
    }
    function openFX(unit:AudioUnitBoxAdapter) {
        if (fxUnit !== unit) closeFX()
        fxUnit = unit
        mixer.hidden = share.hidden = true
        back.hidden = tools.hidden = rack.hidden = false
        element.classList.add('mm-inserts')
        title.textContent = '音频效果器'
        close.title = close.ariaLabel = '关闭效果器'
        refreshFX()
    }
    function createCard(unit:AudioUnitBoxAdapter,fx:AudioEffectDeviceAdapter) {
        const item = el('article','insert'), toolbar = el('div','insert-actions'), order = el('span','index')
        const apply = (action:()=>void)=>editChain(active=>{
            if (active===unit && graph(unit).includes(fx)) action()
        })
        const move = (direction:-1|1)=>apply(()=>{
            moveInsert(unit,fx,direction)
            reveal = idOf(fx)
        })
        const prev = button('move','向左移动',()=>move(-1))
        const next = button('move','向右移动',()=>move(1))
        prev.innerHTML = left.innerHTML
        next.innerHTML = right.innerHTML
        const remove = button('remove','移除',()=>apply(()=>Devices.deleteEffectDevices([fx])))
        remove.innerHTML = close.innerHTML
        const power = button('power','启用或旁通',()=>apply(()=>fx.enabledField.toggle()))
        power.innerHTML = svg('M12 3v8m-5-6a9 9 0 1 0 10 0')
        const compare = el('div','compare')
        if (supportsComparison(fx)) for (const slot of ['A','B'] as const) {
            const select = button('slot','切到参数 '+slot,()=>apply(()=>compareInsert(fx,slot)),slot)
            select.dataset.slot=slot
            compare.append(select)
        }
        toolbar.append(order,power,compare,prev,next,remove)
        let editor:ReturnType<typeof mountRoutingDevice>|undefined
        try {
            editor = mountRoutingDevice(document,service,fx)
            item.append(editor.frame)
        } catch {
            item.append(el('p','fx-unavailable',fx.labelField.getValue()+' · 无法打开编辑器'))
        }
        item.append(toolbar)
        let lastState = ''
        function update(index:number,total:number,frozen:boolean) {
            const name = fx.labelField.getValue(), on = fx.enabledField.getValue()
            const slot = compare.childElementCount ? comparisonSlot(fx) : null
            const state = [index,total,frozen,on,slot,name].join('|')
            if (state===lastState) return
            lastState = state
            item.ariaLabel = name
            order.textContent = String(index+1).padStart(2,'0')
            prev.disabled = frozen || index===0
            next.disabled = frozen || index===total-1
            power.disabled = remove.disabled = frozen
            power.setAttribute('aria-pressed',String(on))
            power.ariaLabel = power.title = name+(on ? ' · 旁通' : ' · 启用')
            prev.ariaLabel = prev.title = name+' · 向左移动'
            next.ariaLabel = next.title = name+' · 向右移动'
            remove.ariaLabel = remove.title = '移除 '+name
            if (slot) for (const b of compare.querySelectorAll('button')) {
                b.disabled = frozen
                b.setAttribute('aria-pressed',String(b.dataset.slot===slot))
            }
        }
        return {item, update, dispose(){editor?.dispose(); item.remove()}}
    }
    const hint = el('div','no-effects'), hintTitle = el('strong','none-title'), shortcuts = el('div','shortcuts')
    hint.append(hintTitle,shortcuts)
    for (const entry of [EffectFactories.Revamp,EffectFactories.Compressor,EffectFactories.Reverb,EffectFactories.Delay]) {
        const label = entry === EffectFactories.Revamp ? 'Parametric EQ' : entry.defaultName
        shortcuts.append(button('shortcut',label,()=>insert(entry),'+ '+label))
    }
    function refreshFX() {
        const unit = fxUnit
        if (!unit || !project || !unit.box.isAttached() || project !== source()) return closeFX()
        const frozen = unit.isInstrument && project.audioUnitFreeze.isFrozen(unit)
        const effects = graph(unit), active = effects.filter(fx=>fx.enabledField.getValue()).length
        if (target.value !== idOf(unit)) target.value = idOf(unit)
        target.title = target.selectedOptions[0]?.textContent || channelName(unit)
        sound.hidden=unit.input.adapter().unwrapOrNull()?.accepts!=='midi'
        sound.disabled=frozen
        add.disabled = frozen
        clear.disabled = bypass.disabled = frozen || !effects.length
        const summary = frozen ? '轨道已冻结' : active+' / '+effects.length+' 已启用'
        if (status.textContent!==summary) status.textContent = summary
        const off = effects.length>0 && active===0
        if (bypass.getAttribute('aria-pressed')!==String(off)) {
            bypass.setAttribute('aria-pressed',String(off))
            bypass.ariaLabel = bypass.title = off ? '恢复效果链' : '旁通整条效果链'
            bypass.querySelector('span')!.textContent = off ? '恢复' : '旁通'
        }
        // Keep native editors alive during automation, parameter edits and reorders.
        for (const [fx,card] of mounted) if (!effects.includes(fx)) {
            card.dispose()
            mounted.delete(fx)
        }
        if (!effects.length) {
            hintTitle.textContent = frozen ? '解冻后可添加效果器' : '添加第一个效果器'
            shortcuts.hidden = frozen
            if (!hint.isConnected) chain.append(hint)
            return
        }
        hint.remove()
        effects.forEach((fx,index)=>{
            let card = mounted.get(fx)
            if (!card) {
                card = createCard(unit,fx)
                mounted.set(fx,card)
            }
            const reference = chain.children.item(index)
            if (card.item !== reference) chain.insertBefore(card.item,reference)
            card.update(index,effects.length,frozen)
        })
        if (reveal) {
            const fx = effects.find(effect=>idOf(effect)===reveal)
            if (fx) mounted.get(fx)?.item.scrollIntoView({block:'nearest',inline:'nearest'})
            reveal = ''
        }
    }
    const factories = EffectFactories.AudioList.filter(factory=>!factory.external)
    add.ariaLabel = 'Add effect'
    add.add(new Option('＋ 添加',''))
    const airGroup = document.createElement('optgroup')
    airGroup.label = 'Airwindows'
    for (const id of Object.keys(airNames) as AirId[]) {
        airGroup.append(new Option(airNames[id],id))
        shortcuts.append(button('shortcut','Airwindows · '+airNames[id],()=>insertAir(id),'+ '+airNames[id]))
    }
    add.add(airGroup)
    function insertAir(id:AirId) {
        const p = project
        if (!p) return
        editChain(unit=>{
            const fx = insertAirwindows(p,unit,id)
            reveal = UUID.toString(fx.address.uuid)
        })
    }
    factories.forEach((factory,index)=>add.add(new Option(factory===EffectFactories.Revamp ? 'Parametric EQ' : factory.defaultName,String(index))))
    function insert(factory:typeof factories[number]) {
        const p = project
        if (!p) return
        editChain(unit=>{
            const fx = p.api.insertEffect(unit.box.audioEffects,factory)
            reveal = UUID.toString(fx.address.uuid)
        })
    }
    add.onchange = ()=>{
        if (Object.hasOwn(airNames,add.value)) insertAir(add.value as AirId)
        else if (add.value !== '') insert(factories[Number(add.value)])
        add.value = ''
    }
    function reset() {
        closeFX()
        lifetime.terminate()
        tracks.replaceChildren()
        output.replaceChildren()
        strips = []
        channels = []
        project = undefined
    }
    function refresh(next:SimpleSelection) {
        const changed = next.trackId !== selection.trackId
        selection = next
        if (disposed || element.hidden) return
        const p = source()
        if (p !== project) reset()
        if (!p) return
        project = p
        const nextChannels = describe(p)
        if (nextChannels.length !== channels.length || nextChannels.some((c,i)=>c.unit !== channels[i].unit || c.name !== channels[i].name)) {
            const scroll = tracks.scrollLeft
            lifetime.terminate()
            tracks.replaceChildren()
            output.replaceChildren()
            strips = nextChannels.map(c=>createStrip(p,c))
            strips.forEach(s=>(s.unit.isOutput ? output : tracks).append(s.strip))
            tracks.scrollLeft = scroll
            target.replaceChildren(...nextChannels.map(c=>new Option(c.name,idOf(c.unit))))
            if (fxUnit && !nextChannels.some(c=>c.unit === fxUnit)) closeFX()
        }
        channels = nextChannels
        strips.forEach((s,i)=>{
            const selected = channels[i].lanes.includes(selection.trackId ?? '')
            s.strip.classList.toggle('mm-selected',selected)
            if (selected && changed && !fxUnit) {
                const field = tracks.getBoundingClientRect(), bounds = s.strip.getBoundingClientRect()
                if (bounds.left < field.left) tracks.scrollLeft -= field.left - bounds.left
                else if (bounds.right > field.right) tracks.scrollLeft += bounds.right - field.right
            }
            s.update()
        })
        if (fxUnit) {
            const follow = changed && next.trackId ? channels.find(c=>c.lanes.includes(next.trackId!)) : undefined
            if (follow && follow.unit !== fxUnit) openFX(follow.unit)
            else refreshFX()
        }
    }
    function showFX(trackId?:string) {
        if (disposed) return
        element.hidden = false
        refresh(selection)
        const target = channels.find(c=>trackId ? c.lanes.includes(trackId) : c.unit.isOutput)
        if (target) openFX(target.unit)
        else options.tell('请重新选择待编辑的轨道。')
    }
    const observer = new MutationObserver(()=>{if (element.hidden) reset();else refresh(selection)})
    observer.observe(element,{attributes:true,attributeFilter:['hidden']})
    return {element,refresh,showFX,closeFX,dispose(){disposed = true;observer.disconnect();size.disconnect();reset();element.remove()}}
}
