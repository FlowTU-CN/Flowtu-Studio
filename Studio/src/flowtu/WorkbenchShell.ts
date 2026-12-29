const symbols={
    back:'M20 12H4m7-7-7 7 7 7',
    movie:'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM2 9h20M6 4l3 5M13 4l3 5m-6 3v5l5-2.5Z',
    dialogue:'M4 4h16a1.5 1.5 0 0 1 1.5 1.5V15a1.5 1.5 0 0 1-1.5 1.5h-8L6 21v-4.5H4A1.5 1.5 0 0 1 2.5 15V5.5A1.5 1.5 0 0 1 4 4ZM7 9.5v1.4M10.3 7v6.4M13.7 8v4.4M17 9v2.4',
    gearStudio:'M10 3h4l.8 2.5 2 .9 2.5-.7 2 3.5-1.8 1.9v2l1.8 1.9-2 3.5-2.5-.7-2 .9L14 21h-4l-.8-2.5-2-.9-2.5.7-2-3.5 1.8-1.9v-2L2.7 9l2-3.5 2.5.7 2-.9ZM15.2 12a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 0 1 6.4 0',
    // Rail icons use an 18-point optical box with a shared rounded stroke.
    shelf:'M3 5.1q0-1.1 1.1-1.1h1.8Q7 4 7 5.1v13.8Q7 20 5.9 20H4.1Q3 20 3 18.9ZM10.5 4v16M14 5.2l3.3-.9 3.8 14.6-3.3.9zM3.2 8h3.6',
    musicBench:'M8 17.7V6.2L15 4.7M8 10l5.2-1.1M8 17.7c0 3.6-6.1 4.3-6.1 1s6.1-4.3 6.1-1ZM19 10.2V16c0 3.6-6.1 4.3-6.1 1s6.1-4.3 6.1-1M19.2 1.8q.6 3.1 3.3 3.5-2.7.5-3.3 3.5-.6-3-3.3-3.5 2.7-.4 3.3-3.5Z',
    separateWave:'M2.5 10v4M5.8 7v10M9.1 10v4M12 12c4.1 0 1.2-6 5.3-6h4.2M12 12c4.1 0 1.2 6 5.3 6h4.2m-2.3-2.3 2.3 2.3-2.3 2.3M19.2 3.7 21.5 6l-2.3 2.3',
    addWave:'M3 11v4m4-8v12m4-15v18m4-11v6m4-5v2M18.5 2v6M15.5 5h6',
    snippet:'M7 4H5Q3 4 3 6v12q0 2 2 2h2M17 4h2q2 0 2 2v12q0 2-2 2h-2M8 11v2m4-5v8m4-6v4',
    timbre:'M12.5 7V6a3.5 3.5 0 0 0-7 0v5a3.5 3.5 0 0 0 7 0V9.8M2.5 11a6.5 6.5 0 0 0 13 0M9 17.5V21m-3 0h6M16 5.5a5 5 0 0 1 1.3 2.8M19.1 3a9.4 9.4 0 0 1 2.3 11',
    cabinet:'M8 5V4q0-1.4 1.5-1.4h5Q16 2.6 16 4v1M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM3 10h18M6 7.5h.2m2.9 0h.2m8.2 0H18M15.3 15.5a3.3 3.3 0 1 1-6.6 0 3.3 3.3 0 1 1 6.6 0Z',
    community:'M4 10V5h5M15 5h5v5M4 14v5h5M20 14v5h-5M8 11v2m4-5v8m4-6v4',
    device:'M15.7 14v5.2q0 2.2-2.2 2.2H6.2Q4 21.4 4 19.2V4.8q0-2.2 2.2-2.2h7.3M8.5 18.3h2.7m.9-7.5h.1M12 7a3.8 3.8 0 0 1 3.8 3.8M12 3.9a6.9 6.9 0 0 1 6.9 6.9',
    muse:'M20.9 10.8v3.8a4 4 0 0 1-4 4H11L6 21.5v-3.1a4 4 0 0 1-3-3.8V8.9a4 4 0 0 1 4-4h5M7.6 11v2m3.3-4.3v6.6m3.3-4.3v2M19 1.6q.6 3.1 3.3 3.7Q19.5 6 19 9q-.6-3-3.3-3.7Q18.4 4.7 19 1.6Z',
    collaborate:'M12.2 8a3.6 3.6 0 1 1-7.2 0 3.6 3.6 0 0 1 7.2 0ZM2 19.5c.1-3.5 2.8-5.5 6.6-5.5s6.5 2 6.6 5.5ZM15.5 4.8a3.35 3.35 0 1 1 0 6.7M17.4 14.3q4.5 1.1 4.6 5.2h-3.8',
    pen:'M4 16 16 4q2-2 4 0t0 4L8 20l-5 1zM14 6l4 4',
    duplicate:'M9 9h12v12H9zM5 15H3V3h12v2M12 15h6m-3-3v6',
    copy:'M9 9h12v12H9zM5 15H3V3h12v2',
    paste:'M8 5H4v16h16V5h-4M8 3h8v5H8zM8 13h8M8 17h5',
    trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
    send:'M12 20V4m-7 7 7-7 7 7',
    history:'M3 11a9 9 0 1 1 3 8M3 5v6h6m3-4v6l4 2',
    up:'M6 14l6-6 6 6',
    sliders:'M4 6h3m4 0h9M4 12h9m4 0h3M4 18h5m4 0h7M8 4v4m8 2v4m-6 2v4',

    home:'M2.8 10.4 11 3.5q1-.9 2 0l8.2 6.9M5.2 9.2v9.6q0 1.8 1.8 1.8h3v-6.2h4v6.2h3q1.8 0 1.8-1.8V9.2',
    mark:'M1 12h2l2-6 2 12 3-15 3 18 3-15 2 12 2-6h3',
    wave:'M2 10v4m4-8v12m4-15v18m4-14v10m4-13v16m4-11v6',
    band:'M3 8v8m4-12v16m4-13v10m4-8 6 3-6 3z',
    speaker:'M7 2.8h10A2.3 2.3 0 0 1 19.3 5v14a2.3 2.3 0 0 1-2.3 2.2H7A2.3 2.3 0 0 1 4.7 19V5A2.3 2.3 0 0 1 7 2.8ZM12 6.4v.4m4 7.2a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
    voice:'M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 21v-2a7 5 0 0 1 14 0v2m1-15q3 3 0 6m3-9q5 6 0 12',
    bubble:'M3 5h18v13H11l-5 4v-4H3zM8 10v2l2-2m4 0v2l2-2',
    apps:'M5 3.5h4Q10 3.5 10 5v4q0 1-1 1H5Q3.5 10 3.5 9V5Q3.5 3.5 5 3.5ZM14 5q0-1.5 1.5-1.5h4q1 0 1 1.5v4q0 1-1 1h-4Q14 10 14 9ZM5 14h4q1 0 1 1v4q0 1.5-1 1.5H5q-1.5 0-1.5-1.5v-4q0-1 1.5-1Zm9 1q0-1 1-1h4q1.5 0 1.5 1v4q0 1.5-1.5 1.5h-4q-1 0-1-1.5Z',
    crown:'M2 6l5 4 5-7 5 7 5-4-3 12H5zM6 21h12',
    library:'M4 4.5v15m4-15v15m4-15v15m3-14.5 5 14',
    isolate:'M3 12h6c5 0 3-7 8-7h4m-3-3 3 3-3 3M9 12c5 0 3 7 8 7h4m-3-3 3 3-3 3',
    stem:'M3 4h18M3 20h18M3 11v2m4-5v8m5-10v12m5-10v8m4-5v2',
    sample:'M6 5q-6 7 0 14M18 5q6 7 0 14M8 10v4m4-8v12m4-8v4',
    amp:'M3 6h18v14H3ZM8 6V3h8v3M3 10h18M6 8h.2m3 0h.2m3 0h.2M8 13l-3 4m7-4-3 4m7-4-3 4m6-4-3 4',
    cloud:'M2 12v3m3-6v7m3-9v10m3-11v11h7a4 4 0 1 0-1-8 6 6 0 0 0-6-3',
    phone:'M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1M11 19h2',
    spark:'M10 4q1 9 8 9-7 1-8 9-1-8-8-9 7 0 8-9ZM19 1q.5 4 4 5-3.5 0-4 5-.5-5-4-5 3.5-1 4-5Z',
    bell:'M4 18h16l-2-4V9a6 6 0 0 0-12 0v5ZM10 21q2 2 4 0M12 2v1',
    dots:'M12 5h.01M12 12h.01M12 19h.01',
    prev:'M5 5v14m13-14v14L7 12Z',play:'M6 4v16l13-8z',pause:'M6 5h4v14H6zM14 5h4v14h-4z',
    loop:'M16 3l4 4-4 4m4-4H7a4 4 0 0 0-4 4v2m5 8-4-4 4-4m-4 4h13a4 4 0 0 0 4-4v-2',
    metro:'M10 3h4l6 18H4ZM6 16h12m-7 2 7-13M8 8h2',
    down:'M6 9l6 6 6-6',undo:'M9 5 3 11l6 6M4 11h11a5 5 0 0 1 5 5v2',
    redo:'M15 5l6 6-6 6m5-6H9a5 5 0 0 0-5 5v2',
    mix:'M5 3v4m0 4v10m7-18v11m0 4v3m7-18v5m0 4v9M3 7h4v4H3zm7 7h4v4h-4zm7-6h4v4h-4z',
    share:'M12 15V3m-4 4 4-4 4 4M5 11H3v10h18V11h-2',x:'M5 5l14 14M5 19 19 5',
    audio:'M2 10v4m4-8v12m4-15v18m4-14v10m4-13v16m4-11v6',
    midi:'M2 5h20v14H2zM6 5v8m4-8v8m5-8v8m4-8v8M8 14v5m9-5v5',
    import:'M12 2v12m-5-4 5 5 5-5M4 14v6h16v-6',
    guitar:'M4 12c-4 3 1 12 7 8q2-1 2-4 4-1 2-5l6-6-2-2-6 6q-5-2-5 2ZM9 14l1 1',
    mic:'M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v4',
    note:'M9 18V5l11-2v13M9 9l11-2M9 18c0 4-7 5-7 1s7-5 7-1m11-2c0 4-7 5-7 1s7-5 7-1',
    folder:'M2 5h8l2 2h10v13H2z',
    save:'M4 3h13l4 4v14H3V3zm3 0v6h9V3M7 21v-8h10v8',
    add:'M12 4v16M4 12h16', clip:'M4 3v18M20 3v18M7 9v6m3-9v12m4-10v8m3-6v4'
}
type Glyph=keyof typeof symbols
export function glyph(id:Glyph){
    return `<svg class="wb-ico wb-${id}" viewBox="0 0 24 24" aria-hidden="true"><path d="${symbols[id]}"/></svg>`
}
export function wbButton(action:string,label:string,g?:Glyph,caption=''){
    return `<button type="button" data-do="${action}" aria-label="${label}" title="${label}">${g?glyph(g):''}${caption?' <span>'+caption+'</span>':''}</button>`
}
const b=wbButton
const addSections:[string,[string,string,Glyph][]][]=[
    ['ADD TRACK',[['audio','Audio','audio'],['midi','MIDI','midi'],['import','Import','import']]],
    ['PLUG AND PLAY',[['guitar','Guitar','guitar'],['bass','Bass','guitar'],['vocals','Vocals','mic'],['voiceover','选区配音','dialogue']]],
    ['GENERATE',[['song-gen','原创歌曲','musicBench'],['separate','Stem Separation','isolate'],['stem','Stem','stem'],['sample','Sample','sample']]],
    ['TRAIN MODEL',[['voice-training','Voice','voice'],['amp-training','Amp','amp']]]
]
export const addMenu=addSections.map(([label,items])=>`<h4>${label}</h4>`+items.map(([a,c,g])=>b(a,c,g,c)).join('')).join('')
export const workspace=`
    <nav class="wb-nav" aria-label="FlowTU">
        ${b('open','最近工程','home')}<hr>
        ${b('analyze-chords','分析和弦','midi')}${b('studio','Studio','wave')}${b('mix','Mix & Master','speaker')}
        ${b('voice','Voice Conversion','voice')}${b('notes','工程笔记','bubble')}<hr>
        ${b('library','Library','note')}<i></i>${b('tools','工具','apps')}${b('models','模型与账号','sliders')}
        ${b('settings','服务与设置','gearStudio')}
    </nav>
    <div class="fs-bar">
        ${b('portal','返回主站','back')}
        <div class="wb-project"><button class="ft-logo" data-do="mode" type="button" aria-label="FlowTU Studio · 菜单" title="FlowTU Studio · 菜单"><img src="${(import.meta.env?.BASE_URL ?? '/')}flowtu-wordmark.png?v=26f" alt="FlowTU" draggable="false"></button>${b('project','工程菜单','down')}<div><input class="fs-name" maxlength="100" aria-label="工程名称" title="点击重命名工程"><div class="wb-length"></div></div></div>
        <div class="fs-transport">${b('start','回到开头','prev')}${b('play','播放或暂停 · 空格','play')}${b('rec','麦克风录音')}${b('loop','循环选区或全曲','loop')}</div>
        <div class="wb-time"><output class="wb-bars">001 01</output><i></i><output class="fs-clock">00:00:00.00</output></div>
        <div class="wb-center">
        ${b('song-settings','Tempo, time signature & key','down','120 bpm　4/4　C')}
        <div class="wb-metro">${b('metro','Metronome','metro')}${b('metro-settings','Metronome settings','down')}</div>
        <div class="fs-master"><input type="range" min="-60" max="6" step="0.5" aria-label="主音量"><output>0.0</output>${b('master-fx','Master effects',undefined,'fx')}</div>
        </div>
        <div class="wb-actions">${b('undo','撤销','undo')}${b('redo','重做','redo')}${b('picture','Video scoring','movie','Video scoring')}
            ${b('mix','Mix & Master','mix','Mix & Master')}${b('collaborate','实时协作','collaborate','协作')}${b('share','Share · 导出','share','Share')}
            ${b('activity','通知','bell')}${b('more','更多选项','dots')}
        </div>
    </div>
    <div class="fs-work">
        <div class="fs-main">
            <div class="fs-grid"></div>
            <nav class="fs-track-actions" aria-label="当前轨道工具" hidden>
                ${b('track-edit','编辑当前片段 · 双击片段也可打开','pen','Editor')}
                ${b('track-fx','乐器音色和轨道效果','sliders','Inst & FX')}
                ${b('track-mix','混音器','mix','Mixer')}
                <span></span>
            </nav>
            <section class="fs-empty" hidden>${b('import','Import audio or MIDI','import','Import audio or MIDI')}${b('song-gen','原创歌曲','musicBench','原创歌曲')}${b('example','Try demo · Night Ferry','play','Try demo · Night Ferry')}</section>
            <div class="fs-dock" hidden></div>
        </div>
        <aside class="fs-side" hidden>
          <section class="wb-detail" hidden><header>Clip Editor ${b('close','Close','x')}</header></section>
          <section class="wb-panel" hidden></section>
        </aside>
    </div>
    <nav class="wb-rail" aria-label="创作工具">
        ${b('library','Library','shelf')}${b('music-workbench','音乐工作台','musicBench')}${b('separate','Stem Separation','separateWave')}${b('stem','Stem Generation','addWave')}${b('sample','Sample Generation','snippet')}${b('sound-effects','音效生成','sample')}
        <hr>${b('voiceover','选区配音','dialogue')}${b('voice','Voice Conversion','timbre')}${b('amp','Amp Modeler','cabinet')}<hr>${b('community-template','发布工程模版到社区','community')}${b('remote','Remote','device')}
        <i></i><button data-do="agent" aria-label="OLA" aria-controls="ft-ola" aria-pressed="false" type="button"><img src="${(import.meta.env?.BASE_URL ?? '/')}ola-avatar.svg" alt="" draggable="false"></button>
    </nav>
    <section class="wb-menu" hidden></section>
    <output class="fs-toast" role="status" hidden></output>`

