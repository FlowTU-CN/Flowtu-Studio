import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {Option,Terminable,UUID}=await import('@opendaw/lib-std')
const {ProjectSkeleton,AudioRegionBoxAdapter}=await import('@opendaw/studio-adapters')
const {Project}=await import('@opendaw/studio-core')
const {importMedia}=await import('../src/flowtu/media-import')
const {liteTracks}=await import('../src/flowtu/lite-track-edit')
const {timelineLanes}=await import('../src/flowtu/TimelineLanes')
const {clipTint,pinClipTint}=await import('../src/flowtu/clip-tint')
const env={
    audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
        createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},
    sampleManager:{getOrCreate:(uuid:unknown)=>({uuid,data:Option.None,peaks:Option.None,state:{type:'idle'},
        invalidate(){},subscribe:()=>Terminable.Empty}),record(){},invalidate(){},remove(){},register:()=>Terminable.Empty},
    soundfontManager:{getOrCreate:()=>({soundfont:Option.None,subscribe:()=>Terminable.Empty})}
} as never
const project=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
const sample={name:'Tone',uuid:UUID.toString(UUID.generate()),duration:.5,bpm:0}
const service={hasProfile:true,project,engine:{position:{getValue:()=>0}},
    sampleService:{importFile:async()=>sample},sampleManager:{getAudioData:async()=>{}}} as never
const file=new File(['decoded'],'Tone.wav')
for(let track=0;track<8;track++){
    const id=await importMedia(service,file,{kind:'new'},0)
    const row=liteTracks(project).find(r=>r.clips.some(c=>c.id===id))!
    project.editing.modify(()=>{
        const first=row.clips[0].region
        for(let index=1;index<12;index++)first.copyTo({position:index*first.duration*2})
    },true)
}

// Minimal rendering harness: count any allocation, repaint, or dropped subscription.
let mounted=0, released=0, canvases=0, paints=0, heads=0, releasedHeads=0
class Node {
    className=''
    dataset:Record<string,string>={}
    attrs=new Map<string,string>()
    style={
        left:'',properties:new Map<string,string>(),
        setProperty(name:string,value:string){this.properties.set(name,value)},
        removeProperty(name:string){this.properties.delete(name)}
    }
    children:Node[]=[]
    parent?:Node
    clientWidth=100
    clientHeight=50
    classList={
        contains:(name:string)=>this.className.split(' ').includes(name),
        toggle:(name:string,on:boolean)=>{
            if(on!==this.classList.contains(name))this.className=on?this.className+' '+name:this.className.replace(' '+name,'')
        }
    }
    get firstElementChild(){return this.children[0]??null}
    get nextElementSibling():Node|null{return this.parent?.children[this.parent.children.indexOf(this)+1]??null}
    insertBefore(node:Node,before:Node|null){
        node.remove()
        if(before)assert.ok(this.children.includes(before))
        this.children.splice(before?this.children.indexOf(before):this.children.length,0,node)
        node.parent=this
    }
    remove(){
        if(this.parent)this.parent.children.splice(this.parent.children.indexOf(this),1)
        this.parent=undefined
    }
    append(...nodes:Node[]){nodes.forEach(n=>this.insertBefore(n,null))}
    prepend(node:Node){this.insertBefore(node,this.firstElementChild)}
    replaceChildren(...nodes:Node[]){this.children=[];this.append(...nodes)}
    setAttribute(k:string,v:string){this.attrs.set(k,v)}
    getAttribute(k:string){return this.attrs.get(k)}
    closest(){return null}
    getContext(){paints++;return {clearRect(){},fillRect(){}}}
}
const frames=new Map<number,()=>void>()
let frame=0
Object.assign(globalThis,{
    devicePixelRatio:1,
    document:{createElement:(tag:string)=>{if(tag==='canvas')canvases++;return new Node()},createElementNS:()=>new Node()},
    getComputedStyle:()=>({color:'#eee'}),
    window:{addEventListener(){},removeEventListener(){}},
    ResizeObserver:class {observe(){mounted++} unobserve(){released++} disconnect(){}},
    requestAnimationFrame:(cb:()=>void)=>{frames.set(++frame,cb);return frame},
    cancelAnimationFrame:(id:number)=>frames.delete(id)
})
const container=new Node(), views=new Map<string,HTMLElement>()
const lanes=timelineLanes(container as never,views,{
    head(_p,_r,_i,_l,_wrapper,owner){heads++;owner.own({terminate(){releasedHeads++}});return new Node() as never},
    automation(){return [new Node(),new Node()] as never}, activate(){},clock:String
})
const refresh=(rows=liteTracks(project))=>{
    lanes.update(project,rows,40,rows[0]?.id,new Map(),0)
    const queued=[...frames.values()]
    frames.clear()
    queued.forEach(f=>f())
}
refresh()
const rows=liteTracks(project)
assert.equal(rows.length,8)
assert.equal(canvases,96)
assert.equal(paints,96)
const lane=container.children[0].children[1], button=lane.children[0]
const {region}=rows[0].clips[0]
assert.ok(region instanceof AudioRegionBoxAdapter)
for(let i=0;i<100;i++){
    project.regionSelection.deselectAll()
    project.regionSelection.select(rows[0].clips[i%2].region)
    refresh()
    assert.equal(button.children.find(n=>n.className==='ft-st-handle')?.getAttribute('aria-pressed'),String(i%2===0))
    assert.equal(button.dataset.selected,String(i%2===0))
    assert.equal(button.children.filter(n=>n.className==='ft-st-clip-menu').length,1)
}
assert.equal(canvases,96)
assert.equal(paints,96)
assert.equal(heads,8)
project.editing.modify(()=>rows[1].unit.box.solo.setValue(true),true)
refresh()
assert.ok(button.classList.contains('is-muted'))
assert.equal(paints,96)
project.editing.undo()
refresh()
assert.ok(!button.classList.contains('is-muted'))
project.editing.modify(()=>region.gain.setValue(-3),true)
refresh()
assert.equal(paints,97)
project.editing.modify(()=>region.fading.inField.setValue(120),true)
refresh()
assert.equal(paints,98)
project.editing.modify(()=>region.position+=24,true)
refresh()
assert.notEqual(button.style.left,'0%')
assert.equal(lane.children[0],button)
assert.equal(canvases,96)
assert.equal(clipTint(region),undefined)
project.editing.modify(()=>{
    pinClipTint(region,'invalid')
    pinClipTint(region,'#4380ec')
},true)
refresh()
assert.equal(clipTint(region),'#4380ec')
assert.equal(button.style.properties.get('--tint'),'#4380ec')
assert.ok(!lane.children[1].style.properties.has('--tint'))
project.editing.undo()
refresh()
assert.equal(clipTint(region),undefined)
assert.ok(!button.style.properties.has('--tint'))
project.editing.redo()
refresh()
assert.equal(button.style.properties.get('--tint'),'#4380ec')
assert.equal(canvases,96)
refresh([...rows].reverse())
assert.equal(container.children[7].children[1],lane)
refresh(rows.slice(1))
assert.equal(released,12)
assert.equal(views.size,7)
lanes.clear()
assert.equal(views.size,0)
assert.equal(container.children.length,0)
assert.equal(releasedHeads,heads)
assert.equal(mounted,released)
project.editing.modify(()=>region.gain.setValue(0),true)
assert.equal(frames.size,0)
project.terminate()
console.log('TIMELINE_LANES_OK')
