type Bars=0|1|2
const storageKey='flowtu.recording.v1'
let bars:Bars=2,punch=true

function apply(next:{bars?:number,punch?:boolean}){
    if(next.bars===0||next.bars===1||next.bars===2)bars=next.bars
    if(typeof next.punch==='boolean')punch=next.punch
}

try{
    const saved=JSON.parse(localStorage.getItem(storageKey)??'null')
    if(saved&&typeof saved==='object')apply(saved)
}catch{/* Keep the defaults if storage is unavailable or the entry is corrupt. */}

export function recordBars():Bars{return bars}
export function recordPunch():boolean{return punch}

export function setRecordPreferences(next:{bars?:number,punch?:boolean}):void{
    apply(next)
    try{localStorage.setItem(storageKey,JSON.stringify({bars,punch}))}
    catch{/* The current session can still use these settings. */}
}
