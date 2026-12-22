import type {inspectHumPhrase} from './HumReview'

export type PhraseCheck=Awaited<ReturnType<typeof inspectHumPhrase>>
export type NoteCheck=PhraseCheck['notes'][number]
export type Correction={start:number,end:number,notes:NoteCheck[]}
export const maxRetakes=2

// A missing fundamental at a breath does not establish a wrong pitch.
// Reserve cloud edits for clear pitch substitutions. Duration/slide
// differences can be corrected locally without inventing a new syllable.
export function wrongPitches(phrases:PhraseCheck[]):Correction[]{
    const result:Correction[]=[]
    for(const phrase of phrases){
        if(phrase.matched<3||phrase.matched<phrase.total*.35)continue
        for(const n of phrase.notes){
            if(n.hit||n.heard===undefined||n.heard===n.pitch||n.support>=.5)continue
            const prev=result.at(-1)
            if(prev&&Math.abs(prev.end-n.from)<1e-6){
                prev.end=n.until
                prev.notes.push(n)
            }else result.push({start:n.from,end:n.until,notes:[n]})
        }
    }
    return result.sort((a,b)=>b.end-b.start-(a.end-a.start)||a.start-b.start)
}
const pitch=(n:number)=>['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][n%12]+(Math.floor(n/12)-1)
export function vocalPatch(c:Correction){
    const score=c.notes.map(n=>pitch(n.pitch)+' (MIDI '+n.pitch+') from '+n.from.toFixed(3)+'s to '+n.until.toFixed(3)+'s').join(', ')
    return {kind:'replace' as const,instrument:'Vocals',start:c.start,duration:c.end-c.start,
        prompt:'Inpaint only the pitch of the lead vocal in this exact interval. Keep the original syllables and lyrics verbatim, original singer, phrasing, dynamics, tempo, harmony and backing track unchanged. '+
            'Replace the wrong sung notes with these absolute pitches at the given times: '+score+
            '. Sustain the vowel on each target note without a pitch slide. Do not sing note names or instructions. No changes outside this window.'}
}
