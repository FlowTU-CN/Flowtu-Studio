import test from 'node:test'
import assert from 'node:assert/strict'
import {songText} from '../server/song-text.mjs'
import {createLyriaProvider,requestForMusic} from '../server/music-provider.mjs'
import {wavBytes} from '../src/flowtu/producer-audio.mjs'

// Synthetic words in the same Markdown structure as a Lyria song plan.
const plan=['# 小巷','> Fingerpicked guitar','> is_full_song: true','> bpm: 96','',
    '## Verse','','风过小巷','灯亮了','','## Chorus','> Add strings','','风过小巷','','## Outro'].join('\n')
const info={plan,lyrics:'风过小巷\n灯亮了\n\n风过小巷'}
const part={inlineData:{mimeType:'audio/wav',data:Buffer.from(wavBytes([new Float32Array(24000)],8000)).toString('base64')},
    thoughtSignature:'fixture-signature'}
const candidate={candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'private'},{text:plan},part]}}]}

test('a signed song exposes its public plan and sung lines separately, including a repeated chorus',async()=>{
    assert.deepEqual(songText(candidate),info)
    const provider=createLyriaProvider(()=>'test-key',async()=>Response.json(candidate))
    const result=await provider.generate({kind:'song-gen',prompt:'test',history:'signed'},new AbortController().signal,{session:'test'})
    assert.deepEqual(result.songInfo,info)
    assert.ok(result.version)
})

test('only public model text is eligible, and unfamiliar plans are not treated as lyrics',()=>{
    const steps=[{type:'user_input',content:[{text:'input'}]},{type:'model_output',content:[
        {type:'thought',text:'private'},{type:'text',thought:true,text:'hidden'},{type:'audio',text:'metadata'},
        {type:'output_text',text:plan}
    ]}]
    assert.deepEqual(songText({steps}),info)
    assert.equal(songText({candidates:[{content:{parts:[part,{thought:true,text:'hidden'}]}}]}),undefined)
    for(const text of ['Instrumental only','# Lights\n## Intro\n> Piano solo\n## Outro'])
        assert.deepEqual(songText({steps:[{type:'model_output',content:[{text}]}]}),{plan:text})
})

const parent={history:'signed',duration:20,part}
const make=(body,source=parent)=>requestForMusic(body,'lyria-4',source).contents[0].parts
const edit={kind:'replace',parent:'local',history:'signed',lyricEdit:true,start:9.25,duration:1.5,lyrics:'风又吹过\n小巷口'}

test('signed arrange can retain the full vocal without a prompt and without publishing a new lyric',()=>{
    const [original,instruction]=make({kind:'arrange',parent:'local',lyrics:'unrelated text'})
    assert.deepEqual(original,part)
    assert.match(instruction.text,/accompaniment.*vocal performance, lyrics, melody.*full duration/i)
    assert.doesNotMatch(instruction.text,/unrelated text/)
    assert.throws(()=>requestForMusic({kind:'arrange',reference:part.inlineData}),{status:400})
})

test('lyricEdit specifies only the source interval and verbatim replacement, ignoring unrelated fields',()=>{
    const [original,{text}]=make({...edit,prompt:'unrelated',style:'unrelated',guide:'unrelated',tracks:['unrelated']})
    assert.deepEqual(original,part)
    assert.match(text,/0:09\.25 to 0:10\.75/)
    assert.match(text,/original vocal melody.*singer.*rhythm.*backing/)
    assert.match(text,/outside that interval/)
    assert.ok(text.endsWith(edit.lyrics))
    assert.doesNotMatch(text,/unrelated/)
    const ordinary=make({...edit,lyricEdit:false,prompt:'new drums'})[1].text
    assert.ok(ordinary.includes('new drums')&&!ordinary.includes(edit.lyrics))
    assert.ok(make({...edit,start:19.9,duration:.1,lyrics:'字'.repeat(3000)})[1].text.endsWith('字'.repeat(3000)))
})

test('reject lyric edits without valid provenance, explicit mode, words or a complete in-bounds interval',()=>{
    for(const change of [{kind:'arrange'},{lyricEdit:'true'},{history:'off'},{lyrics:'  '},{lyrics:'字'.repeat(3001)},
        {start:undefined},{start:-1},{duration:NaN},{duration:.05},{start:19},{reference:part.inlineData}])
        assert.throws(()=>make({...edit,...change}),{status:400})
    assert.throws(()=>requestForMusic({...edit,parent:undefined,reference:part.inlineData}),{status:400})
    assert.throws(()=>requestForMusic(edit),{status:400})
})
