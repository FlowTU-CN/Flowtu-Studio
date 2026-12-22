import test from 'node:test'
import assert from 'node:assert/strict'
import {redrawWindow,versionWindow,redrawGuide,selectedTake,sameCut} from '../src/flowtu/StudioRedraw.ts'
import {selectionAction,planPlacement,actualWindow} from '../src/flowtu/lyria-actions.ts'
import {requestForMusic} from '../server/music-provider.mjs'

const project={
    tempoMap:{secondsToPPQN:t=>t<=8?t*960:7680+(t-8)*480,ppqnToSeconds:p=>p<=7680?p/960:8+(p-7680)/480},
    timelineBoxAdapter:{signatureTrack:{barLengthAt:p=>p<7680?1920:1440}}
}
const clip=(id,start,end,mute=false)=>({id,start,end,region:{mute}})
const song=[clip('lead',0,25),clip('overlap',2,16),clip('disabled',1,3,true)]
const area={trackId:'guitar-track',clipId:'lead',start:8,end:8.75}
test('Short guitar edits follow the meter on both sides and exclude parallel takes',()=>{
    const w=redrawWindow(project,area,song)
    assert.deepEqual(w,{parts:['lead'],offset:4,position:4,length:.75,duration:10.75})
    const input={kind:'replace',start:w.offset,duration:w.length}
    const placement=planPlacement(input,area,w)
    assert.deepEqual(placement,{offset:4,target:.75,begin:8,end:8.75})
    assert.deepEqual(actualWindow(placement,10.75),{offset:4,target:.75,trim:true})
    const parent={duration:10.75,history:'signed',part:{thoughtSignature:'mock'}}
    const payload=requestForMusic({...input,history:'signed',prompt:'Play more sparsely',bpm:60,tracks:['Drums','Bass','Guitar'],
        key:'Dm',guide:redrawGuide(w,'Guitar')+' Before: C. Inside: Dm. After: G.'},'lyria-4',parent)
    const [previous,{text}]=payload.contents[0].parts
    assert.deepEqual(previous,parent.part)
    assert.match(text,/0:04.00 to 0:04.75/)
    assert.match(text,/Drums, Bass, Guitar/)
    assert.match(text,/C\. Inside: Dm\. After: G/)
    assert(!text.includes('guitar-track'))
})
test('Bounded audio handle, clipping, silence padding, adjacent clips, no selection drift',()=>{
    const span={...area,start:0,end:.15}
    const w=redrawWindow(project,span,[clip('lead',0,.3)])
    assert.equal(w.offset,0)
    assert(w.duration>=3)
    const many=redrawWindow(project,area,[clip('before',6,7),clip('lead',7,9),clip('after',9,11),clip('muted',10,11,true)])
    assert.deepEqual(many.parts,['before','lead','after'])
    const long=redrawWindow(project,{...area,start:10,end:310},[clip('lead',0,500)])
    assert(long.duration<307&&long.duration>=300+long.offset)
    assert.equal(redrawWindow(project,area,[clip('other',8,10)]),undefined)
    assert.equal(redrawWindow(project,{...area,start:8,end:8},song),undefined)
})
test('A cropped, moved signed version maps a second edit into the original source clock',()=>{
    const w=versionWindow(area,clip('lead',7,9),{duration:90,placedOffset:35,placedLength:2})
    assert.equal(w.offset,36)
    assert.equal(w.length,.75)
    assert.equal(versionWindow(area,clip('lead',7,8),{duration:90,placedOffset:35,placedLength:2}),undefined)
})
test('Subsample native cut rounding is safe, actual timing edits and out-of-source selections are not',()=>{
    for(const seconds of [.12896,3.81927,192.0123,301.987]){
        assert.ok(sameCut(Math.fround(seconds),seconds))
        assert.equal(sameCut(seconds+1/48000,seconds),false)
        assert.equal(sameCut(seconds-1/48000,seconds),false)
    }
    const edge=clip('lead',7,9)
    const version={duration:37,placedOffset:35,placedLength:2}
    const exact=versionWindow({...area,end:9.00003},edge,version)
    assert.equal(exact.offset+exact.length,37)
    assert.equal(versionWindow({...area,end:9.05},edge,version),undefined)
    assert.equal(versionWindow({...area,end:NaN},edge,version),undefined)
})
test('Audio edits do not revise the last MIDI notes or hijack accompaniment and separation',()=>{
    for(const text of ['这段吉他简单一点','把吉他改成切分','吉他更有律动一些','把吉他改一下','重新生成这段吉他']){
        assert.equal(selectionAction(text,true,false,false),'replace',text)
    }
    assert.equal(selectionAction('简单一点',true,false,true),'replace')
    assert.equal(selectionAction('简单一点',false,false,true),undefined)
    assert.equal(selectionAction('帮我配一段贝斯',true,false,false),undefined)
    assert.equal(selectionAction('简化 MIDI',true,true,true),undefined)
    assert.equal(selectionAction('分轨，提取吉他',true,false,false),'separate')
    assert.equal(selectionAction('续写两小节',true,false,false),'extend')
})

test('Adopting a past take keeps its source handles but uses the current destination and never exceeds it',()=>{
    const take={start:2,below:'old',duration:14,trim:true,target:3,offset:5}
    assert.deepEqual(selectedTake(take,area),{...take,start:8,below:'guitar-track',target:.75})
    assert.equal(selectedTake(take,{start:9,end:9}),take)
    assert.deepEqual(selectedTake({...take,trim:false},area),{...take,start:8,below:'guitar-track',offset:0,target:.75})
    assert.equal(take.start,2)
})
