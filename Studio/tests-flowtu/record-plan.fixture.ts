import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {PPQN,Interpolation}=await import('@opendaw/lib-dsp')
const {ProjectSkeleton}=await import('@opendaw/studio-adapters')
const {Project}=await import('@opendaw/studio-core')
const {setMeterPoint,setTempoPoint}=await import('../src/ui/timeline/tracks/primary/conductor-points')
const {seedSongTempo}=await import('../src/flowtu/StudioConductor')
const {recordPlan}=await import('../src/flowtu/record-plan')

const env={audioContext:{currentTime:0,sampleRate:48000,
    createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
    createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})}} as never
const fresh=()=>Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
const q=PPQN.Quarter,bar=PPQN.Bar
const close=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-8,`Expected ${b}, got ${a}`)
function check(p:ReturnType<typeof fresh>,pulse:number,bars:0|1|2,lead:number,missing:number,times:number[],accents:number[]){
    const plan=recordPlan(p,pulse,bars)
    close(plan.leadPulse,lead)
    close(plan.leadSeconds,p.tempoMap.ppqnToSeconds(lead))
    close(plan.missing,missing)
    assert.equal(plan.clicks.length,times.length)
    const length=plan.missing+p.tempoMap.ppqnToSeconds(pulse)-plan.leadSeconds
    plan.clicks.forEach(({at,strong},i)=>{
        close(at,times[i])
        assert.equal(strong,accents.includes(i))
        assert.ok(at>=0&&at<length)
    })
}

const plain=fresh()
check(plain,bar+q,0,bar+q,0,[],[])
check(plain,0,2,0,4,[0,.5,1,1.5,2,2.5,3,3.5],[0,4])
check(plain,q,1,0,1.5,[0,.5,1,1.5],[3])
check(plain,bar+q,1,q,0,[0,.5,1,1.5],[3])
check(plain,bar+q/2,1,q/2,0,[.25,.75,1.25,1.75],[3])
plain.terminate()

const mixed=fresh()
setMeterPoint(mixed,0,3,4)
setMeterPoint(mixed,3*q,6,8)
setTempoPoint(mixed,2*q,60)
setTempoPoint(mixed,4*q,120)
check(mixed,3*q,1,0,0,[0,.5,1],[0])
check(mixed,6*q,2,0,0,[0,.5,1,2,2.5,3,3.25,3.5,3.75],[0,3])
check(mixed,6*q,1,3*q,0,[0,.5,1,1.25,1.5,1.75],[0])
mixed.terminate()

const ramp=fresh()
setTempoPoint(ramp,bar,60,Interpolation.Curve(.5))
const seconds=(tick:number)=>ramp.tempoMap.ppqnToSeconds(tick)
check(ramp,2*q,1,0,1,[0,.5,1,1+seconds(q)],[2])
check(ramp,bar+q,1,q,0,[q,2*q,3*q,bar].map(t=>seconds(t)-seconds(q)),[3])
ramp.terminate()

// The calibrated 0.1s intro is represented as one 1/32 bridge. Its tempo
// and tiny bar must not replace the four 100 BPM beats before the downbeat.
const pickup=fresh()
const first=pickup.editing.modify(()=>seedSongTempo(pickup,100,.1),true).unwrap()
check(pickup,first,1,0,2.3,[0,.6,1.2,1.8],[0])
check(pickup,first+q,1,0,1.7,[0,.6,1.2,1.8],[3])
check(pickup,0,1,0,2.4,[.1,.7,1.3,1.9],[0])
check(pickup,first+bar,1,first,0,[0,.6,1.2,1.8],[0])
pickup.terminate()

const intro=fresh()
const downbeat=intro.editing.modify(()=>seedSongTempo(intro,120,3),true).unwrap()
check(intro,downbeat,1,2*q,0,[0,.5,1,1.5],[0])
check(intro,downbeat,2,0,1,[0,.5,1,1.5,2,2.5,3,3.5],[0,4])
intro.terminate()
console.log('RECORD_PLAN_OK')
