import test from 'node:test'
import assert from 'node:assert/strict'
import {auditItems} from '../src/flowtu/studio-audit-items.ts'

const status={
    configured:{gpt:false,deepseek:false,flowtu:false,lyria:true,suno:false},
    reserved:['voice','amp','voice-training','amp-training','mastering','transcription'],
    separation:{configured:true,instrumentalOnly:true}
}
const kind=(s,id)=>auditItems(s).find(item=>item.actions.includes(id))?.kind

test('unreachable and pending statuses do not count as missing credentials',()=>{
    for(const unknown of [undefined,null]){
        assert.equal(kind(unknown,'amp'),undefined)
        assert.equal(kind(unknown,'gpt'),undefined)
        assert.equal(kind(unknown,'voice'),'shared')
        assert.equal(kind(unknown,'community-template'),'info')
        assert.equal(kind(unknown,'remote'),'info')
    }
})

test('audit reflects current session and distinguishes job-only providers from audio processors',()=>{
    for(const id of status.reserved)assert.equal(kind(status,id),'extension')
    assert.equal(kind(status,'separate'),'limit')
    assert.equal(kind(status,'gpt'),'model')
    assert.equal(kind(status,'lyria'),undefined)
    const connected={configured:{gpt:true,suno:true},reserved:[],separation:{configured:true,instrumentalOnly:false}}
    for(const id of ['amp','mastering','separate','gpt','suno'])assert.equal(kind(connected,id),undefined)
    for(const id of ['transcription','voice-training','amp-training'])assert.equal(kind(connected,id),'limit')
    assert.equal(kind(connected,'voice'),'shared')
    assert.equal(kind({...connected,separation:{configured:false}},'separate'),'model')
})

test('local features are not grouped with optional adapters',()=>{
    assert.equal(kind(status,'mix'),'shared')
    for(const id of ['agent','assistant','inspector','analyze-chords','split-instruments','clip-midi','undo']){
        assert.equal(kind(status,id),undefined)
    }
    for(const id of ['bass','guitar','vocals'])assert.equal(kind(status,id),'limit')
})
