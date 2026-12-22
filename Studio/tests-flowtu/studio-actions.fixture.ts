import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {Option,Terminable}=await import('@opendaw/lib-std')
const {ProjectSkeleton,InstrumentFactories}=await import('@opendaw/studio-adapters')
const {Project}=await import('@opendaw/studio-core')
const {studioAction}=await import('../src/flowtu/StudioActions')
const {liteTracks}=await import('../src/flowtu/lite-track-edit')
const env={
    audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
        createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},
    sampleManager:{getOrCreate:(uuid:unknown)=>({uuid,data:Option.None,peaks:Option.None,state:{type:'idle'},
        invalidate(){},subscribe:()=>Terminable.Empty}),record(){},invalidate(){},remove(){},register:()=>Terminable.Empty},
    soundfontManager:{getOrCreate:()=>({soundfont:Option.None,subscribe:()=>Terminable.Empty})}
} as never
const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
p.editing.modify(()=>{
    for(const name of ['电钢琴','鼓组','贝斯','吉他左','吉他右']){
        const {audioUnitBox}=p.api.createInstrument(InstrumentFactories.Tape,{name})
        audioUnitBox.volume.setValue(-6)
    }
},true)
const rows=liteTracks(p)
const state=()=>rows.map(r=>({mute:r.unit.box.mute.getValue(),solo:r.unit.box.solo.getValue(),db:r.unit.box.volume.getValue()}))
const played:string[]=[]
const act=(s:string,selected?:string,playing=false)=>studioAction(p,s,selected,cmd=>played.push(cmd),playing)
const initial=state()
assert.match(act('请帮我把贝斯轨静音。',rows[0].id)!,/1 条音轨/)
assert.deepEqual(state().map(a=>a.mute),[false,false,true,false,false])
assert.match(act('别静音第一轨')!,/未改变/)
assert.match(act('别把所有轨道都取消静音')!,/未改变/)
assert.match(act('不要独奏第 1 轨')!,/未改变/)
assert.match(act('是否需要静音第 1 轨？')!,/未改变/)
assert.match(act("don't mute track 2")!,/未改变/)
assert.deepEqual(state().map(a=>a.mute),[false,false,true,false,false])
assert.match(act('全部取消静音')!,/5 条音轨/)
assert.deepEqual(state(),initial)
p.editing.undo()
assert.equal(state()[2].mute,true)
p.editing.undo()
assert.deepEqual(state(),initial)

act('第2轨降低3dB')
assert.deepEqual(state().map(a=>a.db),[-6,-9,-6,-6,-6])
act('请把第二条音轨音量调到 −7.5 分贝')
assert.equal(state()[1].db,-7.5)
act('把鼓组轨的音量调高1.5dB')
assert.deepEqual(state(),initial)
act('独奏第 1 轨')
assert.deepEqual(state().map(a=>a.solo),[true,false,false,false,false])
act('取消全部独奏')
assert.deepEqual(state(),initial)
act('mute track 2')
assert.equal(state()[1].mute,true)
act('unmute track 2')
assert.deepEqual(state(),initial)
act('静音',rows[3].id)
assert.equal(state()[3].mute,true)
act('当前轨道取消静音',rows[3].id)
assert.deepEqual(state(),initial)
for(const phrase of ['静音吉他轨','第 0 轨静音','独奏第99轨','所有贝斯轨静音','静音第2轨和第4轨','静音第2轨，然后独奏第一轨',
                    '静音第 2 轨，独奏全部','静音第 1 轨 3dB','把贝斯轨音量降到 3dB 后静音','将钢琴轨调到 +19 dB','静音','第2轨降低 -4dB']){
    assert.throws(()=>act(phrase),Error,phrase)
    assert.deepEqual(state(),initial)
}
assert.equal(act('写一段贝斯独奏'),undefined)
assert.equal(act('生成鼓组 MIDI'),undefined)
assert.equal(act('简单一点'),undefined)
assert.equal(act('帮我配一段贝斯'),undefined)
act('播放',undefined,true)
act('暂停',undefined,false)
assert.deepEqual(played,[])
act('播放')
act('暂停',undefined,true)
act('请帮我撤销')
assert.deepEqual(played,['play','play','undo'])
p.terminate()
console.log('STUDIO_ACTIONS_OK')
