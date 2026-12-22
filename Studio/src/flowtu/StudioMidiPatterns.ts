import {PPQN} from '@opendaw/lib-dsp'
import {MetaData, NoteRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import {generateNotes, harmonyFor, parseCommand, parseHarmony, type Command} from './commands'
import {referencePerformance} from './reference-performance'
import {takeRegion} from './scoring-model'
import {readContext} from './context'

const ascii = (s: string) => s.replaceAll('♯', '#').replaceAll('♭', 'b')
const normalBars = (s: string) => s.replace(/([一二两三四五六七八九十]+)\s*个?小节/g, (_, n: string) => {
    const digit = (d: string) => '零一二三四五六七八九'.indexOf(d.replace('两', '二'))
    const [tens, ones] = n.split('十')
    const count = ones == null ? digit(tens) : (tens ? digit(tens) : 1) * 10 + (ones ? digit(ones) : 0)
    return count + '小节'
})

export function parseStudioPattern(project: Project, description: string, start=0, ranged=false) {
    // The original parser also accepts project edits. Here only a new instrument is allowed.
    const normalized = normalBars(ascii(description.trim())).replace(/(\d)[-–]bars?\b/gi, '$1 bars').replace(/低音区/g, 'low register')
    const prompt = ranged ? normalized.replace(/\d+\s*个?\s*(?:小节|bars?\b)/gi,' ').trim() || 'MIDI' : normalized
    if (!normalized || normalized.length > 490) throw Error('请用 1 至 490 个字描述 MIDI。')
    // The legacy pattern parser needs a pattern role. Keep the original
    // instrument description for the GM patch selected in StudioMidi.
    const patternPrompt=prompt.replace(/小提琴|violin|萨克斯|sax(?:ophone)?/gi,'旋律')
        .replace(/人声|vocal/gi,'合唱')
    const key = ascii(String(MetaData.read(project.rootBox, 'flowtu:workbench:key') ?? ''))
    const timed = !!prompt.match(/\d\s*个?\s*(?:小节|bars?\b)/i)
    const stored = readContext(project)
    const keyCommand = /^[a-g][#b]?m?$/i.test(key)
        ? parseCommand('生成 ' + (key.endsWith('m') ? key : key + ' major')) : undefined
    const context = keyCommand ? {...keyCommand, harmony: harmonyFor(keyCommand)} : stored
    let command: Command
    try {
        command = parseCommand('生成 ' + patternPrompt, /合成器|synth/i.test(prompt) ? 'lead' : 'keys', 4, context)
    } catch (error) {
        if (/bars/.test(String(error))) throw Error('一次可生成 1 至 32 小节的 MIDI。')
        throw Error('描述中的和弦或数值无法识别，请检查调性、小节数和和弦进行。')
    }
    if (command.bpm !== undefined && Math.abs(command.bpm - project.tempoMap.getTempoAt(start)) > .01)
        throw Error('MIDI 跟随工程速度。请先在顶部调整 BPM。')
    if (/极简|疏朗|空灵|minimal|laid.back|ambient|慢速|slow/i.test(prompt)) command.sparse = true
    if (/爵士|舒缓|梦幻|lo.?fi|jazz|mellow|gentle/i.test(prompt)) command.warm = true
    if (/(?:上行|下行|ascending|descending|rise|fall)/i.test(prompt) && !/和弦|chord|琶音|arpeggio/i.test(prompt))
        command.pattern = 'melody'
    return {command, timed}
}

// Follow the chord sounding at each bar's entrance. Reduce extensions to playable voicings.
function barChords(project: Project, starts: number[], command: Command) {
    if (!command.usesContext) return
    const raw = MetaData.read(project.rootBox, 'flowtu:timeline:Chords:v1')
    if (!Array.isArray(raw)) return
    const changes = raw.flatMap(row => {
        if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.name !== 'string' || typeof row.at !== 'number') return []
        const match = ascii(row.name).match(/^([A-G][#b]?)(maj|m)?(7|9|11|13)?(?:\/[A-G][#b]?)?$/i)
        if (!match) return []
        const quality = match[3] ? (match[2] ?? '') + '7' : match[2] === 'm' ? 'm' : ''
        return [{at: row.at,end:typeof row.end==='number'?row.end:Infinity, notes: parseHarmony(match[1] + quality)[0]}]
    }).sort((a, b) => a.at - b.at)
    if (!changes.length) return
    const fallback = harmonyFor(command)
    command.harmony = starts.map((start, i) => changes.findLast(c => c.at <= start&&c.end>start)?.notes ?? fallback[i % fallback.length])
}

/** Reuse the composer, then shape timing and pitch for the actual meter and requested phrasing. */
export function studioPattern(project: Project, command: Command, boundaries: number[], variation: number) {
    const prompt = command.prompt
    command.bars = boundaries.length - 1
    barChords(project, boundaries.slice(0, -1), command)
    const up = /上行|渐高|ascending|rising|rise/i.test(prompt)
    const down = /下行|渐低|descending|falling|fall/i.test(prompt)
    const register = /高音区|高八度|high register|octave up/i.test(prompt) ? 12 :
        /低八度|octave down/i.test(prompt) || (command.tone !== 'bass' && /low register/i.test(prompt)) ? -12 : 0
    const swing = /爵士|摇摆|swing|jazz|lo.?fi/i.test(prompt)
    const tight = /切分|放克|funk|syncopat|短促|staccato/i.test(prompt)
    const accent = /渐强|crescendo/i.test(prompt) ? 1 : /渐弱|diminuendo/i.test(prompt) ? -1 : 0
    const raw = generateNotes(command, Math.max(0, Math.trunc(variation) % 4096))
    const harmony = harmonyFor(command)
    return raw.map(note => {
        const i = Math.floor(note.beat / 4), phase = note.beat % 4
        const scale = (boundaries[i + 1] - boundaries[i]) / PPQN.Bar
        const delay = swing && phase % 1 === .5 ? .14 : tight && phase === 2 ? .25 : 0
        const beat = (boundaries[i] - boundaries[0]) / PPQN.Quarter + (phase + delay) * scale
        const length = Math.min(4 - phase - delay, note.length * (tight ? .55 : 1)) * scale
        let pitch = note.pitch
        if ((up || down) && command.pattern !== 'chords') {
            const chord = harmony[i % harmony.length]
            const step = Math.min(7, Math.floor(phase * 2))
            const degree = down ? 7 - step : step
            pitch = (command.tone === 'bass' ? 36 : 60) + chord[0] % 12 +
                chord[degree % chord.length] - chord[0] + Math.floor(degree / chord.length) * 12
        }
        const velocity = note.velocity + accent * .4 * (note.beat / (4 * command.bars) - .5)
        return {beat, length, pitch: Math.max(0, Math.min(127, pitch + register)), velocity: Math.min(1, velocity)}
    })
}

/** Re-articulate the selected performance, keeping its chord voices and rests. */
export function studioVariation(project: Project, clipId: string | undefined, command: Command,
                                start: number, end: number, variation: number) {
    if (!clipId || !/变奏|variation/i.test(command.prompt)) return
    const clip = takeRegion(project, clipId)
    if (!(clip instanceof NoteRegionBoxAdapter) || start < clip.position || start >= clip.complete) return
    const offset = (start - clip.position) / PPQN.Quarter
    const phrase = referencePerformance(clip, command, end - clip.position, variation)
    const offbeat = variation % 2 ? .25 : .125
    return phrase.flatMap(note => {
        const beat = Math.max(0, note.beat - offset)
        const length = note.beat + note.length - offset - beat
        if (length <= 0) return []
        const delay = beat > 0 ? Math.min(offbeat, length * .3) : 0
        const hit = {...note, beat:beat+delay, length:(length-delay)*.8}
        if (length < 1.2) return [hit]
        const echo = Math.min(.75 + offbeat, length * .7)
        return [{...hit, length:(echo-delay)*.78},
            {...note, beat:beat+echo, length:(length-echo)*.87, velocity:note.velocity*.74}]
    })
}
