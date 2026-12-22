type AirId = 'debess'|'totape6'|'cliponly2'
type AirSpec = {id:AirId, name:string, base:number, keys:string[], initial:number[], tag:string}
export const airSpecs:Record<AirId,AirSpec>
export const airLabel:(key:string)=>string
export const airSpecForTag:(tag:unknown)=>AirSpec|undefined
