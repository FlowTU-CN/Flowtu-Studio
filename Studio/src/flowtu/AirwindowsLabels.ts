import {studioLanguage} from './studio-language'

const languages = {en:0,'zh-CN':1,es:2,pt:3,ja:4,ko:5}
const parameters: Record<string,[string,string,string,string,string,string]> = {
    intense: ['Intensity','强度','Intensidad','Intensidade','強さ','강도'],
    sharp: ['Sharpness','锐度','Nitidez','Nitidez','鋭さ','선명도'],
    depth: ['Depth','深度','Profundidad','Profundidade','深さ','깊이'],
    filter: ['Filter','滤波','Filtro','Filtro','フィルター','필터'],
    sense: ['Listen Δ','差值监听','Oír Δ','Ouvir Δ','差分試聴','차이 듣기'],
    soften: ['Soften','柔化','Suavizar','Suavizar','ソフト','부드럽게'],
    headBump: ['Head bump','低频隆起','Realce grave','Graves','低域の強調','저역 강조'],
    flutter: ['Flutter','抖晃','Fluctuación','Flutuação','揺らぎ','흔들림'],
    input: ['Input','输入','Entrada','Entrada','入力','입력'],
    output: ['Output','输出','Salida','Saída','出力','출력'],
    mix: ['Dry / Wet','干湿比','Mezcla','Mistura','ミックス','믹스'],
}

export const airParamName = (key:string,fallback:string):string =>
    Object.hasOwn(parameters,key) ? parameters[key][languages[studioLanguage()]] : fallback
