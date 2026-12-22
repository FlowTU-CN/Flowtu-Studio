import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import test from 'node:test'

const {buildSync}=createRequire(import.meta.resolve('vite'))('esbuild')
const {outputFiles}=buildSync({stdin:{resolveDir:fileURLToPath(new URL('../',import.meta.url)),contents:`
    export {Project} from '@opendaw/studio-core'
    export {Option,Terminable,UUID} from '@opendaw/lib-std'
    export {ProjectSkeleton} from '@opendaw/studio-adapters'
    export {PPQN} from '@opendaw/lib-dsp'
    export {songInfo,storeSongInfo,readSongTags} from './src/flowtu/SongInfo'
    export {importMedia,importStemGroup} from './src/flowtu/media-import'
    export {editLiteClip} from './src/flowtu/lite-clip-edit'
    export {liteTracks} from './src/flowtu/lite-track-edit'
`},format:'esm',bundle:true,platform:'node',write:false,loader:{'.css':'empty'},logLevel:'silent'})
globalThis.AudioWorkletNode=class {}
const {Project,ProjectSkeleton,Option,Terminable,UUID,PPQN,songInfo,storeSongInfo,readSongTags,importMedia,importStemGroup,
    editLiteClip,liteTracks}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))

const env={
    audioContext:{currentTime:0,sampleRate:48000,
        createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
        createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},
    sampleManager:{getOrCreate:uuid=>({uuid,data:Option.None,peaks:Option.None,state:{type:'idle'},
        subscribe:()=>Terminable.Empty}),register:()=>Terminable.Empty},
    soundfontManager:{getOrCreate:()=>({soundfont:Option.None,subscribe:()=>Terminable.Empty})}
}
const service=()=>({
    project:Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false})),
    hasProfile:true,engine:{position:{getValue:()=>0}},
    sampleManager:{getAudioData:async()=>undefined},
    sampleService:{importFile:async({name})=>({name,duration:6,uuid:UUID.toString(UUID.generate()),bpm:0})}
})

const bytes=(...parts)=>Buffer.concat(parts.map(x=>Buffer.from(x)))
const uint=(n,le=false)=>{const b=Buffer.alloc(4);le?b.writeUInt32LE(n):b.writeUInt32BE(n);return b}
const sync=n=>[n>>21&127,n>>14&127,n>>7&127,n&127]
function id3(version,frames){
    const body=bytes(...frames.map(([key,data])=>bytes(key,version===4?sync(data.length):uint(data.length),[0,0],data)))
    return bytes('ID3',[version,0,0],sync(body.length),body)
}
const mp3Frame=bytes([0xff,0xfb,0x90,0x64],Buffer.alloc(413))
const mp3=(...frames)=>new File([id3(4,frames),mp3Frame,mp3Frame],'external.mp3')
const example=mp3(['USLT',bytes([3],'zho\0渡口的风\r\n照亮了夜')],
    ['TXXX',bytes([3],'Music Prompt\0Warm, acoustic')],['COMM',bytes([3],'eng\0Ordinary comment')])
const tagged={lyrics:'渡口的风\n照亮了夜',prompt:'Warm, acoustic',origin:'tags'}

test('ID3 preserves lyrics, explicitly named prompts and genre, while ignoring free comments and titles',async()=>{
    assert.deepEqual(await readSongTags(example),tagged)
    const comments=mp3(['TIT2',bytes([3],'my song')],['COMM',bytes([3],'eng\0Created with a music app')])
    assert.equal(await readSongTags(comments),undefined)
    const fields=mp3(['TXXX',bytes([3],'USLT\0Lyrics via ffmpeg')],['TCON',bytes([3],'Folk')],
        ['COMM',bytes([3],'eng\0提示词：小提琴\nOther text')])
    assert.deepEqual(await readSongTags(fields),{lyrics:'Lyrics via ffmpeg',prompt:'小提琴',style:'Folk',origin:'tags'})
    assert.equal(await readSongTags(new Blob(['ID3 broken'])),undefined)
    assert.equal(await readSongTags(new Blob(['Prompt: arbitrary bytes'])),undefined)
})

test('synchronized ID3 lyrics and explicitly named comment fields',async()=>{
    const synced=bytes([3],'zho',[2,1,0],'晚风\0',uint(20),'吹过\n\0',uint(400),'渡口\0',uint(1010))
    const file=mp3(['SYLT',synced],['COMM',bytes([3],'engPrompt\0soft guitar')])
    assert.deepEqual(await readSongTags(file),{origin:'tags',lyrics:'晚风吹过\n渡口',prompt:'soft guitar'})
    const events=mp3(['SYLT',bytes([3],'eng',[2,4,0],'scene change\0',uint(0))])
    assert.equal(await readSongTags(events),undefined)
})

test('embedded ID3v2.3 in RIFF WAV uses UTF-16 lyrics and a custom field',async()=>{
    const utf=text=>Buffer.from('\ufeff'+text,'utf16le')
    const frames=id3(3,[['USLT',bytes([1],'zho',utf('\0'),utf('等最后一班船'))],['TXXX',bytes([1],utf('prompt\0'),utf('独唱'))]])
    const chunk=(id,data)=>bytes(id,uint(data.length,true),data,data.length%2?[0]:[])
    const wav=metadata=>{
        const wave=bytes('WAVE',chunk('fmt ',bytes([1,0,1,0],uint(8000,true),uint(16000,true),[2,0,16,0])),
            chunk('data',Buffer.alloc(320)),metadata)
        return new Blob(['RIFF',uint(wave.length,true),wave])
    }
    const info=chunk('LIST',bytes('INFO',chunk('ICMT',bytes('提示词：轻柔\0')),chunk('IGNR',bytes('民谣\0'))))
    assert.deepEqual(await readSongTags(wav(info)),{origin:'tags',prompt:'轻柔',style:'民谣'})
    assert.deepEqual(await readSongTags(wav(chunk('id3 ',frames))),
        {lyrics:'等最后一班船',prompt:'独唱',origin:'tags'})
})

test('FLAC Vorbis comments and M4A iTunes fields',async()=>{
    const fields=['LYRICS=副歌','MUSIC_PROMPT=guitar','COMMENT=internal note']
    const comments=bytes(uint(0,true),uint(fields.length,true),...fields.map(v=>bytes(uint(Buffer.byteLength(v),true),v)))
    const streamInfo=bytes([0x10,0,0x10,0],Buffer.alloc(6),[0x0a,0xc4,0x40,0xf0,0,0,0x10,0],Buffer.alloc(16))
    const flac=new Blob(['fLaC',Buffer.from([0,0,0,34]),streamInfo,Buffer.from([132,0,0,comments.length]),comments])
    assert.deepEqual(await readSongTags(flac),{lyrics:'副歌',prompt:'guitar',origin:'tags'})
    const box=(id,...payload)=>{
        const body=bytes(...payload)
        return bytes(uint(body.length+8),Buffer.from(id,'latin1'),body)
    }
    const field=(key,text)=>box(key,box('data',uint(1),uint(0),text))
    const tags=box('ilst',field('©lyr','the song'),field('©cmt','{"prompt":"the prompt","unknown":"ignored"}'))
    const m4a=ilst=>new Blob([box('ftyp','M4A ',uint(0),'isom'),box('mdat',Buffer.alloc(1024)),
        box('moov',box('mvhd',Buffer.alloc(12),uint(1000),Buffer.alloc(84)),box('udta',box('meta',uint(0),ilst)))])
    assert.deepEqual(await readSongTags(m4a(tags)),{lyrics:'the song',prompt:'the prompt',origin:'tags'})
    const custom=box('----',box('mean',uint(0),'com.apple.iTunes'),box('name',uint(0),'PROMPT'),
        box('data',uint(1),uint(0),'Acoustic guitar'))
    assert.deepEqual(await readSongTags(m4a(box('ilst',field('©lyr','la'),custom))),
        {lyrics:'la',prompt:'Acoustic guitar',origin:'tags'})
})

test('native import, undo, redo, duplicate, split, explicit update and reopen retain sample metadata',async()=>{
    const host=service(),p=host.project
    const id=await importMedia(host,example,{kind:'new'})
    assert.deepEqual(songInfo(p,id),tagged)
    p.editing.undo()
    assert.equal(songInfo(p,id),undefined)
    p.editing.redo()
    assert.deepEqual(songInfo(p,id),tagged)
    const copy=editLiteClip(p,id,'duplicate',0)
    const right=editLiteClip(p,id,'split',PPQN.Quarter)
    const clips=[id,copy,right]
    const analysis={lyrics:'revised',origin:'analysis'}
    p.editing.modify(()=>storeSongInfo(p,copy,{...analysis,unrelated:'not retained'}),true)
    for(const clip of clips)assert.deepEqual(songInfo(p,clip),analysis)
    p.editing.undo()
    const reopened=Project.load(env,p.toArrayBuffer())
    for(const clip of clips)assert.deepEqual(songInfo(reopened,clip),tagged)
    assert.equal(songInfo(reopened,'missing'),undefined)
    const trackId=liteTracks(p)[0].id
    const generated={prompt:'strings',lyrics:'la',origin:'studio'}
    const other=await importMedia(host,example,{kind:'existing',trackId,songInfo:generated})
    assert.deepEqual(songInfo(p,other),generated)
    assert.deepEqual(songInfo(p,id),tagged)
})

test('group import honors each supplied entry, reads missing tags and undoes all changes together',async()=>{
    const host=service(),p=host.project
    const first={lyrics:'la',prompt:'piano',origin:'studio'}
    const ids=await importStemGroup(host,[example,example],0,undefined,[],undefined,[],[],undefined,[first])
    assert.deepEqual(ids.map(id=>songInfo(p,id)),[first,tagged])
    p.editing.undo()
    assert.deepEqual(ids.map(id=>songInfo(p,id)),[undefined,undefined])
    p.editing.redo()
    assert.deepEqual(ids.map(id=>songInfo(p,id)),[first,tagged])
})

test('Studio plan and analysis stay distinct even when the source is imported twice by its content ID',async()=>{
    const host=service(),p=host.project
    const uuid=UUID.toString(UUID.generate())
    host.sampleService.importFile=async()=>({name:'song',duration:6,bpm:0,uuid})
    const original={origin:'studio',prompt:'Acoustic trio',lyrics:'Written words',style:'Folk',plan:'分'.repeat(24000)}
    const id=await importMedia(host,example,{kind:'new',songInfo:{...original,plan:original.plan+'truncated'}})
    assert.deepEqual(songInfo(p,id),original)
    const details={...original,analysisLyrics:'Heard words',analysisStyle:'Folk-pop'}
    p.editing.modify(()=>storeSongInfo(p,id,details),true)
    p.editing.undo()
    assert.deepEqual(songInfo(p,id),original)
    p.editing.redo()
    const other=await importMedia(host,example,{kind:'new'})
    const reopened=Project.load(env,p.toArrayBuffer())
    for(const clip of [id,other])assert.deepEqual(songInfo(reopened,clip),details)
})
