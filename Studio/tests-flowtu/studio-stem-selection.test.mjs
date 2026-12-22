import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {requestedSplitParts,selectionAction} from '../src/flowtu/lyria-actions.ts'

// Load only the pure routing helpers with the real action and part parsers.
// Neither view needs to initialize openDAW, CSS, a browser or a provider here.
const views=['StudioAgent','StudioAnalysis'].map(name=>new URL('../src/flowtu/'+name+'.ts',import.meta.url).href)
const hook=registerHooks({load(url,context,next){
    if(!views.includes(url))return next(url,context)
    const source=readFileSync(new URL(url),'utf8').replace(/^import .*$/gm,line=>
        line.includes("'./lyria-actions'")?line.replace("'./lyria-actions'","'./lyria-actions.ts'"):'')
    return {format:'module-typescript',source,shortCircuit:true}
}})
const [{agentSelectionAction},{separationTarget}]=await Promise.all(views.map(url=>import(url))).finally(()=>hook.deregister())

test('Audio instrument requests use stem separation and retain the selected parts',()=>{
    for(const [text,expected] of [
        ['分离吉他',['Guitar']],['请提取贝斯',['Bass']],['只保留鼓',['Drums']],
        ['从这段歌里单独导出钢琴和长笛',['Piano','Flute']],['extract guitar and vocals',['Guitar','Vocals']],
        ['separate bass',['Bass']],['isolate drums',['Drums']],['提取音效',['FX']]
    ]){
        assert.equal(agentSelectionAction(text,true,false,false),'separate',text)
        assert.deepEqual(requestedSplitParts(text,'Mureka'),expected,text)
    }
})
test('Explicit Lyria, MIDI, non-audio and other edits keep their original action',()=>{
    for(const args of [
        ['用 Lyria 分离吉他',true,false,false],['用 Lyria4 提取贝斯',true,false,false],
        ['只保留鼓',false,false,true],['只保留鼓',true,true,false],['提取钢琴旋律',true,false,false],
        ['提取吉他的和弦',true,false,false],['重绘吉他',true,false,false],['去掉鼓',true,false,false],
        ['配一条贝斯',true,false,false],['替换吉他',true,false,false]
    ])assert.equal(agentSelectionAction(...args),selectionAction(...args),args[0])
})
test('Analysis respects a marked range and never promotes it to an entire clip',()=>{
    const a={trackId:'a',clipId:'1',start:0,end:120}
    const b={trackId:'a',clipId:'2',start:120,end:160}
    const other={...a,trackId:'b',clipId:'3'}
    const range={start:10,end:25,trackId:'a'}
    assert.deepEqual(separationTarget(range,[a]),range)
    assert.deepEqual(separationTarget({...range,clipId:'1'},[a,other]),{...range,clipId:'1'})
    assert.deepEqual(separationTarget({start:118,end:125},[a,b]),{trackId:'a',start:118,end:125})
    assert.equal(separationTarget({start:10,end:25},[a,other]),undefined)
    assert.equal(separationTarget({start:150,end:160},[a]),undefined)
    assert.deepEqual(separationTarget({start:0,end:0},[a]),a)
    assert.equal(separationTarget({start:0,end:0},[a,b]),undefined)
})
