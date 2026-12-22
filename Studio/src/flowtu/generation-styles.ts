const glyphs = {
    Drums: 'M3 9a9 3 0 1 0 18 0 9 3 0 1 0-18 0 M3 9v8a9 3 0 0 0 18 0V9 M3 10l4 9 4-7 5 7 5-9 M4 2l7 7m9-7-6 7',
    Bass: 'M12 9c-3-2-3 2-6 2-5 0-5 6-2 8s8 3 9-2c0-3 4-4 2-6 M9 14l9-10 3-2 1 3-3 2-8 9z M6 14l3 3',
    Guitar: 'M12 8a3.5 3.5 0 0 0-5 2l-.5 1.5a4.5 4.5 0 1 0 5.8 5.8L14 17a3.6 3.6 0 0 0 2-5l-1-1 6-6V2h-3l-6 6z M12 8l3 3 M12 12a1.5 1.5 0 1 0-3 0 1.5 1.5 0 1 0 3 0 M5.5 15.5l3 3',
    Keys: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2 M6 5v8m4-8v8m8-8v8M8 13v6m6-6v6',
    Strings: 'M12 8c-1-3-5-2-4 2l-2 2c-5-1-5 5-2 7s9 3 8-2l2-2c4 1 5-3 2-4 M7 16 20 3m-3 1 3 3 M4 3l17 17',
    Synth: 'M2 12h3l3-8 5 16 3-12 3 4h3',
    Brass: 'M2 10h13l6-5v14l-6-5H5a3 3 0 1 0 0 6h7 M7 7v3m4-3v3',
    Woodwinds: 'M3 17 17 3l4 4L7 21z M8 15l1 1m2-4 1 1m2-4 1 1',
    Percussion: 'M2 12l9-9 10 9-10 9z M20 3 11 12',
    Vocals: 'M8.5 6a3.5 3.5 0 0 1 7 0v5a3.5 3.5 0 0 1-7 0V6z M5 10v1a7 7 0 0 0 14 0v-1 M12 18v3.5 M9 21.5h6',
    Others: 'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
    info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M12 11v6m0-10v.4',
    close: 'M6 6l12 12m0-12L6 18',
    spark: 'M10 4c0 6-2 8-8 9 6 1 8 3 8 9 1-6 3-8 9-9-6-1-8-3-9-9 M19 2v6m-3-3h6',
    up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', bolt: 'M14 2L5 14h6l-1 8 9-12h-7z',
    play: 'M6 4v16l13-8z', pause: 'M6 4v16h3V4zM15 4v16h3V4z',
    wave: 'M4 10v4m4-9v14m4-11v8m4-13v18m4-11v4',
    history: 'M3 11a9 9 0 1 1 1.5 6M3 4v7h6m3-4v5l4 2',
    check: 'M4 12l5 5L20 6', add: 'M4 12h16M12 4v16',
    download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
    trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
    file: 'M10 6v11a4 3 0 1 1-4-3h4V5l11-2v12a4 3 0 1 1-4-3h4V7l-11 2'
}
export const genIcon = (name: keyof typeof glyphs) =>
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+glyphs[name]+'"/></svg>'
export const instruments = ['Drums', 'Bass', 'Guitar', 'Keys', 'Strings', 'Vocals', 'Others'] as const

export const styles: [string,string,string,string][] = [
    ['AI Match', 'Follow the tempo, key and instrumentation of the selected section.', '#000', '#fff'],
    ['Alternative', 'Loose grooves, gritty tones and an offbeat indie feel.', '#f29676', '#602059'],
    ['Arena', 'Big, open sounds and powerful accents built for a stadium.', '#a0dbfa', '#242568'],
    ['Ballad', 'Soft attacks and generous space for a slower, intimate sound.', '#fee4a3', '#a6463e'],
    ['Bossa Nova', 'Light, syncopated Brazilian rhythms with a relaxed swing.', '#80d7ba', '#17565b'],
    ['Classic Rock', 'Driving eighth notes, warm vintage tones and a firm backbeat.', '#ed806a', '#561732'],
    ['Country', 'A clean Nashville groove with bright acoustic textures.', '#e7c993', '#764627'],
    ['Disco', 'Four on the floor, crisp upbeats and a bright dance-floor pulse.', '#ed86d8', '#4d276e'],
    ['Drum & Bass', 'Rapid breakbeats and low, rolling electronic textures.', '#adf8e4', '#133692'],
    ['EDM', 'Tight sidechain movement, wide textures and a rising pulse.', '#a5a0f6', '#331281'],
    ['Funk', 'Short, syncopated phrases and tight sixteenth-note interplay.', '#fac55f', '#91452c'],
    ['Gospel', 'Full, warm voicings and expressive call-and-response phrasing.', '#edcaec', '#68267f'],
    ['Hip Hop', 'Deep low end and a laid-back, sample-inspired pocket.', '#f7a868', '#4c2035'],
    ['House', 'Steady four-on-the-floor movement and clipped offbeat hooks.', '#72c8f1', '#0d4176'],
    ['Jazz', 'A natural swing, subtle dynamics and room for improvisation.', '#e0be9a', '#3f2b26'],
    ['Lo-Fi', 'Soft transients, dusty textures and deliberately loose timing.', '#afa1e9', '#322755'],
    ['Metal', 'Precision attacks, dark tones and aggressive double-time accents.', '#c6d7df', '#26384d'],
    ['Pop Beats', 'Bright, polished hooks and clean, modern rhythmic layers.', '#feb1bc', '#95276e'],
    ['Punk', 'Fast, raw and direct with a strong downstroke feel.', '#d9e373', '#4e3b19'],
    ['Reggaeton', 'A syncopated dembow pulse with sparse melodic motifs.', '#fab484', '#9d2746'],
    ['R&B', 'Silky textures, rich harmonies and a deep pocket.', '#f2acec', '#4a215e'],
    ['Salsa', 'A lively clave pattern with interlocking Cuban rhythms.', '#ff9c78', '#8f1e2a'],
    ['Soul', 'Organic, expressive phrasing and warm analogue tones.', '#f0d17c', '#6b311e'],
    ['Techno', 'A hypnotic pulse with minimal, evolving electronic details.', '#86dbc5', '#164745'],
    ['Trap', 'Sliding sub bass, sharp snare hits and fast hi-hat rolls.', '#b8a2e6', '#42167a']
]

// Print-inspired halftone artwork, deterministic per style. No third-party assets.
export function paintStyle(canvas: HTMLCanvasElement, i: number) {
    const c = canvas.getContext('2d')
    if (!c) return
    canvas.width = canvas.height = 180
    const paper=['#343434','#d9d6d1','#272727','#bebcb8'][i%4]
    const ink=['#ebebe9','#2c2c2c','#ffb36b','#363636'][i%4]
    c.fillStyle = paper
    c.fillRect(0, 0, 180, 180)
    c.fillStyle = ink
    const a = i * 2.39996
    const dx = Math.cos(a) * 29, dy = Math.sin(a) * 23
    for (let y = 2; y < 180; y += 6) {
        for (let x = 2 + (y % 12 === 2 ? 3 : 0); x < 180; x += 6) {
            const u = x - 90 + dx, v = y - 90 + dy
            const r = Math.hypot(u, v)
            const angle = Math.atan2(v, u)
            const ripple = Math.cos(a + .092 * r + .68 * Math.sin(angle * (i % 5 + 1) + a))
            const sphere = r < 77 ? (.54 + .43 * Math.sin(angle - a) * r / 77) : .08
            const dot = .24 + 3.8 * sphere + .76 * ripple
            if (dot < .36) continue
            c.beginPath()
            c.arc(x, y, dot, 0, 2 * Math.PI)
            c.fill()
        }
    }
}
