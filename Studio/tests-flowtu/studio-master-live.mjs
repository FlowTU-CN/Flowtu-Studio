import assert from 'node:assert/strict'

// The real-time fixture uses a 637 Hz sine, 0.5 / 0.25, sampled at 48 kHz.
// Its natural maximum adjacent-sample difference is ~0.0417 on the left.
export async function checkMaster({p,bass,engine,outputs,peaks,waitFrames,processBlock,addTrack}) {
    p.editing.modify(()=>bass.box.mute.setValue(false))
    await waitFrames(8)
    const [left,right]=outputs[0]
    const measure=async action=>{
        let last=left.at(-1), step=0, peak=0
        action()
        for (let i=0;i<12;i++) {
            await new Promise(resolve=>setImmediate(resolve))
            processBlock()
            for (const sample of left) {
                step=Math.max(step,Math.abs(sample-last))
                peak=Math.max(peak,Math.abs(sample))
                last=sample
            }
        }
        return {step,peak}
    }
    const seek=seconds=>engine.setPosition(p.tempoMap.secondsToPPQN(seconds))
    const start=await measure(()=>{seek(.872);engine.play()})
    const jump=await measure(()=>seek(.391))
    const pause=await measure(()=>engine.stop())
    await waitFrames(6)
    const resume=await measure(()=>engine.play())
    const stop=await measure(()=>engine.stop(true))
    assert.ok(left.every(x=>x===0))
    for (const edge of [start,jump,resume]) assert.ok(edge.peak>.49,JSON.stringify(edge))
    engine.play()
    await waitFrames(6)
    const mute=await measure(()=>p.editing.modify(()=>bass.box.mute.setValue(true)))
    await waitFrames(5)
    assert.ok(left.every(x=>x===0))
    const unmute=await measure(()=>p.editing.modify(()=>bass.box.mute.setValue(false)))
    assert.ok(unmute.peak>.49)
    engine.stop(true)
    await waitFrames(6)
    // Four identical tracks sum to 2.0 / 1.0. Overload should remain visible on
    // the pre-protection meter while actual device samples stay in bounds.
    p.editing.modify(()=>{for(let i=0;i<3;i++) addTrack('Layer '+i)})
    await waitFrames(12)
    engine.play()
    await waitFrames(18)
    const peak=Math.max(...left.map(Math.abs))
    assert.ok(peaks.master[0]>5.9)
    for (const edge of [start,jump,pause,resume,stop,mute,unmute]) assert.ok(edge.step<.065,JSON.stringify(edge))
    assert.ok(peak>.98 && peak<=1)
    for (let i=0;i<left.length;i++) assert.ok(Math.abs(left[i]-2*right[i])<1e-6)
}
