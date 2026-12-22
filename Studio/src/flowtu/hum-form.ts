import type {PitchSpan} from './StudioMidiPitch'

export function humDurationIssue(seconds?:number){
    if(seconds===undefined)return ''
    return !(seconds>=3-1e-7&&seconds<=60+1e-7)?'哼唱成歌需要 3 至 60 秒旋律，请调整选区。':''
}

// The edit API follows the length of its piano guide. Leave room for a
// new verse, then bring the unmodified hook back on a bar, never time-stretch it.
export function humForm(seconds:number,full:boolean,bar:number){
    const issue=humDurationIssue(seconds)
    if(issue)throw Error(issue)
    if(!full||seconds>=48)return {duration:seconds,repeat:0}
    const grid=Number.isFinite(bar)&&bar>=.3&&bar<=12?bar:2
    const onBar=(n:number)=>Math.ceil(n/grid)*grid
    const repeat=onBar(Math.max(seconds+8,52-seconds))
    return {repeat,duration:onBar(repeat+seconds)+grid}
}

const pitchName=(value:number)=>['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][value%12]+(Math.floor(value/12)-1)

// Both the sketch and this guide come from the same local transcription.
// Leave space for the project's chord changes in Lyria's 3000-character guide.
export function humMelodyGuide(notes:readonly PitchSpan[],harmony:string){
    if(!notes.length)throw Error('没有检测到稳定音高。请选择清晰的单旋律片段。')
    const last=notes[notes.length-1]
    const header='Vocal hook: '+notes.length+' notes. Start on '+pitchName(notes[0].pitch)+
        '. Resolve on '+pitchName(last.pitch)+' and sustain to '+last.until.toFixed(2)+'s. '+
        'Fit syllables to the notes. Avoid melisma, changing the cadence or reharmonizing the tune.'
    const timed=notes.map(n=>pitchName(n.pitch)+'@'+n.from.toFixed(2)+'-'+n.until.toFixed(2)).join(' ')
    const simple=notes.map(n=>pitchName(n.pitch)).join(' ')
    const prefix=harmony+'\n'+header
    const detail='\nPitches @ onset-end (seconds): '+timed
    if(prefix.length+detail.length<=3000)return prefix+detail
    return prefix.length+simple.length+1<=3000?prefix+'\n'+simple:prefix
}

export function humBrief(form:ReturnType<typeof humForm>,seconds:number,style:string,lyrics:string,language:string){
    const directions=[
        'Arrange this piano sketch into a complete, fully produced song with a prominent sung lead and a supporting band. Return the full vocal mix.',
        'Transfer the piano melody to the singer, note for note, including pitch, rhythm, rests and pickup. Begin on the first piano note. Keep the original key. Replace the guide piano with the voice.',
        form.repeat?'Sing the opening hook from 0 to '+seconds.toFixed(2)+'s. Write a connecting verse and build through the empty middle. Sing the same hook again at '+form.repeat.toFixed(2)+'s. Fill all gaps with the arrangement.':'Keep the original timeline and develop the dynamics across the phrases.',
        'Resolve with a clear musical ending by '+form.duration.toFixed(2)+'s. Do not sing instructions or section labels.',
        style.trim()?'Production and theme: '+style.trim():'',
        lyrics.trim()?'Sing these lyrics verbatim in their original language. Reprise the hook as needed.\nLyrics:\n'+lyrics.trim():
            'Write and sing original lyrics that fit the notes in '+language+' unless the brief specifies another language.'
    ]
    const text=directions.filter(Boolean).join('\n')
    if(text.length>12000)throw Error('歌词超出长度限制，请缩短后再试。')
    return text
}
