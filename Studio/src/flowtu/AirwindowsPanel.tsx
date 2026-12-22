import {createElement} from '@opendaw/lib-jsx'
import {Browser, Html} from '@opendaw/lib-dom'
import {gainToDb} from '@opendaw/lib-dsp'
import {StringMapping, type Lifecycle} from '@opendaw/lib-std'
import {IconSymbol} from '@opendaw/studio-enums'
import type {DeviceHost, WerkstattDeviceBoxAdapter} from '@opendaw/studio-adapters'
import type {StudioService} from '@/service/StudioService'
import {AutomationControl} from '@/ui/components/AutomationControl'
import {HorizontalPeakMeter} from '@/ui/components/HorizontalPeakMeter'
import {Knob} from '@/ui/components/Knob'
import {ParameterLabel} from '@/ui/components/ParameterLabel'
import {DeviceEditor} from '@/ui/devices/DeviceEditor'
import {MenuItems} from '@/ui/devices/menu-items'
import {DevicePeakMeter} from '@/ui/devices/panel/DevicePeakMeter'
import {installModelReset} from '@/ui/hooks/control-reset'
import {RelativeUnitValueDragging} from '@/ui/wrapper/RelativeUnitValueDragging'
import {airNames, airwindowsControls, type AirId} from './Airwindows'
import {airParamName} from './AirwindowsLabels'
import {studioLanguage, watchStudioLanguage} from './studio-language'
import css from './airwindows-panel.css?inline'

const className = Html.adoptStyleSheet(css,'AirwindowsPanel')
const icons = {debess:IconSymbol.Waveform, totape6:IconSymbol.TapeReel, cliponly2:IconSymbol.Peak}
const languages = {en:0,'zh-CN':1,es:2,pt:3,ja:4,ko:5}
const reset = Browser.isMacOS() ? '⌘' : 'Ctrl'
const labels = {
    guide: ['User guide','使用说明','Guía de uso','Guia de uso','使い方','사용 안내'],
    debess: ['De-esser','齿音消除','De-esser','De-esser','ディエッサー','디에서'],
    totape6: ['Tape saturation','磁带饱和','Saturación de cinta','Saturação de fita','テープ飽和','테이프 포화'],
    cliponly2: ['Clipper','削波器','Recortador','Clipper','クリッパー','클리퍼'],
    peak: ['Output peak','输出峰值','Pico de salida','Pico de saída','出力ピーク','출력 피크'],
    resetPeak: ['Reset peak','重置峰值','Restablecer pico','Redefinir pico','ピークをリセット','피크 초기화'],
    difference: ['Hear only the removed signal','仅监听消除的信号','Oír solo la señal eliminada','Ouvir apenas o sinal removido','除去した音のみを試聴','제거된 소리만 듣기'],
    drag: [
        'Drag vertically · Shift for fine adjustment · Double-click to type · '+reset+' + click to reset',
        '上下拖动调节 · Shift 精调 · 双击输入 · '+reset+' + 点击重置',
        'Arrastra en vertical · Shift para ajuste fino · Doble clic para escribir · '+reset+' + clic para restablecer',
        'Arraste na vertical · Shift para ajuste fino · Clique duplo para digitar · '+reset+' + clique para redefinir',
        '上下ドラッグで調整 · Shift で微調整 · ダブルクリックで入力 · '+reset+' + クリックでリセット',
        '위아래 드래그 · Shift 미세 조정 · 더블 클릭하여 입력 · '+reset+' + 클릭하여 초기화'
    ]
} satisfies Record<string,[string,string,string,string,string,string]>
type Label = keyof typeof labels
const text = (key:Label) => labels[key][languages[studioLanguage()]]

// Leave both the DSP and its automation on 0..1. The same print mapping is
// used by the readout and the native double-click numeric editor.
const db: StringMapping<number> = {
    x(value) {
        const n = Math.round((value - .5) * 240) / 10
        return {value:(n > 0 ? '+' : '') + n.toFixed(1), unit:'dB'}
    },
    y(input) {
        const n = Number(input.trim().replace(/\s*dB$/i,'').replace(',','.'))
        return Number.isFinite(n) ? {type:'explicit', value:n / 24 + .5} : {type:'unknown', value:input}
    }
}
const percent = StringMapping.percent({fractionDigits:1})

type Props = {
    lifecycle:Lifecycle
    service:StudioService
    adapter:WerkstattDeviceBoxAdapter
    deviceHost:DeviceHost
    id:AirId
}

function controls({lifecycle,service,adapter,deviceHost,id}:Props) {
    const {editing,midiLearning,liveStreamReceiver} = service.project
    const tracks = deviceHost.audioUnitBoxAdapter().tracks
    const fields = airwindowsControls(adapter.box)
    const translate: Array<()=>void> = []
    const caption = (key:Label) => {
        const node = document.createElement('span')
        translate.push(()=>{node.textContent = text(key)})
        return node
    }
    function control({key,value,label}:typeof fields[number]) {
        const parameter = adapter.parameters.parameterAt(value.address)
        const binding = {lifecycle,editing,midiLearning,tracks,parameter}
        const name = document.createElement('span')
        translate.push(()=>{name.textContent = airParamName(key,label)})
        if (key === 'sense') {
            const toggle: HTMLButtonElement = (
                <button type="button" data-air-param={key} className="aw-sense"
                        onclick={()=>editing.modify(()=>parameter.setValue(parameter.getValue() > .49999 ? 0 : 1))}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                        <path d="M3 16v-4a9 9 0 0 1 18 0v4M3 13h4v7H5q-2 0-2-2zm18 0h-4v7h2q2 0 2-2z"/>
                    </svg>
                    {name}
                </button>
            )
            translate.push(()=>{toggle.title = text('difference')})
            lifecycle.ownAll(installModelReset(toggle,parameter,editing), parameter.catchupAndSubscribe(p=>{
                toggle.setAttribute('aria-pressed', String(p.getControlledValue() > .49999))
            }))
            return <AutomationControl {...binding}>{toggle}</AutomationControl>
        }
        const gain = key === 'input' || key === 'output'
        const mapping = gain ? db : percent
        if (parameter.stringMapping !== mapping) parameter.updateMappings(parameter.valueMapping,mapping)
        const dial: HTMLElement = (
            <div className="aw-dial" data-air-param={key} role="slider" tabIndex={0}
                 aria-valuemin={gain ? -12 : 0} aria-valuemax={gain ? 12 : 100}>
                {name}
                <Knob lifecycle={lifecycle} value={parameter} anchor={gain ? .5 : 0}/>
                <ParameterLabel lifecycle={lifecycle} parameter={parameter}/>
            </div>
        )
        translate.push(()=>{
            dial.ariaLabel = airParamName(key,label)
            dial.title = text('drag')
        })
        lifecycle.own(parameter.catchupAndSubscribe(p=>{
            const {value,unit} = p.getControlledPrintValue()
            dial.setAttribute('aria-valuenow',String(Number(value)))
            dial.setAttribute('aria-valuetext',value+' '+unit)
        }))
        dial.onkeydown = event=>{
            if (event.metaKey || event.ctrlKey || event.altKey) return
            const delta = event.shiftKey ? (gain ? .1/24 : .001) : (gain ? 1/24 : .01)
            let next = parameter.getUnitValue()
            switch (event.key) {
                case 'ArrowUp': case 'ArrowRight': next += delta; break
                case 'ArrowDown': case 'ArrowLeft': next -= delta; break
                case 'Home': next = 0; break
                case 'End': next = 1; break
                default: return
            }
            event.preventDefault()
            event.stopPropagation()
            editing.modify(()=>parameter.setUnitValue(Math.max(0,Math.min(1,next))))
        }
        return (
            <AutomationControl {...binding}>
                <RelativeUnitValueDragging lifecycle={lifecycle} editing={editing} parameter={parameter} supressValueFlyout>
                    {dial}
                </RelativeUnitValueDragging>
            </AutomationControl>
        )
    }
    // ClipOnly2 has no native knobs. Use the top row for its actual stereo
    // output peaks. A held sample peak is not gain reduction or true peak.
    function peakDisplay() {
        const peaks = new Float32Array([-48,-48])
        const readout: HTMLButtonElement = <button type="button">−∞ dBFS</button>
        let high = -Infinity
        readout.onclick = ()=>{
            high = -Infinity
            readout.textContent = '−∞ dBFS'
            readout.classList.remove('aw-hot')
        }
        translate.push(()=>{readout.ariaLabel = readout.title = text('resetPeak')})
        lifecycle.own(liveStreamReceiver.subscribeFloats(adapter.address,values=>{
            for (let i=0;i<2;i++){
                const level = gainToDb(values[i] ?? values[0])
                peaks[i] = Number.isFinite(level) ? Math.max(-48,Math.min(9,level)) : -48
                if (Number.isFinite(level) && level > -96 && level > high) {
                    high = level
                    readout.textContent = (high > 0 ? '+' : '') + high.toFixed(1) + ' dBFS'
                    readout.classList.toggle('aw-hot', high >= 0)
                }
            }
        }))
        return <div className="aw-peak">
            <div>{caption('peak')}{readout}</div>
            <HorizontalPeakMeter lifecycle={lifecycle} peaksInDb={peaks} width="100%"/>
            <div className="aw-scale">{[-48,-36,-24,-12,0,9].map(n=>
                <span style={{left:((n + 48) / 57 * 100)+'%'}}>{n > 0 ? '+'+n : String(n)}</span>)}</div>
        </div>
    }
    const trim = new Set(['input','output','mix'])
    const special = fields.filter(field=>!trim.has(field.key) && field.key !== 'sense')
    const bottom = [...fields.filter(field=>trim.has(field.key)), ...fields.filter(field=>field.key === 'sense')]
    const panel: HTMLElement = (
        <div className={className} data-air-id={id} data-no-i18n="">
            <div className="aw-caption">{caption(id)}<span>Airwindows</span></div>
            <div className="aw-row">{id === 'cliponly2' ? peakDisplay() : special.map(control)}</div>
            <div className="aw-row">{bottom.map(control)}</div>
        </div>
    )
    const localize = ()=>translate.forEach(refresh=>refresh())
    localize()
    lifecycle.own({terminate:watchStudioLanguage(localize)})
    return panel
}

export const AirwindowsPanel = (props:Props) => {
    const {lifecycle,service,adapter,deviceHost,id} = props
    return <DeviceEditor lifecycle={lifecycle} service={service} adapter={adapter}
                         icon={icons[id]}
                         populateMenu={parent=>MenuItems.forEffectDevice(parent,service,deviceHost,adapter,{
                             label:airNames[id]+' · '+text('guide')+' ↗',
                             url:'https://www.airwindows.com/'+id+'/'
                         })}
                         populateControls={()=>controls(props)}
                         populateMeter={()=><DevicePeakMeter lifecycle={lifecycle}
                                                             receiver={service.project.liveStreamReceiver}
                                                             address={adapter.address}/>}/>
}
