// Integer milliseconds keep the labels exact across minute and hour boundaries.
const intervals=[
    1,2,5,10,20,50,100,200,500,
    1000,2000,5000,10000,15000,30000,
    60000,120000,300000,600000,900000,1800000,
    3600000,7200000,10800000,21600000,43200000
]
const day=86400000
const pad=(value:number)=>String(value).padStart(2,'0')
export function elapsedLabel(ms:number){
    const seconds=Math.floor(ms/1000),minutes=Math.floor(seconds/60)
    const prefix=minutes<60?String(minutes):Math.floor(minutes/60)+':'+pad(minutes%60)
    const fraction=ms%1000?'.'+String(ms%1000).padStart(3,'0').replace(/0+$/,''):''
    return prefix+':'+pad(seconds%60)+fraction
}

export function timeStepMs(width:number,extent:number,available:number){
    // Leave room for hour labels with milliseconds. Even an implausibly
    // large viewport should never allocate the entire zoomed project.
    const gap=Math.max(extent>=3600&&width/extent>=600?78:60,Math.min(width,3*available)/2048)
    const minimum=gap*(extent*1000)/width
    return intervals.find(interval=>interval>=minimum)??Math.ceil(minimum/day)*day
}

// Only attract the pointer to nearby time ticks. Away from them the seconds
// strip is continuous, even when the musical grid is set to whole bars.
export function timeAtTick(seconds:number,stepMs:number,pixelsPerSecond:number){
    const nearest=Math.round(seconds*1000/stepMs)*stepMs/1000
    return Math.abs(seconds-nearest)*pixelsPerSecond<=5?nearest:seconds
}

/** Absolute sheet coordinates, with one spare viewport on each side. */
export function timeMarks(width:number,extent:number,left:number,available:number):{x:number,label:string}[]{
    const duration=extent*1000
    if(![width,duration,left,available].every(Number.isFinite)||width<=0||duration<=0||available<=0||
        width>Number.MAX_SAFE_INTEGER||duration>Number.MAX_SAFE_INTEGER)return []
    const scroll=Math.max(0,Math.min(left,width-available))
    const from=Math.max(0,scroll-available),to=Math.min(width,scroll+2*available)
    const step=timeStepMs(width,extent,available)
    const spacing=width*step/duration
    if(!Number.isFinite(spacing)||spacing<=0)return []
    const marks:{x:number,label:string}[]=[]
    for(let i=Math.ceil(from/spacing);i*spacing<=to&&i*spacing<width;i++){
        marks.push({x:i*spacing,label:elapsedLabel(i*step)})
    }
    return marks
}
