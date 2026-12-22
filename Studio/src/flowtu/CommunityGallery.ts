import {studioPath, portalSession} from './studio-transport.mjs'
import {studioFetch, readStudioJson, templatePath, StudioSessionError} from './studio-api.ts'
import './community-gallery.css'
import {authorRequest,communityText,endpoint,isEntry,myTemplates,validId,type Entry} from './community-access'

const languages = {zh:'简体中文', en:'English', es:'Español', pt:'Português', ja:'日本語', ko:'한국어'}
type Language = keyof typeof languages
const copy = {
    zh: {gallery:'音乐社区', studio:'打开工作台', language:'语言', back:'返回社区', listen:'试听', use:'使用模板', download:'下载分轨 ZIP',
        remix:'可改编', share:'复制分享链接', copied:'已复制链接', empty:'还没有公开的作品。', loading:'加载中…',
        offline:'暂时无法加载作品。', missing:'此作品不存在或已取消分享。', retry:'重试', audio:'试听加载失败，请稍后重试。'},
    en: {gallery:'Music community', studio:'Open Studio', language:'Language', back:'Back to community', listen:'Preview', use:'Use template', download:'Download stems (ZIP)',
        remix:'Remix', share:'Copy share link', copied:'Link copied', empty:'No public tracks yet.', loading:'Loading…',
        offline:'Could not load the music.', missing:'This track is unavailable or no longer shared.', retry:'Try again', audio:'Could not load the preview. Please try again later.'},
    es: {gallery:'Comunidad musical', studio:'Abrir Studio', language:'Idioma', back:'Volver a la comunidad', listen:'Escuchar', use:'Usar plantilla', download:'Descargar pistas (ZIP)',
        remix:'Remezcla', share:'Copiar enlace', copied:'Enlace copiado', empty:'Aún no hay obras públicas.', loading:'Cargando…',
        offline:'No se pudo cargar la música.', missing:'Esta obra no está disponible o ya no se comparte.', retry:'Reintentar', audio:'No se pudo cargar el audio. Inténtalo más tarde.'},
    pt: {gallery:'Comunidade musical', studio:'Abrir Studio', language:'Idioma', back:'Voltar à comunidade', listen:'Ouvir', use:'Usar modelo', download:'Baixar faixas (ZIP)',
        remix:'Remix', share:'Copiar link', copied:'Link copiado', empty:'Ainda não há músicas públicas.', loading:'Carregando…',
        offline:'Não foi possível carregar a música.', missing:'Esta música não está mais disponível para ouvir.', retry:'Tentar novamente', audio:'Não foi possível carregar a prévia. Tente mais tarde.'},
    ja: {gallery:'音楽コミュニティ', studio:'Studio を開く', language:'言語', back:'コミュニティに戻る', listen:'試聴', use:'テンプレートを使う', download:'ステムを保存 (ZIP)',
        remix:'リミックス可', share:'共有リンクをコピー', copied:'コピーしました', empty:'公開中の作品はありません。', loading:'読み込み中…',
        offline:'作品を読み込めませんでした。', missing:'作品が存在しないか、共有が終了しています。', retry:'再試行', audio:'試聴できません。しばらくしてからお試しください。'},
    ko: {gallery:'음악 커뮤니티', studio:'Studio 열기', language:'언어', back:'커뮤니티로 돌아가기', listen:'미리 듣기', use:'템플릿 사용', download:'스템 다운로드 (ZIP)',
        remix:'리믹스 가능', share:'공유 링크 복사', copied:'링크 복사됨', empty:'아직 공개된 곡이 없습니다.', loading:'불러오는 중…',
        offline:'음악을 불러올 수 없습니다.', missing:'곡이 없거나 공유가 종료되었습니다.', retry:'다시 시도', audio:'미리 듣기를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'}
}

function node<K extends keyof HTMLElementTagNameMap>(tag:K, className='', text=''){
    const el=document.createElement(tag)
    el.className=className
    el.textContent=text
    return el
}
function link(href:string, className:string, text=''){
    const el=node('a',className,text)
    el.href=href
    el.referrerPolicy='no-referrer'
    return el
}
function sleeve(entry:Entry){
    const art=node('div','cg-art')
    art.setAttribute('aria-hidden','true')
    const seed=Array.from(entry.id).reduce((n,c)=>(31*n+c.charCodeAt(0))>>>0,0)
    art.style.setProperty('--ink',['#ffae5c','#80b8aa','#d08d7d','#9e9ee1','#78afdf'][seed%5]!)
    art.style.setProperty('--spin',seed%100+'deg')
    return art
}
function metadata(entry:Entry,access:string){
    const row=node('div','cg-meta')
    const seconds=Math.round(entry.seconds)
    if(seconds>0)row.append(node('span','',Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')))
    if(entry.bpm>0)row.append(node('span','',entry.bpm+' BPM'))
    if(entry.key)row.append(node('span','',entry.key))
    if(entry.access!=='demo')row.append(node('span','cg-remix',access))
    return row
}

/** The gallery shares the platform session but does not load the DAW. */
export function mountCommunityGallery(root:HTMLElement,id:string|null):void {
    const requested=new URLSearchParams(location.search).get('lang')?.toLowerCase().split('-')[0]??''
    const lang=Object.hasOwn(languages,requested)?requested as Language:'zh'
    const t=copy[lang],label=communityText(lang)
    const mine=new URLSearchParams(location.search).get('view')==='mine'
    const route=(key:string|null,locale=lang,personal=mine)=>{
        const query=new URLSearchParams()
        if(validId(key))query.set('template',key)
        if(personal)query.set('view','mine')
        query.set('lang',locale)
        return studioPath('community.html?')+query
    }
    const title=mine?label('mine'):t.gallery
    const badge=(entry:Entry)=>entry.access==='project'?label('project'):t.remix
    document.documentElement.lang=lang
    document.title=title+' · FlowTU'
    document.querySelector('meta[name="robots"]')?.setAttribute('content','noindex, nofollow')
    document.querySelector('#preloader')?.remove()
    const page=node('div','ft-community')
    const header=node('header')
    const brand=link(route(null,lang,false),'cg-brand')
    const logo=node('img')
    logo.alt='FlowTU'
    logo.referrerPolicy='no-referrer'
    logo.src=studioPath('flowtu-wordmark.png?v=26f')
    brand.append(logo)
    const picker=node('select')
    picker.setAttribute('aria-label',t.language)
    for(const [key,label] of Object.entries(languages))picker.add(new Option(label,key,false,key===lang))
    picker.onchange=()=>location.assign(route(id,picker.value as Language))
    header.append(brand,picker,link(studioPath('create?lang=')+lang,'cg-studio',t.studio))
    const main=node('section')
    const content=node('div')
    const status=node('p','cg-notice',t.loading)
    status.setAttribute('role','status')
    content.append(status)
    const nav=node('div','cg-nav')
    nav.append(id===null?node('h1','',title):link(route(null),'cg-back','←  '+(mine?title:t.back)))
    if(mine)nav.append(link(route(null,lang,false),'cg-back',t.gallery+' →'))
    main.append(nav,content)
    page.append(header,main)
    root.replaceChildren(page)

    function showEntry(entry:Entry){
        document.title=entry.title+' · FlowTU'
        const article=node('article')
        const info=node('div','cg-info')
        info.append(node('h1','',entry.title),metadata(entry,badge(entry)))
        if(entry.description)info.append(node('p','cg-description',entry.description))
        const player=node('audio')
        player.controls=true
        player.preload='metadata'
        player.setAttribute('aria-label',t.listen+' · '+entry.title)
        const problem=node('p','cg-error')
        problem.setAttribute('role','status')
        player.onerror=()=>{problem.textContent=t.audio}
        player.onplaying=()=>{problem.textContent=''}
        // Native audio and anchor navigations cannot attach the portal's Bearer.
        const demo=templatePath(entry.id,'demo.wav')
        if(!portalSession()) player.src=demo
        else void studioFetch(demo).then(async response=>{
            if(!response.ok||!response.headers.get('content-type')?.startsWith('audio/'))throw Error(t.audio)
            const url=URL.createObjectURL(await response.blob())
            player.src=url
            window.addEventListener('pagehide',event=>{if(!event.persisted) URL.revokeObjectURL(url)})
        }).catch(()=>{problem.textContent=t.audio})
        const actions=node('div','cg-actions')
        const share=node('button','cg-share',t.share)
        share.type='button'
        share.setAttribute('aria-live','polite')
        const fallback=node('input','cg-url')
        fallback.readOnly=true
        fallback.setAttribute('aria-label',t.share)
        fallback.onclick=()=>fallback.select()
        share.onclick=async()=>{
            // Build a clean, public-facing URL. Never copy unrelated query or hash data.
            const url=location.origin+route(entry.id,lang,false)
            try{
                await navigator.clipboard.writeText(url)
                share.textContent=t.copied
                setTimeout(()=>{share.textContent=t.share},2000)
            }catch{
                fallback.value=url
                info.append(fallback)
                fallback.focus()
                fallback.select()
            }
        }
        if(entry.access==='remix'||entry.access==='project'){
            const use=link(studioPath('create?template=')+entry.id+'&lang='+lang,'cg-use',t.use)
            use.target='_blank'
            use.rel='noopener noreferrer'
            const full=entry.access==='project'
            const download=link(templatePath(entry.id,full?'project.flowtu':'remix.zip'),'cg-download',full?label('download'):t.download)
            download.download=''
            if(portalSession()){
                let pending=false
                download.onclick=async event=>{
                    event.preventDefault()
                    if(pending)return
                    pending=true
                    try{
                        const file=full?'project.flowtu':'remix.zip'
                        const response=await studioFetch(templatePath(entry.id,file))
                        if(!response.ok||response.headers.get('content-type')?.includes('text/html'))throw Error(t.audio)
                        const url=URL.createObjectURL(await response.blob())
                        const save=document.createElement('a')
                        save.href=url
                        save.download=file
                        save.click()
                        setTimeout(()=>URL.revokeObjectURL(url),60000)
                    }catch(error){problem.textContent=error instanceof Error?error.message:t.audio}
                    finally{pending=false}
                }
            }
            actions.append(use,download)
        }
        actions.append(share)
        info.append(player,problem,actions)
        article.append(sleeve(entry),info)
        content.replaceChildren(article)
    }

    function management(entry:Entry,updated:(next:Entry)=>void,removed:()=>void){
        const details=node('details','cg-manage')
        const summary=node('summary')
        details.append(summary)
        function choice(caption:string,options:[string,string][],current:string){
            const control=node('label','',caption),select=node('select')
            for(const [value,text] of options)select.add(new Option(text,value,false,value===current))
            control.append(select)
            details.append(control)
            return select
        }
        const visibility=choice(label('visibility'),[['link',label('shared')],['listed',label('listed')]],entry.listed?'listed':'link')
        const original=entry.originalAccess??entry.access
        const choices:[string,string][]=[['demo',label('demo')]]
        if(original==='project'||original==='remix')choices.push([original,label(original)])
        const access=choice(label('permission'),choices,entry.access)
        const warning=node('p','cg-warning',label('warning')+' '+label('scope'))
        const actions=node('div','cg-actions'),save=node('button','cg-use',label('save')),remove=node('button','cg-remove',label('remove'))
        const result=node('p','cg-result')
        result.setAttribute('role','status')
        actions.append(save,remove)
        details.append(warning,actions,result)
        function state(busy=false){
            summary.textContent=label(entry.listed?'listed':'shared')+' · '+label(entry.access)+'  /  '+label('manage')
            warning.hidden=access.value!=='project'
            access.disabled=busy||choices.length===1
            visibility.disabled=remove.disabled=busy
            save.disabled=busy||entry.listed===(visibility.value==='listed')&&entry.access===access.value
        }
        state()
        access.onchange=visibility.onchange=()=>{result.textContent='';state()}
        async function apply(deleting:boolean){
            if(deleting&&!window.confirm(label('confirm')))return
            state(true)
            result.textContent=label('saving')
            try{
                const response=await authorRequest(templatePath(entry.id),deleting?{method:'DELETE'}:{
                    method:'PATCH',headers:{'Content-Type':'application/json'},
                    body:JSON.stringify({listed:visibility.value==='listed',access:access.value})
                })
                if(!response.ok)throw Error()
                if(deleting){removed();return}
                const data=await readStudioJson(response)
                if(!isEntry(data)||data.id!==entry.id)throw Error()
                entry=data
                updated(entry)
                access.value=entry.access
                visibility.value=entry.listed?'listed':'link'
                result.textContent=label('saved')
            }catch(error){
                result.textContent=label(error instanceof StudioSessionError?'login':'failed')
            }finally{state()}
        }
        remove.onclick=()=>apply(true)
        save.onclick=()=>apply(false)
        return details
    }

    function showList(items:Entry[]){
        if(!items.length){status.textContent=mine?label('empty'):t.empty;return}
        const grid=node('div','cg-grid')
        for(const entry of items){
            const card=link(route(entry.id),mine?'cg-preview':'cg-card')
            card.append(sleeve(entry),node('h2','',entry.title),metadata(entry,badge(entry)))
            if(entry.description)card.append(node('p','cg-description',entry.description))
            card.append(node('span','cg-listen','▶  '+t.listen))
            if(!mine){grid.append(card);continue}
            const own=node('div','cg-card')
            own.append(card,management(entry,next=>card.querySelector('.cg-meta')!.replaceWith(metadata(next,badge(next))),()=>{
                own.remove()
                if(!grid.childElementCount){status.textContent=label('empty');content.replaceChildren(status)}
            }))
            grid.append(own)
        }
        content.replaceChildren(grid)
    }

    async function load(){
        if(id!==null&&!validId(id)){status.textContent=t.missing;return}
        try{
            if(mine){
                const data=await myTemplates()
                if(!root.contains(page))return
                if(!data){status.textContent=label('restricted');return}
                if(id===null)showList(data.items)
                else{
                    const item=data.items.find(entry=>entry.id===id)
                    if(item)showEntry(item)
                    else status.textContent=t.missing
                }
                return
            }
            const response=await studioFetch(id===null?endpoint:templatePath(id),{referrerPolicy:'no-referrer'})
            if(!root.contains(page))return
            if(id!==null&&[403,404,410].includes(response.status)){status.textContent=t.missing;return}
            if(!response.ok)throw new Error()
            const data=await readStudioJson(response)
            if(!root.contains(page))return
            if(id===null&&Array.isArray(data?.items)){
                if(data.canPublish===true)nav.append(link(route(null,lang,true),'cg-back',label('mine')+' →'))
                showList(data.items.filter(isEntry).filter((entry:Entry)=>entry.listed===true))
            }else if(isEntry(data)&&data.id===id)showEntry(data)
            else throw new Error()
        }catch(error){
            if(!root.contains(page))return
            status.textContent=error instanceof StudioSessionError?label('login'):t.offline
            content.append(link(route(id),'cg-share',t.retry))
        }
    }
    void load()
}
