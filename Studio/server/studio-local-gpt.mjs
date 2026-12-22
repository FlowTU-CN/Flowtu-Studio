import {readFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'

// Only the local Vite host opts into the owner's file. Do not load into process.env
// or the guest proxy, which shares this machine and uses per-session tokens.
export function localPlanner(){
    try{return readFileSync(join(homedir(),'.config/flowtu-workbench/ola-default'),'utf8').trim()==='gpt'?'gpt':''}
    catch{return ''}
}
export function localGptKey(){
    if(process.env.FLOWTU_GPT_KEY?.trim())return process.env.FLOWTU_GPT_KEY.trim()
    try{return readFileSync(join(homedir(),'.config/flowtu-workbench/gpt.key'),'utf8').trim()}catch{return ''}
}
