<script>
// The phone's way around: one bar at the bottom with the open page, search and
// ⋯, and the sheets they open. The list of pages browses the sections without
// touching the open page.
import { onDestroy, onMount, tick } from 'svelte'
import Icon from './Icon.svelte'
import PageRow from './PageRow.svelte'
import PhoneSheet from './PhoneSheet.svelte'
import CellBar from './CellBar.svelte'
import WritingBar from './WritingBar.svelte'
import PageContextMenu from '../PageContextMenu.svelte'
import AddPageModal from '../Modals/AddPageModal.svelte'
import { hold } from '../../actions/hold.js'
import fetchPlus from '../../helpers/fetchPlus.js'
import { arrived, showAlert } from '../../helpers/dialogs.js'
import { closeEverything, noticeOpening, onPhoneBack } from '../../helpers/phoneBack.js'
import { askUncrossed } from '../../helpers/pageListAnswers.js'
import { isUnlocked, keepUnlocked } from '../../helpers/unlockedPages.js'
import { itemMenu, pageMenus, pageNote } from '../../helpers/phoneFrame.js'
import { followWriting, pagePick, writing } from '../../helpers/phoneWriting.js'
import { rankResults, searchWords, snippetParts, toResult } from '../../helpers/pageSearch.js'
import { eventStore, role } from '../../stores.js'

export let notebooks
export let notebooksLoaded
export let profiles
export let selectedProfileId
export let activeSection
export let activePage
export let pages
export let pagesLoaded
export let pagesFailed
export let fetchPages
export let refreshPages
export let notebooksFailed
export let retryNotebooks
export let showRecycleBin
export let theme
export let setTheme
export let sectionMenuItems
export let notebookMenuItems
export let appActions
export let accountActions
export let openPage
export let createSection
export let addNotebook
export let toggleNotebookExpanded
export let openRecycleBin
export let manageProfiles

const THEMES = ['golden', 'slate', 'forest', 'midnight', 'rose']

const notebookOf = (section) => notebooks.find((notebook) => notebook.id === section?.notebook_id)
const samePage = (a, b) => a?.id !== undefined && a?.id === b?.id

// ---- the bar

$: openNotebook = (notebooks, notebookOf(activeSection))
$: openSection = openNotebook?.sections.find((section) => section.id === activeSection.id) ?? activeSection
$: sectionPath = [openNotebook?.name, openSection.name].filter(Boolean).join(' › ')
// From the list first, as a title changed on the page is told there.
$: openPageName = pages.find((page) => samePage(page, activePage))?.name ?? activePage?.name
$: openName = showRecycleBin ? 'Recycle Bin' : (openPageName ?? openSection.name ?? 'Your pages')
$: openPath = showRecycleBin ? '' : activePage?.name === undefined ? (openNotebook?.name ?? '') : sectionPath

onMount(followWriting)

// ---- the list of pages: one section at a time, or the notebooks

let pagesOpen = false
let listElement = null
// The section on screen, null for the notebooks.
let listSectionId = null
// Which side the next screen slides in from.
let slide = ''
// Pages of sections other than the open one, by section id.
let otherPages = {}
let otherFailedId = null

$: sections = notebooks.flatMap((notebook) => notebook.sections)
$: listSection = sections.find((section) => section.id === listSectionId) ?? null
$: if (notebooksLoaded && !listSection) leaveListSection()
$: listIsOpenSection = listSectionId !== null && listSectionId === activeSection.id
$: known = listIsOpenSection ? (pagesLoaded ? pages : null) : (otherPages[listSectionId] ?? null)
$: listFailed = listIsOpenSection ? pagesFailed : otherFailedId !== null && otherFailedId === listSectionId

// It was deleted or moved to another profile.
function leaveListSection() {
    listSectionId = null
}

// The pages as the rows show them. The menu of a page changes them in here.
let listed = []
$: list(known)
$: keepListed(listed)

// Not a `$:` assignment: Svelte would then work `listed` out again from `known`
// after every change to it, and undo the change.
function list(loaded) {
    listed = loaded ?? []
}

function keepListed(changed) {
    if (!known || changed === known) return
    if (listIsOpenSection) pages = changed
    else otherPages = { ...otherPages, [listSectionId]: changed }
}

/** `isRefresh` when it only brings the pages on screen up to date. */
async function loadOther(sectionId, isRefresh = false) {
    otherFailedId = null
    try {
        let isShown = isRefresh
        const show = (loaded) => {
            otherPages = { ...otherPages, [sectionId]: keepUnlocked(loaded, isShown ? otherPages[sectionId] : []) }
            isShown = true
        }
        show(await askUncrossed(() => fetchPlus.get(`/pages/${sectionId}`), otherPages[sectionId] ? null : show))
    } catch {
        // Pages from an earlier visit are still worth showing.
        if (!otherPages[sectionId]) otherFailedId = sectionId
    }
}

const loadOpenSection = () => (pagesFailed ? fetchPages() : refreshPages()).catch(() => {})
const loadList = (sectionId) => (sectionId === activeSection.id ? loadOpenSection() : loadOther(sectionId))

async function showOpenRow() {
    await tick()
    const row = listElement?.querySelector('.here')
    if (!row) return
    const list = listElement.getBoundingClientRect()
    const at = row.getBoundingClientRect()
    if (at.top < list.top || at.bottom > list.bottom - 20) row.scrollIntoView({ block: 'center' })
}

function openPages() {
    slide = ''
    listSectionId = activeSection.id ?? null
    pagesOpen = true
    loadOpenSection()
    showOpenRow()
}

function closePages() {
    pagesOpen = false
    stopSearch()
    $pagePick?.(null)
}

// For a link to a page, from the bar of the page being written. The list then
// has only pages to pick. Not a `$:` statement: Svelte would not work out the
// section on screen again after it.
onDestroy(pagePick.subscribe((picking) => picking && openPages()))
onDestroy(() => $pagePick?.(null))

function pick(page) {
    const picked = $pagePick
    pagePick.set(null)
    closePages()
    picked(page)
}

function toNotebooks() {
    slide = 'left'
    listSectionId = null
    showOpenRow()
}

function toSection(section) {
    slide = 'right'
    listSectionId = section.id
    loadList(section.id)
    showOpenRow()
}

// The page tapped last. On a slow connection an earlier one can still be loading.
let asked = null

async function open(page) {
    if ($pagePick) return pick(page)
    const sectionPages = page.section_id === listSectionId ? known : null
    // Closed first when the page is at hand, so the tap answers at once.
    const isAtHand = page.section_id === activeSection.id
    if (isAtHand) closeEverything()
    asked = page
    // Nor is it once something else was opened, such as a menu or a form.
    const openedSince = noticeOpening()
    const isWanted = () => asked === page && (isAtHand || !openedSince())
    try {
        await openPage(page, sectionPages, isWanted)
        if (!isAtHand && isWanted()) closeEverything()
    } catch {
        if (isWanted()) showAlert('The page could not be opened. Check your connection and try again.')
    }
}

async function addSection(notebook) {
    const section = await createSection(notebook)
    if (section) toSection(section)
}

// ---- a new page

// Where it goes: `{ section, first }`
let newPage = null

// ---- search

const SEARCH_AFTER_MS = 150
const ASK_FOR = 200
const SHOW_AT_FIRST = 60

let searchElement = null
let searching = false
// Opened from the bar, so Cancel goes back to the page instead of the list.
let searchFromBar = false
let query = ''
let inText = false
let answer = { key: '', results: [], more: false }
let searchFailed = false
let openFirstWhenAnswered = false
let searchTimer = null
let listTop = 0

$: words = searchWords(query)
$: key = `${inText ? 'text' : 'name'} ${words.join(' ')}`
$: filtering = searching && words.length > 0
$: askSoon(key, filtering)
$: keepListTop(filtering)
$: answered = answer.key === key
$: results = filtering ? rankResults(query, candidates(answer, answered, listed)) : []
$: near = listSection ? results.filter((result) => result.section_id === listSectionId) : []
$: elsewhere = results.filter((result) => !near.includes(result))
$: hits = [...near.slice(0, SHOW_AT_FIRST), ...elsewhere.slice(0, SHOW_AT_FIRST)]
$: if (openFirstWhenAnswered && answered) {
    openFirstWhenAnswered = false
    if (hits.length) open(hits[0])
}

// Until the answer is here: what an earlier one found, and the pages of the
// section, as far as their names have the words.
function candidates(answer, answered, listed) {
    const found = answered ? answer.results : answer.results.map((result) => ({ ...result, snippet: undefined }))
    const ids = new Set(found.map((result) => result.id))
    return [...found, ...listed.filter((page) => !ids.has(page.id))]
}

function askSoon(key, filtering) {
    clearTimeout(searchTimer)
    searchFailed = false
    openFirstWhenAnswered = false
    if (filtering) searchTimer = setTimeout(() => ask(key), SEARCH_AFTER_MS)
}

async function ask(asked) {
    const request = (searchContent) =>
        fetchPlus.post('/pages/search', {
            query,
            searchContent,
            anyOrder: true,
            limit: ASK_FOR,
            firstSectionId: listSectionId,
        })
    searchFailed = false
    try {
        // The names too, so a page is found by the start of its name either way.
        const answers = await Promise.all(inText ? [request(false), request(true)] : [request(false)])
        if (asked !== key) return
        const byId = new Map()
        for (const hit of answers.flat()) byId.set(hit.id, { ...byId.get(hit.id), ...toResult(hit) })
        answer = {
            key: asked,
            results: [...byId.values()],
            more: answers.some((hits) => hits.length >= ASK_FOR),
        }
    } catch {
        if (asked === key) searchFailed = true
    }
}

// The list comes back where it was once the words are gone.
async function keepListTop(filtering) {
    if (filtering) {
        listTop = listElement?.scrollTop ?? 0
        return
    }
    await tick()
    if (listElement && listTop) listElement.scrollTop = listTop
    listTop = 0
}

async function openSearch() {
    openPages()
    searching = searchFromBar = true
    await tick()
    searchElement?.focus({ preventScroll: true })
}

function stopSearch() {
    // A page tapped before and still loading is no longer wanted.
    asked = null
    searching = searchFromBar = false
    query = ''
    searchElement?.blur()
}

// Started from the list's own field, the search is one step of Back by itself.
let searchClosed = null
$: stepIntoSearch(searching && !searchFromBar)

function stepIntoSearch(inList) {
    if (inList === Boolean(searchClosed)) return
    searchClosed?.()
    searchClosed = inList ? onPhoneBack(stopSearch) : null
}
onDestroy(() => stepIntoSearch(false))

const cancelSearch = () => (searchFromBar ? closePages() : stopSearch())

function onSearchKeydown(event) {
    if (event.key !== 'Enter' || !filtering) return
    event.preventDefault()
    if (hits.length) open(hits[0])
    else openFirstWhenAnswered = !answered
}

const placeOf = (result) => {
    const place = near.includes(result) ? [] : [result.notebook_name, result.section_name]
    return [...place, result.parent_name].filter(Boolean).join(' › ')
}

// ---- menus

let listMenu = null
let menuOpen = false
let menuPageId = null

// The page inside a page group first, as it is the one on screen.
$: openMenus = showRecycleBin ? [] : [...$pageMenus].reverse()
$: menu = openMenus.find((each) => each.page.id === menuPageId) ?? openMenus[0]
$: if (menuOpen && !menu) menuOpen = false

function openMenu() {
    menuPageId = null
    menuOpen = true
}

function useTool(tool) {
    // A dialog it opens closes back to the menu it came from.
    if (!tool.opensView) menuOpen = false
    tool.onClick()
}

function runOpenPageItem({ run }) {
    const { page } = menu
    menuOpen = false
    arrived(run(page))
}

const sectionMenu = (section) => () => {
    const notebook = notebookOf(section)
    itemMenu.set({
        title: section.name,
        items: sectionMenuItems.map((item) => ({ ...item, run: () => item.run(section, notebook) })),
    })
}

const notebookMenu = (notebook) => () =>
    itemMenu.set({
        title: notebook.name,
        items: [
            { text: 'Add Section', run: () => addSection(notebook) },
            ...notebookMenuItems.map((item) => ({ ...item, run: () => item.run(notebook) })),
        ],
    })

// The page last unlocked from a search result, so its menu offers the rest.
let unlockedResult = null

const listedPageMenu = (page) => async () => {
    let target = [...listed, unlockedResult].find((each) => samePage(each, page))
    try {
        // A search result does not say everything its menu depends on.
        target ??= keepUnlocked([await fetchPlus.get(`/pages/info/${page.id}`)], $pageMenus.map((each) => each.page))[0]
    } catch {
        showAlert('The menu could not be opened. Check your connection and try again.')
        return
    }
    itemMenu.set({
        title: target.name,
        items: listMenu.menuItems(target).map((item) => ({
            ...item,
            run: async () => {
                if (!(await arrived(item.run(target)))) return
                unlockedResult = isUnlocked(target) ? target : null
                refreshAfter(target)
            },
        })),
    })
}

// A page changed that is in a search result, a page group or another section.
function refreshAfter(page) {
    if (page.parent_id) {
        eventStore.set({ event: 'pageInPageGroupChanged', data: { pageGroupId: page.parent_id } })
        eventStore.set(null)
    }
    refreshLists(page.section_id)
}

function refreshLists(sectionId) {
    if (sectionId === activeSection.id) loadOpenSection()
    else if (otherPages[sectionId]) loadOther(sectionId, true)
    if (filtering) ask(key)
}

onDestroy(
    eventStore.subscribe((event) => {
        if (event?.event === 'pageMovedToSection') refreshLists(event.data.sectionId)
        else if (event?.event === 'pageAddedAfterClosing') refreshLists(event.data.page.section_id)
        else if (event?.event === 'pageAddedToPageGroup' || event?.event === 'pageRemovedFromPageGroup') refreshLists(null)
    }),
)

function runItem(item) {
    const { page } = $itemMenu
    itemMenu.set(null)
    arrived(item.run(page))
}

onDestroy(() => itemMenu.set(null))
onDestroy(() => clearTimeout(searchTimer))
</script>

{#if $writing?.cell}
    <CellBar cell={$writing.cell} />
{:else if $writing}
    <WritingBar {...$writing} />
{:else}
{#if $pageNote}
    <div class="phone-note">
        <span>{$pageNote.text}</span>
        <button type="button" on:click={$pageNote.run}>{$pageNote.label}</button>
    </div>
{/if}
<nav class="phone-bar">
    <button type="button" class="where" aria-label="Your pages. Open: {openName}" on:click={openPages}>
        <Icon name="menu" size={20} />
        <span><strong>{openName}</strong><small>{openPath}</small></span>
    </button>
    <button type="button" aria-label="Search" on:click={openSearch}><Icon name="search" /></button>
    <button type="button" aria-label="Page actions" disabled={!menu} on:click={openMenu}><Icon name="more" /></button>
</nav>
{/if}

{#if pagesOpen}
    <PhoneSheet label="Your pages" full onClose={closePages}>
        {#if $pagePick}
            <p class="picking">Tap the page to link to.</p>
        {/if}
        {#key listSectionId}
            <div class="screen {slide}" class:filtering>
                <header class="title">
                    {#if listSection}
                        <div>
                            <h2>{listSection.name}</h2>
                            <small>{notebookOf(listSection)?.name ?? ''}</small>
                        </div>
                        {#if !$pagePick}
                            <button type="button" aria-label="Section actions" on:click={sectionMenu(listSection)}
                                ><Icon name="more" /></button
                            >
                        {/if}
                    {:else if filtering || $pagePick}
                        <div><h2>All pages</h2></div>
                    {:else}
                        <label>
                            <small>Profile</small>
                            <select bind:value={selectedProfileId}>
                                {#each profiles as profile}
                                    <option value={profile.id}>{profile.name}</option>
                                {/each}
                            </select>
                        </label>
                    {/if}
                </header>

                {#if filtering}
                    <div class="list results">
                        {#if searchFailed}
                            <p class="none" role="alert">Could not search all pages. Check your connection.</p>
                            <button type="button" class="act" on:click={() => ask(key)}>Try again</button>
                        {/if}
                        {#if listSection && !near.length && answered}
                            <p class="none">
                                {inText ? 'No page here has these words.' : 'No page name here has these words.'}
                            </p>
                        {/if}
                        {#each hits as result, index (result.id)}
                            {@const snippet = result.snippet && !result.locked ? snippetParts(result.snippet, result.name) : null}
                            {#if listSection && index === Math.min(SHOW_AT_FIRST, near.length)}
                                <h3>Everywhere else</h3>
                            {/if}
                            <PageRow
                                page={result}
                                path={placeOf(result)}
                                here={samePage(result, activePage)}
                                onHold={$pagePick ? null : listedPageMenu(result)}
                                on:click={() => open(result)}
                            >
                                {#if snippet}
                                    <span class="bit">{snippet.before}<mark>{snippet.match}</mark>{snippet.after}</span>
                                {/if}
                            </PageRow>
                        {/each}
                        {#if answered && !elsewhere.length && (listSection || !hits.length)}
                            <p class="none">
                                {#if !inText}
                                    “Search in content” looks inside the pages too.
                                {:else if listSection}
                                    Nothing found in any other page.
                                {:else}
                                    No page has these words.
                                {/if}
                            </p>
                        {/if}
                        {#if answer.more && answered}
                            <p class="none">Many more. One more word narrows them down.</p>
                        {:else if results.length > hits.length}
                            <p class="none">{results.length - hits.length} more. One more word narrows them down.</p>
                        {/if}
                    </div>
                {:else if listSection}
                    <div class="list" bind:this={listElement}>
                        {#if listFailed}
                            <p class="none" role="alert">These pages could not be loaded. Check your connection.</p>
                            <button type="button" class="act" on:click={() => loadList(listSectionId)}>Try again</button>
                        {:else if !known}
                            <p class="none late">Loading…</p>
                        {:else}
                            {#if listed.length && !$pagePick}
                                <button
                                    type="button"
                                    class="act"
                                    on:click={() => (newPage = { section: listSection, first: true })}
                                    ><Icon name="plus" size={20} />Add Page</button
                                >
                            {/if}
                            {#each listed as page (page.id)}
                                <PageRow
                                    {page}
                                    here={samePage(page, activePage)}
                                    onHold={$pagePick ? null : listedPageMenu(page)}
                                    on:click={() => open(page)}
                                />
                            {/each}
                            {#if !$pagePick}
                                <button
                                    type="button"
                                    class="act"
                                    on:click={() => (newPage = { section: listSection, first: false })}
                                    ><Icon name="plus" size={20} />Add Page</button
                                >
                            {:else if !listed.length}
                                <p class="none">No pages in this section.</p>
                            {/if}
                        {/if}
                    </div>
                {:else}
                    <div class="list tree" bind:this={listElement}>
                        {#if notebooksFailed}
                            <p class="none" role="alert">Your notebooks could not be loaded. Check your connection.</p>
                            <button type="button" class="act" on:click={retryNotebooks}>Try again</button>
                        {/if}
                        {#each notebooksFailed ? [] : notebooks as notebook (notebook.id)}
                            <div class="nb">
                                <button
                                    type="button"
                                    aria-expanded={Boolean(notebook.expanded)}
                                    use:hold={$pagePick ? null : notebookMenu(notebook)}
                                    on:click={() => toggleNotebookExpanded(notebook)}
                                >
                                    <Icon name={notebook.expanded ? 'down' : 'next'} size={18} />
                                    <span>{notebook.name}</span>
                                </button>
                                {#if !$pagePick}
                                    <button
                                        type="button"
                                        class="dots"
                                        aria-label="{notebook.name} actions"
                                        on:click={notebookMenu(notebook)}><Icon name="more" size={20} /></button
                                    >
                                {/if}
                            </div>
                            {#if notebook.expanded}
                                {#each notebook.sections as section (section.id)}
                                    <button
                                        type="button"
                                        class="s"
                                        class:here={section.id === activeSection.id}
                                        use:hold={$pagePick ? null : sectionMenu(section)}
                                        on:click={() => toSection(section)}>{section.name}</button
                                    >
                                {/each}
                            {/if}
                        {/each}
                        {#if !$pagePick}
                            {#if !notebooksFailed}
                                <button type="button" class="act" on:click={() => arrived(addNotebook())}
                                    ><Icon name="plus" size={20} />Add Notebook</button
                                >
                            {/if}
                            <div class="rows below">
                                <button
                                    type="button"
                                    on:click={() => {
                                        openRecycleBin()
                                        closePages()
                                    }}>Recycle Bin</button
                                >
                                {#each appActions as { text, run }}
                                    <button type="button" on:click={run}>{text}</button>
                                {/each}
                                <h3>Profile</h3>
                                <button type="button" on:click={manageProfiles}>Manage Profiles</button>
                                <h3>Account</h3>
                                {#if $role === 'admin'}
                                    <a href="#admin">Admin Panel</a>
                                {/if}
                                {#each accountActions as { text, run }}
                                    <button type="button" on:click={run}>{text}</button>
                                {/each}
                                <label>
                                    <span>Theme</span>
                                    <select
                                        class="input"
                                        value={theme}
                                        on:change={(event) => setTheme(event.target.value)}
                                    >
                                        {#each THEMES as name}
                                            <option value={name}>{name[0].toUpperCase() + name.slice(1)}</option>
                                        {/each}
                                    </select>
                                </label>
                            </div>
                        {/if}
                    </div>
                {/if}
            </div>
        {/key}
        {#if searching}
            <label class="content">
                <input type="checkbox" bind:checked={inText} on:change={() => searchElement.focus()} />
                Search in content
            </label>
        {/if}
        <div class="foot">
            {#if !searching && listSection}
                <button type="button" class="up" on:click={toNotebooks}><Icon name="back" size={20} />Sections</button>
            {/if}
            <input
                class="input"
                type="search"
                enterkeyhint="go"
                autocomplete="off"
                autocapitalize="off"
                aria-label="Search"
                placeholder={!searching ? 'Search' : inText ? 'Words in a page' : 'Page name'}
                bind:value={query}
                bind:this={searchElement}
                on:focus={() => (searching = true)}
                on:keydown={onSearchKeydown}
            />
            {#if searching}
                <button type="button" on:click={cancelSearch}>Cancel</button>
            {:else}
                <button type="button" aria-label="Close" on:click={closePages}><Icon name="close" /></button>
            {/if}
        </div>
    </PhoneSheet>

    <!-- The menu of any page in the list or the results. -->
    <PageContextMenu
        bind:this={listMenu}
        pageItemContextMenu={{ page: null }}
        fetchPages={() => loadList(listSectionId ?? activeSection.id)}
        bind:pages={listed}
        bind:activePage
        {notebooks}
        forOpenPage={false}
    />

    {#if newPage}
        <AddPageModal
            sectionId={newPage.section.id}
            notebookId={newPage.section.notebook_id}
            pages={listed}
            addPageToTop={newPage.first}
            placeName={newPage.section.name}
            {activePage}
            setPages={(added) => (listed = added)}
            setActivePage={open}
            openPage={open}
            onClose={() => (newPage = null)}
        />
    {/if}
{/if}

{#if menuOpen && menu}
    <PhoneSheet label="Page actions" onClose={() => (menuOpen = false)}>
        <div class="head">
            {#if openMenus.length > 1}
                <div class="which">
                    {#each openMenus as { page } (page.id)}
                        <button
                            type="button"
                            class:on={page.id === menu.page.id}
                            aria-pressed={page.id === menu.page.id}
                            on:click={() => (menuPageId = page.id)}>{page.name}</button
                        >
                    {/each}
                </div>
            {:else}
                <strong>{menu.page.name}</strong>
            {/if}
            <button type="button" aria-label="Close" on:click={() => (menuOpen = false)}><Icon name="close" /></button>
        </div>
        <div class="menus">
            {#if menu.tools.length}
                <div class="grid">
                    {#each menu.tools as tool (tool.text)}
                        {#if tool.type === 'link'}
                            <a href={tool.href} target={tool.target} on:click={() => (menuOpen = false)}>{tool.text}</a>
                        {:else}
                            <button type="button" class:on={tool.active} on:click={() => useTool(tool)}
                                >{tool.text}</button
                            >
                        {/if}
                    {/each}
                </div>
            {/if}
            <div class="grid">
                {#each menu.items as item (item.text)}
                    <button type="button" class:danger={item.danger} on:click={() => runOpenPageItem(item)}
                        >{item.text}</button
                    >
                {/each}
            </div>
        </div>
    </PhoneSheet>
{/if}

{#if $itemMenu}
    <PhoneSheet label={$itemMenu.title} over onClose={() => itemMenu.set(null)}>
        <div class="head">
            <strong>{$itemMenu.title}</strong>
            <button type="button" aria-label="Close" on:click={() => itemMenu.set(null)}><Icon name="close" /></button>
        </div>
        <div class="popitems">
            {#each $itemMenu.items as item}
                <button type="button" class:danger={item.danger} on:click={() => runItem(item)}>{item.text}</button>
            {/each}
        </div>
    </PhoneSheet>
{/if}
