import test from 'node:test'
import assert from 'node:assert/strict'
import {realpathSync} from 'node:fs'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

const require=createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json',import.meta.url))))
const {outputFiles}=require('esbuild').buildSync({
    entryPoints:[fileURLToPath(new URL('../src/flowtu/ScoreReview.ts',import.meta.url))],
    bundle:true,write:false,platform:'node',format:'esm',logLevel:'silent'
})
const {tones,matchesChord,chromaChord,scoreGuide,assessScore,nextPatch,maxPatches,spliceInside,commonOffset}=
    await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))

// A one-beat pickup, then a 3/4 bar at 120 BPM and a change to 96 BPM.
// The selection is inside the source, and the tail ends partway through a beat.
const score={
    start:5.125,end:8.125,bpm:120,meter:'3/4',
    chords:[
        {start:5.125,end:5.625,name:'F#m7'},
        {start:5.625,end:7.125,name:'B7'},
        {start:7.125,end:8.125,name:'Emaj7'}
    ],
    beats:[
        {start:5.125,end:5.625,bar:0,down:false},
        {start:5.625,end:6.125,bar:1,down:true},
        {start:6.125,end:6.625,bar:1,down:false},
        {start:6.625,end:7.125,bar:1,down:false},
        {start:7.125,end:7.750,bar:2,down:true},
        {start:7.750,end:8.375,bar:2,down:false}
    ]
}
const pulses=score.beats.map(b=>b.start)
const downbeats=score.beats.filter(b=>b.down).map(b=>b.start)
const intervals=faults=>faults.map(({start,end})=>[start,end])
const check=(chords=score.chords,beats=pulses,down=downbeats)=>assessScore(score,chords,beats,down)

test('Chord matching preserves thirds, sevenths and an explicitly written bass note',()=>{
    assert.equal(tones('B7'),'B D# F# A')
    assert.equal(tones('Bm7'),'B D F# A')
    assert.equal(tones('Bmaj7'),'B D# F# A#')
    assert.equal(tones('B♭m7'),'A# C# F G#')
    assert.equal(tones('Cdim7'),'C D# F# A')
    assert.equal(tones('Gm7b5'),'G A# C# F')
    for(const heard of ['Bm7','Bmaj7','B','Bm','B7sus4','F#7','?'])
        assert.equal(matchesChord('B7',heard),false,heard)
    assert(matchesChord('B7/D#','B7/E♭'))
    assert(!matchesChord('B7/D#','B7/D'))
    assert(matchesChord('F♯m7','G♭min7'))
    assert.equal(tones('unknown'), '')
})

test('Full and focused guides use absolute reference seconds without moving the pickup or resetting the grid',()=>{
    const full=scoreGuide(score)
    assert.match(full,/3\/4/)
    assert.match(full,/5\.625-7\.125 B7 \(B D# F# A\)/)
    assert.match(full,/5\.125 \|5\.625 6\.125 6\.625 \|7\.125 7\.750/)
    assert(!full.includes('|5.125'))
    const focus=scoreGuide(score,{start:6.125,end:7.125})
    assert.match(focus,/5\.625-7\.125 B7 \(B D# F# A\)/)
    assert.match(focus,/6\.125 6\.625/)
    assert.doesNotMatch(focus,/F#m7|Emaj7|\|5\.625|\|7\.125|0\.000/)
    assert.deepEqual(score.beats.map(b=>b.start),pulses)
})

test('Correct harmony and human-scale timing variations leave the pickup and all good beats untouched',()=>{
    const heard=[
        {start:5.100,end:5.656,name:'Gbm7'},
        {start:5.656,end:7.173,name:'B7'},
        {start:7.173,end:8.160,name:'Emaj7'}
    ]
    const review=check(heard,pulses.map((t,i)=>t+(i%2?.027:-.025)),downbeats.map(t=>t+.025))
    assert.deepEqual(review.faults,[])
    assert.deepEqual(review.uncertain,[])
    assert.equal(nextPatch(review,[]),undefined)
})

test('An incorrect third and seventh are localized to the corresponding chord rather than adjoining beats',()=>{
    for(const wrong of ['Bm7','Bmaj7','B']){
        const heard=score.chords.map(c=>c.name==='B7'?{...c,name:wrong}:c)
        const review=check(heard)
        assert.deepEqual(intervals(review.faults),[[5.625,7.125]])
        assert.equal(review.faults[0].expected,'B7')
        assert(review.faults[0].reason.includes(wrong))
        assert.deepEqual(review.uncertain,[])
    }
})

test('An out-of-tolerance downbeat and a late last attack yield two separate bounded repairs',()=>{
    const review=check(score.chords,pulses.map((t,i)=>i===5?t+.100:t),[5.735,7.125])
    assert.deepEqual(intervals(review.faults),[[5.625,6.125],[7.75,8.125]])
    assert.match(review.faults[0].reason,/重拍.*110 ms/)
    assert.match(review.faults[1].reason,/拍点.*100 ms/)
    assert.deepEqual(review.uncertain,[])
    const partial={...score,start:5.25,chords:[]}
    // A beat that began before the cut must not be demanded at the selection start.
    const midBeat=assessScore(partial,[],pulses.slice(1),downbeats)
    assert.deepEqual(midBeat.faults,[])
})

test('Missing detector evidence is inconclusive and by itself never schedules a paid repair',()=>{
    const sparse=score.chords.map(c=>c.name==='B7'?{...c,end:c.start+.2}:c)
    for(const review of [check([]),check(sparse),check(score.chords,[],[]),check(score.chords,pulses,[]),
        assessScore({...score,beats:[]},score.chords,pulses,downbeats),
        assessScore({...score,chords:[{start:5.125,end:5.175,name:'B7'}]},[],pulses,downbeats)]){
        assert.deepEqual(review.faults,[])
        assert(review.uncertain.length>0)
        assert.equal(nextPatch(review,[]),undefined)
    }
})

test('Each retry requests a single faulty interval, keeps good music between faults, and stops at two attempts',()=>{
    assert.equal(maxPatches,2)
    const review=check(score.chords,[5.245,5.625,6.125,6.625,7.125,7.890])
    assert.deepEqual(intervals(review.faults),[[5.125,5.625],[7.75,8.125]])
    const attempts=[]
    const first=nextPatch(review,attempts)
    assert.deepEqual(intervals([first]),[[5.125,5.625]])
    attempts.push(first)
    const second=nextPatch(review,attempts)
    assert.deepEqual(intervals([second]),[[7.75,8.125]])
    attempts.push(second)
    assert.equal(nextPatch(review,attempts),undefined)
    assert.equal(nextPatch({...review,faults:[{start:6,end:6.05,reason:'short'}]},[]),undefined)
})

test('The 12 ms sine-squared fade stays inside the selection and changes no outside sample',()=>{
    for(const rate of [44100,48000]){
        const start=.13781,end=.41397
        const lo=Math.round(start*rate),hi=Math.round(end*rate),fade=Math.round(.012*rate)
        const before=Float32Array.from({length:rate},(_,i)=>.25*Math.sin(i*.11)-.5)
        const next=Float32Array.from({length:rate},(_,i)=>.125*Math.cos(i*.009)+.6)
        const originalNext=next.slice(),base=before.slice()
        spliceInside(base,next,start,end,rate)
        assert.deepEqual(next,originalNext)
        assert.deepEqual(base.subarray(0,lo),before.subarray(0,lo))
        assert.deepEqual(base.subarray(hi),before.subarray(hi))
        assert.deepEqual(base.subarray(lo+fade,hi-fade),next.subarray(lo+fade,hi-fade))
        for(let i=0;i<fade;i++){
            const weight=Math.sin(i/fade*Math.PI/2)**2
            for(const k of [lo+i,hi-1-i]){
                const expected=before[k]*(1-weight)+next[k]*weight
                assert(Math.abs(base[k]-expected)<1e-7,'fade sample '+k)
            }
        }
    }
})

test('Short edits shorten both fades safely, and missing audio is rejected before the first write',()=>{
    const rate=44100,base=new Float32Array(2000),next=new Float32Array(2000).fill(1)
    spliceInside(base,next,0,400/rate,rate)
    assert(base[198]>.99&&base[199]>.99)
    assert.equal(base[0],0)
    assert.equal(base[399],0)
    assert(base.every(Number.isFinite))
    spliceInside(base,next,850/rate,851/rate,rate)
    assert(Number.isFinite(base[850]))
    assert.equal(base[849],0)
    assert.equal(base[851],0)
    const keep=base.slice()
    for(const [lo,hi] of [[-.01,.01],[.01,.01],[.003,.05]])
        assert.throws(()=>spliceInside(base,next,lo,hi,rate))
    assert.throws(()=>spliceInside(base,next.subarray(0,200),0,.01,rate))
    assert.deepEqual(base,keep)
})

// Deterministic pitched attacks with decaying harmonics and a filtered noisy pick.
// The replacement phrase has unrelated notes and dynamics, like a real punch-in.
function phrase(rate,seed,notes){
    let noise=0
    const samples=new Float32Array(rate*4)
    const spacing=.207
    for(let i=0;i<samples.length;i++){
        const note=Math.floor(i/rate/spacing)
        const t=i/rate-note*spacing
        seed=(Math.imul(seed,1664525)+1013904223)>>>0
        noise=.82*noise+.18*(seed/2147483648-1)
        const phase=2*Math.PI*notes[note%notes.length]*t
        const tone=Math.sin(phase)+.43*Math.sin(phase*2.001)+.21*Math.sin(phase*3.012)
        samples[i]=.45*tone*Math.min(1,t*340)*Math.exp(-t*9)+.7*noise*Math.exp(-t*38)
    }
    return samples
}
test('Offset uses shared phrases before or after the punch and recovers 2074 frames at 44.1 kHz',()=>{
    const rate=44100,reference=phrase(rate,125,[110,146.83,196,246.94,293.66,329.63])
    const newPhrase=phrase(rate,8008,[155.56,233.08,311.13,392,415.30])
    for(const [start,end,offset] of [[2.15,3.8,2074],[.05,1.45,2074],[1.75,2.45,-2074]]){
        const take=new Float32Array(reference.length+Math.max(0,offset))
        for(let i=Math.max(0,-offset);i<reference.length;i++){
            const sample=i>=start*rate&&i<end*rate?newPhrase[i]:reference[i]
            take[i+offset]=.71*sample+.0008*Math.sin(.298*i)
        }
        assert.equal(commonOffset(reference,take,rate,{start,end}),offset)
    }
    assert.equal(commonOffset(reference,newPhrase,rate,{start:1.45,end:2.25}),0)
    assert.equal(commonOffset(reference,new Float32Array(reference.length),rate,{start:1.45,end:2.25}),0)
    assert.equal(commonOffset(reference,reference.subarray(2074),rate,{start:.25,end:3.75}),0)
})

test('An isolated chord guess in a silent interval cannot trigger a paid retry',()=>{
    const observed=score.chords.map(c=>c.name==='B7'?{...c,name:'Bm7',start:6.22,end:6.27}:c)
    const r=check(observed)
    assert.ok(r.uncertain.length)
    assert.equal(nextPatch(r,[]),undefined)
})

test('Browser infers the third and seventh from chroma without an expected label',()=>{
    const frame=new Float32Array(12)
    frame[11]=1;frame[3]=.82;frame[6]=.7;frame[9]=.55
    assert.equal(chromaChord(frame),'B7')
    frame[2]=frame[3]
    assert.equal(chromaChord(frame),undefined)
    frame[3]=0
    assert.equal(chromaChord(frame),'Bm7')
})
