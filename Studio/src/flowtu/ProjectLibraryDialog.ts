import './project-library.css'
import {chooseFileDestination, type FileDestination} from './file-destination'
import {ProjectStorage} from '@opendaw/studio-core'
import {tr} from './studio-language'
import {caption} from './workbench-copy'
import type {PortalChoice,PortalPrompt} from './portal-navigation'
import {isPortalOrigin} from './studio-transport.mjs'
import {accountOwner, cloudLibrary, guestOwner, listDeviceProjects, type CloudProject, type LibraryStatus, type ProjectEntry} from './project-library'

export type LibraryChoice = {kind: 'local'; entry: ProjectEntry} |
    {kind: 'cloud'; owner: string; remote: CloudProject; cached?: ProjectEntry} | {kind: 'import'} | {kind: 'legacy'; item: ProjectStorage.ListEntry}
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) => {
    const node = document.createElement(tag)
    if (text) node.textContent = text
    return node
}
function modal(title: string) {
    const dialog = el('dialog')
    dialog.className = 'ft-project-library'
    dialog.setAttribute('aria-label', tr(title))
    const header = el('header'), heading = el('h2', tr(title)), close = el('button','×')
    close.type = 'button'; close.setAttribute('aria-label', tr('Close'))
    close.onclick = () => dialog.close()
    header.append(heading,close); dialog.append(header); document.body.append(dialog)
    dialog.addEventListener('keydown', event => event.stopPropagation())
    return dialog
}
const portalMessages:Record<PortalPrompt,string>={
    tasks:'生成或导出任务尚未完成。返回主站可能中断任务，服务端任务可能继续计费。',
    owner:'你是主持人。返回主站将结束所有成员的协作。',
    member:'返回主站将退出当前协作。',
    failed:'无法将最新修改保存到本机。放弃修改后，未保存的内容将丢失。'
}
export function choosePortalReturn(prompt:PortalPrompt):Promise<PortalChoice>{
    const dialog=modal(caption('返回主站'))
    dialog.dataset.portal=prompt
    const footer=el('footer')
    const action=(label:string,value:PortalChoice)=>{
        const button=el('button',label)
        button.type='button'
        button.onclick=()=>dialog.close(value)
        footer.append(button)
        return button
    }
    const cancel=action(tr('Cancel'),'cancel')
    if(prompt==='failed'){
        action(caption('放弃修改并返回'),'discard')
        action(caption('重试保存'),'retry')
    }else action(caption(prompt==='owner'?'结束协作并返回':prompt==='member'?'退出协作并返回':'继续返回'),'continue')
    dialog.append(el('p',caption(portalMessages[prompt])),footer)
    return new Promise(resolve=>{
        dialog.onclose=()=>{
            dialog.remove()
            resolve((dialog.returnValue||'cancel') as PortalChoice)
        }
        dialog.showModal()
        cancel.focus()
    })
}
export type SaveLocation = 'device' | 'cloud' | 'file'
type SaveChoice = {name:string; location:'device'} | {name:string; location:'cloud'; account:string} | {name:string; location:'file'; destination:FileDestination}

export function chooseProjectLocation(suggestion:string, copy:boolean, preferred:SaveLocation|undefined,
    account:Promise<LibraryStatus>, previousFile?:FileSystemFileHandle):Promise<SaveChoice|undefined> {
    const dialog = modal(copy ? 'Save as copy' : 'Save project')
    const form = el('form'), label = el('label',tr('Project name')), input = el('input')
    input.name='projectName';input.required=true;input.maxLength=120;input.value=suggestion
    label.append(input)
    const target=el('label',tr('Save location')), select=el('select')
    const options = [['device','Device library'],['cloud','Your account'],['file','Choose a file on this computer…']] as const
    for (const [id,text] of options) select.add(new Option(tr(text),id))
    const cloudOption=select.options[1]
    cloudOption.disabled=true; select.value=preferred==='file'?'file':'device'
    target.append(select)
    const detail=el('small'),submit=el('button',tr('Save'));submit.className='ft-project-primary'
    form.append(label,target,detail,submit);dialog.append(form)
    let accountId:string|undefined, touched=false
    select.onchange=()=>{touched=true}
    void account.then(status=>{
        if (!dialog.open) return
        if (status.kind==='online') {
            accountId=status.library.accountId;cloudOption.disabled=false
            if (!touched && (!preferred || preferred==='cloud')) select.value='cloud'
        } else detail.textContent=tr(status.kind==='guest'?'Sign in to sync projects':'Cloud unavailable · Device projects are available.')
    })
    return new Promise(resolve=>{
        let chosen:SaveChoice|undefined
        form.onsubmit=async event=>{
            event.preventDefault()
            const name=input.value.trim()
            if (!name || submit.disabled) return
            if (select.value==='file') {
                submit.disabled=true
                try {
                    const destination=await chooseFileDestination(name+'.flowtu',{
                        id:'flowtu-project',...(previousFile ? {startIn:previousFile} : {}),
                        types:[{description:'Flowtu Studio',accept:{'application/octet-stream':['.flowtu']}}]
                    })
                    if (destination && dialog.open) chosen={name,location:'file',destination}
                } catch(error) {
                    detail.textContent=error instanceof Error?error.message:String(error)
                    return
                } finally {submit.disabled=false}
            } else if (select.value==='cloud') {
                if (!accountId) return
                chosen={name,location:'cloud',account:accountId}
            } else chosen={name,location:'device'}
            if (dialog.open) dialog.close()
        }
        dialog.onclose=()=>{dialog.remove();resolve(chosen)}
        dialog.showModal();input.focus();input.select()
    })
}
export function chooseConflictCopy(savedOnDevice: boolean): Promise<boolean> {
    const dialog = modal('Project revision conflict')
    const detail = el('p', tr(savedOnDevice ?
        'Your edits are saved in Device drafts. A newer version is in your account.' :
        'Another tab saved this project first. Your edits are still open in this tab.'))
    const footer = el('footer'), keep = el('button', tr('Keep editing')), copy = el('button',tr('Save as copy'))
    keep.onclick = () => dialog.close()
    copy.onclick = () => dialog.close('copy')
    footer.append(keep,copy); dialog.append(detail,footer)
    return new Promise(resolve => {
        dialog.onclose = () => {dialog.remove(); resolve(dialog.returnValue === 'copy')}
        dialog.showModal(); copy.focus()
    })
}
type SavedChoice = Exclude<LibraryChoice,{kind:'import'}>
function recentKey(choice: SavedChoice) {
    if (choice.kind === 'legacy') return 'flowtu.project.opened.legacy.' + choice.item.uuid
    const owner = choice.kind === 'local' ? choice.entry.owner : choice.owner
    const id = choice.kind === 'local' ? choice.entry.id : choice.remote.id
    return 'flowtu.project.opened.' + owner + '.' + id
}
export function rememberOpenedProject(choice: SavedChoice) {
    try {localStorage.setItem(recentKey(choice),String(Date.now()))} catch { /* Optional browser preference. */ }
}
export function createSavedProjectList(select: (choice:LibraryChoice)=>void, sortByRecent = false) {
    function projectButton(entry: {name: string; updatedAt: string; size?: number}, label: string, choice: SavedChoice) {
        const button = el('button')
        button.type = 'button'; button.className = 'ft-project-item'
        const draft = choice.kind === 'local' && choice.entry.autosaved
        const detail = [draft ? tr('Autosaved draft') : label, new Date(entry.updatedAt).toLocaleString()]
        if (entry.size !== undefined) detail.push(entry.size < 104858 ? Math.ceil(entry.size / 1024) + ' KB' : (entry.size / 1048576).toFixed(1) + ' MB')
        button.append(el('strong', draft && entry.name === 'Flowtu Session' ? caption('未命名工程') : entry.name), el('small', detail.join(' · ')))
        let recent = Date.parse(entry.updatedAt) || 0
        if (sortByRecent) {
            try {recent = Math.max(recent, Number(localStorage.getItem(recentKey(choice))) || 0)} catch { /* Keep last save order. */ }
        }
        button.dataset.recent = String(recent)
        button.onclick = () => select(choice)
        return button
    }
    const element = el('section'); element.className='ft-saved-projects'
    const listing = el('div'); listing.className = 'ft-project-list'
    const status = el('p'); status.setAttribute('role','status')
    const login = el('a', tr('Sign in to sync projects'))
    login.href = isPortalOrigin() ? '/' : '/signin-with-chatgpt?return_to=' + encodeURIComponent(location.pathname + location.search + location.hash)
    login.target = '_top'; login.hidden = true
    const footer = el('footer'), refresh = el('button', tr('Refresh')), importButton = el('button', tr('Import project file…'))
    footer.append(login, refresh, importButton); element.append(status, listing, footer)
    const section = (title: string, rows: HTMLElement[]) => {
        if (rows.length) {
            if (!sortByRecent) listing.append(el('h3',tr(title)))
            listing.append(...rows)
        }
    }
    const sorted = <T extends {updatedAt: string}>(items: T[]) => items.sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))
    let requestId = 0
    const render = async () => {
        const id = ++requestId
        listing.replaceChildren(); login.hidden = true
        refresh.disabled = true; status.textContent = tr('Loading projects…')
        try {
            const [local, cloud, legacy] = await Promise.all([listDeviceProjects(guestOwner), cloudLibrary(),
                ProjectStorage.listProjects({includeCover:false, includeProject:false}).catch(() => [])])
            if (id !== requestId || !element.isConnected) return
            if (cloud.kind === 'online') {
                const owner = accountOwner(cloud.library.accountId), cached = await listDeviceProjects(owner)
                if (id !== requestId || !element.isConnected) return
                const entries = new Map(cached.map(entry => [entry.id,entry]))
                const rows = sorted(cloud.library.projects).map(remote => {
                    const entry = entries.get(remote.id)
                    if (entry && !entry.pending && entry.revision === remote.revision) {
                        entries.delete(remote.id)
                        return projectButton(remote,tr('Synced'), {kind:'local', entry})
                    }
                    if (entry && !entry.pending) entries.delete(remote.id)
                    // A divergent device draft remains independently available.
                    return projectButton(remote,tr('Cloud version'), {kind:'cloud', owner, remote, cached:entry})
                })
                section('Your account', rows)
                section('Device drafts', sorted([...entries.values()]).map(entry =>
                    projectButton(entry,tr('On this device'), {kind:'local', entry})))
            }
            section('On this device', sorted(local).map(entry =>
                projectButton(entry,tr('Local project'), {kind:'local',entry})))
            section('Earlier projects on this device', legacy.map(item => projectButton({
                name: item.meta.name, updatedAt: item.meta.modified
            }, tr('Local project'), {kind:'legacy', item})))
            if (sortByRecent) listing.append(...Array.from(listing.children as HTMLCollectionOf<HTMLElement>)
                .sort((a,b) => Number(b.dataset.recent) - Number(a.dataset.recent)))
            login.hidden = cloud.kind !== 'guest'
            status.textContent = cloud.kind === 'offline' ? tr('Cloud unavailable · Device projects are available.') :
                listing.children.length ? '' : tr('No saved projects yet.')
        } catch (error) {if (id === requestId) status.textContent = String(error)}
        finally {if (id === requestId) refresh.disabled = false}
    }
    refresh.onclick = () => {void render()}
    importButton.onclick = () => select({kind:'import'})
    return {element, render}
}
export function chooseSavedProject(): Promise<LibraryChoice | undefined> {
    const dialog = modal('Open project')
    let choice: LibraryChoice | undefined
    const list = createSavedProjectList(item => {choice = item; dialog.close()})
    dialog.append(list.element)
    return new Promise(resolve => {
        dialog.onclose = () => {dialog.remove(); resolve(choice)}
        dialog.showModal(); void list.render()
    })
}
