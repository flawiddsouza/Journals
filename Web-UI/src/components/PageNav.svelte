<script>
import { arrived, showConfirm } from '../helpers/dialogs.js'
export let activePage = null
export let activeSection = null
export let showBacklinks = false
export let compact = false

import fetchPlus from '../helpers/fetchPlus.js'
import { slugify } from '../helpers/string.js'
import { generatePageLinks } from '../helpers/pageNavLinks.js'
import { getPageHelp } from '../helpers/pageHelp.js'
import MobilePageNavMenu from './MobilePageNavMenu.svelte'

let miniAppConfigMode = false
let tableStatsView = false
let tableStatsEditMode = false
let tableConfigureMode = false
// The table page that has a pull script, as the Table reports it.
let tablePullPageId = null
import Modal from './Modal.svelte'
import Portal from './Portal.svelte'
import PageHistoryPreview from './PageHistoryPreview.svelte'
import { createPageHistoryContentLoader } from '../helpers/pageHistoryContentLoader.js'
import { format } from 'date-fns'
import { eventStore } from '../stores.js'
import { getContext, onDestroy } from 'svelte'
import PhoneSheet from './phone/PhoneSheet.svelte'
import Icon from './phone/Icon.svelte'
import { PAGE_DEPTH, offerPageMenu, phoneFrame } from '../helpers/phoneFrame.js'
import { closeEverything, noticeOpening, onPhoneBack } from '../helpers/phoneBack.js'

let showPageHistoryModal = false
let showPageUploadsModal = false
let showPageStylesModal = false
let showPageHelpModal = false

$: pageHelp = getPageHelp(activePage)

let pageHistory = []
let pageUploads = []
let pageStyles = {}

let activePageHistoryItem = null
let pageHistoryItemViewPageContent = null
let pageHistoryItemViewPageContentOlder = ''
let pageHistoryItemViewLoading = false
let pageHistoryItemViewError = false
let lastActivePageId = null

const unsubEventStore = eventStore.subscribe((event) => {
    if (event?.event === 'tableStatsEditMode') {
        tableStatsEditMode = event.data.active
    }
    if (event?.event === 'tablePullAvailable') {
        const { pageId, available } = event.data
        if (available) tablePullPageId = pageId
        else if (tablePullPageId === pageId) tablePullPageId = null
    }
})
onDestroy(unsubEventStore)

// A history entry is the page as it read until a save replaced it, so what the
// newest save changed only shows against the page as it is now. That is the
// Current version entry listed above the saved ones.
const CURRENT_VERSION = 'current'
$: pageHistoryVersions = pageHistory.length ? [{ id: CURRENT_VERSION }, ...pageHistory] : []

const pageHistoryContentLoader = createPageHistoryContentLoader((id) =>
    id === CURRENT_VERSION
        ? fetchPlus.get(`/pages/content/${activePage.id}`)
        : fetchPlus.get(`/page-history/content/${id}`),
)
onDestroy(() => pageHistoryContentLoader.cancel())

let pageHistoryLoaded = false

let pageHistoryFailed = false

$: if (showPageHistoryModal && activePage) loadPageHistory(activePage.id)

async function loadPageHistory(pageId) {
    pageHistoryFailed = false
    let loaded = null
    try {
        loaded = await fetchPlus.get(`/page-history/${pageId}`)
    } catch {
        // Told below.
    }
    // Closed, or opened for another page meanwhile.
    if (!showPageHistoryModal || activePage?.id !== pageId) return
    pageHistory = loaded ?? pageHistory
    pageHistoryLoaded = loaded !== null
    pageHistoryFailed = !loaded
}

const formatVersion = (pageHistoryItem) => format(pageHistoryItem.created_at + 'Z', 'DD-MM-YYYY hh:mm:ss A')
const isPinned = (pageHistoryItem) => pageHistoryItem.pinned && pageHistoryItem.pinned == 1

// On a phone the versions and the one being read take turns on the screen, so
// Back goes from the version to the list.
let phoneVersionId = null
let phoneVersionClosed = null
$: phoneVersion = pageHistoryVersions.find((version) => version.id === phoneVersionId)

function openPhoneVersion(version) {
    phoneVersionId = version.id
    viewPageHistoryItem(version)
    phoneVersionClosed = onPhoneBack(closePhoneVersion)
}

function closePhoneVersion() {
    phoneVersionId = null
    phoneVersionClosed?.()
    phoneVersionClosed = null
}
onDestroy(closePhoneVersion)

function closePhoneHistory() {
    if (phoneVersionId !== null) closePhoneVersion()
    showPageHistoryModal = false
    pageHistoryLoaded = false
    pageHistory = []
}

function fetchPageUploads(page) {
    fetchPlus.get(`/page-uploads/${page.id}`).then((response) => {
        pageUploads = response
    })
}

$: if (showPageUploadsModal && activePage) {
    fetchPageUploads(activePage)
}

async function viewPageHistoryItem(pageHistoryItem) {
    activePageHistoryItem = pageHistoryItem
    pageHistoryItemViewPageContent = null
    pageHistoryItemViewPageContentOlder = ''
    pageHistoryItemViewLoading = true
    pageHistoryItemViewError = false

    try {
        const result = await pageHistoryContentLoader.load(
            pageHistoryVersions,
            pageHistoryItem,
            ['FlatPage', 'FlatPageV2', 'Table'].includes(activePage.type),
        )
        if (!result) return

        pageHistoryItemViewPageContent = result.pageContent
        pageHistoryItemViewPageContentOlder = result.pageContentOlder
        pageHistoryItemViewLoading = false
    } catch {
        pageHistoryItemViewError = true
        pageHistoryItemViewLoading = false
    }
}

async function restorePageHistoryItem(pageHistoryItemId) {
    if (await showConfirm('Are you sure you want to restore the page to this state?', { confirmLabel: 'Restore' })) {
        fetchPlus
            .post(`/page-history/restore/${pageHistoryItemId}`, {})
            .then(() => {
                document.location.reload()
            })
    }
}

function togglePinPageHistoryItem(pageHistoryItem) {
    // toggle locally immediately for snappy UI, then persist
    const newPinned = !(pageHistoryItem.pinned && pageHistoryItem.pinned == 1)
    // optimistic update
    pageHistory = pageHistory.map((h) =>
        h.id === pageHistoryItem.id ? { ...h, pinned: newPinned ? 1 : 0 } : h,
    )

    fetchPlus
        .put(`/page-history/pin/${pageHistoryItem.id}`, { pinned: newPinned })
        .catch(() => {
            // revert on error
            pageHistory = pageHistory.map((h) =>
                h.id === pageHistoryItem.id
                    ? { ...h, pinned: pageHistoryItem.pinned }
                    : h,
            )
        })
}

const PAGE_FONTS = ['Ubuntu', 'Courier Prime', 'Roboto Mono', 'Roboto Slab', 'Roboto']
const FONT_SIZE_UNITS = ['px', 'em', 'rem', '%']

function startShowPageStylesModal() {
    showPageStylesModal = true
    pageStyles.fontSize = activePage.font_size || '14'
    pageStyles.fontSizeUnit = activePage.font_size_unit || 'px'
    pageStyles.font = activePage.font || 'Ubuntu'
}

function resetPageStylesToDefault() {
    pageStyles.fontSize = '14'
    pageStyles.fontSizeUnit = 'px'
    pageStyles.font = 'Ubuntu'
}

function savePageStyles() {
    const saved = fetchPlus.put(`/pages/styles/${activePage.id}`, pageStyles)
    activePage.font_size = pageStyles.fontSize
    activePage.font_size_unit = pageStyles.fontSizeUnit
    activePage.font = pageStyles.font
    return saved
}

async function savePhoneStyles() {
    const page = activePage
    const before = { font_size: page.font_size, font_size_unit: page.font_size_unit, font: page.font }
    const openedSince = noticeOpening()
    if (await arrived(savePageStyles())) {
        if (!openedSince()) closeEverything()
        return
    }
    // The sheet stays as it is, and the page goes back to what is saved.
    Object.assign(page, before)
    activePage = activePage
}

function resetPhoneStyles() {
    resetPageStylesToDefault()
    savePhoneStyles()
}

import { baseURL } from '../../config.js'

function viewImage(pageUploadsItem) {
    window.open(`${baseURL}/${pageUploadsItem.file_path}`)
}

async function deleteImage(pageUploadsItemId) {
    if (await showConfirm('Are you sure you want to delete this image?', { confirmLabel: 'Delete', danger: true })) {
        fetchPlus
            .delete(`/page-uploads/delete/${pageUploadsItemId}`)
            .then(() => {
                fetchPageUploads(activePage)
            })
    }
}

const htmlParser = new DOMParser()

async function readFileAsDataURL(fileBlob) {
    let base64String = await new Promise((resolve) => {
        let fileReader = new FileReader()
        fileReader.onload = () => resolve(fileReader.result)
        fileReader.readAsDataURL(fileBlob)
    })

    return base64String
}

async function exportPage() {
    let html = ''

    if (activePage.type === 'FlatPage') {
        html = document.querySelector('.page-container').innerHTML
    }

    if (activePage.type === 'FlatPageV2') {
        html = globalThis.generatedHTML
    }

    if (activePage.type === 'RichText') {
        html = globalThis.generatedHTML
    }

    if (activePage.type === 'Table') {
        html = document.querySelector('.editable-table').outerHTML
    }

    if (activePage.type === 'TaskList') {
        const taskList = document.querySelector(
            '.task-list-editor .ProseMirror',
        )
        const taskListCopy = taskList.cloneNode(true)

        taskListCopy.querySelectorAll('.task-list-item').forEach((item) => {
            const checkbox = item.querySelector('input[type="checkbox"]')
            checkbox.toggleAttribute('checked', item.dataset.checked === 'true')
        })
        html = taskListCopy.innerHTML
    }

    let parsedHtml = htmlParser.parseFromString(html, 'text/html')

    // convert all img url srcs to base64 srcs
    for (const img of parsedHtml.querySelectorAll('img')) {
        let response = await fetch(img.src)
        let blob = await response.blob()
        let base64String = await readFileAsDataURL(blob)
        img.src = base64String
    }

    const activeSectionName = activeSection ? ` - ${activeSection.name}` : ''

    html = `
        <head>
            <title>${activePage.name}${activeSectionName}</title>
            <style>
            table {
                border-collapse: collapse;
            }

            table th, table td {
                border: 1px solid grey;
                min-width: 3em;
                padding: 2px 5px;
            }

            table > tbody td {
                padding: 0;
                vertical-align: top;
            }

            table > tbody td > div {
                padding: 2px 5px;
            }

            table td > div[contenteditable] {
                outline: 0;
            }

            body {
                margin-left: 2em;
                margin-top: 1em;
            }

            :where(ul, ol) {
                padding-left: 1rem;
                margin: 0;
            }

            .task-list-items {
                padding-left: 0;
                list-style: none;
            }

            .task-list-items .task-list-items {
                margin-left: 0;
                padding-left: 0.6rem;
                border-left: 1px solid #ccc;
            }

            .task-list-item {
                display: grid;
                grid-template-columns: 1.65rem minmax(0, 1fr);
                align-items: start;
                padding: 0.2rem 0.28rem;
            }

            .task-list-item > label {
                display: grid;
                height: 1.55rem;
                place-items: center;
            }

            .task-list-item p {
                min-height: 1.55rem;
                margin: 0;
                line-height: 1.55;
            }

            .task-list-item[data-checked='true'] > div > p {
                color: #777;
                text-decoration: line-through;
            }
            </style>
        </head>
        <body>
            <h1>${activePage.name}</h1>
            <main>${parsedHtml.body.innerHTML}</main>
        </body>
    `
    const blob = new Blob([html], { type: 'text/html' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url

    let downloadFilename = slugify(activePage.name)

    if (activeSection) {
        downloadFilename += '_' + slugify(activeSection.name)
    }

    downloadFilename += '.html'

    a.download = downloadFilename

    a.click()
    a.remove()
}

function configureTable() {
    tableConfigureMode = true
    eventStore.set({ event: 'configureTable', data: {} })
}

function exitConfigureTable() {
    tableConfigureMode = false
    eventStore.set({ event: 'tableConfigureExit' })
}

function toggleTableStats() {
    tableStatsView = !tableStatsView
    if (!tableStatsView && tableStatsEditMode) {
        tableStatsEditMode = false
        eventStore.set({ event: 'tableStatsEditMode', data: { active: false } })
    }
    eventStore.set({
        event: 'tableStatsView',
        data: { active: tableStatsView },
    })
}

function toggleTableStatsEdit() {
    tableStatsEditMode = !tableStatsEditMode
    eventStore.set({
        event: 'tableStatsEditMode',
        data: { active: tableStatsEditMode },
    })
}

function pullTable() {
    eventStore.set({ event: 'tablePull', data: { pageId: activePage.id } })
}

function configureMiniApp() {
    miniAppConfigMode = true
    eventStore.set({
        event: 'configureMiniApp',
        data: {},
    })
}

function exitConfigureMiniApp() {
    miniAppConfigMode = false
    eventStore.set({
        event: 'exitConfigureMiniApp',
        data: {},
    })
}

const linkHandlers = {
    openHistory: () => (showPageHistoryModal = true),
    openUploads: () => (showPageUploadsModal = true),
    toggleBacklinks: () => (showBacklinks = !showBacklinks),
    openStyles: () => startShowPageStylesModal(),
    openHelp: () => (showPageHelpModal = true),
    configureTable,
    exitConfigureTable,
    toggleTableStats,
    toggleTableStatsEdit,
    pullTable,
    configureMiniApp,
    exitConfigureMiniApp,
    exportPage,
}

$: pageLinks = generatePageLinks(activePage, {
    miniAppConfigMode,
    tableStatsView,
    tableStatsEditMode,
    tableConfigureMode,
    tablePullPageId,
    handlers: linkHandlers,
})

// On a phone they are behind the ⋯ button.
const depth = getContext(PAGE_DEPTH) ?? 0
const owner = {}
$: offerPageMenu(owner, $phoneFrame && activePage ? { depth, page: activePage, tools: pageLinks } : null)
onDestroy(() => offerPageMenu(owner, null))

// Reset Mini App config mode whenever the page changes
$: if ((activePage?.id ?? null) !== lastActivePageId) {
    lastActivePageId = activePage?.id ?? null
    if (miniAppConfigMode) miniAppConfigMode = false
    if (tableStatsView) tableStatsView = false
    if (tableStatsEditMode) tableStatsEditMode = false
    if (tableConfigureMode) tableConfigureMode = false
    if (showPageHelpModal) showPageHelpModal = false
}
</script>

<span class="page-nav-links" class:compact>
    {#each pageLinks as { type, href, text, onClick, target, active }}
        {#if type === 'link'}
            <a {href} {target} class="special" class:active>{text}</a>
        {:else}
            <a
                {href}
                on:click|preventDefault|stopPropagation={onClick}
                class:active>{text}</a
            >
        {/if}
    {/each}
</span>

<MobilePageNavMenu links={pageLinks} />

<Portal>
    {#if showPageHelpModal}
        <Modal
            width={pageHelp.groups.length === 1
                ? 'min(720px, calc(100vw - 32px))'
                : 'min(960px, calc(100vw - 32px))'}
            on:close-modal={() => (showPageHelpModal = false)}
        >
            <div class="page-help-header">
                <div>
                    <h2 class="heading">{pageHelp.title} Help</h2>
                    <p>{pageHelp.description}</p>
                </div>
                <button
                    type="button"
                    aria-label="Close help"
                    on:click={() => (showPageHelpModal = false)}>Close</button
                >
            </div>
            <div
                class="page-help-groups"
                class:single={pageHelp.groups.length === 1}
            >
                {#each pageHelp.groups as group}
                    <section class="page-help-group">
                        <h3>{group.title}</h3>
                        <div class="page-help-items">
                            {#each group.items as item}
                                <div class="page-help-item">
                                    <div class="page-help-copy">
                                        <strong>{item.name}</strong>
                                        <span>{item.description}</span>
                                    </div>
                                    {#if item.shortcut}
                                        <kbd>{item.shortcut}</kbd>
                                    {/if}
                                </div>
                            {/each}
                        </div>
                    </section>
                {/each}
            </div>
        </Modal>
    {/if}

    {#if showPageHistoryModal && $phoneFrame}
        <PhoneSheet label="Page History" full onClose={closePhoneHistory}>
            <div class="head">
                <strong>
                    {#if !phoneVersion}
                        Page History
                    {:else if phoneVersion.id === CURRENT_VERSION}
                        Current version
                    {:else}
                        {formatVersion(phoneVersion)}
                    {/if}
                </strong>
                <button type="button" aria-label="Close" on:click={closePhoneHistory}><Icon name="close" /></button>
            </div>
            {#if phoneVersion}
                <div class="preview">
                    <PageHistoryPreview
                        page={activePage}
                        content={pageHistoryItemViewPageContent}
                        contentOlder={pageHistoryItemViewPageContentOlder}
                        hasOlder={pageHistoryVersions.at(-1)?.id !== phoneVersion.id}
                        loading={pageHistoryItemViewLoading}
                        failed={pageHistoryItemViewError}
                    />
                </div>
                <div class="foot">
                    <button type="button" on:click={closePhoneVersion}>All versions</button>
                    <span></span>
                    {#if phoneVersion.id !== CURRENT_VERSION}
                        <button type="button" on:click={() => togglePinPageHistoryItem(phoneVersion)}
                            >{isPinned(phoneVersion) ? 'Unpin' : 'Pin'}</button
                        >
                        <button type="button" class="btn" on:click={() => restorePageHistoryItem(phoneVersion.id)}
                            >Restore</button
                        >
                    {/if}
                </div>
            {:else}
                <div class="rows">
                    {#each pageHistoryVersions as version (version.id)}
                        <button type="button" on:click={() => openPhoneVersion(version)}>
                            <span>{version.id === CURRENT_VERSION ? 'Current version' : formatVersion(version)}</span>
                            {#if isPinned(version)}<small>📌</small>{/if}
                        </button>
                    {:else}
                        {#if pageHistoryFailed}
                            <p class="none" role="alert">The history could not be loaded. Check your connection.</p>
                            <button type="button" class="act" on:click={() => loadPageHistory(activePage.id)}
                                >Try again</button
                            >
                        {:else if pageHistoryLoaded}
                            <p class="none">No History Found</p>
                        {/if}
                    {/each}
                </div>
            {/if}
        </PhoneSheet>
    {:else if showPageHistoryModal}
        <Modal on:close-modal={() => (showPageHistoryModal = false)}>
            <h2 class="heading">Page History</h2>
            <div class:page-history-container={activePageHistoryItem}>
                <div class="page-history-sidebar oy-a">
                    <table>
                        {#each pageHistoryVersions as pageHistoryItem}
                            <tr
                                class:active={activePageHistoryItem?.id ===
                                    pageHistoryItem.id}
                            >
                                <td
                                    on:click={() =>
                                        viewPageHistoryItem(pageHistoryItem)}
                                    style="cursor: pointer;"
                                    title={pageHistoryItem.id === CURRENT_VERSION
                                        ? 'The page as it is now'
                                        : 'The page as it was until this save'}
                                >
                                    {#if pageHistoryItem.id === CURRENT_VERSION}
                                        Current version
                                    {:else}
                                        {format(
                                            pageHistoryItem.created_at + 'Z',
                                            'DD-MM-YYYY hh:mm:ss A',
                                        )}
                                    {/if}
                                </td>
                                <td>
                                    <button
                                        class="btn-sm"
                                        on:click={() =>
                                            viewPageHistoryItem(
                                                pageHistoryItem,
                                            )}>View</button
                                    >
                                </td>
                                {#if pageHistoryItem.id === CURRENT_VERSION}
                                    <td></td>
                                    <td></td>
                                {:else}
                                <td>
                                    <button
                                        class="btn-sm"
                                        on:click|stopPropagation={() =>
                                            restorePageHistoryItem(
                                                pageHistoryItem.id,
                                            )}>Restore</button
                                    >
                                </td>
                                <td>
                                    <button
                                        class="btn-sm"
                                        title={pageHistoryItem.pinned &&
                                        pageHistoryItem.pinned == 1
                                            ? 'Unpin'
                                            : 'Pin'}
                                        on:click|stopPropagation={() =>
                                            togglePinPageHistoryItem(
                                                pageHistoryItem,
                                            )}
                                        >{pageHistoryItem.pinned &&
                                        pageHistoryItem.pinned == 1
                                            ? 'Unpin'
                                            : 'Pin'}</button
                                    >
                                </td>
                                {/if}
                                <td
                                    >{pageHistoryItem.pinned &&
                                    pageHistoryItem.pinned == 1
                                        ? '📌'
                                        : ''}</td
                                >
                            </tr>
                        {:else}
                            <div>No History Found</div>
                        {/each}
                    </table>
                </div>
                {#if activePageHistoryItem}
                    <div class="page-history-content oy-a">
                        <PageHistoryPreview
                            page={activePage}
                            content={pageHistoryItemViewPageContent}
                            contentOlder={pageHistoryItemViewPageContentOlder}
                            hasOlder={pageHistoryVersions.at(-1)?.id !==
                                activePageHistoryItem.id}
                            loading={pageHistoryItemViewLoading}
                            failed={pageHistoryItemViewError}
                        />
                    </div>
                {/if}
            </div>
        </Modal>
    {/if}

    {#if showPageUploadsModal}
        <Modal on:close-modal={() => (showPageUploadsModal = false)}>
            <h2 class="heading">Page Uploads</h2>
            <div class="oy-a" style="max-height: 80vh">
                <table>
                    {#each pageUploads as pageUploadsItem}
                        <tr>
                            <td>
                                {format(
                                    pageUploadsItem.created_at + 'Z',
                                    'DD-MM-YYYY hh:mm:ss A',
                                )}
                                {#if !pageUploadsItem.used}
                                    <span
                                        style="margin-left: 0.5em; padding: 1px 5px; background: #f59e0b; color: white; border-radius: 3px; font-size: 0.75em;"
                                        >Not Used</span
                                    >
                                {/if}
                            </td>
                            <!-- show view if image, show download if file -->
                            <td
                                ><button
                                    class="btn-sm"
                                    on:click={() => viewImage(pageUploadsItem)}
                                    >View</button
                                ></td
                            >
                            <td
                                ><button
                                    class="btn-sm"
                                    on:click={() =>
                                        deleteImage(pageUploadsItem.id)}
                                    >Delete</button
                                ></td
                            >
                        </tr>
                    {:else}
                        <div>No Uploads Found</div>
                    {/each}
                </table>
            </div>
        </Modal>
    {/if}

    {#if showPageStylesModal && $phoneFrame}
        <PhoneSheet label="Page Styles" onClose={() => (showPageStylesModal = false)}>
            <div class="head">
                <strong>Page Styles</strong>
                <button type="button" aria-label="Close" on:click={() => (showPageStylesModal = false)}
                    ><Icon name="close" /></button
                >
            </div>
            <form on:submit|preventDefault={savePhoneStyles}>
                <div class="cardform">
                    <label>
                        <span>Font</span>
                        <select class="input" bind:value={pageStyles.font} required>
                            {#each PAGE_FONTS as font}<option>{font}</option>{/each}
                        </select>
                    </label>
                    <div class="two">
                        <label>
                            <span>Font Size</span>
                            <input
                                class="input"
                                type="text"
                                inputmode="numeric"
                                pattern="[0-9]+"
                                bind:value={pageStyles.fontSize}
                                required
                            />
                        </label>
                        <label>
                            <span>Unit</span>
                            <select class="input" bind:value={pageStyles.fontSizeUnit} required>
                                {#each FONT_SIZE_UNITS as unit}<option>{unit}</option>{/each}
                            </select>
                        </label>
                    </div>
                </div>
                <div class="foot">
                    <button type="button" on:click={resetPhoneStyles}>Reset to default</button>
                    <span></span>
                    <button class="btn" disabled={!/^[0-9]+$/.test(pageStyles.fontSize)}>Save Styles</button>
                </div>
            </form>
        </PhoneSheet>
    {:else if showPageStylesModal}
        <Modal on:close-modal={() => (showPageStylesModal = false)}>
            <h2 class="heading">Page Styles</h2>
            <form on:submit|preventDefault={savePageStyles}>
                <div>
                    <label>
                        <div>Font</div>
                        <div>
                            <select
                                class="input w-100p"
                                bind:value={pageStyles.font}
                                required
                            >
                                {#each PAGE_FONTS as font}<option>{font}</option>{/each}
                            </select>
                        </div>
                    </label>
                </div>
                <div class="mt-1em">
                    <!-- svelte-ignore a11y-label-has-associated-control -->
                    <label>
                        <div>Font Size</div>
                        <div>
                            <input
                                class="input"
                                type="text"
                                pattern="[0-9]+"
                                bind:value={pageStyles.fontSize}
                                required
                            />
                            <select
                                class="input"
                                bind:value={pageStyles.fontSizeUnit}
                                required
                            >
                                {#each FONT_SIZE_UNITS as unit}<option>{unit}</option>{/each}
                            </select>
                        </div>
                    </label>
                </div>
                <div class="mt-1em">
                    <button class="btn w-100p">Save Styles</button>
                </div>
            </form>
            <div class="mt-1em" style="text-align: center">
                <a
                    href="#page-styles-reset-to-default"
                    on:click|preventDefault|stopPropagation={resetPageStylesToDefault}
                    >Reset to default</a
                >
            </div>
        </Modal>
    {/if}
</Portal>

<style>
.page-nav-links {
    display: flex;
    align-items: center;
    gap: 2px;
}

@media only screen and (max-width: 1000px) {
    .page-nav-links {
        display: none;
    }
}

a {
    color: var(--color-pa-btn);
    text-decoration: none;
    padding: 4px 10px;
    border-radius: 5px;
    font-size: 14px;
}

.compact a {
    padding: 2px 6px;
    font-size: 13px;
}

a:hover {
    background: var(--bg-pa-hover);
    color: var(--color-pa-hover);
}

a.active {
    background: var(--color-pa-btn);
    color: #fff;
}

a.active:hover {
    background: var(--color-pa-btn);
    color: #fff;
    opacity: 0.9;
}

a.special {
    font-weight: 500;
}

.oy-a {
    overflow-y: auto;
}

.page-help-header {
    display: flex;
    gap: 1rem;
    align-items: start;
    justify-content: space-between;
    margin-bottom: 1rem;
}

.page-help-header .heading {
    margin-bottom: 0.25rem;
}

.page-help-header p {
    margin: 0;
    color: var(--color-utility);
    line-height: 1.45;
}

.page-help-header button {
    padding: 0.28rem 0.55rem;
    border: 1px solid var(--border-select);
    border-radius: 4px;
    background: var(--bg-select);
    color: var(--color-section);
    cursor: pointer;
}

.page-help-groups {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1rem;
    align-items: start;
}

.page-help-groups.single {
    grid-template-columns: 1fr;
}

.page-help-group h3 {
    margin: 0 0 0.4rem;
    color: var(--color-section);
    font-size: 0.78rem;
    letter-spacing: 0.04em;
    text-transform: uppercase;
}

.page-help-items {
    overflow: hidden;
    border: 1px solid var(--border-topbar);
    border-radius: 6px;
}

.page-help-item {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 1rem;
    align-items: center;
    padding: 0.65rem 0.75rem;
    border-bottom: 1px solid var(--border-topbar);
}

.page-help-item:last-child {
    border-bottom: 0;
}

.page-help-copy {
    display: grid;
    gap: 0.15rem;
}

.page-help-copy strong {
    color: var(--color-section);
}

.page-help-copy span {
    color: var(--color-utility);
    line-height: 1.35;
}

.page-help-item kbd {
    max-width: 14rem;
    padding: 0.22rem 0.45rem;
    border: 1px solid var(--border-select);
    border-bottom-width: 2px;
    border-radius: 4px;
    background: var(--bg-select);
    color: var(--color-section);
    font: inherit;
    font-size: 0.82rem;
    text-align: center;
    white-space: nowrap;
}

@media (max-width: 600px) {
    .page-help-groups {
        grid-template-columns: 1fr;
    }

    .page-help-item {
        grid-template-columns: 1fr;
        gap: 0.45rem;
    }

    .page-help-item kbd {
        width: fit-content;
    }
}

.page-history-container {
    display: flex;
    flex-direction: column;
    height: 85vh;
    width: 100%;
    min-width: 0;
    gap: 1rem;
}

.page-history-sidebar {
    flex: 0 0 auto;
    min-width: 0;
}

.page-history-sidebar table tr.active {
    background-color: rgba(100, 150, 255, 0.2);
}

.page-history-content {
    flex: 1;
    height: 50vh;
    min-width: 0;
    border-top: 1px solid #ccc;
    padding-top: 1rem;
}

.page-history-sidebar:not(.page-history-container .page-history-sidebar) {
    max-height: 80vh;
}

@media (min-width: 769px) {
    .page-history-container {
        flex-direction: row;
        width: 90vw;
    }

    .page-history-container .page-history-sidebar {
        height: 85vh;
    }

    .page-history-content {
        height: 85vh;
        min-width: 600px;
        border-top: none;
        border-left: 1px solid #ccc;
        padding-top: 0;
        padding-left: 1rem;
    }
}
</style>
