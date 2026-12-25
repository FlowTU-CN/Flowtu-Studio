import test from 'node:test'
import assert from 'node:assert/strict'
import {validDeckId,parseDeckTransfer,readDeckTransfer} from '../src/flowtu/flowdeck-transfer.ts'

const origin='https://test0629.flowtu.cn'
function stems(){
    const selected='chat-stems:batch'
    const clips=['人声','鼓组'].map((label,i)=>({
        id:'stem:batch:'+i,at:0,start:0,end:0,sourceEnd:0,
        track:{label,audioUrl:'',sourceKey:JSON.stringify(['song','batch',i])}
    }))
    return {accountId:'612',projectKey:'project',selected,studioScope:['node',selected,'stems'],
        clips,fullLengthIds:clips.map(c=>c.id),returnUrl:'/simple?project=one',preserveStudioEdits:true,
        files:Object.fromEntries(clips.map(c=>[c.id,new Blob(['audio'],{type:'audio/wav'})]))}
}
test('chat stem handoff accepts full-length placeholders and preserves track order',()=>{
    const result=parseDeckTransfer(stems(),origin)
    assert.equal(result.returnUrl,origin+'/simple?project=one')
    assert.deepEqual(result.clips.map(c=>c.track.label),['人声','鼓组'])
    assert.deepEqual(result.fullLengthIds,['stem:batch:0','stem:batch:1'])
    assert.equal(result.files[result.clips[0].id].size,5)
})
test('arrangement handoff preserves source window and absolute placement in seconds',()=>{
    const d=stems()
    d.selected=null;d.studioScope=['arrangement'];d.preserveStudioEdits=false
    d.fullLengthIds.shift()
    Object.assign(d.clips[0],{at:1.375,start:0.25,end:3.5,sourceEnd:6})
    assert.deepEqual(parseDeckTransfer(d,origin).clips,d.clips)
})
test('reject malformed keys before opening IndexedDB',async()=>{
    assert(validDeckId(crypto.randomUUID()))
    await assert.rejects(readDeckTransfer('../not-an-id'),/主站/)
})
test('reject foreign URLs, missing files, duplicate clips, unusable source windows and invalid scopes',()=>{
    for(const modify of [
        d=>{d.returnUrl='//example.org/simple'},d=>{d.returnUrl='/studio-next/create'},
        d=>{d.returnUrl='/studio/create'},d=>{delete d.accountId},
        d=>{d.studioScope[1]='other'},d=>{d.fullLengthIds.push('missing')},
        d=>{d.files[d.clips[1].id]=new Blob([])},d=>{delete d.files[d.clips[0].id]},
        d=>{d.clips[0].at=NaN},d=>{d.clips[1].start=-1},d=>{d.fullLengthIds=[]},
        d=>{d.clips.push(d.clips[0])},d=>{d.clips=[]}
    ]){
        const d=stems()
        modify(d)
        assert.throws(()=>parseDeckTransfer(d,origin))
    }
})
