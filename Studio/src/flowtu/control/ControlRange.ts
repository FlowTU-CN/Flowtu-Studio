import {PPQN} from '@opendaw/lib-dsp'
import type {Project} from '@opendaw/studio-core'
import type {SimpleSelection} from '../simple-types'
import {pickupInfo} from '../StudioConductor'

export type ControlRange={source:'selection'|'bars';start:number;end:number}

const digits='零一二三四五六七八九'
function integer(value:string){
    if(/^\d+$/.test(value))return Number(value)
    const [tens,ones]=value.replace('两','二').split('十')
    if(ones===undefined)return tens.length===1?digits.indexOf(tens):-1
    if(!/^[一二两三四五六七八九]?十[一二两三四五六七八九]?$/.test(value))return -1
    return (tens?digits.indexOf(tens):1)*10+(ones?digits.indexOf(ones):0)
}

const interval=/(?:第?\s*([\d一二两三四五六七八九十]+)\s*(?:小节\s*(?:开始|起)?\s*[,，]?\s*)?(?:至|到|[-~–—～])\s*第?\s*([\d一二两三四五六七八九十]+)\s*小节|\bbars?\s*(\d+)\s*(?:to|through|[-~–—])\s*(?:bar\s*)?(\d+)\b|前\s*([\d一二两三四五六七八九十]+)\s*小节|第\s*([\d一二两三四五六七八九十]+)\s*小节|\bbar\s*(\d+)\b)/gi
export const localIntent=(text:string)=>/选区|这段|这一段|(?:只在|只改|仅在|只处理)(?:主歌|副歌|桥段|尾奏|前奏|间奏)|自动化|渐强|渐弱|渐变|淡入|淡出|小节|(?:第|前|最后|从|后)\s*[\d.一二三四五六七八九十两]+\s*(?:秒|拍)|\d+\s*(?:秒|拍)?\s*[-–—~至到]\s*\d+\s*(?:秒|拍)|\b(?:first|last|from|at|during|over)\s+\d+\s*(?:s|seconds?)\b|\b(?:selection|automation|ramp|bars?|beats?|fade|crescendo|decrescendo)\b/i.test(text)

// Resolve visible bar numbers locally. The model never chooses arbitrary ticks.
export function controlRange(p:Project,area:SimpleSelection,text:string):ControlRange|undefined {
    if(!localIntent(text)&&/整(?:条|个)?(?:音)?轨|整首|全曲|全程|\b(?:whole|entire) (?:track|song|channel)\b/i.test(text))return
    if(area.end>area.start)return {source:'selection',start:Math.round(p.tempoMap.secondsToPPQN(area.start)),
        end:Math.round(p.tempoMap.secondsToPPQN(area.end))}
    const matches=[...text.matchAll(interval)]
    if(matches.length!==1)return
    const [,cnA,cnB,enA,enB,first,one,bar]=matches[0]
    const a=integer(first?'1':cnA??enA??one??bar),b=integer(first??cnB??enB??one??bar)
    if(!(a>=1&&a<=b&&b<=65536))return
    const pickup=pickupInfo(p).bars
    const events=Array.from(p.timelineBoxAdapter.signatureTrack.iterateAll())
    function tick(bar:number){
        const i=bar+pickup
        const meter=events.findLast(e=>e.accumulatedBars<=i)!
        return meter.accumulatedPpqn+(i-meter.accumulatedBars)*PPQN.fromSignature(meter.nominator,meter.denominator)
    }
    const start=tick(a-1),end=tick(b)
    return end<=0x7ffffffe?{source:'bars',start,end}:undefined
}
