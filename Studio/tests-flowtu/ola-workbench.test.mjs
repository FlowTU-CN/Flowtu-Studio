import test from 'node:test'
import assert from 'node:assert/strict'
import {olaShortcut,olaWorkbench} from '../src/flowtu/ola-workbench.ts'
import {requestedSplitParts} from '../src/flowtu/lyria-actions.ts'

test('OLA 单步指令与 GPT 多步制作分流，提问和否定不快捷提交',()=>{
    for(const [text,kind] of [['用 Mureka 新增一个贝斯声部','stem'],['请用 Mureka 添加一条吉他轨。','stem'],['帮我分离鼓组','separate'],['帮我局部改词','lyrics']]){
        assert.equal(olaShortcut(text),kind,text)
    }
    for(const text of ['用 Mureka 新增贝斯，再调整混音并复听','先听一下再用 Mureka 新增一个贝斯声部','用 Mureka 新增一个贝斯声部吗？','不要用 Mureka 新增贝斯','不要分离鼓组','怎么局部改词','提取旋律到 MIDI','用 Mureka 新增一个贝斯声部，然后复听','给贝斯轨改名','配一段 MIDI 贝斯']){
        assert.equal(olaShortcut(text),undefined,text)
    }
})
test('Mureka 单声部需要选区和明确的乐器，未选区及多声部不直接提交',()=>{
    const command='用 Mureka 新增一个贝斯声部'
    const task=olaWorkbench(command,'stem','lyria',true)
    assert.equal(task.music,'mureka')
    assert.equal(task.direct,true)
    assert.deepEqual(task.parts,['Bass'])
    assert.equal(olaWorkbench(command,'stem','flowtu',false).direct,false)
    for(const command of ['不要用 Mureka 新增贝斯','用 Mureka 新增一个贝斯声部吗？','用 Mureka 新增贝斯和吉他','用 Mureka 新增贝斯，再调整混音并复听','用 Mureka 加一个声部']){
        assert.equal(olaWorkbench(command,'stem','flowtu',true).direct,false)
    }
})
test('分轨解析使用服务自己的声部，局部改词不把指令写成歌词，重绘保留原语义',()=>{
    assert.deepEqual(requestedSplitParts('帮我分离鼓组','Mureka'),['Drums'])
    assert.deepEqual(requestedSplitParts('帮我分离鼓组','Lyria'),['Drums'])
    assert.equal(olaWorkbench('帮我分离鼓组','isolate','mureka',true).action,'separate')
    for(const music of ['mureka','flowtu','lyria']){
        const draft=olaWorkbench('帮我局部改词','lyrics',music,true)
        assert.equal(draft.action,music==='mureka'?'replace':'lyrics')
        assert.equal(draft.prompt,'')
        assert.equal(draft.direct,false)
    }
    assert.equal(olaWorkbench('用 Mureka 局部改词，歌词：测试','lyrics','lyria',true).prompt,'测试')
    assert.equal(olaWorkbench('局部重绘','replace','lyria',true).action,'replace')
})

test('不支持的工作台指令不更改模型或借用其他草稿',()=>{
    assert.throws(()=>olaWorkbench('用 Mureka 替换乐器','swap','flowtu',true),/不支持/)
    assert.throws(()=>olaWorkbench('用 Lyria 做人声配伴奏','backing','mureka',true),/不支持/)
    assert.equal(olaWorkbench('用 Mureka 新增贝斯','add-part','lyria',true).action,'stem')
})
