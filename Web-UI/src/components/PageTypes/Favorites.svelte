<script>
export let notebooks = []
export let pageId = null
export let viewOnly = false
export let activePageId = null

// The page to open first, once. The person may have moved on by the next load.
let firstPageId = activePageId

let pages = []
let pagesLoaded = false
let pagesFailed = false
let activePage = null
let tabsElement = null
let showBacklinks = false
let pageItemContextMenu = {
    left: 0,
    top: 0,
    page: null,
}
let pageContextMenuHasOpenModal = false

$: fetchPages(pageId)

import fetchPlus from '../../helpers/fetchPlus.js'
import { tellSaveFailed } from '../../helpers/pageRevisions.js'
import Page from '../Page.svelte'
import { saveSoon } from '../../helpers/pageLeaving.js'
import PageNav from '../PageNav.svelte'
import BacklinksPanel from '../BacklinksPanel.svelte'
import { dragSort } from '../../actions/dragSort.js'
import { eventStore } from '../../stores.js'
import PageContextMenu from '../PageContextMenu.svelte'
import { getContext, setContext, tick } from 'svelte'
import { hold } from '../../actions/hold.js'
import { PAGE_DEPTH, itemMenu, phoneFrame } from '../../helpers/phoneFrame.js'
import { scrollTabIntoView } from '../../helpers/scrollTabIntoView.js'

// The pages in here have menus of their own on a phone.
setContext(PAGE_DEPTH, (getContext(PAGE_DEPTH) ?? 0) + 1)

let pageContextMenu = null
const phoneMenu = (page) => () => itemMenu.set({ title: page.name, page, items: pageContextMenu.menuItems(page) })

// On a phone the tabs slide in one row, see PageGroup.
$: if ($phoneFrame) scrollActiveTabIntoView(activePage)

async function scrollActiveTabIntoView() {
    await tick()
    scrollTabIntoView(tabsElement, 40)
}

eventStore.subscribe((event) => {
    if (
        event &&
        event.event === 'pageAddedToFavorites' &&
        event.data.favoritesPageId === pageId
    ) {
        fetchPages(pageId)
    }

    if (
        event &&
        event.event === 'pageRemovedFromFavorites' &&
        event.data.favoritesPageId === pageId
    ) {
        fetchPages(pageId)
    }
})

function fetchPages(pageId) {
    if (pageId) {
        pagesFailed = false
        Promise.all([
            fetchPlus.get(`/favorites/${pageId}`),
            fetchPlus.get(`/pages/content/${pageId}`),
        ]).then(([pagesData, pageData]) => {
            pages = pagesData
            pagesLoaded = true

            if (pages.length) {
                const firstPage = firstPageId && pages.find((page) => page.id === firstPageId)
                firstPageId = null
                if (firstPage) {
                    selectPage(firstPage)
                    return
                }

                let parsedResponse = pageData.content
                    ? JSON.parse(pageData.content)
                    : {
                          activePageId: null,
                          pageRefs: [],
                      }

                if (parsedResponse.activePageId) {
                    activePage = pages.find(
                        (page) => page.id === parsedResponse.activePageId,
                    )
                } else {
                    activePage = pages[0]
                }
            }
        }).catch((failure) => {
            pagesFailed = true
            throw failure
        })
    }
}

// Another page can be open by the time it is saved.
const updatePageName = (e) => savePageName(activePage.id, e.target.innerText)
const savePageName = saveSoon(function (pageId, pageName) {
    fetchPlus.put(`/pages/name/${pageId}`, { pageName }).catch(tellSaveFailed)
    const page = pages.find((page) => page.id === pageId)
    if (!page) return
    page.name = pageName
    pages = pages
}, 500)

function onSort(draggedPage, targetPage) {
    const draggedIndex = pages.findIndex((page) => page.id === draggedPage.id)
    const targetIndex = pages.findIndex((page) => page.id === targetPage.id)

    // Remove the dragged item from the array
    pages.splice(draggedIndex, 1)

    // Insert the dragged item at the new position
    pages.splice(targetIndex, 0, draggedPage)

    // Update the pages array
    pages = [...pages]

    // For favorites, we store the sort order in the favorites page content, not in the pages themselves
    const pageRefs = pages.map((page) => page.id)

    fetchPlus.put(`/pages/${pageId}`, {
        pageContent: JSON.stringify({
            activePageId: activePage ? activePage.id : null,
            pageRefs: pageRefs,
        }),
    })
}

function selectPage(page) {
    activePage = page

    // Get current page content to preserve pageRefs
    fetchPlus.get(`/pages/content/${pageId}`).then((pageData) => {
        let parsedResponse = pageData.content
            ? JSON.parse(pageData.content)
            : {
                  activePageId: null,
                  pageRefs: [],
              }

        fetchPlus.put(`/pages/${pageId}`, {
            pageContent: JSON.stringify({
                activePageId: page.id,
                pageRefs: parsedResponse.pageRefs || [],
            }),
        })
    })
}

function handleContextMenu(event, page) {
    event.preventDefault()
    pageItemContextMenu = {
        page,
        left: event.clientX,
        top: event.clientY,
    }
}

window.addEventListener('click', (e) => {
    if (!e.target.closest('.context-menu')) {
        pageItemContextMenu.page = null
    }
})
</script>

<div class="page-holder" style="display: grid; grid-template-rows: auto auto 1fr; height: 100%">
    {#if $phoneFrame && pagesFailed && pages.length === 0}
        <div class="page-holder-empty" role="alert">
            The pages in here could not be loaded. Check your connection.
            <button on:click={() => fetchPages(pageId)}>Try again</button>
        </div>
    {:else if pages.length === 0 && (pagesLoaded || !$phoneFrame)}
        <div class="page-holder-empty">
            There are no pages in this favorites.
            {#if !viewOnly}
                Add pages to favorites from the page context menu.
            {/if}
        </div>
    {/if}
    <div class="favorites-tabs" bind:this={tabsElement}>
        {#each pages as page}
            <a
                href={`/page/${page.id}`}
                on:click|preventDefault={() => selectPage(page)}
                class:active={activePage && activePage.id === page.id}
                use:dragSort={{ item: page, onSort }}
                use:hold={$phoneFrame ? phoneMenu(page) : null}
                on:contextmenu={(e) => $phoneFrame || handleContextMenu(e, page)}
                >{page.parent_name
                    ? `${page.parent_name} > `
                    : ''}{page.name}</a
            >
        {/each}
    </div>

    {#if activePage && pages.length > 0}
        <div class="page-holder-nav" style="margin-bottom: 1rem">
            <PageNav bind:activePage bind:showBacklinks compact></PageNav>
        </div>
        {#key activePage.id}
            <Page {activePage} {updatePageName} {viewOnly} />
        {/key}
    {/if}

    {#if showBacklinks && activePage}
        <BacklinksPanel
            pageId={activePage.id}
            on:close={() => (showBacklinks = false)}
        ></BacklinksPanel>
    {/if}

    {#if pageItemContextMenu.page || pageContextMenuHasOpenModal || (activePage !== null && activePage.id !== undefined && activePage.id !== null)}
        <PageContextMenu
            bind:this={pageContextMenu}
            bind:pageItemContextMenu
            {fetchPages}
            bind:pages
            bind:activePage
            {notebooks}
            favoritesPageId={pageId}
            bind:hasOpenModal={pageContextMenuHasOpenModal}
        ></PageContextMenu>
    {/if}
</div>

<style>
.favorites-tabs {
    display: flex;
    margin-bottom: 1rem;
}

.favorites-tabs > a {
    display: block;
    text-decoration: none;
    color: inherit;
    padding: 0.3rem;
    border: 1px solid #ccc;
    cursor: pointer;
}

.favorites-tabs > a:not(:last-of-type) {
    border-right: 0;
}

.favorites-tabs > a.active {
    background-color: #fff6e5;
}
</style>
