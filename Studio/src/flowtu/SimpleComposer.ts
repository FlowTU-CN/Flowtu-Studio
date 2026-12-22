import {PPQN} from '@opendaw/lib-dsp'
import {MetaData, NoteRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import type {StudioService} from '../service/StudioService'
import {parseCommand, type Tone} from './commands'
import {contextOrigin, readContext} from './context'
import {executeCommand} from './execute'
import {readLiteMusicContext, shapeLiteTransition} from './lite-music-context'
import {liteTracks} from './lite-track-edit'
import {openReplacement} from './RangeReplacement'
import {takeRegion} from './scoring-model'
import {createTakeAudition} from './take-audition'
import {setMidiTrackName} from './track-name'
import type {SimpleSelection} from './simple-types'
import './simple-composer.css'

const instruments: Record<Tone, string> = {
    keys: '电钢琴', bass: '贝斯', pad: '氛围铺底', lead: '合成主音', pluck: '拨弦', bell: '钟琴'
}
const origin = 'flowtu:simple-midi:v1'
const time = (seconds: number) => {
    const tenths = Math.round(seconds * 10)
    return Math.floor(tenths / 600) + ':' + String(Math.floor(tenths / 10) % 60).padStart(2, '0') +
        (tenths % 10 ? '.' + tenths % 10 : '')
}
function scope(p: Project, selection: SimpleSelection) {
    const map = p.tempoMap
    const selected = selection.end > selection.start
    const clip = !selected && selection.clipId ? takeRegion(p, selection.clipId) : undefined
    const position = Math.round(clip?.position ?? map.secondsToPPQN(Math.max(0, selection.start)))
    const complete = Math.round(clip?.complete ?? (selected ? map.secondsToPPQN(selection.end) : position + PPQN.Bar * 8))
    return {position, complete, start: map.ppqnToSeconds(position), end: map.ppqnToSeconds(complete),
        label: !selected && !clip ? '8 小节' : selection.clipId && takeRegion(p, selection.clipId)?.position === position && takeRegion(p, selection.clipId)?.complete === complete ? '所选片段' : '所选区间'}
}

/** Only takes created here are interchangeable. A copied clip is independent of its source. */
function versions(p: Project, span: ReturnType<typeof scope>) {
    return liteTracks(p).flatMap(row => row.clips.flatMap(({id, region}) => {
        if (!(region instanceof NoteRegionBoxAdapter) || region.position !== span.position || region.complete !== span.complete) return []
        const data = MetaData.read(region.box, origin)
        if (!data || typeof data !== 'object' || Array.isArray(data) || data.id !== id ||
            typeof data.tone !== 'string' || !Object.hasOwn(instruments, data.tone) ||
            typeof data.prompt !== 'string' || typeof data.version !== 'number') return []
        return [{id, region, trackId: row.id, tone: data.tone as Tone, version: data.version, prompt: data.prompt,
            context: data.context, enabled: row.track.enabled.getValue(), muted: region.mute}]
    })).sort((a, b) => b.version - a.version)
}

export function createSimpleComposer(service: StudioService, options: {
    select: (s: SimpleSelection) => void, tell: (s: string) => void
}) {
    const element = document.createElement('section')
    element.className = 'ft-simple-composer'
    element.ariaLabel = '添加 MIDI 配器'
    element.innerHTML = `
        <div class="sc-info"><span class="sc-range"></span><span class="sc-hint">新建配器 · 保留原轨</span>
            <button type="button" class="sc-switch" hidden>新增配器</button>
            <button type="button" class="sc-toggle" hidden aria-expanded="false"></button></div>
        <div class="sc-entry">
            <label class="sc-tone">
                <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="1.5" y="4" width="17" height="12" rx="2"/><path d="M5 4v6m5-6v6m5-6v6M7.5 10v6m5-6v6"/></svg>
                <select aria-label="配器乐器"></select>
                <select aria-label="替换预设" hidden></select>
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
            </label>
            <input type="text" maxlength="240" autocomplete="off" aria-label="描述音乐" placeholder="试试「温暖的钢琴和弦，少量混响」">
            <button type="button" class="sc-create">
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 8v4m3.5-8v12M10 2v16m3.5-13v10M17 8v4"/></svg>
                <span>生成 MIDI</span>
            </button>
        </div>
        <div class="sc-popup" hidden>
            <div class="sc-heading"><strong>配器版本</strong><span>同一乐器保留一个版本参与混音</span>
                <button type="button" aria-label="收起配器版本">×</button></div>
            <div class="sc-list"></div>
        </div>`
    const tone = element.querySelector('select')!, input = element.querySelector('input')!
    const get = (selector: string) => element.querySelector<HTMLButtonElement>(selector)!
    const create = get('.sc-create'), toggle = get('.sc-toggle'), swap = get('.sc-switch')
    const presets = element.querySelectorAll('select')[1]!
    const hint = element.querySelector<HTMLElement>('.sc-hint')!
    const submit = create.querySelector('span')!
    const newPlaceholder = input.placeholder
    let replacing = false, editPrompt = '', musicPrompt = ''
    function operation(edit: boolean) {
        if (replacing !== edit) {
            if (replacing) editPrompt = input.value
            else musicPrompt = input.value
            input.value = edit ? editPrompt : musicPrompt
        }
        replacing = edit
        create.classList.toggle('sc-replace',edit)
        submit.textContent = edit ? '局部替换' : '生成 MIDI'
        swap.textContent = edit ? '＋ 新增配器' : '切到局部替换'
        hint.textContent = edit ? '试听后再采用' : '新建配器 · 保留原轨'
        tone.hidden = edit
        presets.hidden = !edit
        input.placeholder = edit ? (presets.dataset.kind === 'audio' ? '试试「轻一点」「淡出」或「换成钢琴和弦」' : '描述想换成的乐句') : newPlaceholder
    }
    function setPresets(midi: boolean) {
        const kind = midi ? 'midi' : 'audio'
        if (presets.dataset.kind === kind) return
        presets.dataset.kind = kind
        presets.replaceChildren(new Option(midi ? '乐句预设' : '快速处理', ''))
        const options = midi ? ['稀疏的电钢琴和弦','温暖的贝斯','明亮的拨弦'] : ['轻一点','响一点','淡入','淡出','倒放','加回声']
        for (const preset of options) presets.add(new Option(preset, preset))
    }
    presets.onchange = () => {
        if (!presets.value) return
        input.value = presets.value
        presets.value = ''
        input.focus()
    }
    swap.onclick = () => {show(false); operation(!replacing); input.focus()}
    const range = element.querySelector<HTMLElement>('.sc-range')!
    const popup = element.querySelector<HTMLElement>('.sc-popup')!, list = element.querySelector<HTMLElement>('.sc-list')!
    tone.add(new Option('自动选择', ''))
    for (const [key, label] of Object.entries(instruments)) tone.add(new Option(label, key))
    const audition = createTakeAudition(service)
    let selection: SimpleSelection = {start: 0, end: 0}, project: Project | undefined
    let signature = '', spanKey = '', disposed = false, poll: number | undefined
    const show = (open: boolean) => {
        popup.hidden = !open
        toggle.setAttribute('aria-expanded', String(open))
        if (!open) {audition.stop(); updatePreview()}
    }
    function updatePreview() {
        const current = audition.current()
        for (const button of list.querySelectorAll<HTMLButtonElement>('[data-preview]')) {
            const active = current === button.dataset.preview
            button.setAttribute('aria-pressed', String(active))
            button.textContent = active ? audition.loading() ? '取消加载' : '■  停止' : '▶  试听'
        }
        if (!current && poll !== undefined) {clearInterval(poll); poll = undefined}
        if (current && poll === undefined) poll = window.setInterval(updatePreview, 150)
    }
    const fail = (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        options.tell(/This MIDI command does not support/.test(message) ? '暂不支持该乐器，请从列表选择一种配器。'
            : /Effect amount/.test(message) ? '混响或延迟的比例可设为 0% 到 100%。'
            : /chord/i.test(message) ? '试试输入「和弦进行：Dm Bb F C」。'
            : /recording/i.test(message) ? '请先结束录音。' : message)
    }
    function checkProject() {
        if (!project || !service.hasProfile || service.project !== project || disposed) throw new Error('请先打开项目。')
        if (service.engine.isRecording.getValue() || service.engine.isCountingIn.getValue()) throw new Error('请先结束录音。')
        return project
    }
    function adopt(id: string) {
        const p = checkProject(), span = scope(p, selection), takes = versions(p, span)
        const target = takes.find(t => t.id === id)
        if (!target?.enabled) throw new Error('该片段已移动或停用，请重新选择。')
        audition.stop()
        p.editing.modify(() => {
            for (const take of takes) if (take.tone === target.tone && take.enabled) take.region.box.mute.setValue(take.id !== id)
            if (target.context) MetaData.store(p.rootBox, target.context, contextOrigin)
            options.select({trackId: target.trackId, clipId: id, start: span.start, end: span.end})
        }, true)
        show(false)
        options.tell('已采用' + instruments[target.tone] + ' · 版本 ' + target.version)
        refresh(selection)
    }
    function draw(takes: ReturnType<typeof versions>) {
        toggle.hidden = !takes.length
        toggle.textContent = '配器版本 · ' + takes.length
        if (!takes.length) show(false)
        list.replaceChildren()
        for (const take of takes) {
            const row = document.createElement('div')
            row.innerHTML = '<button type="button" data-preview></button><strong></strong><span></span><button type="button" class="sc-use"></button>'
            const [listen, use] = row.querySelectorAll('button')
            const title = instruments[take.tone] + ' · ' + take.version
            row.querySelector('strong')!.textContent = title
            row.querySelector('span')!.textContent = take.prompt
            row.title = take.prompt
            listen.dataset.preview = take.id
            listen.ariaLabel = '试听 ' + title
            listen.onclick = () => {
                const owner = project
                void audition.play(take.id).catch(error => {if (!disposed && project === owner) fail(error)})
                updatePreview()
            }
            use.disabled = !take.enabled || !take.muted
            use.textContent = !take.enabled ? '已停用' : take.muted ? '采用' : '已采用'
            use.onclick = () => {try {adopt(take.id)} catch (error) {fail(error)}}
            list.append(row)
        }
        updatePreview()
    }
    function refresh(s: SimpleSelection) {
        if (disposed) return
        const changed = selection.clipId !== s.clipId
        selection = {...s}
        const next = service.hasProfile ? service.project : undefined
        if (project !== next) {show(false); project = next; signature = ''; spanKey = ''; input.value = ''; tone.value = ''; editPrompt = musicPrompt = ''; replacing = false}
        input.disabled = tone.disabled = create.disabled = !project
        const clip = project && selection.clipId ? takeRegion(project, selection.clipId) : undefined
        swap.hidden = !clip
        if (clip) setPresets(clip instanceof NoteRegionBoxAdapter)
        if (changed) {editPrompt = ''; if (replacing) input.value = ''}
        operation(!!clip && (changed || replacing))
        if (!project) {range.textContent = '请先打开项目'; toggle.hidden = true; return}
        const span = scope(project, selection)
        const nextKey = span.position + '/' + span.complete
        if (nextKey !== spanKey) {show(false); spanKey = nextKey}
        const label = span.label + '  ·  ' + time(span.start) + ' – ' + time(span.end)
        if (range.textContent !== label) range.textContent = label
        const takes = versions(project, span)
        const key = JSON.stringify(takes.map(t => [t.id, t.enabled, t.muted]))
        if (signature !== key) {signature = key; draw(takes)}
    }
    function generate() {
        const p = checkProject(), span = scope(p, selection)
        const duration = span.complete - span.position, bars = Math.ceil(duration / PPQN.Bar)
        if (!Number.isSafeInteger(duration) || duration < 1 || span.position < 0 || span.complete > 0x7fffffff)
            throw new Error('请在时间线上重新选择一段音乐。')
        if (bars > 32) throw new Error('一次可生成最多 32 小节，请框选更短的一段。')
        const prompt = input.value.trim() || (tone.value ? '温暖、舒缓' : '温暖的电钢琴和弦')
        const parsed = parseCommand('生成 ' + prompt, (tone.value || 'keys') as Tone, bars, readContext(p))
        if (parsed.action !== 'generate' || parsed.target !== undefined) throw new Error('这里会新增配器。试试「柔和的琶音」。')
        if (parsed.bpm !== undefined && Math.abs(parsed.bpm - p.tempoMap.getTempoAt(span.position)) > .01) throw new Error('请在顶部调整工程速度后再生成。')
        if (parsed.bars !== bars) throw new Error('生成长度跟随选区，请在时间线上调整范围。')
        if (tone.value && parsed.tone !== tone.value) throw new Error('描述和所选乐器不同。请将乐器改为「自动选择」，或修改描述。')
        const version = (versions(p, span)[0]?.version ?? 0) + 1
        const title = instruments[parsed.tone] + ' · ' + version
        const nearby = readLiteMusicContext(p, span.start, span.end)
        audition.stop()
        if (service.engine.isPlaying.getValue()) service.engine.stop()
        // New versions occupy the same time range, directly below the selected track.
        const anchor=liteTracks(p).find(row=>row.id===selection.trackId)?.unit.box
        // Keep the previous harmony active until the user adopts this take. No video cues are edited.
        p.editing.modify(() => {
            const previous = MetaData.read(p.rootBox, contextOrigin)
            const result = executeCommand(p, {...parsed, bpm: undefined}, 'new', version - 1, {position: span.position, duration})
            const region = result.regionId && takeRegion(p, result.regionId)
            if (!(region instanceof NoteRegionBoxAdapter)) throw new Error('未能生成 MIDI，请调整选区后重试。')
            shapeLiteTransition(p, result.regionId!, nearby)
            const context = MetaData.read(p.rootBox, contextOrigin)
            MetaData.store(region.box, {id: result.regionId!, version, tone: parsed.tone, prompt, context}, origin)
            if (previous === null) MetaData.clear(p.rootBox, contextOrigin)
            else MetaData.store(p.rootBox, previous, contextOrigin)
            region.box.label.setValue(title)
            const unit=region.trackBoxAdapter.unwrap().audioUnit
            setMidiTrackName(unit, title)
            if(anchor&&anchor!==unit)p.api.placeAudioUnit(unit,anchor.index.getValue()+1)
            region.box.mute.setValue(true)
            const length = p.timelineBox.durationInPulses
            if (length.getValue() < span.complete) length.setValue(span.complete)
        }, true)
        refresh(selection)
        show(true)
        list.scrollTop = 0
        options.tell(title + ' 已生成，试听后点「采用」加入混音。')
    }
    function replace() {
        try {
            checkProject()
            if (!selection.clipId) return
            show(false)
            openReplacement(service, selection.clipId, input.value.trim())
        } catch (error) {fail(error)}
    }
    toggle.onclick = () => show(popup.hidden)
    get('.sc-heading button').onclick = () => show(false)
    create.onclick = () => {try {if (replacing) replace(); else generate()} catch (error) {fail(error)}}
    element.onkeydown = event => {
        event.stopPropagation()
        if (event.isComposing || event.keyCode === 229) return
        if (event.key === 'Escape') {show(false); input.blur()}
        if (event.target === input && event.key === 'Enter' && !event.repeat) {
            event.preventDefault(); create.click()
        }
    }
    element.onpointerdown = event => event.stopPropagation()
    element.onwheel = event => event.stopPropagation()
    refresh(selection)
    function starter() {
        if (!project || replacing || liteTracks(project).length) return
        input.value = '温暖的电钢琴和弦，少量混响'
        tone.value = 'keys'
        create.click()
        if (!popup.hidden) list.querySelector<HTMLButtonElement>('[data-preview]')?.click()
    }
    return {element, refresh, starter, hide:()=>show(false), dispose() {
        disposed = true
        if (poll !== undefined) clearInterval(poll)
        audition.dispose()
        element.remove()
    }}
}
