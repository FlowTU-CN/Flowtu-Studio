import {UUID} from '@opendaw/lib-std'
import {MetaData} from '@opendaw/studio-adapters'
import type {AudioUnitBox} from '@opendaw/studio-boxes'
import type {Project} from '@opendaw/studio-core'
import {readFolders, folderOrigin} from './folder-tree'

// Projects without explicit track metadata keep the original index → colour mapping.
const original = [
    ['雾蓝','#8fb7cf'],['鸢尾','#b4a4d5'],['杏仁','#dba784'],['海松','#83bdad'],
    ['蔷薇','#ce98a7'],['麦芽','#ccb579'],['苔绿','#a0b988'],['暮蓝','#879fcd'],
    ['灰紫','#ae95b6'],['茶褐','#bb9781'],['桉叶','#82aaa4'],['烟石','#a2aab6'],
    ['浅冰','#93c3cb'],['砂粉','#d5aaa0'],['雾橄榄','#b7b988'],['藤黄','#d6bb95'],
    ['湖水','#779eae'],['月白','#b4bcc3'],['石榴','#c18c8b'],['鼠尾草','#9ab5a2']
] as const
export const automaticTint=(index:number)=>original[index%original.length][1]

// Each family has two rows. The same column carries a related hue across rows.
const vivid=[
    ['珊瑚','#ff6776'],['橘光','#ff9955'],['蜜金','#ffca4e'],['青柠','#b2e64c'],['翡翠','#45dfa0'],
    ['碧海','#2dd7cf'],['晴空','#4dc1ff'],['钴蓝','#7293ff'],['电紫','#ae7aff'],['洋红','#ed72d4'],
    ['樱桃','#ed5072'],['朱砂','#ff744f'],['琥珀','#fca634'],['新叶','#7ad357'],['孔雀绿','#2bc590'],
    ['蓝珊瑚','#25bfd5'],['海蓝','#549dff'],['蓝莓','#8984fe'],['紫晶','#ce70fc'],['玫红','#f35fa8']
] as const
const soft=[
    ['樱花','#ffa8b7'],['蜜桃','#ffb98e'],['奶油','#ffe584'],['嫩芽','#d6ed8d'],['薄荷','#89e9bd'],
    ['冰川','#88ebdf'],['水蓝','#8cdcff'],['绣球','#a3bbff'],['紫藤','#c3a0ff'],['兰花','#eea3f4'],
    ['桃红','#fa8c9c'],['鲑粉','#ff9980'],['杏黄','#ffd18d'],['梨绿','#b5df82'],['青玉','#6cd9b6'],
    ['浅滩','#70d5de'],['矢车菊','#83baff'],['长春花','#a4a2ff'],['丁香','#d795ff'],['芍药','#ff9ad5']
] as const
const mist=[4,13,15,14,6,3,12,0,1,8,18,9,2,5,19,10,16,7,17,11].map(i=>original[i])
export const studioSwatches=[
    {id:'vivid',title:'鲜亮',colors:vivid},
    {id:'soft',title:'柔光',colors:soft},
    {id:'mist',title:'雾面',colors:mist}
] as const

export type PaletteId=typeof studioSwatches[number]['id']|'mixed'
export const paletteOptions=[{id:'mixed',title:'混合'},...studioSwatches] as const
const storageKey='flowtu.studio.new-track-palette.v1'
let preference:PaletteId='mixed'
try {
    const saved=localStorage.getItem(storageKey)
    preference=paletteOptions.find(p=>p.id===saved)?.id??'mixed'
}catch{/* Storage may be disabled. The preference still works within this tab. */}
export const newTrackPalette=()=>preference
export function setNewTrackPalette(id:PaletteId) {
    preference=id
    try {localStorage.setItem(storageKey,id)}catch{}
}

// Alternate hues when assigning tracks, even when several tracks arrive in a single edit.
const order=[6,8,1,4,0,7,2,5,9,3,16,18,11,14,10,17,12,15,19,13]
const families=[vivid,soft,mist]
// Start with four clear accents then a neutral. Rotate families on subsequent passes.
const mix=[0,1,0,1,2]
const sequences:Record<PaletteId,string[]>={
    vivid:order.map(i=>vivid[i][1]),
    soft:order.map(i=>soft[i][1]),
    mist:order.map(i=>mist[i][1]),
    mixed:families.flatMap((_,pass)=>order.map((i,j)=>families[(mix[j%mix.length]+pass)%families.length][i][1]))
}
export function nextStudioTint(palette:PaletteId,index:number,used:Set<string>){
    const colors=sequences[palette]
    for(let i=0;i<colors.length;i++){
        const color=colors[(index+i)%colors.length]
        if(!used.has(color))return color
    }
    return colors[index%colors.length]
}

export function studioTintMap(p:Project){
    const state=readFolders(p)
    const colors=new Map<string,string>()
    for (const folder of state.folders) for (const id of folder.members) colors.set(id,folder.color)
    for(const [id,hex] of Object.entries(state.colors))colors.set(id,hex)
    return colors
}

/** Called inside the same edit as the new instrument. No extra undo step or change on load. */
export function assignStudioTint(p:Project, unit:AudioUnitBox) {
    const state=readFolders(p), id=UUID.toString(unit.address.uuid)
    if(state.colors[id])return
    const live=p.rootBoxAdapter.audioUnits.adapters().filter(u=>!u.isOutput && UUID.toString(u.uuid)!==id)
    const used=new Set(live.map((u,i)=>(state.colors[UUID.toString(u.uuid)]??automaticTint(i)).toLowerCase()))
    // Adapters for the other instruments created in this edit may not be published yet.
    const stored=Object.values(state.colors)
    for(const hex of stored)used.add(hex.toLowerCase())
    for(const folder of state.folders)used.add(folder.color.toLowerCase())
    state.colors[id]=nextStudioTint(preference,Math.max(live.length,stored.length),used)
    MetaData.store(p.rootBox,state,folderOrigin)
}
