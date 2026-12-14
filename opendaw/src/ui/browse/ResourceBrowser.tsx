import {
    Arrays,
    DefaultObservableValue,
    EmptyExec,
    EmptyProcedure,
    Func,
    isDefined,
    Lifecycle,
    MutableObservableOption,
    Nullable,
    Option,
    Optional,
    panic,
    Predicate,
    Procedure,
    RuntimeSignal,
    StringComparator,
    Terminable,
    Terminator,
    UUID
} from "@opendaw/lib-std"
import {Await, createElement, Hotspot, HotspotUpdater, Inject, replaceChildren} from "@opendaw/lib-jsx"
import {Events, Html, Keyboard} from "@opendaw/lib-dom"
import {Promises, Runtime} from "@opendaw/lib-runtime"
import {IconSymbol} from "@opendaw/studio-enums"
import {ContextMenu, ProjectSignals} from "@opendaw/studio-core"
import {StudioService} from "@/service/StudioService.ts"
import {ThreeDots} from "@/ui/spinner/ThreeDots.tsx"
import {SearchInput} from "@/ui/components/SearchInput"
import {RadioGroup} from "@/ui/components/RadioGroup"
import {Icon} from "@/ui/components/Icon"
import {AssetLocation} from "@/ui/browse/AssetLocation"
import {HTMLSelection} from "@/ui/HTMLSelection"
import {ResourceBrowserConfig} from "@/ui/browse/ResourceBrowserConfig"
import {ResourceFolder} from "@/ui/browse/ResourceFolder"
import {ResourceFolderItem} from "@/ui/browse/ResourceFolderItem"
import {installScrollbars} from "@/ui/components/Scrollbars"
import {LocalTree} from "@/ui/browse/LocalTree"
import {ResourceMenus} from "@/ui/browse/ResourceMenus"
import {DragAndDrop} from "@/ui/DragAndDrop"
import {AnyDragData} from "@/ui/AnyDragData"
import {Surface} from "@/ui/surface/Surface"
import {tr} from "@/flowtu/studio-language"

type Construct<T> = {
    lifecycle: Lifecycle
    service: StudioService
    config: ResourceBrowserConfig<T>
    className: string
    background?: boolean
    fontSize?: string
    location: DefaultObservableValue<AssetLocation>
}

type Loaded<T> = { root: ResourceFolder<T>, tree: Option<LocalTree<T>> }

const dragUuid = (data: AnyDragData): Optional<UUID.String> =>
    data.type === "sample" ? data.sample.uuid : data.type === "soundfont" ? data.soundfont.uuid : undefined

export const ResourceBrowser = <T, >({
                                         lifecycle,
                                         service,
                                         config,
                                         className,
                                         background,
                                         fontSize,
                                         location
                                     }: Construct<T>) => {
    const entries: HTMLElement = <div className="scrollable"/>
    lifecycle.own(installScrollbars(entries))
    const selection = lifecycle.own(new HTMLSelection(entries))
    const resourceSelection = config.createSelection(service, selection)
    const loaded = new MutableObservableOption<LocalTree<T>>()
    const deleteSelection = async (): Promise<void> => {
        const selected = resourceSelection.selected()
        if (selected.length === 0) {return}
        const uuidOf = config.resolveEntryUuid
        return loaded.match({
            none: async () => {await resourceSelection.deleteItems(selected)},
            some: async local => {
                const trashed = selected.filter(item => local.isTrashed(uuidOf(item)))
                const remaining = selected.filter(item => !local.isTrashed(uuidOf(item)))
                if (remaining.length > 0) {await local.trash(remaining.map(uuidOf))}
                if (trashed.length > 0) {
                    await local.forget((await resourceSelection.deleteItems(trashed)).map(uuidOf))
                }
            }
        })
    }
    const expandedKeys = config.expandedKeys ?? new Set<string>()
    const entriesLifeSpan = lifecycle.own(new Terminator())
    const renderLifeSpan = lifecycle.own(new Terminator())
    const reload = Inject.ref<HotspotUpdater>()
    const filter = new DefaultObservableValue("")
    const importing = new DefaultObservableValue(false)
    let generation = 0
    let onlineUnavailable = false
    const searchInput: HTMLElement = <SearchInput lifecycle={lifecycle} model={filter} style={{gridColumn: "1 / -1"}}/>
    const element: Element = (
        <div className={Html.buildClassList(className, background && "background")} tabIndex={-1} style={{fontSize}}>
            <div className="filter">
                <RadioGroup lifecycle={lifecycle} model={location} elements={[
                    {
                        value: AssetLocation.OpenDAW,
                        element: <Icon symbol={IconSymbol.CloudFolder}/>,
                        tooltip: () => tr("Online library")
                    },
                    {
                        value: AssetLocation.Local,
                        element: <Icon symbol={IconSymbol.UserFolder}/>,
                        tooltip: () => tr("Local library")
                    }
                ]} appearance={{framed: true, landscape: true}}/>
                {searchInput}
            </div>
            <header>
                {config.headers.map(header => (
                    <span data-i18n="" className={header.align === "right" ? "right" : undefined}>
                        {header.label}
                    </span>
                ))}
            </header>
            <div className="content">
                <Hotspot ref={reload} render={() => {
                    // Await can settle after switching sources or tabs. Its old result must
                    // never move the shared list out of the current view or replace its tree.
                    const request = ++generation
                    const localSource = location.getValue() === AssetLocation.Local
                    if (!localSource) {onlineUnavailable = false}
                    config.onReload?.()
                    entriesLifeSpan.terminate()
                    renderLifeSpan.terminate()
                    entries.replaceChildren()
                    selection.clear()
                    loaded.clear()
                    return (
                        <Await
                            factory={async (): Promise<Loaded<T>> => {
                                if (!localSource) {
                                    return {root: await config.fetchOnline(), tree: Option.None}
                                }
                                const items = await config.fetchLocal()
                                const fetchLocalTree = config.fetchLocalTree
                                if (!isDefined(fetchLocalTree)) {
                                    return {root: {name: "", folders: [], items}, tree: Option.None}
                                }
                                const tree = await fetchLocalTree()
                                return {root: tree.assemble(items, config.resolveEntryName), tree: Option.wrap(tree)}
                            }}
                            loading={() => (<div><ThreeDots/></div>)}
                            failure={({reason, retry}) => {
                                if (request !== generation) {return null}
                                console.warn(`Cannot load ${localSource ? "local" : "online"} ${config.name}`, reason)
                                if (!localSource) {
                                    onlineUnavailable = true
                                    location.setValue(AssetLocation.Local)
                                    return null
                                }
                                return (
                                    <div className="library-notice" role="status">
                                        <span data-i18n="">Could not read the local library.</span>
                                        <button type="button" data-i18n="" onclick={retry}>Retry</button>
                                    </div>
                                )
                            }}
                            success={({root, tree}) => {
                                if (request !== generation) {return null}
                                tree.ifSome(local => loaded.wrap(local))
                                const refresh = () => {if (request === generation) {reload.get().update()}}
                                const debounceSetLocation = Runtime.debounce(() => {
                                    if (request !== generation) {return}
                                    if (localSource) {refresh()} else {location.setValue(AssetLocation.Local)}
                                }, 500)
                                const empty = ResourceFolder.countItems(root) === 0
                                // The whole selection when the dragged row belongs to it, that row otherwise.
                                const draggedUuids = (data: AnyDragData): ReadonlyArray<UUID.String> => {
                                    const uuid = dragUuid(data)
                                    if (!isDefined(uuid)) {return Arrays.empty()}
                                    const selected = resourceSelection.selected().map(config.resolveEntryUuid)
                                    return selected.includes(uuid) ? selected : [uuid]
                                }
                                const importInto = async (local: LocalTree<T>,
                                                          files: ReadonlyArray<File>,
                                                          path: string): Promise<void> => {
                                    importing.setValue(true)
                                    const result = await Promises.tryCatch(config.importFiles(files))
                                    importing.setValue(false)
                                    if (result.status === "rejected") {return panic(result.error)}
                                    return local.move(result.value.map(config.resolveEntryUuid), path)
                                }
                                const installDropTarget = (target: HTMLElement, {accepts, apply, importTo, within = () => true}: {
                                    accepts: Predicate<ReadonlyArray<UUID.String>>
                                    apply: Func<ReadonlyArray<UUID.String>, Promise<void>>
                                    importTo: Option<Func<ReadonlyArray<File>, Promise<void>>>
                                    within?: Predicate<DragEvent>
                                }): Terminable => {
                                    const clear = () => target.classList.remove("drag-over")
                                    return Terminable.many(
                                        DragAndDrop.installTarget(target, {
                                            drag: (event, data) => within(event) && (data.type === "file"
                                                ? importTo.nonEmpty()
                                                : data.type === config.dragType && accepts(draggedUuids(data))),
                                            drop: (event, data) => {
                                                event.stopPropagation()
                                                clear()
                                                if (data.type === "file") {
                                                    importTo.ifSome(importer => importer(data.files).then(refresh))
                                                } else {
                                                    apply(draggedUuids(data)).then(refresh)
                                                }
                                            },
                                            enter: allowDrop => {
                                                if (allowDrop) {target.classList.add("drag-over")}
                                            },
                                            leave: clear
                                        }),
                                        // dragend fires on the source, so a canceled drag never reaches
                                        // `leave` and the highlight would stay behind.
                                        Events.subscribe(window, "dragend", clear, {capture: true}),
                                        Events.subscribe(window, "drop", clear, {capture: true})
                                    )
                                }
                                const rejectFiles = (target: HTMLElement): Terminable =>
                                    DragAndDrop.installTarget(target, {
                                        drag: (_event, data) => data.type === "file",
                                        drop: event => {
                                            event.stopPropagation()
                                            Surface.get(target).toast(
                                                tr("Switch to the local library to import files."),
                                                IconSymbol.UserFolder)
                                        },
                                        enter: EmptyProcedure,
                                        leave: EmptyExec
                                    })
                                const renderEntry = (item: T) => config.renderEntry({
                                    lifecycle: entriesLifeSpan,
                                    service,
                                    selection: resourceSelection,
                                    item,
                                    location: location.getValue(),
                                    tree,
                                    refresh
                                })
                                const installTrash = (local: LocalTree<T>,
                                                      folder: ResourceFolder<T>): Procedure<HTMLElement> =>
                                    header => entriesLifeSpan.ownAll(
                                        installDropTarget(header, {
                                            accepts: uuids => uuids.some(uuid => !local.isTrashed(uuid)),
                                            apply: uuids => local.trash(uuids),
                                            importTo: Option.None
                                        }),
                                        ContextMenu.subscribe(header, collector =>
                                            collector.addItems(...ResourceMenus.trashFolder(
                                                local, resourceSelection, folder.items, config.resolveEntryUuid, refresh)))
                                    )
                                const installFolder = (local: LocalTree<T>, path: string): Procedure<HTMLElement> =>
                                    header => entriesLifeSpan.ownAll(
                                        installDropTarget(header, {
                                            accepts: uuids => uuids.some(uuid => local.isTrashed(uuid)
                                                || local.pathOf(uuid) !== path),
                                            apply: uuids => local.move(uuids, path),
                                            importTo: Option.wrap(files => importInto(local, files, path))
                                        }),
                                        ContextMenu.subscribe(header, collector =>
                                            collector.addItems(...ResourceMenus.folder(local, path, refresh)))
                                    )
                                const renderContent = (folder: ResourceFolder<T>, path: string, depth: number): Array<HTMLElement> => [
                                    ...folder.folders.map(sub => {
                                        const subPath = LocalTree.path(path, sub.name)
                                        const isTrash = localSource && subPath === LocalTree.TrashName
                                        return ResourceFolderItem({
                                            label: isTrash ? tr("Trash") : sub.name,
                                            symbols: isTrash ? [IconSymbol.FolderTrash, IconSymbol.FolderTrash] : undefined,
                                            count: ResourceFolder.countItems(sub),
                                            depth,
                                            expandKey: subPath,
                                            expandedKeys,
                                            entries: renderContent(sub, subPath, depth + 1),
                                            // Not `mapOr`: a function fallback would be called as a provider.
                                            install: tree.match<Procedure<HTMLElement>>({
                                                none: () => EmptyProcedure,
                                                some: local => isTrash
                                                    ? installTrash(local, sub)
                                                    : installFolder(local, subPath)
                                            })
                                        })
                                    }),
                                    ...folder.items.map(renderEntry)
                                ]
                                const renderSearch = (query: string): Array<HTMLElement> => ResourceFolder.flatten(root)
                                    .filter(item => tree.mapOr(
                                        local => !local.isTrashed(config.resolveEntryUuid(item)), true))
                                    .filter(item => config.resolveEntryName(item).toLowerCase().includes(query))
                                    .toSorted((a, b) => StringComparator(config.resolveEntryName(a).toLowerCase(), config.resolveEntryName(b).toLowerCase()))
                                    .map(renderEntry)
                                const update = () => {
                                    entriesLifeSpan.terminate()
                                    selection.clear()
                                    const isBlank = (element: Nullable<Element>): boolean =>
                                        !isDefined(element) || !isDefined(element.closest("[data-selection], .folder-header"))
                                    tree.match({
                                        none: () => {entriesLifeSpan.own(rejectFiles(entries))},
                                        some: local => entriesLifeSpan.ownAll(
                                            installDropTarget(entries, {
                                                accepts: uuids => uuids.some(uuid => local.isTrashed(uuid)
                                                    || local.pathOf(uuid).length > 0),
                                                apply: uuids => local.move(uuids, ""),
                                                importTo: Option.wrap(files => importInto(local, files, "")),
                                                within: event => !(event.target instanceof Element) || isBlank(event.target)
                                            }),
                                            ContextMenu.subscribe(entries, collector => {
                                                const {clientX, clientY} = collector.client
                                                if (!isBlank(document.elementFromPoint(clientX, clientY))) {return}
                                                collector.addItems(...ResourceMenus.root(local, refresh))
                                            }))
                                    })
                                    const query = filter.getValue().toLowerCase()
                                    const rows = query.length === 0 ? renderContent(root, "", 0) : renderSearch(query)
                                    if (empty && localSource && query.length === 0) {
                                        rows.unshift(
                                            <div className="library-notice">
                                                <span data-i18n="">{config.dragType === "sample"
                                                    ? "Drop audio files here or import them."
                                                    : "Drop SF2 files here or import them."}</span>
                                                <button type="button" data-i18n="" onclick={() => void config.browse()}>Import</button>
                                            </div>
                                        )
                                    } else if (rows.length === 0) {
                                        rows.push(<div className="library-notice" data-i18n="">No matching media.</div>)
                                    }
                                    if (onlineUnavailable) {
                                        rows.unshift(
                                            <div className="library-notice" role="status">
                                                <span data-i18n="">Online library unavailable. Showing local files.</span>
                                                <button type="button" data-i18n=""
                                                        onclick={() => location.setValue(AssetLocation.OpenDAW)}>Retry</button>
                                            </div>
                                        )
                                    }
                                    replaceChildren(entries, rows)
                                }
                                renderLifeSpan.ownAll(
                                    filter.catchupAndSubscribe(update),
                                    service.subscribeSignal(() => {
                                        if (!importing.getValue()) {debounceSetLocation()}
                                    }, config.importSignal))
                                return entries
                            }}/>
                    )
                }}>
                </Hotspot>
            </div>
            {config.footer?.({lifecycle, service})}
        </div>
    )
    lifecycle.ownAll(
        location.subscribe(() => reload.get().update()),
        RuntimeSignal.subscribe(signal => signal === ProjectSignals.StorageUpdated && reload.get().update()),
        {terminate: () => {generation++; config.onTerminate?.()}},
        Events.subscribe(element, "keydown", async event => {
            if (Events.isTextInput(event.target)) {return}
            if (Keyboard.isDelete(event) && location.getValue() === AssetLocation.Local) {
                await deleteSelection()
                reload.get().update()
            }
        })
    )
    return element
}
