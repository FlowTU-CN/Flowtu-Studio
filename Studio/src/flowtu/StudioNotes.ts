import {PPQN} from '@opendaw/lib-dsp'
import {NoteRegionBoxAdapter,AudioUnitBoxAdapter,NoteEventBoxAdapter as Note} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'
import {takeRegion} from './scoring-model'
import {glyph} from './WorkbenchShell'
import {limit,nearest,noteDelta,shiftNotes,quantizeNotes,splitNote,duplicateOffset,copyNotes,pasteNotes} from './studio-note-actions'
import {noteLabel as t,type NoteLabel} from './studio-note-labels'
import './studio-notes.css'

const keys=['C','C♯','D','E♭','E','F','F♯','G','G♯','A','B♭','B']
const label=(pitch:number)=>keys[pitch%12]+(Math.floor(pitch/12)-1)
const Q=PPQN.Quarter,row=18
const tools=['select','pencil','erase','split'] as const
const icons={
    select:'M4 3l15 9-7 1 4 7-3 1-4-7-5 5z',
    erase:'M3 14l11-11 7 7-11 11H8zM8 9l7 7m-5 5h11',
    split:'M9 7a3 3 0 1 0-6 0 3 3 0 1 0 6 0Zm0 10a3 3 0 1 0-6 0 3 3 0 1 0 6 0ZM8 9l12 11M8 15 20 4',
    all:'M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4M8 10h8v4H8Z',
    snap:'M4 4v9a8 8 0 0 0 16 0V4h-5v9a3 3 0 0 1-6 0V4ZM4 8h5m6 0h5',
    fit:'M3 4v16M21 4v16M6 12h12M9 9l-3 3 3 3m6-6 3 3-3 3',
    'zoom-out':'M5 12h14'
}
const icon=(id:keyof typeof icons)=>'<svg class="wb-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[id]+'"/></svg>'
function button(key:NoteLabel,content:string,shortcut=''){
    const title=t(key)+(shortcut?' · '+shortcut:'')
    return '<button type="button" data-fp="'+key+'" aria-label="'+t(key)+'" title="'+title+'">'+content+'</button>'
}
const cmd=()=>navigator.platform.includes('Mac')?'⌘':'Ctrl+'

/** One native transaction per gesture. The editing surface represents one source
 * loop; repeats share its collection, velocity, pitch and timing. */
export function editStudioNotes(root:HTMLElement,p:Project,id:string) {
    const region=takeRegion(p,id)
    if(!(region instanceof NoteRegionBoxAdapter))throw Error('请选择一个 MIDI 片段。')
    const frozen=()=>region.trackBoxAdapter.unwrap().optAudioUnit.mapOr(u=>p.audioUnitFreeze.isFrozen(p.boxAdapters.adapterFor(u,AudioUnitBoxAdapter)),true)
    if(frozen())throw Error('请先解冻轨道。')
    const owner=region.box,duration=region.loopDuration,beats=duration/Q
    const notes=()=>Array.from(region.optCollection.unwrapOrNull()?.events.asArray()??[])
    const selected=new Set<Note>()
    let focus:Note|undefined=notes()[0]
    if(focus)selected.add(focus)
    let clipboard=copyNotes([]),cursor=0
    let tool:typeof tools[number]='select',snap=true,quantum=Q/4,pixels=58
    let cancelGesture:(()=>void)|undefined
    const dialog=document.createElement('dialog')
    dialog.className='ft-piano'
    dialog.dataset.noI18n=''
    dialog.ariaLabel=t('piano')
    dialog.innerHTML='<header>'+glyph('midi')+'<strong></strong><span>'+t('piano')+'</span>'+button('close',glyph('x'),'Esc')+'</header>'+
        '<div class="fp-tools" role="toolbar" aria-label="MIDI">'+
        '<div>'+button('select',icon('select'),'V')+button('pencil',glyph('pen'),'P')+button('erase',icon('erase'),'E')+button('split',icon('split'),'C')+'</div>'+
        '<div>'+button('snap',icon('snap'),'S')+'<select aria-label="'+t('grid')+'">'+
        [1,2,4,8,12,16,24,32,48,64].map(n=>'<option value="'+n+'" '+(n===16?'selected':'')+'>'+(n%3===0?'1/'+n*2/3+'T':'1/'+n)+'</option>').join('')+
        '</select>'+button('quantize',t('quantize'),'Q')+'</div>'+
        '<div>'+button('all',icon('all'),cmd()+'A')+button('down',glyph('down'),'↓')+button('up',glyph('up'),'↑')+
        button('copy',glyph('copy'),cmd()+'C')+button('paste',glyph('paste'),cmd()+'V')+
        button('duplicate',glyph('duplicate'),cmd()+'D')+button('remove',glyph('trash'),'⌫')+'</div>'+
        '<div>'+button('undo',glyph('undo'),cmd()+'Z')+button('redo',glyph('redo'),cmd()+'⇧Z')+'</div>'+
        '<div>'+button('zoom-out',icon('zoom-out'),'−')+button('fit',icon('fit'))+button('zoom-in',glyph('add'),'+')+'</div></div>'+
        '<div class="fp-scroll"><div class="fp-lattice">'+
        '<div class="fp-corner">MIDI</div><div class="fp-ruler"></div>'+
        '<div class="fp-keys" aria-hidden="true"></div><div class="fp-notes"></div>'+
        '<div class="fp-tag">'+t('velocity')+'</div><div class="fp-velocity"></div></div></div>'+
        '<footer><strong></strong>'+(['pitch','start','length','velocity'] as const).map((key,i)=>
            '<label>'+t(key)+'<input type="number" min="'+[0,0,1/Q,1][i]+'" max="'+[127,beats,beats,127][i]+'" step="'+(i===1||i===2?'any':'1')+'"></label>').join('')+
        '<output></output></footer><small>'+t('hint')+'</small>'
    const dock=root.querySelector<HTMLElement>('.fs-main')
    if(dock){dialog.classList.add('fp-docked');dialog.dataset.clip=id}
    ;(dock??root).append(dialog)
    const get=(sel:string)=>dialog.querySelector<HTMLElement>(sel)!
    const action=(name:NoteLabel)=>get('[data-fp="'+name+'"]') as HTMLButtonElement
    const grid=get('.fp-notes'),scroller=get('.fp-scroll'),lane=get('.fp-velocity'),keysRail=get('.fp-keys')
    const lattice=get('.fp-lattice'),ruler=get('.fp-ruler')
    const inputs=Array.from(dialog.querySelectorAll('input'))
    const controls=new Map<Note,{key:HTMLButtonElement,bar:HTMLButtonElement}>()
    const active=()=>owner.isAttached()&&!frozen()&&dialog.open
    const activeNotes=()=>[...selected].filter(n=>n.box.isAttached())
    const snapAt=(tick:number,e:MouseEvent)=>nearest(tick,snap&&!e.altKey?quantum:1)
    const pct=(tick:number)=>100*tick/duration+'%'
    const pitchAt=(e:MouseEvent)=>limit(127-Math.floor((e.clientY-grid.getBoundingClientRect().top)/row),0,127)
    const timeAt=(e:MouseEvent)=>limit((e.clientX-grid.getBoundingClientRect().left)*duration/grid.clientWidth,0,duration)
    const velocity=(n:Note)=>limit(n.velocity*127,1,127)
    const stamp=(tick:number)=>Number((tick/Q).toFixed(5))
    get('header strong').textContent=region.label||'MIDI'
    ruler.title=t('cursor');lane.title=t('paint')
    grid.tabIndex=-1
    scroller.addEventListener('pointerdown',()=>grid.focus({preventScroll:true}),{capture:true})
    lattice.style.setProperty('--row',row+'px')
    for(let pitch=127;pitch>=0;pitch--){
        const key=document.createElement('span'),line=document.createElement('i')
        if(keys[pitch%12].length>1){key.className='fp-black-key';line.className='fp-black'}
        if(pitch%12===0){key.textContent=label(pitch);line.className='fp-c'}
        key.title=t('select')+' · '+label(pitch)
        key.onclick=e=>{
            const rowNotes=notes().filter(n=>n.pitch===pitch)
            choose(e.shiftKey||e.metaKey||e.ctrlKey?[...selected,...rowNotes]:rowNotes)
            fields()
        }
        keysRail.append(key);grid.append(line)
    }
    function layout(){
        const w=Math.min(160000,Math.max(1,scroller.clientWidth-keysRail.offsetWidth,beats*pixels))
        lattice.style.setProperty('--width',w+'px')
        lattice.style.setProperty('--beat',w/beats>=5?w/beats+'px':'0px')
        lattice.style.setProperty('--sub',w*quantum/duration>=5?w*quantum/duration+'px':'0px')
        const sig=p.timelineBoxAdapter.signatureTrack
        const bar=Math.max(1,sig.barLengthAt(region!.position)),stride=Math.max(1,Math.ceil(45*duration/(w*bar)))*bar
        lattice.style.setProperty('--bar',w*stride/duration+'px')
        const marks=document.createDocumentFragment()
        for(let at=0;at<duration;at+=stride){
            const mark=document.createElement('span')
            mark.style.left=pct(at);mark.textContent=String(1+at/bar)
            marks.append(mark)
        }
        ruler.replaceChildren(marks)
        action('zoom-in').disabled=w>=160000
        action('zoom-out').disabled=w<=scroller.clientWidth-keysRail.offsetWidth
    }
    function zoom(scale:number,anchorX?:number){
        const available=scroller.clientWidth-keysRail.offsetWidth
        const x=anchorX===undefined?available/2:limit(anchorX-scroller.getBoundingClientRect().left-keysRail.offsetWidth,0,available)
        const anchor=(scroller.scrollLeft+x)/grid.clientWidth
        pixels=scale?Math.max(available,grid.clientWidth*scale)/beats:0
        layout()
        scroller.scrollLeft=anchor*grid.clientWidth-x
    }
    scroller.addEventListener('wheel',e=>{
        if(!(e.metaKey||e.ctrlKey)||!e.deltaY)return
        e.preventDefault()
        if(!cancelGesture)zoom(Math.exp(Math.max(-.5,Math.min(.5,-e.deltaY*.01))),e.clientX)
    },{passive:false})
    function choose(next:Iterable<Note>,current?:Note){
        const list=[...next]
        selected.clear()
        for(const n of list)selected.add(n)
        focus=current&&selected.has(current)?current:list.at(-1)
    }
    function fields(){
        const list=activeNotes()
        const values=focus?[focus.pitch,stamp(focus.position),stamp(focus.duration),velocity(focus)]:[]
        inputs.forEach((input,i)=>{input.disabled=!focus;input.value=focus?String(values[i]):''})
        get('footer strong').textContent=focus?label(focus.pitch):'—'
        get('output').textContent=t('selected')+' '+selected.size+' / '+controls.size
        keysRail.querySelectorAll('.fp-focus').forEach(el=>el.classList.remove('fp-focus'))
        for(const [n,{key,bar}] of controls){
            const chosen=selected.has(n)
            key.ariaPressed=bar.ariaPressed=String(chosen)
            if(chosen)keysRail.children[127-n.pitch]?.classList.add('fp-focus')
        }
        for(const name of ['up','down','remove','quantize','copy'] as const)action(name).disabled=!focus
        action('paste').disabled=!clipboard.length||cursor+clipboard.length>duration
        action('paste').title=clipboard.length&&action('paste').disabled?t('noRoom'):t('paste')+' · '+cmd()+'V'
        action('duplicate').disabled=!duplicateOffset(list,duration,quantum)
        action('duplicate').title=focus&&action('duplicate').disabled?t('noRoom'):t('duplicate')+' · '+cmd()+'D'
        action('undo').disabled=!p.editing.canUndo()
        action('redo').disabled=!p.editing.canRedo()
    }
    function change(fn:()=>void){
        if(!active())return
        p.editing.modify(fn,true)
        draw()
    }
    function paint(key:HTMLElement,pitch:number,pos:number,length:number){
        key.style.left=pct(pos);key.style.top=row*(127-pitch)+1+'px';key.style.width=pct(length)
        key.textContent=label(pitch)
    }
    function draw(){
        if(!active()){dialog.close();return}
        const list=notes(),valid=new Set(list)
        choose([...selected].filter(n=>valid.has(n)),focus)
        controls.clear()
        grid.querySelectorAll('button,.fp-ghost,.fp-box').forEach(el=>el.remove())
        const cells=document.createDocumentFragment(),bars=document.createDocumentFragment()
        for(const n of list){
            const key=document.createElement('button'),bar=document.createElement('button')
            key.type=bar.type='button'
            paint(key,n.pitch,n.position,n.duration)
            key.ariaLabel=key.title=label(n.pitch)+' · '+stamp(n.position)+' / '+stamp(n.duration)
            bar.style.left=pct(n.position);bar.style.height=velocity(n)/127*100+'%'
            bar.title=bar.ariaLabel=label(n.pitch)+' · '+t('velocity')+' '+velocity(n)
            key.onpointerdown=e=>grab(e,n,key)
            bar.onpointerdown=e=>adjust(e,n)
            key.onclick=bar.onclick=e=>{if(!e.detail){choose([n]);fields()}}
            key.onpointermove=e=>{
                if(tool==='select'||tool==='pencil')key.style.cursor=edge(e,key)?'ew-resize':'grab'
                else key.style.cursor=''
            }
            controls.set(n,{key,bar});cells.append(key);bars.append(bar)
        }
        grid.append(cells);lane.replaceChildren(bars);fields()
    }

    // Capturing on the stationary surface keeps the same gesture alive when
    // the preview leaves a note or moves across a neighbouring pitch.
    function gesture(e:PointerEvent,update:(m:PointerEvent)=>void,commit:()=>void,target=grid){
        e.preventDefault()
        const pointer=e.pointerId,old=[...selected],was=focus
        target.setPointerCapture(pointer)
        const end=(save:boolean)=>{
            target.onpointermove=target.onpointerup=target.onpointercancel=target.onlostpointercapture=null
            cancelGesture=undefined
            if(target.hasPointerCapture(pointer))target.releasePointerCapture(pointer)
            if(save&&active())commit()
            else{choose(old,was);draw()}
        }
        cancelGesture=()=>end(false)
        target.onpointermove=m=>{if(m.pointerId===pointer)update(m)}
        target.onpointerup=m=>{if(m.pointerId===pointer)end(true)}
        target.onpointercancel=target.onlostpointercapture=m=>{if(m.pointerId===pointer)end(false)}
    }
    const edge=(e:PointerEvent,key:HTMLElement)=>{
        const r=key.getBoundingClientRect()
        return r.right-e.clientX<=Math.min(7,r.width*.34)
    }
    function grab(e:PointerEvent,n:Note,key:HTMLElement){
        e.stopPropagation()
        if(e.button||cancelGesture||!active())return
        if(tool==='erase'){change(()=>n.box.delete());return}
        if(tool==='split'){
            const raw=timeAt(e),rounded=snapAt(raw,e)
            const at=rounded>n.position&&rounded<n.position+n.duration?rounded:raw
            if(at>n.position&&at<n.position+n.duration)change(()=>{
                const right=splitNote(n,at)
                if(right)choose([n,right])
            })
            return
        }
        if(e.shiftKey||e.ctrlKey||e.metaKey){
            if(selected.has(n)){selected.delete(n);choose(selected);fields();return}
            selected.add(n)
        }
        if(!selected.has(n))choose([n])
        focus=n;fields()
        const resize=edge(e,key),list=activeNotes(),scale=duration/grid.clientWidth
        const x0=scroller.scrollLeft,y0=scroller.scrollTop
        let delta=noteDelta(list,duration)
        gesture(e,m=>{
            const dx=(m.clientX-e.clientX+scroller.scrollLeft-x0)*scale
            const dy=e.clientY-m.clientY-scroller.scrollTop+y0
            const pivot=n.position+(resize?n.duration:0)
            const dt=Math.abs(dx/scale)<2?0:snapAt(dx+pivot,m)-pivot
            delta=resize?noteDelta(list,duration,0,0,dt):noteDelta(list,duration,dy/row,dt)
            for(const note of list){
                const {key,bar}=controls.get(note)!
                paint(key,note.pitch+delta.pitch,note.position+delta.time,note.duration+delta.length)
                bar.style.left=pct(note.position+delta.time)
            }
            get('footer strong').textContent=label(n.pitch+delta.pitch)
            inputs[0].value=String(n.pitch+delta.pitch)
            inputs[1].value=String(stamp(n.position+delta.time))
            inputs[2].value=String(stamp(n.duration+delta.length))
        },()=>{
            if(delta.pitch||delta.time||delta.length)change(()=>shiftNotes(list,delta))
            else fields()
        })
    }
    function adjust(e:PointerEvent,n:Note){
        e.stopPropagation()
        if(e.button||cancelGesture||!active())return
        if(!selected.has(n))choose([n])
        focus=n;fields()
        const list=activeNotes(),scale=127/lane.clientHeight
        let dv=0
        gesture(e,m=>{
            dv=Math.round((e.clientY-m.clientY)*scale)
            for(const note of list)controls.get(note)!.bar.style.height=limit(velocity(note)+dv,1,127)/127*100+'%'
            inputs[3].value=String(limit(velocity(n)+dv,1,127))
        },()=>{
            if(dv)change(()=>{for(const note of list)note.box.velocity.setValue(limit(velocity(note)+dv,1,127)/127)})
        },lane)
    }
    // Fill the spaces between pointer samples, including fast sweeps over a
    // dense passage. A current selection limits brush edits to those notes.
    lane.onpointerdown=e=>{
        if(e.button||cancelGesture||!active())return
        const bounds=lane.getBoundingClientRect(),edits=new Map<Note,number>()
        const list=selected.size>1?activeNotes():[...controls.keys()]
        let prev=timeAt(e),last=limit((bounds.bottom-e.clientY)*127/bounds.height,1,127)
        const brush=(m:PointerEvent)=>{
            const next=timeAt(m),v=limit((bounds.bottom-m.clientY)*127/bounds.height,1,127)
            const tolerance=4*duration/bounds.width
            for(const n of list){
                if(n.position<Math.min(prev,next)-tolerance||n.position>Math.max(prev,next)+tolerance)continue
                const at=next===prev?1:Math.min(1,Math.max(0,(n.position-prev)/(next-prev)))
                const value=Math.round(last+at*(v-last))
                edits.set(n,value)
                controls.get(n)!.bar.style.height=value/127*100+'%'
            }
            prev=next;last=v
        }
        brush(e)
        gesture(e,brush,()=>{
            if(edits.size)change(()=>{for(const [n,v] of edits)n.box.velocity.setValue(v/127)})
        },lane)
    }
    function add(pitch:number,position:number,length:number){
        change(()=>{
            const box=p.api.createNoteEvent({owner,pitch,position,duration:length,velocity:.77})
            choose([p.boxAdapters.adapterFor(box,Note)])
        })
    }
    const startAt=(e:MouseEvent)=>{
        const unit=snap&&!e.altKey?quantum:1
        return Math.floor(Math.min(duration-1,timeAt(e))/unit)*unit
    }
    function setCursor(at:number){
        cursor=limit(at,0,duration)
        lattice.style.setProperty('--cursor',pct(cursor))
        lattice.classList.add('fp-has-cursor')
        fields()
    }
    ruler.onclick=e=>setCursor(startAt(e))
    grid.onpointerdown=e=>{
        if(e.button||cancelGesture||!active())return
        if(tool==='pencil'){
            const ghost=document.createElement('div'),pitch=pitchAt(e),start=startAt(e)
            let length=Math.min(quantum,duration-start)
            ghost.className='fp-ghost'
            grid.append(ghost);paint(ghost,pitch,start,length)
            gesture(e,m=>{
                length=limit(snapAt(timeAt(m)-start,m),snap&&!m.altKey?Math.min(quantum,duration-start):1,duration-start)
                paint(ghost,pitch,start,length)
            },()=>add(pitch,start,length))
        }else if(tool==='select'){
            const base=e.shiftKey||e.ctrlKey||e.metaKey?[...selected]:[]
            const box=document.createElement('div'),x=timeAt(e),y=pitchAt(e)
            box.className='fp-box';grid.append(box)
            gesture(e,m=>{
                const end=timeAt(m),pitch=pitchAt(m)
                const l=Math.min(x,end),r=Math.max(x,end),top=Math.max(y,pitch),bottom=Math.min(y,pitch)
                box.style.left=pct(l);box.style.width=pct(r-l);box.style.top=row*(127-top)+'px';box.style.height=row*(1+top-bottom)+'px'
                choose([...base,...[...controls.keys()].filter(n=>n.pitch<=top&&n.pitch>=bottom&&n.position<r&&n.position+n.duration>l)])
                fields()
            },()=>{if(!box.style.width){choose(base);setCursor(startAt(e))}box.remove();fields()})
        }
    }
    grid.ondblclick=e=>{
        if(tool!=='select'||document.elementFromPoint(e.clientX,e.clientY)?.closest('button'))return
        const pos=startAt(e)
        add(pitchAt(e),pos,Math.min(quantum,duration-pos))
    }

    function shift(pitch=0,at=0,length=0){
        const list=activeNotes(),delta=noteDelta(list,duration,pitch,at,length)
        if(list.length&&(delta.pitch||delta.time||delta.length))change(()=>shiftNotes(list,delta))
    }
    inputs.forEach((n,i)=>n.onchange=()=>{
        const v=n.valueAsNumber
        if(!focus?.box.isAttached()||!Number.isFinite(v))return fields()
        if(i===0)shift(v-focus.pitch)
        if(i===1)shift(0,v*Q-focus.position)
        if(i===2)shift(0,0,v*Q-focus.duration)
        if(i===3)change(()=>{for(const note of activeNotes())note.box.velocity.setValue(limit(v,1,127)/127)})
        fields()
    })
    function selectTool(name:typeof tools[number]){
        tool=name;grid.dataset.tool=name
        for(const k of tools)action(k).ariaPressed=String(tool===k)
    }
    for(const k of tools)action(k).onclick=()=>selectTool(k)
    action('all').onclick=()=>{choose(notes());fields()}
    action('snap').ariaPressed='true'
    action('snap').onclick=()=>{snap=!snap;action('snap').ariaPressed=String(snap)}
    const resolution=dialog.querySelector('select')!
    resolution.onchange=()=>{quantum=4*Q/Number(resolution.value);layout();fields();resolution.blur()}
    action('quantize').onclick=()=>change(()=>quantizeNotes(activeNotes(),duration,quantum))
    action('up').onclick=()=>shift(1)
    action('down').onclick=()=>shift(-1)
    action('duplicate').onclick=()=>{
        const list=activeNotes(),offset=duplicateOffset(list,duration,quantum)
        if(offset)change(()=>choose(list.map(n=>n.copyTo({position:n.position+offset}))))
    }
    action('copy').onclick=()=>{
        clipboard=copyNotes(activeNotes())
        if(!lattice.classList.contains('fp-has-cursor'))setCursor(clipboard.start+clipboard.length)
        else fields()
    }
    action('paste').onclick=()=>{
        if(!clipboard.length||cursor+clipboard.length>duration)return
        change(()=>choose(pasteNotes(p,region,clipboard,cursor)))
        setCursor(cursor+clipboard.length)
    }
    action('remove').onclick=()=>change(()=>{for(const n of activeNotes())n.box.delete()})
    action('undo').onclick=()=>{p.editing.undo();draw()}
    action('redo').onclick=()=>{p.editing.redo();draw()}
    action('zoom-in').onclick=()=>zoom(1.5)
    action('zoom-out').onclick=()=>zoom(1/1.5)
    action('fit').onclick=()=>zoom(0)
    action('close').onclick=()=>dialog.close()
    dialog.onkeydown=e=>{
        e.stopPropagation()
        if(e.key==='Escape'){e.preventDefault();if(cancelGesture)cancelGesture();else dialog.close();return}
        if(cancelGesture){e.preventDefault();return}
        if(e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement){
            if(e.key==='Enter')e.target.blur()
            return
        }
        const shortcuts:Record<string,NoteLabel>=e.metaKey||e.ctrlKey?
            {a:'all',c:'copy',v:'paste',d:'duplicate',z:e.shiftKey?'redo':'undo',y:'redo'}:
            {v:'select',p:'pencil',e:'erase',c:'split',s:'snap',q:'quantize',delete:'remove',backspace:'remove','-':'zoom-out','+':'zoom-in','=':'zoom-in'}
        const name=shortcuts[e.key.toLowerCase()]
        if(name){e.preventDefault();action(name).click()}
        else if(e.key.startsWith('Arrow')){
            e.preventDefault()
            const pitch=e.key==='ArrowUp'?1:e.key==='ArrowDown'?-1:0
            const dx=(e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0)*(snap&&!e.altKey?quantum:1)
            shift(pitch*(e.shiftKey?12:1),e.shiftKey?0:dx,e.shiftKey?dx:0)
        }
    }
    const observer=new ResizeObserver(layout)
    dialog.onclose=()=>{observer.disconnect();cancelGesture?.();dialog.remove()}
    if(dock)dialog.show();else dialog.showModal()
    selectTool('select');layout();draw()
    observer.observe(scroller)
    scroller.scrollTop=(127-(focus?.pitch??60))*row-scroller.clientHeight/2+65
    if(focus)scroller.scrollLeft=grid.clientWidth*focus.position/duration-scroller.clientWidth/3
}
