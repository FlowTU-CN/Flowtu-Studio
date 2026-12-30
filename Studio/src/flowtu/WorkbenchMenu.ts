import {TempoRange} from '../tempo-range.js'
import {MetaData} from '@opendaw/studio-adapters'
import type {StudioService} from '../service/StudioService'
import {setMeterPoint} from '../ui/timeline/tracks/primary/conductor-points'
import {timelinePosition} from './timeline-seek'
import {hasTempoLane,keyName,songKeyId,tempoAt,updateBpm,pickupInfo} from './StudioConductor'
import {addMenu,wbButton} from './WorkbenchShell'
import {recordBars,recordPunch,setRecordPreferences} from './record-preferences'
const choices:Record<string,string[][]>={
    mode:[['studio','Studio'],['models','模型与账号'],['tools','分析工具'],['guide','操作指南'],[],['audit','功能标记']],
    project:[['new','New project'],['open','Open project'],['import-project','Import project…'],['save','Save'],['save-copy','Save as…'],['export-project','Export project…'],[],['example','Try demo · Night Ferry'],['guide','Shortcuts']],
    share:[['collaborate','实时协作…'],[],['wav','Export mix · WAV'],['stems','Export stems · WAV'],['export-project','Export project copy'],['community-template','发布工程模版到社区']],
    more:[['save','Save project'],['open','Open project'],['new','New project'],['example','Try demo · Night Ferry'],[],['import','Import audio / MIDI'],['video','Import video'],['inspector','Clip Editor'],['agent','FlowTU 助手'],['composer','MIDI 配器'],['song-settings','Tempo & key'],['metro-settings','Metronome'],['master-fx','Master FX'],[],['models','模型与账号'],['analyze-chords','分析和弦'],['calibrate-tempo','校准速度'],['split-instruments','按乐器拆分'],['match-instruments','自动匹配音色'],['keyboard-settings','Keyboard & appearance…'],['guide','Shortcuts'],['settings','Settings'],['audit','功能标记']]
}
const keys='C C♯ D E♭ E F F♯ G A♭ A B♭ B'.split(' ')
export function createWorkbenchMenu(root:HTMLElement,service:StudioService,tell:(s:string)=>void,signal:AbortSignal,updatePartTools:()=>void){
    const menu=root.querySelector<HTMLElement>('.wb-menu')!
    const metroButton=root.querySelector<HTMLElement>('[data-do="metro"]')!
    const metroEnabled=service.engine.preferences.createMutableObservableValue('metronome','enabled')
    const watchMetro=metroEnabled.catchupAndSubscribe(()=>metroButton.setAttribute('aria-pressed',String(metroEnabled.getValue())))
    signal.addEventListener('abort',()=>{watchMetro.terminate();metroEnabled.terminate()},{once:true})
    const key=()=>keyName(MetaData.read(service.project.rootBox,songKeyId))||'C'
    let current:HTMLElement|undefined
    const close=()=>{current?.setAttribute('aria-expanded','false');menu.hidden=true;menu.removeAttribute('data-id');current=undefined}
    const get=<T extends HTMLElement=HTMLElement>(s:string)=>menu.querySelector<T>(s)!
    const songLabel=root.querySelector<HTMLElement>('.wb-center [data-do="song-settings"] span')!
    let lastBpm=NaN,lastMeter='',lastKey='',firstDownbeat=0
    let reading={speed:'',meter:''}
    const songPosition=()=>Math.max(firstDownbeat,timelinePosition(service.project))
    function paint(tick:number){
        tick=Math.max(tick,firstDownbeat)
        const p=service.project,bpm=tempoAt(p,tick)
        const meter=p.timelineBoxAdapter.signatureTrack.signatureAt(tick).join('/')
        if(bpm!==lastBpm||meter!==lastMeter){
            lastBpm=bpm;lastMeter=meter
            reading={speed:bpm+' BPM',meter}
            const summary=bpm+' bpm　'+meter+'　'+lastKey
            if(songLabel.textContent!==summary)songLabel.textContent=summary
            if(!menu.hidden&&menu.dataset.id==='song-settings'){
                const input=get<HTMLInputElement>('input'),select=get<HTMLSelectElement>('select')
                if(document.activeElement!==input)input.value=String(bpm)
                if(document.activeElement!==select){
                    if(![...select.options].some(o=>o.value===meter))select.add(new Option(meter))
                    select.value=meter
                }
            }
        }
        return reading
    }
    const refresh=()=>{
        lastKey=key();lastBpm=NaN;firstDownbeat=pickupInfo(service.project).first
        paint(timelinePosition(service.project))
    }
    function open(id:string,anchor:HTMLElement){
        if(!menu.hidden&&menu.dataset.id===id){close();return}
        const p=service.project,metro=service.engine.preferences.settings.metronome
        menu.hidden=false;menu.dataset.id=id
        if(id==='add'){
            menu.innerHTML=addMenu
            updatePartTools()
        }else if(id==='song-settings'){
            const track=p.timelineBoxAdapter.signatureTrack
            const meters=new Set(['2/4','3/4','4/4','5/4','7/4','6/8','7/8','9/8','12/8',track.signatureAt(songPosition()).join('/')])
            const tones=new Set([...keys,...keys.map(k=>k+'m'),key()])
            menu.innerHTML=`<h4>${hasTempoLane(p)?'跟随速度轨 · 在播放头改速':'SONG SETTINGS'}</h4><label>Tempo<input type="number" min="30" max="${TempoRange.max}" step="0.01" aria-label="BPM"></label>
              <label>Meter<select aria-label="拍号">${[...meters].map(s=>'<option>'+s+'</option>').join('')}</select></label>
              <label>Key<select aria-label="调性">${[...tones].map(k=>'<option>'+k+'</option>').join('')}</select></label>`
            const bpm=get<HTMLInputElement>('input'),[meter,tonic]=menu.querySelectorAll('select')
            bpm.value=String(tempoAt(p,songPosition()))
            bpm.onchange=()=>{
                if(!bpm.checkValidity()||!Number.isFinite(bpm.valueAsNumber)){
                    bpm.value=String(tempoAt(p,songPosition()));tell('速度范围为 30 到 300 BPM，最多两位小数。');return
                }
                updateBpm(p,songPosition(),bpm.valueAsNumber)
            }
            bpm.onkeydown=e=>{if(e.key==='Enter'){bpm.blur();close()}}
            meter.value=track.signatureAt(songPosition()).join('/')
            meter.onchange=()=>{
                const [top,bottom]=meter.value.split('/').map(Number)
                if(track.enabled||hasTempoLane(p))setMeterPoint(p,songPosition(),top,bottom)
                else p.editing.modify(()=>track.changeSignature(top,bottom),true)
            }
            tonic.value=key();tonic.onchange=()=>p.editing.modify(()=>MetaData.store(p.rootBox,tonic.value,songKeyId),true)
        }else if(id==='metro-settings'){
            const punchHint='有选区时从入点录到出点。关闭后从播放头开始录音。'
            menu.innerHTML=`<h4>METRONOME</h4>
              <label>Enabled<input type="checkbox"></label>
              <label>Gain<input type="range" min="-48" max="0"></label>
              <label>One tone<input type="checkbox"></label>
              <hr><h4>RECORDING</h4>
              <label>录音预备<select data-record-bars style="width:auto;min-width:102px">
                <option value="0">关闭</option><option value="1">1 小节</option><option value="2">2 小节</option>
              </select></label>
              <label title="${punchHint}">选区录音（In / Out）<input type="checkbox" data-record-punch aria-description="${punchHint}"></label>`
            const [on,gain,mono]=menu.querySelectorAll('input')
            const bars=get<HTMLSelectElement>('[data-record-bars]'),punch=get<HTMLInputElement>('[data-record-punch]')
            bars.value=String(recordBars())
            punch.checked=recordPunch()
            bars.onchange=()=>setRecordPreferences({bars:Number(bars.value)})
            punch.onchange=()=>setRecordPreferences({punch:punch.checked})
            on.checked=metro.enabled;gain.value=String(metro.gain);mono.checked=metro.monophonic
            on.onchange=()=>{metro.enabled=on.checked;refresh()}
            gain.oninput=()=>{metro.gain=gain.valueAsNumber}
            mono.onchange=()=>{metro.monophonic=mono.checked}
        }else menu.innerHTML=choices[id].map(([a,l])=>a?wbButton(a,l,undefined,l):'<hr>').join('')
        if(id==='mode'||id==='more'){
            const locale=document.createElement('label')
            locale.className='wb-locale-settings'
            locale.innerHTML='Language <select data-workbench-language></select>'
            menu.insertBefore(locale,menu.querySelector('hr')??menu.firstChild)
            const toggle=get('[data-do=audit]')
            const on=root.hasAttribute('data-studio-audit')
            toggle.setAttribute('aria-pressed',String(on))
            toggle.title=on?'关闭功能标记':'显示功能标记'
        }
        current?.setAttribute('aria-expanded','false')
        current=anchor
        anchor.setAttribute('aria-expanded','true')
        menu.scrollTop=0
        position()
        requestAnimationFrame(position)
    }
    function position(){
        if(!current||menu.hidden)return
        if(!current.isConnected||!current.getClientRects().length){close();return}
        const r=current.getBoundingClientRect(),box=menu.getBoundingClientRect()
        menu.style.left=Math.max(5,Math.min(r.left,innerWidth-box.width-6))+'px'
        const above=r.bottom+box.height+6>innerHeight&&r.top>box.height+10
        menu.style.top=Math.max(5,Math.min(above?r.top-box.height-5:r.bottom+5,innerHeight-box.height-6))+'px'
    }
    menu.addEventListener('keydown',e=>{
        if(e.key==='Escape'){
            e.preventDefault();e.stopPropagation()
            const anchor=current
            close();anchor?.focus({preventScroll:true});return
        }
        if(!(e.target instanceof HTMLButtonElement)||!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return
        const buttons=Array.from(menu.querySelectorAll<HTMLButtonElement>('button:enabled:not([hidden])'))
        if(!buttons.length)return
        e.preventDefault();e.stopPropagation()
        const at=buttons.indexOf(e.target),count=buttons.length
        buttons[e.key==='Home'?0:e.key==='End'?count-1:(at+(e.key==='ArrowDown'?1:-1)+count)%count].focus()
    },{signal})
    root.addEventListener('keydown',e=>{
        if(!current||e.target!==current||menu.hidden||!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return
        e.preventDefault();e.stopPropagation()
        const buttons=menu.querySelectorAll<HTMLButtonElement>('button:enabled:not([hidden])')
        buttons[e.key==='ArrowDown'||e.key==='Home'?0:buttons.length-1]?.focus()
    },{signal})
    const resize=new ResizeObserver(()=>position())
    resize.observe(menu)
    signal.addEventListener('abort',()=>resize.disconnect(),{once:true})
    document.addEventListener('pointerdown',e=>{
        if(!(e.target instanceof Element)||menu.contains(e.target)||e.target.closest('[data-do]')?.getAttribute('data-do')===menu.dataset.id||e.target.closest('.ft-st-add'))return
        close()
    },{signal,capture:true})
    window.addEventListener('resize',position,{signal})
    return {open,close,key,refresh,paint,menu}
}
