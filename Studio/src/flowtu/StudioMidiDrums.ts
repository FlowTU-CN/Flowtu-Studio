import {PPQN} from '@opendaw/lib-dsp'
import type {Note} from './commands'

export const isDrumPrompt = (s: string) => /鼓|打击乐|踩镲|drum|kick|snare|hi[- ]?hat|percussion/i.test(s)
export const stripDrumPrompt = (s: string) => s.replace(/鼓|drums?/gi, '节奏')

export function studioDrums(text: string, boundaries: number[], variation: number) {
    const disco = /disco|house|techno|迪斯科|四拍|四踩/i.test(text)
    const half = /半拍|半速|half[- ]?time|trap/i.test(text)
    const sparse = /稀疏|简单|极简|minimal|sparse/i.test(text)
    const swing = /爵士|摇摆|swing|jazz|lo.?fi/i.test(text)
    const notes: Note[] = []
    for (let i = 0; i < boundaries.length-1; i++) {
        const start = (boundaries[i]-boundaries[0])/PPQN.Quarter
        const beats = (boundaries[i+1]-boundaries[i])/PPQN.Quarter
        const hit = (pitch: number, offset: number, velocity: number) => {
            if (offset < beats) notes.push({pitch, beat:start+offset, length:Math.min(beats-offset, .25), velocity})
        }
        for (let b = 0; b < beats; b++) {
            if (disco || b === 0 || (!half && b%2 === 0)) hit(36,b,.94)
            if (half ? b === 2 : b%2 === 1) hit(38,b,.84)
            hit(42,b,b%2 ? .44 : .6)
            if (!sparse) hit(disco || b === beats-1 && (i+variation)%2 ? 46 : 42,b+(swing ? .65 : .5),.48)
        }
        if (!sparse && !disco && beats >= 3) hit(36,(i+variation)%2 ? 2.75 : 1.5,.74)
        if (!sparse && (i+1)%4 === 0) hit(38,beats-.25,.62)
    }
    return notes
}
