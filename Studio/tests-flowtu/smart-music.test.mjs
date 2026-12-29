import test from 'node:test'
import assert from 'node:assert/strict'
import {musicRoute,smartIntent,splitSongBrief} from '../src/flowtu/smart-music.ts'
import {murekaIssue,murekaWindow} from '../src/flowtu/mureka-workbench.ts'

const selected={duration:10,range:{start:9.7,end:19.7}}
const resolve=(id,extra={})=>musicRoute(id,'flowtu',{...selected,...extra})
test('An explicit task takes priority over source origin and voice guess',()=>{
    for(const [id,mode] of Object.entries({hum:'arrange',remix:'edit',backing:'stem'})){
        assert.deepEqual(resolve(id,{version:'local',voice:'instrumental'}),{mode,engine:'mureka'})
    }
    for(const source of [selected,{...selected,voice:'vocals',version:'signed'},undefined])
        assert.deepEqual(musicRoute('hum','lyria',source),{engine:'lyria',mode:'arrange'})
    assert.deepEqual(musicRoute('backing','mureka',selected),resolve('backing'))
    assert.deepEqual(musicRoute('lyrics','lyria',selected),{engine:'lyria',mode:'replace'})
    assert.deepEqual(resolve('lyrics',{version:'local'}),{engine:'lyria',mode:'replace'})
    assert.deepEqual(resolve('lyrics'),{engine:'mureka',mode:'replace'})
    assert.deepEqual(musicRoute('extend','mureka',selected),{engine:'mureka',mode:'extend'})
    assert.deepEqual(musicRoute('extend','lyria',{...selected,voice:'vocals'}),{engine:'lyria',mode:'extend'})
})
test('Only unsigned material needs inspection, and changing source changes the decision',()=>{
    assert.equal(resolve('extend').inspect,true)
    assert.equal(resolve('extend',{version:'local',voice:'vocals'}).engine,'lyria')
    assert.equal(resolve('extend',{voice:'instrumental'}).engine,'lyria')
    assert.equal(resolve('extend',{voice:'vocals'}).engine,'mureka')
    assert.equal(resolve('extend',{voice:'unknown'}).engine,'mureka')
    assert.equal(resolve('extend',{audioOrigin:'mureka-voice'}).engine,'mureka')
    assert.equal(resolve('extend',{audioOrigin:'lyria-instrument',voice:'unknown'}).engine,'lyria')
    assert.deepEqual(resolve('arrange',{voice:'vocals'}),{mode:'edit',engine:'mureka'})
    assert.equal(resolve('replace',{voice:'instrumental'}).engine,'lyria')
    assert.equal(musicRoute('song-gen','flowtu',undefined,{configured:false,mureka:{configured:true}}).engine,'mureka')
    for(const duration of [0,2.6,310])assert.ok(!resolve('extend',{duration}).inspect)
    assert.ok(!resolve('extend',{blocked:'silent'}).inspect)
})
test('Keep the timeline anchor for full songs, append only the new tail, reject invalid melody lengths',()=>{
    const opts={whole:true,tail:true,sourceDuration:10}
    const song=murekaWindow('arrange',170.687,selected.range,opts)
    assert.equal(song.start,9.7)
    assert.equal(song.target,170.687)
    assert.deepEqual(murekaWindow('extend',33,selected.range,opts),{start:19.7,offset:10,target:23,trim:true})
    for(const n of [4,61])assert.ok(murekaIssue('arrange',n))
    for(const n of [5,60])assert.equal(murekaIssue('arrange',n),undefined)
})
test('The task, theme and sung text stay separate',()=>{
    assert.deepEqual(splitSongBrief('把哼唱做成歌，夜渡\n歌词：船过桥\n灯未眠'),{text:'把哼唱做成歌，夜渡',lyrics:'船过桥\n灯未眠'})
    assert.deepEqual(splitSongBrief('make a full song\n[Verse 1]\nOn the ferry'),{text:'make a full song',lyrics:'[Verse 1]\nOn the ferry'})
    assert.equal(splitSongBrief('把这段哼唱做成一首歌').lyrics,'')
    for(const [p,id] of Object.entries({
        '把这段哼唱做成一首完整的歌，写夜里最后一班渡轮':'hum','把这段录音扩成完整歌曲':'hum',
        '扩写这段哼唱':'hum','从这段哼唱的结尾续写':'extend','从选区末尾往后接':'extend',
        '帮我给这段哼唱配个伴奏':'backing','换这句歌词':'lyrics','Remix this vocal':'remix',
        'Turn my humming into a full song':'hum','给人声配伴奏':'backing',
        '把这段哼唱做成一首歌 歌词：你会来吗？':'hum'
    }))assert.equal(smartIntent(p,true),id,p)
})
test('Questions, negative instructions and DAW controls do not start a music job',()=>{
    for(const p of ['告诉我怎么续写','这段可以扩写吗','如何把这段哼唱做成歌','先不续写','别做伴奏','这段扩写需要多少钱',
        'Remix 费用','帮我把哼唱音高调高','不要帮我配伴奏','先把这条哼唱移到开头','把这段哼唱转 MIDI',
        '复制续写轨道','这是什么？介绍下 Remix','How to extend a song','Trim the remix','Explain how to make a backing track',
        'Do not extend this song','Mute remix','export remix','分离这首歌的伴奏','试听这段续写'])assert.equal(smartIntent(p,true),undefined,p)
})
