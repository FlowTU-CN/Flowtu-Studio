import {studioCaptions,studioLanguage,studioLanguages,type StudioLanguage} from './studio-language'
import captions from './workbench-captions.json'
import {nightCopy} from './NightFerryDemo'

// Keep one source for each phrase. A few older components write captions in
// English, newer ones in Chinese. Never match translations by a user substring.
const all=new Map<string,readonly string[]>()
const norm=(s:string)=>s.trim().replace(/\s+/g,' ')
for(const row of studioCaptions.values()){
    if(row[0].includes('{'))continue
    all.set(norm(row[0]),row)
    if(!all.has(norm(row[1])))all.set(norm(row[1]),row)
}
const locales=Object.keys(studioLanguages) as StudioLanguage[]
// A loading message or notification can survive several language switches.
for(const key of ['loading','ready','retry','changed'] as const){
    const row=locales.map(id=>nightCopy[id][key])
    for(const text of row)all.set(norm(text),row)
}

const nightFields=new Map<string,'title'|'guitar'|'drums'|'bass'|'piano'>()
for(const key of ['title','guitar','drums','bass','piano'] as const){
    for(const id of locales)nightFields.set(nightCopy[id][key],key)
}
export function nightLabel(source:string,language=studioLanguage()):string{
    const key=nightFields.get(source)
    return key?nightCopy[language][key]:caption(source,language)
}
const fields=/%([1-5])/g
const templates:{parts:string[],rows:readonly string[],weight:number}[]=[]
for(const [key,rows] of Object.entries(captions)){
    if(!/%[1-5]/.test(key)){all.set(norm(key),rows);continue}
    // Match with indexOf, never interpolate a filename, project title or
    // model response into an executable regexp.
    const parts=norm(key).split(/%[1-5]/)
    templates.push({parts,rows,weight:parts.join('').length})
}
templates.sort((a,b)=>b.weight-a.weight)
function match(s:string,parts:string[]){
    if(!s.startsWith(parts[0])||!s.endsWith(parts.at(-1)!))return
    let at=parts[0].length
    const values:string[]=[]
    for(let i=1;i<parts.length;i++){
        const part=parts[i],p=i===parts.length-1?s.length-part.length:s.indexOf(part,at+1)
        if(p<=at)return
        values.push(s.slice(at,p))
        at=p+part.length
    }
    return values
}
const cache=new Map<string,string>()
const timeOrValue=/^[.\d\s:\-+–—%/×·#♯♭]+(?:\s*(?:dB|Hz|ms|BPM|s))?$/i
const preserveNames=new Set(['片段操作 · ','Resize track height · ','Options for ','Select ','Edit ','Imported ','Importing ','将上传至 '])
const namedTemplates=templates.filter(({parts})=>parts.length===2&&(
    preserveNames.has(parts[0])||parts[1].startsWith(' · 单击选中片段')||parts[1]===' added to Assets'))
function translate(s:string,index:number,depth=0):string{
    const direct=all.get(s)
    if(direct)return direct[index]
    if(s.length>1100||!s||depth>3||timeOrValue.test(s))return s
    const prefixed=s.match(/^((?:Error: |(?:[AP]M )?\d{1,2}:\d\d:\d\d(?: [AP]M)? ))(.+)$/)
    if(prefixed)return prefixed[1]+translate(prefixed[2],index,depth+1)
    const command=s.match(/^((?:⌘|Ctrl)\s*\+\s*)(单击归零)$/)
    if(command)return command[1]+translate(command[2],index,depth+1)
    const progress=s.match(/^(.+…) (\d+ \/ \d+)$/)
    if(progress)return translate(progress[1],index,depth+1)+' '+progress[2]
    if(s.startsWith('✓ '))return '✓ '+translate(s.slice(2),index,depth+1)
    if(s==='1 小节')return ['1 bar',s,'1 compás','1 compasso','1 小節','1마디'][index]
    const semitones=s.match(/^([+−-]?1) 半音$/)
    if(semitones)return semitones[1]+[' semitone',' 半音',' semitono',' semitom',' 半音','반음'][index]
    if(s==='1 秒')return ['1 s',s,'1 s','1 s','1 秒','1초'][index]
    if(/^(工程 |估计 ).+ BPM · /.test(s))return s.split(' · ').map(k=>translate(k,index,depth+1)).join(' · ')
    if(s.startsWith('选区 ')&&s.includes(' · ')){
        const end=s.indexOf(' · ')
        return translate(s.slice(0,end),index,depth+1)+' · '+translate(s.slice(end+3),index,depth+1)
    }
    for(const {parts,rows} of templates){
        const args=match(s,parts)
        if(!args)continue
        return rows[index].replace(fields,(_,id)=>{
            const value=args[Number(id)-1]??''
            if(!value||preserveNames.has(parts[0])||!parts[0]&&parts[1]?.startsWith(' · 单击'))return value
            return translate(value,index,depth+1)
        })
    }
    const shortcut=s.match(/^(.*) (\([A-Z]\))$/)
    if(shortcut)return translate(shortcut[1],index,depth+1)+' '+shortcut[2]
    if(s.includes(' · '))return s.split(' · ').map(k=>translate(k,index,depth+1)).join(' · ')
    if(s.includes('、'))return s.split('、').map(k=>translate(k,index,depth+1)).join(index===1||index===4?'、':', ')
    if(s.includes('。')&&!s.endsWith('。')||s.indexOf('。')!==s.lastIndexOf('。'))
        return s.split(/(?<=。)/).map(k=>translate(k,index,depth+1)).join(index===1||index===4?'':' ')
    return s
}

export function caption(source:string,language=studioLanguage()):string{
    if(!source||source.length>1200||timeOrValue.test(source))return source
    if(source.includes('\n'))return source.split('\n').map(line=>caption(line,language)).join('\n')
    const index=locales.indexOf(language),key=norm(source)
    if(!key)return source
    const direct=all.get(key)
    // Match named actions before normalizing their arguments. Keep spaces,
    // punctuation, currency signs and words like “Save” exactly as entered.
    if(!direct){
        const raw=source.trim()
        for(const {parts,rows} of namedTemplates){
            const args=match(raw,parts)
            if(args)return source.replace(raw,()=>rows[index].replace(fields,()=>args[0]))
        }
    }
    const cacheKey=index+'\n'+key
    let next=direct?.[index]??cache.get(cacheKey)
    if(next===undefined){
        next=translate(key,index)
        if(cache.size>=1024)cache.clear()
        // Only memoize recognized captions. Don't retain arbitrary status text.
        if(next!==key&&key.length<128)cache.set(cacheKey,next)
    }
    return next===key?source:source.replace(source.trim(),()=>next)
}
