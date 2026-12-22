import test from 'node:test'
import assert from 'node:assert/strict'
import {requestForMusic} from '../server/music-provider.mjs'
import {workspace,addMenu} from '../src/flowtu/WorkbenchShell.ts'
import {lyriaSongRequest,lyriaSongText,musicRoute} from '../src/flowtu/smart-music.ts'
import {workbenchEntry} from '../src/flowtu/studio-creation.ts'
import {actualWindow,planPlacement} from '../src/flowtu/lyria-actions.ts'
import {murekaWindow,murekaInput} from '../src/flowtu/mureka-workbench.ts'

test('Blank canvas, Add menu and reopened workbench offer an original song without a source',()=>{
    assert.match(workspace,/<section class="fs-empty"[^>]*>.*data-do="song-gen"/)
    assert.match(addMenu,/data-do="song-gen"/)
    for(const last of ['stem','replace','arrange','extend','separate','inspire','lyrics']){
        assert.equal(workbenchEntry(last,false),'song-gen')
        assert.equal(workbenchEntry(last,true),last)
    }
})
test('Lyrics reach both current and prompt-only Lyria servers exactly once, without a parent or audio',()=>{
    const lyrics='[Verse]\n夜航的船\n[Chorus]\n灯火很远'
    for(const [brief,words] of [['独立流行',lyrics],['',lyrics],['独立流行\n歌词：'+lyrics,''],['独立流行\n'+lyrics,lyrics]]){
        const payload=lyriaSongText(brief,words,false)
        assert.equal(payload.lyrics,lyrics)
        assert.ok(payload.prompt.endsWith('Lyrics:\n'+lyrics))
        for(const form of [payload,{prompt:payload.prompt}]){
            const request=requestForMusic({kind:'song-gen',history:'signed',...form})
            const parts=request.contents[0].parts
            assert.equal(parts.length,1)
            assert.equal(parts[0].text.split(lyrics).length,2)
        }
    }
    const purely=lyriaSongText('钢琴\n歌词：'+lyrics,lyrics,true)
    assert.equal(purely.lyrics,'')
    assert.doesNotMatch(purely.prompt,/夜航/)
    assert.match(purely.prompt,/Instrumental/)
    assert.throws(()=>lyriaSongText('x'.repeat(12000),lyrics,false),/上限/)
    const mureka=murekaInput('song-gen',{text:'Pop',lyrics,instrumental:false},undefined,false,'')
    assert.equal(mureka.lyrics,lyrics)
    assert.equal(mureka.reference,undefined)
})
test('A free song keeps the entire return at the playhead, while a range or explicit duration limits placement',()=>{
    const area={start:43,end:43},song={kind:'song-gen',start:43,duration:90}
    const free=planPlacement(song,area)
    assert.equal(free.begin,43)
    assert.deepEqual(actualWindow(free,131,true),{offset:0,target:131,trim:false})
    assert.deepEqual(actualWindow(free,131),{offset:0,target:90,trim:true})
    assert.deepEqual(actualWindow(free,57,true),{offset:0,target:57,trim:false})
    const range={...area,end:55}
    assert.deepEqual(actualWindow(planPlacement(song,range),131),{offset:0,target:12,trim:true})
    const opts={whole:false,tail:false,sourceDuration:0}
    assert.deepEqual(murekaWindow('song-gen',131,area,opts),{start:43,offset:0,target:131,trim:false})
    assert.deepEqual(murekaWindow('song-gen',131,range,opts),{start:43,offset:0,target:12,trim:true})
})

test('A playhead-only song sends neither a range nor project features to Lyria, including automatic routing',()=>{
    const song={kind:'song-gen',prompt:'Cloudless sky',lyrics:'Silence',history:'signed',hifi:true}
    const stale={start:45,bpm:135,key:'F#m',tracks:['Strings'],guide:'C to Bb',reference:{},parent:'old'}
    const wire=JSON.parse(JSON.stringify(lyriaSongRequest({...song,...stale,duration:0,contextual:false})))
    assert.deepEqual(wire,{...song,contextual:false})
    for(const request of [wire,song,{...song,bpm:135,key:'F#m',tracks:stale.tracks,guide:stale.guide}]){
        const message=requestForMusic(request).contents[0].parts[0].text
        assert.match(message,/complete original song/)
        assert.doesNotMatch(message,/Aim for|seconds|BPM|Project grid|Context tracks|C to Bb/)
    }
    const explicit=lyriaSongRequest({...song,...stale,duration:20,contextual:false})
    const timed=requestForMusic(explicit).contents[0].parts[0].text
    assert.match(timed,/Aim for 20 seconds/)
    assert.doesNotMatch(timed,/BPM|Context tracks/)
    const selected=lyriaSongRequest({...song,contextual:true,duration:8,bpm:135,key:'F#m',guide:'C to Bb'})
    const scoped=requestForMusic(selected).contents[0].parts[0].text
    assert.match(scoped,/Aim for 8 seconds/)
    assert.match(scoped,/135 BPM in F#m/)
    assert.match(scoped,/C to Bb/)
    for(const configured of [true,false]){
        const engine=configured?'lyria':'mureka'
        assert.deepEqual(musicRoute('song-gen','flowtu',undefined,{configured,mureka:{configured:true}}),
            {mode:'song-gen',engine})
    }
})
