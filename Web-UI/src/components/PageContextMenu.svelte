<script>
import { arrived, showAlert, showConfirm, showPrompt } from '../helpers/dialogs.js'
export let pageItemContextMenu
export let fetchPages
export let pages
export let activePage
export let notebooks
export let pageGroupId = null
export let favoritesPageId = null
export let hasOpenModal = false
// False for the phone's list of pages, whose menu is for any page in it.
export let forOpenPage = true

import fetchPlus from '../helpers/fetchPlus.js'
import {
    addPageToFavorites,
    removePageFromFavorites,
} from '../helpers/favorites.js'
import { getContext, onDestroy } from 'svelte'
import Portal from './Portal.svelte'
import Modal from './Modal.svelte'
import { eventStore } from '../stores.js'
import { PAGE_DEPTH, offerPageMenu, phoneFrame } from '../helpers/phoneFrame.js'
import { clickOutside } from '../actions/clickOutside.js'

let showMovePageModal = false
let showMovePageModalData = null
let showMovePageModalSelectedNotebook = null
let showMovePageModalSelectedSectionId = null
let showMovePageModalSelectedPageGroupId = null
let pageGroupsForShowMovePageModalSelectedSectionId = []
let showAddToFavoritesModal = false
let favoritesPagesForAddModal = []
let pageToAddToFavorites = null
let showManageFavoritesModal = false
let favoritesContainingPage = []
let pageToManageFavorites = null

$: hasOpenModal = showMovePageModal || showAddToFavoritesModal || showManageFavoritesModal

// The menu closes on any click outside it, a dialog's buttons included. So each
// action below takes the page the menu pointed at, closes the menu, and only
// then opens a dialog. On a phone the same actions are in a sheet instead.
function closeMenu() {
    pageItemContextMenu.page = null
}

const passwordPrompt = (message) => showPrompt(message, '', { type: 'password' })

async function renamePage(target) {
    closeMenu()
    const newName = await showPrompt('Page name:', target.name)
    if (newName && newName.trim()) {
        await fetchPlus.put(`/pages/name/${target.id}`, { pageName: newName.trim() })
        target.name = newName.trim()
        if (activePage.id === target.id) {
            activePage.name = newName.trim()
        }
        pages = pages
    }
}

async function toggleHideTitle(target) {
    const newHideTitle = !target.hide_title
    await fetchPlus.put(`/pages/hide-title/${target.id}`, { hideTitle: newHideTitle })
    target.hide_title = newHideTitle
    if (activePage.id === target.id) {
        activePage.hide_title = newHideTitle
    }
    closeMenu()
}

function openPageNewTab(target) {
    window.open(`/page/${target.id}`)
    closeMenu()
}

async function pageMakeViewOnly(target) {
    await fetchPlus.put(`/pages/view-only/${target.id}`, {
        viewOnly: true,
    })

    target.view_only = true

    if (activePage.id === target.id) {
        activePage.view_only = true
    }

    closeMenu()
}

async function pageEnableEdits(target) {
    await fetchPlus.put(`/pages/view-only/${target.id}`, {
        viewOnly: false,
    })

    target.view_only = false

    if (activePage.id === target.id) {
        activePage.view_only = false
    }

    closeMenu()
}

async function duplicatePage(target) {
    await fetchPlus.post(`/duplicate-page/${target.id}`, {
        pageGroupId: pageGroupId ?? target.parent_id ?? null,
    })
    closeMenu()
    if (pageGroupId) {
        fetchPages(pageGroupId)
    } else {
        fetchPages()
    }
}

async function removeFromFavorites(target) {
    closeMenu()
    if (await showConfirm('Are you sure you want to remove this page from favorites?', { confirmLabel: 'Remove' })) {
        await removePageFromFavorites(favoritesPageId, target.id)

        pages = pages.filter((page) => page.id !== target.id)

        if (activePage.id === target.id) {
            if (pages.length) {
                activePage = pages[0]
            } else {
                activePage = {}
            }
        }

        eventStore.set({
            event: 'pageRemovedFromFavorites',
            data: {
                favoritesPageId,
            },
        })
    }
}

async function startAddToFavorites(target) {
    // Store the page to add
    pageToAddToFavorites = target

    // Fetch all Favorites pages for the user (across all sections)
    favoritesPagesForAddModal = await fetchPlus.get('/favorites-pages')

    if (favoritesPagesForAddModal.length === 0) {
        showAlert('No favorites pages found. Create a Favorites page first.')
        closeMenu()
        return
    }

    showAddToFavoritesModal = true
    closeMenu()
}

async function addToFavorites(favoritesPage) {
    await addPageToFavorites(favoritesPage.id, pageToAddToFavorites.id)

    eventStore.set({
        event: 'pageAddedToFavorites',
        data: {
            favoritesPageId: favoritesPage.id,
        },
    })

    showAddToFavoritesModal = false
    pageToAddToFavorites = null
}

async function startManageFavorites(target) {
    // Store the page to manage
    pageToManageFavorites = target

    // Fetch all Favorites pages
    const allFavoritesPages = await fetchPlus.get('/favorites-pages')

    // Check which ones contain this page
    favoritesContainingPage = []
    for (const favPage of allFavoritesPages) {
        const content = await fetchPlus.get(`/pages/content/${favPage.id}`)
        const parsedContent = content.content
            ? JSON.parse(content.content)
            : { pageRefs: [] }
        const pageRefs = parsedContent.pageRefs || []

        if (pageRefs.includes(target.id)) {
            favoritesContainingPage.push(favPage)
        }
    }

    showManageFavoritesModal = true
    closeMenu()
}

async function removeFromFavoritesPage(favoritesPage) {
    await removePageFromFavorites(favoritesPage.id, pageToManageFavorites.id)

    // Update the list
    favoritesContainingPage = favoritesContainingPage.filter(
        (f) => f.id !== favoritesPage.id,
    )

    eventStore.set({
        event: 'pageRemovedFromFavorites',
        data: {
            favoritesPageId: favoritesPage.id,
        },
    })

    // Close modal if no more favorites
    if (favoritesContainingPage.length === 0) {
        showManageFavoritesModal = false
        pageToManageFavorites = null
    }
}
function startMovePage(target) {
    showMovePageModalData = JSON.parse(JSON.stringify(target))
    showMovePageModalSelectedNotebook = {
        sections: [],
    }
    showMovePageModalSelectedSectionId = null
    showMovePageModal = true
    closeMenu()
}

async function movePage() {
    const existingPageGroupId = showMovePageModalData.parent_id
        ? showMovePageModalData.parent_id
        : null
    const pageGroupId = showMovePageModalSelectedPageGroupId
        ? Number(showMovePageModalSelectedPageGroupId)
        : null
    const sectionId = Number(showMovePageModalSelectedSectionId)

    if (
        showMovePageModalData.section_id === sectionId &&
        existingPageGroupId === pageGroupId
    ) {
        showAlert('Page is already in this section / page group')
        return
    }

    await fetchPlus.put(`/move-page/${showMovePageModalData.id}`, {
        sectionId,
        pageGroupId,
    })

    pages = pages.filter((page) => page.id !== showMovePageModalData.id)

    if (pageGroupId) {
        eventStore.set({
            event: 'pageAddedToPageGroup',
            data: {
                pageGroupId,
            },
        })
        // From the phone's search the group it leaves can be the open one.
        if ($phoneFrame && existingPageGroupId) {
            eventStore.set({ event: 'pageInPageGroupChanged', data: { pageGroupId: existingPageGroupId } })
        }
    } else {
        eventStore.set({
            event: 'pageMovedToSection',
            data: {
                sectionId,
            },
        })

        if (existingPageGroupId) {
            await fetchPlus.put(`/pages/${existingPageGroupId}`, {
                pageContent: JSON.stringify({
                    activePageId: null,
                }),
            })

            eventStore.set({
                event: 'pageRemovedFromPageGroup',
                data: {
                    pageGroupId: existingPageGroupId,
                },
            })
        }
    }

    if (activePage.id === showMovePageModalData.id) {
        activePage = {}
    }

    showMovePageModal = false
}

async function deletePage(target) {
    closeMenu()
    if (await showConfirm('Are you sure you want to delete this page?', { confirmLabel: 'Delete', danger: true })) {
        await fetchPlus.delete(`/pages/${target.id}`)
        pages = pages.filter((page) => page.id !== target.id)

        if (activePage.id === target.id) {
            if (pageGroupId) {
                if (pages.length) {
                    activePage = pages[0]
                    fetchPlus.put(`/pages/${pageGroupId}`, {
                        pageContent: JSON.stringify({
                            activePageId: activePage.id,
                        }),
                    })
                } else {
                    activePage = {}
                    fetchPlus.put(`/pages/${pageGroupId}`, {
                        pageContent: JSON.stringify({
                            activePageId: null,
                        }),
                    })
                }
            } else {
                activePage = {}
            }
        }
    }
}

// In each password action, cancelling a prompt (null) stops quietly. An empty
// answer is told off, as before.
async function passwordProtect(target) {
    closeMenu()
    let password = await passwordPrompt('Password:')
    if (password === null) return
    let passwordConfirm = await passwordPrompt('Password Confirm:')
    if (passwordConfirm === null) return

    if (password && passwordConfirm && password === passwordConfirm) {
        await fetchPlus.put(`/pages/password-protect/${target.id}`, {
            password,
        })

        target.password_exists = true
        target.locked = true
        pages = pages

        if (activePage.id === target.id) {
            activePage.password_exists = true
            activePage.locked = true
        }
    } else {
        if (password === passwordConfirm) {
            showAlert('Empty passwords given')
        } else {
            showAlert("Given passwords didn't match")
        }
    }
}

async function unlockPage(target) {
    closeMenu()
    let password = await passwordPrompt('Password:')
    if (password === null) return

    if (password) {
        const response = await fetchPlus.post(`/pages/unlock/${target.id}`, {
            password,
        })

        if ('error' in response) {
            showAlert('Invalid password given')
        } else {
            target.locked = false
            pages = pages

            if (activePage.id === target.id) {
                activePage.locked = false
            }
        }
    } else {
        showAlert('Empty password given')
    }
}

async function changePagePassword(target) {
    closeMenu()
    let currentPassword = await passwordPrompt('Current Password:')
    if (currentPassword === null) return

    if (currentPassword === '') {
        showAlert('Current Password required')
        return
    }

    let newPassword = await passwordPrompt('New Password:')
    if (newPassword === null) return

    if (newPassword === '') {
        showAlert('New Password required')
        return
    }

    let newPasswordConfirm = await passwordPrompt('Confirm New Password:')
    if (newPasswordConfirm === null) return

    if (newPasswordConfirm === '') {
        showAlert('Confirm New Password required')
        return
    }

    if (newPassword === newPasswordConfirm) {
        const response = await fetchPlus.put(`/pages/change-password/${target.id}`, {
            currentPassword,
            newPassword,
        })

        if ('error' in response) {
            showAlert('Invalid current password given')
        } else {
            showAlert('Page password changed')
        }
    } else {
        showAlert("Given passwords didn't match")
    }
}

async function removePagePassword(target) {
    closeMenu()
    let password = await passwordPrompt('Password:')
    if (password === null) return

    if (password) {
        const response = await fetchPlus.post(`/pages/remove-password/${target.id}`, {
            password,
        })

        if ('error' in response) {
            showAlert('Invalid password given')
        } else {
            target.locked = false
            target.password_exists = false
            pages = pages

            if (activePage.id === target.id) {
                activePage.locked = false
                activePage.password_exists = false
            }
        }
    } else {
        showAlert('Empty password given')
    }
}

async function fetchPageGroupsForSectionId() {
    if (showMovePageModalSelectedSectionId) {
        pageGroupsForShowMovePageModalSelectedSectionId = await fetchPlus.get(
            `/pages/${showMovePageModalSelectedSectionId}?page_groups_only=true`,
        )
    } else {
        pageGroupsForShowMovePageModalSelectedSectionId = []
    }
}

$: fetchPageGroupsForSectionId(showMovePageModalSelectedSectionId)

/** What can be done with `page`, as `{ text, run, danger }`. `run` takes the page. */
export function menuItems(page) {
    if (page.locked !== false) return [{ text: 'Unlock Page', run: unlockPage }]
    return [
        { text: 'Open page in a new tab', run: openPageNewTab },
        { text: 'Rename page', run: renamePage },
        { text: page.hide_title ? 'Show Title' : 'Hide Title', run: toggleHideTitle },
        page.view_only === false
            ? { text: 'Make view only', run: pageMakeViewOnly }
            : { text: 'Enable Edits', run: pageEnableEdits },
        ...(page.password_exists === false
            ? [{ text: 'Password Protect', run: passwordProtect }]
            : [
                  { text: 'Change Password', run: changePagePassword },
                  { text: 'Remove Password', run: removePagePassword },
              ]),
        ...(favoritesPageId !== null
            ? [{ text: 'Remove from Favorites', run: removeFromFavorites }]
            : [
                  { text: 'Duplicate page', run: duplicatePage },
                  ...(page.type !== 'Favorites'
                      ? [
                            { text: 'Add to Favorites', run: startAddToFavorites },
                            { text: 'Manage Favorites', run: startManageFavorites },
                        ]
                      : []),
                  { text: 'Move page', run: startMovePage },
                  { text: 'Delete page', run: deletePage, danger: true },
              ]),
    ]
}

// On a phone the open page's menu is behind the ⋯ button.
const depth = getContext(PAGE_DEPTH) ?? 0
const owner = {}
$: offerPageMenu(
    owner,
    $phoneFrame && forOpenPage && activePage ? { depth, page: activePage, items: menuItems(activePage) } : null,
)
onDestroy(() => offerPageMenu(owner, null))
</script>

<Portal>
    {#if pageItemContextMenu.page}
        <div
            class="context-menu"
            style="left: {pageItemContextMenu.left}px; top: {pageItemContextMenu.top}px"
            use:clickOutside={() => (pageItemContextMenu.page = null)}
        >
            {#each menuItems(pageItemContextMenu.page) as { text, run }}
                <div on:click={() => run(pageItemContextMenu.page)}>{text}</div>
            {/each}
        </div>
    {/if}

    {#if showAddToFavoritesModal}
        <Modal on:close-modal={() => (showAddToFavoritesModal = false)}>
            <h2 class="heading">Add to Favorites</h2>
            <div>
                <p>Select a favorites page to add this page to:</p>
                <div style="max-height: 300px; overflow-y: auto;">
                    {#each favoritesPagesForAddModal as favoritesPage}
                        <div
                            style="padding: 0.5rem; cursor: pointer; border: 1px solid #ccc; margin-bottom: 0.25rem;"
                            on:click={() => arrived(addToFavorites(favoritesPage))}
                        >
                            {favoritesPage.name}
                        </div>
                    {/each}
                </div>
            </div>
        </Modal>
    {/if}

    {#if showManageFavoritesModal}
        <Modal
            on:close-modal={() => {
                showManageFavoritesModal = false
                pageToManageFavorites = null
            }}
        >
            <h2 class="heading">Manage Favorites</h2>
            <div>
                {#if favoritesContainingPage.length > 0}
                    <p>This page is in the following favorites:</p>
                    <div style="max-height: 300px; overflow-y: auto;">
                        {#each favoritesContainingPage as favoritesPage}
                            <div
                                style="padding: 0.5rem; border: 1px solid #ccc; margin-bottom: 0.25rem; display: flex; justify-content: space-between; align-items: center;"
                            >
                                <span>{favoritesPage.name}</span>
                                <button
                                    class="btn-sm"
                                    on:click={() =>
                                        arrived(removeFromFavoritesPage(favoritesPage))}
                                >
                                    Remove
                                </button>
                            </div>
                        {/each}
                    </div>
                {:else}
                    <p>This page is not in any favorites pages.</p>
                {/if}
            </div>
        </Modal>
    {/if}

    {#if showMovePageModal}
        <Modal on:close-modal={() => (showMovePageModal = false)}>
            <h2 class="heading">Move Page</h2>
            <form on:submit|preventDefault={() => arrived(movePage())}>
                <div>
                    Selected Page:
                    <div style="font-weight: bold">
                        {showMovePageModalData.name}
                    </div>
                </div>
                <div class="mt-1em">
                    <label>
                        Select Target Notebook<br />
                        <!-- svelte-ignore a11y-no-onchange -->
                        <select
                            class="input w-100p"
                            required
                            bind:value={showMovePageModalSelectedNotebook}
                            on:change={() =>
                                (showMovePageModalSelectedSectionId = null)}
                        >
                            <option disabled></option>
                            {#each notebooks as notebook}
                                <option value={notebook}>{notebook.name}</option
                                >
                            {/each}
                        </select>
                    </label>
                </div>
                <div class="mt-1em">
                    <label>
                        Select Target Section<br />
                        <select
                            class="input w-100p"
                            required
                            bind:value={showMovePageModalSelectedSectionId}
                            on:change={() =>
                                (showMovePageModalSelectedPageGroupId = null)}
                        >
                            <option></option>
                            {#each showMovePageModalSelectedNotebook.sections.filter( (item) => {
                                    if (showMovePageModalData.type !== 'PageGroup') {
                                        return true
                                    } else {
                                        return item.id !== showMovePageModalData.section_id
                                    }
                                }, ) as section}
                                <option
                                    value={section.id}
                                    selected={showMovePageModalSelectedSectionId ===
                                        section.id}>{section.name}</option
                                >
                            {/each}
                        </select>
                    </label>
                </div>
                {#if showMovePageModalData.type !== 'PageGroup'}
                    <div class="mt-1em">
                        <label>
                            Select Page Group<br />
                            <select
                                class="input w-100p"
                                bind:value={
                                    showMovePageModalSelectedPageGroupId
                                }
                            >
                                <option></option>
                                {#each pageGroupsForShowMovePageModalSelectedSectionId as pageGroup}
                                    <option
                                        value={pageGroup.id}
                                        selected={showMovePageModalSelectedPageGroupId ===
                                            pageGroup.id}
                                        >{pageGroup.name}</option
                                    >
                                {/each}
                            </select>
                        </label>
                    </div>
                {/if}
                <button class="mt-1em w-100p">Move Page</button>
            </form>
        </Modal>
    {/if}
</Portal>
