<script context="module">
// Page id to where it was scrolled when it was last left.
const placesLeft = new Map()
// How each page on screen notes its place. A page group or Favorites that is left
// calls them all, as the page in it is off the screen by the time it is told.
const notePlaces = new Set()
</script>

<script>
import Table from './PageTypes/Table.svelte'
import FlatPage from './PageTypes/FlatPage.svelte'
import FlatPageV2 from './PageTypes/FlatPageV2.svelte'
import RichText from './PageTypes/RichText.svelte'
import Spreadsheet from './PageTypes/Spreadsheet.svelte'
import SpreadsheetV2 from './PageTypes/SpreadsheetV2.svelte'
import DrawIO from './PageTypes/DrawIO.svelte'
import Excalidraw from './PageTypes/Excalidraw.svelte'
import PageGroup from './PageTypes/PageGroup.svelte'
import Favorites from './PageTypes/Favorites.svelte'
import Kanban from './PageTypes/Kanban.svelte'
import MiniApp from './PageTypes/MiniApp.svelte'
import VersatileCalculator from './PageTypes/VersatileCalculator.svelte'
import TaskList from './PageTypes/TaskList.svelte'
import { format } from 'date-fns'
import { onDestroy, onMount } from 'svelte'
import defaultKeydownHandlerForContentEditableArea from '../helpers/defaultKeydownHandlerForContentEditableArea.js'
import { isReturning, keepScrollPlace, returnToPlaces, scrollPlaces, watchForOutsideChanges } from '../helpers/outsideChanges.js'
import { whenPageLoaded } from '../helpers/pageRevisions.js'
import { phoneFrame } from '../helpers/phoneFrame.js'
import { dropCaret, noteCaret, returnCaret } from '../helpers/keptCaret.js'

export let notebooks = []
export let activePage = null
export let updatePageName = null
export let className = null
export let viewOnly = null

let viewOnlyComputed = null

$: if (activePage) {
    if (viewOnly === null) {
        viewOnlyComputed = activePage.view_only
    }
}

$: if (viewOnly !== null) {
    if (viewOnly === false) {
        viewOnlyComputed = activePage.view_only
    } else {
        viewOnlyComputed = true
    }
}

// A page saved somewhere else is loaded again in place. A page group's and
// Favorites' own content is only which page is open in them, and the page
// inside is watched by its own Page.
const PAGE_TYPES_HOLDING_PAGES = ['PageGroup', 'Favorites']
let pageElement = null
let entriesElement = null
let contentKey = 0
let watchedPageId = null
let stopWatching = null

$: watchPage(
    activePage && activePage.locked === false && !PAGE_TYPES_HOLDING_PAGES.includes(activePage.type)
        ? activePage.id
        : null,
)

function watchPage(pageId) {
    if (pageId === watchedPageId) return
    stopWatching?.()
    stopWatching = null
    dropCaret(entriesElement)
    watchedPageId = pageId
    if (pageId === null || pageId === undefined) return
    stopWatching = watchForOutsideChanges(pageId, () => {
        const caret = noteCaret(entriesElement)
        const shown = keepScrollPlace(pageElement, entriesElement, whenPageLoaded(pageId))
        contentKey++
        if (caret) returnCaret(entriesElement, caret, shown)
    })
}

onDestroy(() => {
    stopWatching?.()
    dropCaret(entriesElement)
})

// On a phone a page comes back where it was left, as only one shows at a time.
// The page inside a page group or Favorites does this itself.
onMount(() => {
    const places = $phoneFrame && placesLeft.get(activePage?.id)
    if (places && entriesElement) returnToPlaces(pageElement, entriesElement, places, whenPageLoaded(activePage.id))
})
function notePlace() {
    if (!$phoneFrame || !pageElement?.isConnected || watchedPageId === null) return
    // Left again before it was back at its place, which still holds then.
    if (entriesElement && isReturning(entriesElement)) return
    placesLeft.set(watchedPageId, scrollPlaces(pageElement))
}
notePlaces.add(notePlace)
onDestroy(() => {
    notePlaces.forEach((note) => note())
    notePlaces.delete(notePlace)
})

function makeContentEditableSingleLine(e) {
    if (e.key.toLowerCase() === 'enter') {
        e.preventDefault()
    }

    defaultKeydownHandlerForContentEditableArea(e, true)
}
</script>

<main
    bind:this={pageElement}
    class="journal-page {className} {`PageType-${activePage.type}`}"
    style="display: grid; grid-template-rows: {activePage.hide_title ? '1fr' : 'auto 1fr'}; overflow: auto;"
>
    {#if activePage.id !== undefined && activePage.id !== null && activePage.locked === false}
        {#if !activePage.hide_title}
        <div class="page-title-wrapper">
            {#if viewOnlyComputed}
                <h1 class="journal-page-title" style="margin-bottom: 0">
                    {activePage.name}
                </h1>
            {:else}
                <h1
                    class="journal-page-title"
                    contenteditable
                    on:keydown={makeContentEditableSingleLine}
                    spellcheck="false"
                    on:input={updatePageName}
                    style="margin-bottom: 0"
                >
                    {activePage.name}
                </h1>
            {/if}
            <time style="font-size: 10px; color: darkgrey;"
                >{format(
                    activePage.created_at + 'Z',
                    'DD-MM-YYYY hh:mm A',
                )}</time
            >
        </div>
        {/if}
        <div
            bind:this={entriesElement}
            class="journal-page-entries"
            style={activePage.hide_title ? 'margin-top: 0' : ''}
        >
            {#key contentKey}
                {#if activePage.type === 'Table'}
                    <Table
                        bind:pageId={activePage.id}
                        style="font-size: {activePage.font_size ||
                            '14'}{activePage.font_size_unit ||
                            'px'}; font-family: {activePage.font || 'Ubuntu'}"
                        bind:viewOnly={viewOnlyComputed}
                    ></Table>
                {/if}
                {#if activePage.type === 'FlatPage'}
                    <FlatPage
                        bind:pageId={activePage.id}
                        style="font-size: {activePage.font_size ||
                            '14'}{activePage.font_size_unit ||
                            'px'}; font-family: {activePage.font || 'Ubuntu'}"
                        bind:viewOnly={viewOnlyComputed}
                    ></FlatPage>
                {/if}
                {#if activePage.type === 'FlatPageV2'}
                    <FlatPageV2
                        bind:pageId={activePage.id}
                        style="font-size: {activePage.font_size ||
                            '14'}{activePage.font_size_unit ||
                            'px'}; font-family: {activePage.font || 'Ubuntu'}"
                        bind:viewOnly={viewOnlyComputed}
                    ></FlatPageV2>
                {/if}
                {#if activePage.type === 'RichText'}
                    <RichText
                        bind:pageId={activePage.id}
                        style="font-size: {activePage.font_size ||
                            '14'}{activePage.font_size_unit ||
                            'px'}; font-family: {activePage.font || 'Ubuntu'}"
                        bind:viewOnly={viewOnlyComputed}
                    ></RichText>
                {/if}
                {#if activePage.type === 'Spreadsheet'}
                    {#key viewOnlyComputed}
                        <Spreadsheet
                            bind:pageId={activePage.id}
                            bind:viewOnly={viewOnlyComputed}
                        ></Spreadsheet>
                    {/key}
                {/if}
                {#if activePage.type === 'SpreadsheetV2'}
                    {#key `${activePage.id}:${viewOnlyComputed}`}
                        <SpreadsheetV2
                            bind:pageId={activePage.id}
                            bind:viewOnly={viewOnlyComputed}
                        ></SpreadsheetV2>
                    {/key}
                {/if}
                {#if activePage.type === 'DrawIO'}
                    <DrawIO
                        bind:pageId={activePage.id}
                        bind:viewOnly={viewOnlyComputed}
                    ></DrawIO>
                {/if}
                {#if activePage.type === 'Excalidraw'}
                    {#key activePage.id}
                        <Excalidraw
                            bind:pageId={activePage.id}
                            bind:viewOnly={viewOnlyComputed}
                        ></Excalidraw>
                    {/key}
                {/if}
                {#if activePage.type === 'PageGroup'}
                    <PageGroup
                        {notebooks}
                        bind:pageGroupPage={activePage}
                        bind:pageId={activePage.id}
                        bind:viewOnly={viewOnlyComputed}
                        activePageId={activePage.activePageId}
                    ></PageGroup>
                {/if}
                {#if activePage.type === 'Favorites'}
                    <Favorites
                        {notebooks}
                        bind:pageId={activePage.id}
                        bind:viewOnly={viewOnlyComputed}
                        activePageId={activePage.activePageId}
                    ></Favorites>
                {/if}
                {#if activePage.type === 'Kanban'}
                    <Kanban
                        bind:pageId={activePage.id}
                        bind:viewOnly={viewOnlyComputed}
                    ></Kanban>
                {/if}
                {#if activePage.type === 'MiniApp'}
                    <MiniApp
                        bind:pageId={activePage.id}
                        bind:viewOnly={viewOnlyComputed}
                    ></MiniApp>
                {/if}
                {#if activePage.type === 'VersatileCalculator'}
                    <VersatileCalculator
                        bind:pageId={activePage.id}
                        style="font-size: {activePage.font_size ||
                            '14'}{activePage.font_size_unit ||
                            'px'}; font-family: {activePage.font || 'Ubuntu'}"
                        bind:viewOnly={viewOnlyComputed}
                    ></VersatileCalculator>
                {/if}
                {#if activePage.type === 'TaskList'}
                    <TaskList
                        bind:pageId={activePage.id}
                        style="font-size: {activePage.font_size ||
                            '14'}{activePage.font_size_unit ||
                            'px'}; font-family: {activePage.font || 'Ubuntu'}"
                        bind:viewOnly={viewOnlyComputed}
                    ></TaskList>
                {/if}
            {/key}
        </div>
    {/if}
    {#if activePage.locked === true}
        Page Locked
    {/if}
</main>

<style>
h1.journal-page-title {
    margin-top: 0;
    outline: 0;
}

.journal-page-entries {
    margin-top: 0.7em;
    margin-right: 1em;
    overflow: auto;
}

:global(.PageType-RichText) .page-title-wrapper {
    margin-left: 4.5rem;
}

:global(.PageType-Spreadsheet) .page-title-wrapper,
:global(.PageType-SpreadsheetV2) .page-title-wrapper,
:global(.PageType-DrawIO) .page-title-wrapper,
:global(.PageType-Excalidraw) .page-title-wrapper,
:global(.PageType-MiniApp) .page-title-wrapper,
:global(.PageType-Kanban) .page-title-wrapper {
    padding: 0.5rem;
}

:global(.PageType-Spreadsheet .journal-page-entries),
:global(.PageType-SpreadsheetV2 .journal-page-entries),
:global(.PageType-DrawIO .journal-page-entries),
:global(.PageType-Excalidraw .journal-page-entries),
:global(.PageType-MiniApp .journal-page-entries),
:global(.PageType-Kanban .journal-page-entries) {
    margin-top: 0;
    margin-right: 0;
}
</style>
