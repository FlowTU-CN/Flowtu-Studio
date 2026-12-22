import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {actualWindow,detectLyriaAction,planPlacement,requestedSeconds} from '../src/flowtu/lyria-actions.ts'
import {createLyriaProvider,requestForMusic} from '../server/music-provider.mjs'

const reference={mimeType:'audio/mpeg',data:readFileSync(new URL('../public/flowtu-simple/drums.mp3',import.meta.url)).toString('base64')}
const area={start:9.7,end:19.3}
const source={range:area,position:area.start,duration:9.6}
const input={kind:'extend',start:area.start,duration:20}

test('Tail placement uses the exact selection end and keeps the new duration independent of reference length',()=>{
    const tail=planPlacement(input,area,source,true)
    assert.deepEqual(tail,{begin:19.3,end:39.3,offset:9.6,target:20})
    const cut=actualWindow(tail,24.1)
    assert.ok(Math.abs(cut.target-14.5)<.00001)
    assert.equal(cut.trim,true)
    assert.throws(()=>actualWindow(tail,9.6),/生成结果未覆盖/)
    assert.equal(actualWindow(tail,33).target,20)
    // A tail clip can be the last few seconds of a much longer signed parent.
    const branch=planPlacement(input,area,{...source,position:-27.7,duration:47},true)
    assert.equal(branch.begin,area.end)
    assert.equal(branch.offset,47)
    assert.equal(branch.target,20)
})

test('Explicit in-range, detached file and stale source never advance a marked selection',()=>{
    for(const [ref,relative] of [[source,false],[{duration:7},true],[{...source,range:{...area,end:30}},true]]){
        const placed=planPlacement(input,area,ref,relative)
        assert.equal(placed.begin,area.start)
        assert.equal(placed.end,area.end)
    }
})

test('Absolute totals and additive requests have separate clocks. Inserting an intro or a bridge stays a full edit',()=>{
    for(const [prompt,extra] of [
        ['15秒的选区扩写到60秒',45],['Extend this 15-second clip to 1 minute and 30 seconds',75],
        ['扩写至1分30秒',75],['续写1分30秒',90],['Extend the original 15 seconds by 20 seconds',20],
        ['Extiende hasta 30 segundos',15],['Estenda até 1 minuto e 5 segundos',50],
        ['从结尾继续写 10 秒',10],['曲を延長 30秒',30],['곡을 연장 30초',30]
    ]){
        assert.equal(detectLyriaAction(prompt),'extend',prompt)
        assert.equal(requestedSeconds(prompt,'extend',15),extra,prompt)
    }
    assert.equal(requestedSeconds('扩写到10秒','extend',20),0)
    assert.equal(requestedSeconds('扩写到60秒','extend'),undefined)
    assert.equal(detectLyriaAction('插入一段桥段并延长到90秒'),'edit')
    assert.equal(detectLyriaAction('prepend a new intro to extend the song'),'edit')
    assert.equal(detectLyriaAction('insert a 15-second bridge and extend total length'),'edit')
})

test('Lyria prompts mark the hand-off in source time and retain only supported fields in each protocol',()=>{
    const params={...input,reference,sourceDuration:15,prompt:'New chorus',guide:'B7 then Em'}
    const first=requestForMusic(params)
    const signed=requestForMusic({...params,history:'signed'})
    assert.equal(first.input[0].text,signed.contents[0].parts[0].text)
    assert.match(first.input[0].text,/20 seconds .*0:15\.00 .*total of 35 seconds/)
    assert.match(first.input[0].text,/B7 then Em/)
    assert.match(first.input[0].text,/New chorus/)
    assert.deepEqual(signed.contents[0].parts[1].inlineData,reference)
    assert.deepEqual(Object.keys(signed),['contents'])
    assert.deepEqual(Object.keys(first).sort(),['input','model','store'])
})

test('An invalid tail is not charged, and content or similarity checks never trigger retries',async()=>{
    let calls=0
    const provider=createLyriaProvider(()=>'fixture',async()=>{
        ++calls
        if(calls===1)return Response.json({promptFeedback:{blockReason:'PROHIBITED_CONTENT'}})
        if(calls===2)return Response.json({candidates:[{finishReason:'RECITATION'}]})
        return Response.json({errors:[{code:'safety'}],status:'failed'})
    })
    const params={...input,reference,history:'signed',prompt:'Continue'}
    const generate=body=>provider.generate(body,undefined,{session:'test'})
    for(const duration of [0,-1,null,NaN,308,'10'])await assert.rejects(generate({...params,duration}),{status:400})
    assert.equal(calls,0)
    await assert.rejects(generate(params),/哼唱/)
    await assert.rejects(generate(params),/相似性/)
    await assert.rejects(generate({kind:'song-gen',prompt:'Piano'}),/内容检查/)
    assert.equal(calls,3)
})
