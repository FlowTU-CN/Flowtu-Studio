// Stable wire format. Built-in DSP ships with both workers. Projects contain only
// a non-executable tag and ordinary, automatable Werkstatt parameter boxes.
function spec(id, name, base, keys, initial) {
    return {id, name, base, keys: keys.split(' '), initial, tag:'// flowtu.airwindows.v1.' + id}
}
export const airSpecs = {
    debess: spec('debess','DeBess',8,'intense sharp depth filter sense input output mix',[0,.5,.5,.5,0,.5,.5,1]),
    totape6: spec('totape6','ToTape6',16,'input soften headBump flutter output mix',[.5,.5,.5,.5,.5,1]),
    cliponly2: spec('cliponly2','ClipOnly2',24,'input output mix',[.5,.5,1])
}
export const airLabel = key => key==='headBump' ? 'Head Bump' : key[0].toUpperCase()+key.slice(1)
const all = Object.values(airSpecs)
export const airSpecForTag = tag => all.find(s => s.tag === tag)
