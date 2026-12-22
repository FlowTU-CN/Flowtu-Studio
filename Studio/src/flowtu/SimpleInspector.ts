import {displayNames} from './NightFerryLabels'
import {AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import {setClipGain} from './ClipGain'
import {crossfades} from './crossfades'
import {applyLiteToolbarEdit,editLiteRange} from './lite-clip-edit'
import {getAudioRange} from './timeline-selection'
import {liteTracks} from './lite-track-edit'
import type {SimpleSelection} from './simple-types'
import {timelinePosition} from './timeline-seek'
import './simple-inspector.css'

const paths = {
    wave: 'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
    split: 'M9 8l11 12M9 16 20 4M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm0 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    duplicate: 'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM16 5q0-2-2-2H5q-2 0-2 2v9q0 2 2 2',
    mute: 'M3 9v6h4l5 4V5L7 9ZM16 10l5 5m0-5-5 5',
    delete: 'M4 6h16M9 6V3h6v3M6 6l1 14h10l1-14m-8 4v6m4-6v6',
    reset: 'M4 4v5h5M4 9a8 8 0 1 1 0 6'
}
type Action = 'split' | 'duplicate' | 'mute' | 'delete'
type Property = 'gain' | 'pitch' | 'in' | 'out'
const icon = (name: keyof typeof paths) => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[name]+'"/></svg>'

function locate(project: Project, selection: SimpleSelection) {
    const rows = liteTracks(project)
    const row = (selection.clipId && rows.find(r => r.clips.some(c => c.id === selection.clipId)))
        || rows.find(r => r.id === selection.trackId)
    return {row, clip: row?.clips.find(c => c.id === selection.clipId)}
}

// Keep the existing warp mode intact. Plain audio has no independent pitch control.
function pitchMode(region: AudioRegionBoxAdapter) {
    return region.isMirrowed ? null : region.asPlayModeSignalsmith.unwrapOrNull() ?? region.asPlayModeTimeStretch.unwrapOrNull()
}

export function createSimpleInspector(service: StudioService, options: {
    select: (s: SimpleSelection) => void
    tell: (s: string) => void
}) {
    const element = document.createElement('aside')
    element.className = 'ft-simple-inspector'
    element.ariaLabel = '片段属性'
    element.innerHTML = `
        <div class="fsi-title">${icon('wave')}<strong></strong></div>
        <div class="fsi-meta"></div>
        <p class="fsi-note"></p>
        <div class="fsi-actions"></div>
        <div class="fsi-controls"></div>`
    const title = element.querySelector('strong')!
    const meta = element.querySelector<HTMLElement>('.fsi-meta')!
    const actions = element.querySelector<HTMLElement>('.fsi-actions')!
    const controls = element.querySelector<HTMLElement>('.fsi-controls')!
    const note = element.querySelector('p')!
    let selection: SimpleSelection = {start: 0, end: 0}
    let pending: Project | undefined
    function finish() {
        pending?.editing.mark()
        pending = undefined
    }

    function run(action: Action) {
        finish()
        if (!service.hasProfile) return
        const p = service.project
        const {row, clip} = locate(p, selection)
        if (!row || !clip) return options.tell('请先选中一个片段')
        if (p.audioUnitFreeze.isFrozen(row.unit)) return options.tell('请先解除轨道冻结')
        const {region} = clip
        const pulse = Math.round(timelinePosition(p))
        if (action === 'split' && !(pulse > region.position && pulse < region.complete)) {
            options.tell('请把播放头移到片段内部，再点分割')
            return
        }
        try {
            const range=getAudioRange(p)
            if(range&&(action==='delete'||action==='mute')){
                editLiteRange(p,range,action,clip.id)
                return
            }
            if (action === 'mute') {
                p.editing.modify(() => region.box.mute.setValue(!region.mute), true)
                refresh(selection)
                return
            }
            const clipId = applyLiteToolbarEdit(p, clip.id, action, pulse)
            const next = clipId ? locate(p, {clipId, start: 0, end: 0}) : undefined
            options.select({
                trackId: next?.row?.id ?? row.id, clipId,
                start: next?.clip?.start ?? clip.start, end: next?.clip?.end ?? clip.start
            })
            options.tell(action === 'split' ? '已在播放头处分割' : action === 'duplicate' ? '已复制到后方空位' : '片段已删除，可撤销')
        } catch {
            options.tell('无法编辑这个片段，请重新选中后再试')
        }
    }

    function button(action: Action, label: string, hint: string) {
        const b = document.createElement('button')
        b.type = 'button'
        b.dataset.action = action
        b.title = hint
        b.innerHTML = icon(action)+'<span>'+label+'</span>'
        b.onclick = () => run(action)
        actions.append(b)
        return b
    }
    button('split', '分割', '从播放头位置分割')
    button('duplicate', '复制', '在后方空位创建副本')
    const mute = button('mute', '静音', '切换片段静音')
    button('delete', '删除', '从时间轴删除片段')

    function change(key: Property, value: number) {
        if (!service.hasProfile || !Number.isFinite(value)) return
        const p = service.project
        const {row, clip} = locate(p, selection)
        const r = clip?.region
        if (!row || !clip || !(r instanceof AudioRegionBoxAdapter) || p.audioUnitFreeze.isFrozen(row.unit)) return
        try {
            pending = p
            if (key === 'gain') setClipGain(p, r, value, false)
            else if (key === 'pitch') {
                const mode = pitchMode(r)
                if (mode) p.editing.modify(() => {mode.cents = Math.round(value * 100)}, false)
            } else {
                // Convert from the correct edge through the tempo map. Never shorten the opposite fade.
                const incoming = key === 'in'
                if (crossfades(p).some(pair => (incoming ? pair.b : pair.a) === r)) return
                const boundary = p.tempoMap.secondsToPPQN(incoming ? clip.start + value : Math.max(clip.start, clip.end - value))
                const duration = incoming ? boundary - r.position : r.complete - boundary
                const max = r.duration - (incoming ? r.fading.out : r.fading.in)
                const field = incoming ? r.fading.inField : r.fading.outField
                p.editing.modify(() => field.setValue(Math.max(0, Math.min(max, Math.round(duration)))), false)
            }
        } catch {
            finish()
            options.tell('无法调整这个片段，请重新选中后再试')
        }
        refresh(selection)
    }

    function slider(key: Property, label: string, min: number, step: number, unit: string) {
        const block = document.createElement('div')
        block.className = 'fsi-slider'
        block.innerHTML = `<div><span>${label}</span><output></output><button type="button" title="重置${label}" aria-label="重置${label}">${icon('reset')}</button></div>
            <input type="range" min="${min}" step="${step}" aria-label="${label}" data-property="${key}">`
        const input = block.querySelector('input')!
        const reset = block.querySelector('button')!
        const output = block.querySelector('output')!
        input.oninput = () => change(key, input.valueAsNumber)
        input.onchange = input.onblur = input.onpointercancel = finish
        input.onkeydown = e => {
            if (e.key.startsWith('Arrow') || ['Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) e.stopPropagation()
        }
        reset.onclick = () => { change(key, 0); finish() }
        controls.append(block)
        function show(value: number, max: number, locked = false) {
            block.hidden = false
            input.max = String(Math.max(max, value))
            input.value = String(value)
            input.disabled = locked || max <= min
            reset.disabled = input.disabled || value === 0
            const pct = (input.valueAsNumber - min) / (Number(input.max) - min || 1)
            input.style.setProperty('--fsi-pct', pct * 100 + '%')
            output.value = locked ? '交叉淡化' : (value > 0 && min < 0 ? '+' : '') + value.toFixed(step === .01 ? 2 : step === 1 ? 0 : 1) + ' ' + unit
            input.setAttribute('aria-valuetext', output.value)
        }
        return {show, hide: () => {block.hidden = true}}
    }
    const gain = slider('gain', '片段增益', -60, .1, 'dB')
    const pitch = slider('pitch', '变调', -12, 1, '半音')
    const fadeIn = slider('in', '淡入', 0, .01, '秒')
    const fadeOut = slider('out', '淡出', 0, .01, '秒')

    function refresh(next: SimpleSelection) {
        const p = service.hasProfile ? service.project : undefined
        if (selection.clipId !== next.clipId || pending && p !== pending) finish()
        selection = next
        const {row, clip} = p && (next.trackId || next.clipId) ? locate(p, next) : {row: undefined, clip: undefined}
        const r = clip?.region
        const audio = r instanceof AudioRegionBoxAdapter
        const frozen = !!row && !!p?.audioUnitFreeze.isFrozen(row.unit)
        const clipName=r?.box.label.getValue()||r?.label
        title.toggleAttribute('data-user-name',!!(clipName||row?.label))
        title.textContent = title.title = displayNames(p)(clipName?clip?.id:row?.id,clipName||row?.label||'片段属性')
        meta.hidden = !clip
        meta.textContent = clip ? (audio ? '音频' : 'MIDI') + '  ·  ' + (clip.end - clip.start).toFixed(2) + ' 秒' : ''
        const partial = clip && next.end > next.start && (next.start > clip.start + .001 || next.end < clip.end - .001)
        note.textContent = frozen ? '当前轨道已冻结。' : !clip ? '点选时间轴上的片段，在这里编辑。'
            : partial ? '这里的操作作用于整个片段。仅修改选区请用「局部替换」。' : ''
        note.hidden = !note.textContent
        actions.hidden = !clip || frozen
        controls.hidden = !audio || frozen
        if (!p || !clip || !r || frozen) return
        mute.setAttribute('aria-pressed', String(r.mute))
        mute.querySelector('span')!.textContent = r.mute ? '取消静音' : '静音'
        if (!audio) return
        gain.show(r.gain.getValue(), 12)
        const mode = pitchMode(r)
        if (mode) pitch.show(mode.cents / 100, 12)
        else pitch.hide()
        const pairs = crossfades(p)
        const inEnd = p.tempoMap.ppqnToSeconds(r.position + r.fading.in)
        const outStart = p.tempoMap.ppqnToSeconds(r.complete - r.fading.out)
        fadeIn.show(inEnd - clip.start, outStart - clip.start, pairs.some(pair => pair.b === r))
        fadeOut.show(clip.end - outStart, clip.end - inEnd, pairs.some(pair => pair.a === r))
    }
    refresh(selection)
    return {element, refresh, hide:finish, dispose() {finish(); element.remove()}}
}
