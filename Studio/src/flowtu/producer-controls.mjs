const whole=/全局|整首|全曲|整曲|整个工程|所有轨道|全部音轨|整[条个]?(?:音)?轨|全工程|全轨|\b(?:whole|entire|global|all tracks|full mix|project.wide|track.wide|todas? (?:las|as) pistas)\b|全体|전체/i
export const localOnly=text=>/只(?:改|在|对|调整|处理)?(?:当前|这段|这个)?选区|仅(?:改|调整|处理)?选区|(?:不(?:要)?|别|禁止).{0,4}(?:整[条个]?(?:音)?轨|整个工程|全局|全轨)|selection only|not (?:the )?(?:whole|entire)/i.test(text)
export const requestsWhole=text=>whole.test(text)&&!localOnly(text)

// Refuse a partial/wrong-channel global adjustment when the user's units and
// target are unambiguous. Do not infer a missing target from track order.
const instruments=[
    ['Bass',/贝[斯司]|\bbass\b/i],['Drums',/鼓组|鼓轨|\bdrums?\b/i],['Guitar',/吉他|\bguitars?\b/i],
    ['Piano',/钢琴|键盘|\b(?:keys|piano)\b/i],['Vocal',/人声|主唱|\bvocals?\b/i],
    ['Strings',/弦乐|\bstrings\b/i],['Synth',/合成器|\bsynth\b/i]
]
export function checkConsoleRequest(text,channels,steps){
    const fail=()=>{throw Error('请检查混音参数和效果器设置。')}
    const required=new Set()
    let fullySpecified=true
    for(const clause of text.normalize('NFKC').split(/[,，。;；、!]/)){
        const categories=instruments.filter(([,r])=>r.test(clause))
        const number=clause.match(/(?:第\s*(\d+)\s*(?:号|条)?(?:音轨|轨)|track\s*#?(\d+))/i)
        if(!number&&categories.length!==1){
            if(clause.trim()&&!/^(?:全局|调整|整个|工程|全曲|混音|操作|帮我|请|把|\s)+$/.test(clause))fullySpecified=false
            continue
        }
        const targets=channels.filter(c=>number?c.id===Number(number[1]||number[2]):c.role===categories[0][0])
        if(targets.length!==1){
            if(number&&!targets.length)fail()
            if(!/别动|不(?:要)?(?:动|改|碰)|untouched|do not touch/i.test(clause))fullySpecified=false
            continue
        }
        const params=steps.filter(s=>s.track===targets[0].id)
        if(/别动|不(?:要)?(?:动|改|碰)|保留原|不变|untouched|do not touch/i.test(clause)){
            if(params.length)fail()
            continue
        }
        let matched=false
        const requireControl=(control,value)=>{
            matched=true
            required.add(targets[0].id+'/'+control)
            if(!params.some(s=>s.control===control&&(value===undefined?s.value>0:Math.abs(s.value-value)<.001)))fail()
        }
        const db=clause.match(/(降低|调低|减少|提高|增加|调高|lower|raise|reduce|boost|down|up)\D{0,7}?(\d+(?:\.\d+)?)\s*(?:db|分贝)/i)
        if(db&&!/高频|中频|低频|阈值|eq|threshold|增益补偿/i.test(clause))
            requireControl('gainDb',Number(db[2])*(/降低|调低|减少|lower|reduce|down/i.test(db[1])?-1:1))
        const pan=clause.match(/(左|右|left|right)\D{0,5}?(\d+(?:\.\d+)?)\s*%/i)
        if(pan)requireControl('pan',Number(pan[2])*(/左|left/i.test(pan[1])?-.01:.01))
        for(const [control,pattern,add] of [
            ['compress',/(?:压缩量?|compression amount)\D{0,8}?(\d+(?:\.\d+)?)\s*(%)?(?=\s*$|[，,。])/i,/加.{0,5}压缩|compress(?:ion|or)?\b/i],
            ['reverb',/(?:混响量?|reverb amount)\D{0,8}?(\d+(?:\.\d+)?)\s*(%)?(?=\s*$|[，,。])/i,/加.{0,5}混响|add.{0,10}reverb/i]
        ]){
            const amount=clause.match(pattern)
            if(amount)requireControl(control,Number(amount[1])/(amount[2]?100:1))
            else if(add.test(clause))requireControl(control)
        }
        if(!matched||/均衡|高频|中频|低频|静音|独奏|\b(?:eq|mute|solo)\b/i.test(clause))fullySpecified=false
    }
    // A fully parsed, enumerated command does not authorize moves on other controls.
    if(fullySpecified&&required.size&&steps.some(s=>!required.has(s.track+'/'+s.control)))fail()
}

// Store only committed moves, keyed by local IDs. Never send these IDs to the model.
const readback={gainDb:'volume',pan:'panning',mute:'mute',solo:'solo'}
export function rememberConsole(settings,rows){
    return settings.flatMap(({track,control,value})=>{
        const row=rows[track-1]
        if(!row)return []
        return [{id:row.id,control,value,after:row.wire[readback[control]]}]
    })
}
const ambiguous='无法确认上次调整的音轨，请指定轨名或轨号。'
export function recallConsole(text,last,rows){
    const source=text.normalize('NFKC')
    const back=/(?:刚才|刚刚|前面|上次|上一[轮次步]|之前|刚调|刚降|刚加|刚升).{0,22}?(?:那[条个]|轨道|音轨|轨|声部)|(?:same|previous|last) (?:channel|track)|(?:track|channel) (?:you |we )?(?:just )?(?:turned|lowered|raised|panned|compressed)/i.exec(source)
    if(!back||!/(?:分贝|db\b|音量|推子|静音|声像|混响|压缩|调低|调高|降低|小一点|轻一点|大一点|\b(?:volume|pan|compress|mute|reverb)\b)/i.test(source))return
    if(/第\s*\d+\s*(?:号|条)?(?:音轨|轨)|track\s*#?\d+/i.test(source)||instruments.some(([,re])=>re.test(back[0])))return
    const ref=back[0]
    let matches=last
    const type=/降|调低|减小|压低|小声|lowered|down/i.test(ref)?'down':
        /提高|调高|增大|升|raised|up/i.test(ref)?'up':/压缩|compress/i.test(ref)?'compress':
        /混响|reverb/i.test(ref)?'reverb':/声像|移|偏|panned/i.test(ref)?'pan':/静音|muted/i.test(ref)?'mute':undefined
    if(type)matches=last.filter(s=>type==='down'?s.control==='gainDb'&&s.value<0:
        type==='up'?s.control==='gainDb'&&s.value>0:s.control===type)
    if(new Set(matches.map(m=>m.id)).size!==1)throw Error(ambiguous)
    const row=rows.find(r=>r.id===matches[0].id)
    if(!row||matches.some(m=>m.after!==undefined&&row.wire[readback[m.control]]!==m.after))throw Error(ambiguous)
    const delta=source.slice(back.index+ref.length).match(/(降(?:低)?|减(?:少)?|调低|升(?:高)?|提高|调高|增加|lower|raise|reduce|down|up)\D{0,8}?(\d+(?:\.\d+)?)\s*(?:db|分贝)/i)
    const gainDb=delta?Number(delta[2])*(/降|减|调低|lower|reduce|down/i.test(delta[1])?-1:1):undefined
    return {id:row.id,track:row.wire.track,gainDb}
}
export function checkReference(binding,steps){
    if(!binding)return
    if(!steps.length||steps.some(s=>s.track!==binding.track))throw Error(ambiguous)
    if(binding.gainDb!==undefined&&(steps.length!==1||steps[0].control!=='gainDb'||Math.abs(steps[0].value-binding.gainDb)>=.001))
        throw Error('请检查混音参数和效果器设置。')
}
