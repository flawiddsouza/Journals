<script>
import { arrived, showAlert, showConfirm, showPrompt } from '../helpers/dialogs.js'
import { onMount, onDestroy, tick } from 'svelte'
import { eventStore, role } from '../stores.js'
import { slugify } from '../helpers/string.js'
import { focus } from '../actions/focus.js'
import { isTouchPrimary, mobileViewportMql } from '../actions/touchGuard.js'
import { clickOutside } from '../actions/clickOutside.js'
import { getTheme, setTheme as persistTheme, initTheme } from '../helpers/theme.js'
import { shouldShowPageNav } from '../helpers/pageCapabilities.js'
import { replaceAddress, whenAllClosed } from '../helpers/phoneBack.js'
import { askUncrossed } from '../helpers/pageListAnswers.js'
import { tellSaveFailed } from '../helpers/pageRevisions.js'
import { followTopLine } from '../helpers/keepTopLine.js'
import { keepUnlocked } from '../helpers/unlockedPages.js'
import { phoneFrame } from '../helpers/phoneFrame.js'
import { stopWriting } from '../helpers/phoneWriting.js'
import { followPhoneViewport } from '../helpers/phoneViewport.js'
import PhoneNav from './phone/PhoneNav.svelte'
import './phone/phone.css'

let pages = []
let pagesFilter = ''

$: filteredPages =
    pagesFilter !== ''
        ? pages.filter((page) =>
              page.name.toLowerCase().includes(pagesFilter.toLowerCase()),
          )
        : pages

let leftOpen = true
let rightOpen = true

// Both sidebars toggle together via the hamburger. A phone has neither, see
// PhoneNav.
function toggleSidebars() {
    const newOpen = !(leftOpen && rightOpen)
    leftOpen = newOpen
    rightOpen = newOpen
}

function clampMenuPos(e) {
    const MENU_W = 220
    const MENU_H = 200
    return {
        left: Math.min(e.pageX, window.innerWidth - MENU_W - 8),
        top: Math.min(e.pageY, window.innerHeight - MENU_H - 8),
    }
}

// The phone layout: one bar at the bottom instead of the top bar and the
// sidebars. The page itself stays in place when a phone is turned, and what is
// open on top of it, such as a form being filled in, keeps the layout until it
// closes.
const mobileMql = mobileViewportMql()
$phoneFrame = Boolean(mobileMql?.matches)
let stopFollowingViewport = null
const topLine = followTopLine()
$: layOutFor($phoneFrame)

function layOutFor(phone) {
    // The height the phone layout uses is there before the layout and goes after
    // it. Without it nothing scrolls for a moment, and tables and boards go back
    // to the top.
    if (phone) stopFollowingViewport = followPhoneViewport(topLine.keep, stopWriting)
    document.documentElement.classList.toggle('phone-frame', phone)
    if (phone) return
    stopFollowingViewport?.()
    stopFollowingViewport = null
}

function handleMqlChange() {
    whenAllClosed(async () => {
        if ($phoneFrame === mobileMql.matches) return
        $phoneFrame = mobileMql.matches
        await tick()
        topLine.keep()
    })
}

onMount(() => mobileMql?.addEventListener('change', handleMqlChange))

onDestroy(() => {
    mobileMql?.removeEventListener('change', handleMqlChange)
    topLine.stop()
    $phoneFrame = false
    layOutFor(false)
})

let notebooks = []

import fetchPlus from '../helpers/fetchPlus.js'

let profiles = [
    {
        id: null,
        name: 'Default',
    },
]

function clearDocumentLocationHash() {
    replaceAddress(' ')
}

// On a phone Back closes what is open instead of going through past profiles,
// so the address changes in place (phoneBack.js).
function setDocumentLocationHash(hash) {
    if ($phoneFrame) {
        replaceAddress('#' + hash)
    } else {
        document.location.hash = hash
    }
}

function setSelectedProfileFromLocationHash() {
    if (document.location.hash === '#admin' && $role === 'admin') return
    if (document.location.hash) {
        let localionHashProfile = profiles.find(
            (profile) =>
                slugify(profile.name) === document.location.hash.substring(1),
        )
        if (
            localionHashProfile &&
            selectedProfileId === localionHashProfile.id
        ) {
            return
        }
        if (localionHashProfile) {
            selectedProfileId = localionHashProfile.id
        } else {
            // clear location hash and load notebooks when hash on load is invalid
            clearDocumentLocationHash()
            selectedProfileId = null
            if (firstLoadFetchNotebooks) {
                fetchNotebooks()
            }
        }
    }
}

function fetchProfiles() {
    fetchPlus.get(`/profiles`).then((response) => {
        profiles = response
        setSelectedProfileFromLocationHash()
    }).catch((failure) => {
        // The address names the profile whose notebooks are still to be loaded.
        if (firstLoadFetchNotebooks && document.location.hash) notebooksFailed = true
        throw failure
    })
}

fetchProfiles()

// this is triggered when the user clicks on a bookmark of a journals url with location hash in it,
// so the switch to the given profile happens - else nothing happens, only the hash in the url changes
// while the profile remains unchanged
window.onhashchange = setSelectedProfileFromLocationHash

let selectedProfileId = null

let showManageProfilesModal = false

async function addProfile() {
    let profileName = await showPrompt('Enter a name for the new profile')
    if (profileName && profileName.trim() !== '') {
        fetchPlus.post('/profiles', { profileName }).then(() => {
            fetchProfiles()
        })
    }
}

async function renameProfile(profile) {
    let newProfileName = await showPrompt(
        'Enter the new name for the profile',
        profile.name,
    )
    if (newProfileName && newProfileName.trim() !== '') {
        fetchPlus
            .put(`/profiles/name/${profile.id}`, {
                profileName: newProfileName,
            })
            .then(() => {
                if (profile.id === selectedProfileId) {
                    setDocumentLocationHash(slugify(newProfileName))
                }
                fetchProfiles()
            })
    }
}

async function deleteProfile(profileId) {
    if (await showConfirm('Are you sure you want to delete this profile?', { confirmLabel: 'Delete', danger: true })) {
        fetchPlus.delete(`/profiles/delete/${profileId}`).then(() => {
            fetchProfiles()
            if (profileId === selectedProfileId) {
                selectedProfileId = null
            }
        })
    }
}

let firstLoadFetchNotebooks = true
let notebooksRequest = null
// The profile it asks for.
let notebooksProfileId = null
// The phone's list says so.
let notebooksFailed = false
// The notebooks openPageAnywhere already has of the profile it switches to.
let notebooksAhead = null

function retryNotebooks() {
    fetchProfiles()
    fetchNotebooks(selectedProfileId)
    if (pagesFailed) fetchPages().catch(() => {})
}

function fetchNotebooks(profileId = null) {
    if (profileId) {
        setDocumentLocationHash(
            slugify(
                profiles.find((profile) => profile.id === profileId).name,
            ),
        )
    } else {
        if (!firstLoadFetchNotebooks) {
            // don't reset document.location.hash on first load
            clearDocumentLocationHash()
        } else {
            // if first load
            if (document.location.hash) {
                // if hash exists on load, exit method, to prevent double loading of notebooks route
                return
            }
        }
    }
    // Also one picked before the first notebooks were here.
    const isOtherProfile = notebooksRequest !== null && profileId !== notebooksProfileId
    notebooksProfileId = profileId
    notebooksFailed = false
    const ahead = notebooksAhead?.profileId === profileId ? notebooksAhead.notebooks : null
    notebooksAhead = null
    const request = Promise.resolve(ahead ?? fetchPlus.get(`/notebooks?profile_id=${profileId}`)).then((response) => {
        // Another profile was picked meanwhile, and its notebooks are on their way.
        if (request !== notebooksRequest) return
        notebooks = response
        if (!firstLoadFetchNotebooks || isOtherProfile) {
            pages = []
            activeSection = {}
            activePage = {}
        }
        firstLoadFetchNotebooks = false
    }).catch((failure) => {
        if (request === notebooksRequest) notebooksFailed = true
        throw failure
    })
    notebooksRequest = request
}

$: fetchNotebooks(selectedProfileId)

async function addNotebook() {
    let notebookName = await showPrompt('Enter new notebook name')
    if (notebookName) {
        const response = await fetchPlus.post('/notebooks', {
            notebookName,
            profileId: selectedProfileId,
        })

        notebooks.push({
            id: response.insertedRowId,
            name: notebookName,
            expanded: true,
            sections: [],
        })

        notebooks = notebooks
    }
}

// Resolves to the new section, or to nothing when no name was given.
async function createSection(notebook) {
    let sectionName = await showPrompt('Enter new section name')
    if (sectionName) {
        const response = await fetchPlus.post('/sections', {
            notebookId: notebook.id,
            sectionName,
        })

        let newSection = {
            id: response.insertedRowId,
            name: sectionName,
            notebook_id: notebook.id,
        }

        notebook.sections.push(newSection)
        notebooks = notebooks

        return newSection
    }
}

async function addSectionToNotebook(notebook) {
    const newSection = await createSection(notebook)
    if (newSection) activeSection = newSection
}

let savedActiveSection = localStorage.getItem('activeSection')
let activeSection = savedActiveSection ? JSON.parse(savedActiveSection) : {}

$: if (activeSection) {
    fetchPages()
    localStorage.setItem('activeSection', JSON.stringify(activeSection))
}

let activePage = {}
// Until a page has been open, the one saved last time is still to be opened.
let hadActivePage = false
let showBacklinks = false
function closeBacklinks() { showBacklinks = false }

$: if (activePage && activePage.id) {
    localStorage.setItem('activePage', JSON.stringify(activePage))
    closeBacklinks()
    hadActivePage = true
} else {
    if (hadActivePage) {
        localStorage.removeItem('activePage')
    }
    closeBacklinks()
}

let pagesRequest = null
// The section `pages` holds, null while they load.
let pagesSectionId = null
let pagesFailed = false
// What openPageAnywhere knows of the section about to open: its pages, and the
// page to show when it is inside a page group.
let pagesAhead = null

function fetchPages() {
    pagesRequest = loadPages(activeSection)
    return pagesRequest
}

async function loadPages(section) {
    if (!section.id) {
        return
    }

    const ahead = pagesAhead?.sectionId === section.id ? pagesAhead : null
    pagesAhead = null
    if (!ahead) pages = []
    pagesSectionId = null
    pagesFailed = false

    let loaded
    try {
        loaded = await (ahead?.pages ?? fetchPlus.get(`/pages/${section.id}`))
    } catch (failure) {
        if (section.id === activeSection.id) pagesFailed = true
        throw failure
    }
    // Another section was picked meanwhile, and its pages are on their way.
    if (section.id !== activeSection.id) return
    pages = loaded
    pagesSectionId = section.id

    let savedActivePage = localStorage.getItem('activePage')
    savedActivePage = savedActivePage ? JSON.parse(savedActivePage) : {}

    if (savedActivePage) {
        let page = pages.find((page) => page.id === savedActivePage.id)
        if (page === undefined) {
            localStorage.removeItem('activePage')
            activePage = {}
        } else {
            openTopPage(page, ahead?.pageInGroupId)
        }
    }
}

/** Opens a page of the section, and in a page group the page `pageInGroupId`.
 *  The group reads that once, as it is drawn, so the page in the list goes on
 *  without it. It stays the same object as in the list, or a change made to the
 *  open page would be missing there. */
async function openTopPage(page, pageInGroupId) {
    if (pageInGroupId) page.activePageId = pageInGroupId
    activePage = page
    if (!pageInGroupId) return
    await tick()
    delete page.activePageId
}

/** Brings the list of the open section up to date and leaves the open page as
 *  it is. Each page stays the same object, see openTopPage. */
async function refreshPages() {
    const { id } = activeSection
    if (!id || pagesSectionId !== id) return
    const loaded = await askUncrossed(() => fetchPlus.get(`/pages/${id}`))
    // Another section was opened meanwhile.
    if (pagesSectionId !== id) return
    const known = new Map(pages.map((page) => [page.id, page]))
    pages = keepUnlocked(loaded, pages).map((page) => (known.has(page.id) ? Object.assign(known.get(page.id), page) : page))
}

let showAddPageModal = false
let addPageToTop = false

function setPages(updatedPages) {
    pages = updatedPages
}

function setActivePage(updatedActivePage) {
    activePage = updatedActivePage
}

let pageItemContextMenu = {
    left: 0,
    top: 0,
    page: null,
}
let pageContextMenuHasOpenModal = false

function handlePageItemContextMenu(e, page) {
    const { left, top } = clampMenuPos(e)
    pageItemContextMenu.left = left
    pageItemContextMenu.top = top
    pageItemContextMenu.page = page
}

let sectionItemContextMenu = {
    left: 0,
    top: 0,
    section: null,
    notebook: null,
}

function handleSectionItemContextMenu(e, section, notebook) {
    const { left, top } = clampMenuPos(e)
    sectionItemContextMenu.left = left
    sectionItemContextMenu.top = top
    sectionItemContextMenu.section = section
    sectionItemContextMenu.notebook = notebook
}

let showMoveSectionModal = false
let showMoveSectionModalData = null
let showMoveSectionModalSelectedNotebookId = null

function startMoveSection(section) {
    showMoveSectionModalSelectedNotebookId = null
    showMoveSectionModalData = JSON.parse(JSON.stringify(section))
    showMoveSectionModal = true
}

async function moveSection() {
    await fetchPlus.put(`/move-section/${showMoveSectionModalData.id}`, {
        notebookId: showMoveSectionModalSelectedNotebookId,
    })

    let sourceNotebook = notebooks.find(
        (notebook) => notebook.id === showMoveSectionModalData.notebook_id,
    )
    sourceNotebook.sections = sourceNotebook.sections.filter(
        (section) => section.id !== showMoveSectionModalData.id,
    )

    let targetNotebook = notebooks.find(
        (notebook) => notebook.id === showMoveSectionModalSelectedNotebookId,
    )
    let sectionToInsert = JSON.parse(JSON.stringify(showMoveSectionModalData))
    sectionToInsert.notebook_id = showMoveSectionModalSelectedNotebookId
    targetNotebook.sections.push(sectionToInsert)

    notebooks = notebooks

    if (activeSection.id === showMoveSectionModalData.id) {
        activeSection = {}
    }

    if (activePage.section_id === showMoveSectionModalData.id) {
        activePage = {}
    }

    showMoveSectionModal = false
}

async function renameSection(section) {
    // The menu closes on any click outside it, a dialog's buttons included,
    // so it is closed before the dialog opens.
    sectionItemContextMenu.section = null
    sectionItemContextMenu.notebook = null
    let newSectionName = await showPrompt('Enter new section name', section.name)
    if (newSectionName) {
        await fetchPlus.put(`/sections/name/${section.id}`, {
            sectionName: newSectionName,
        })
        section.name = newSectionName
        notebooks = notebooks
    }
}

async function deleteSection(deleted, notebook) {
    sectionItemContextMenu.section = null
    sectionItemContextMenu.notebook = null
    if (await showConfirm('Move this section to the recycle bin?', { confirmLabel: 'Move to recycle bin', danger: true })) {
        await fetchPlus.delete(`/sections/${deleted.id}`)
        notebook.sections = notebook.sections.filter(
            (section) => section.id !== deleted.id,
        )
        notebooks = notebooks

        if (activeSection.id === deleted.id) {
            activeSection = {}
        }

        // set activePage to {} if it belongs to the deleted section
        if (activePage.section_id === deleted.id) {
            activePage = {}
        }
    }
}

// What a section's menu has, on the desktop and on a phone.
const sectionMenuItems = [
    { text: 'Move section', run: startMoveSection },
    { text: 'Rename section', run: renameSection },
    { text: 'Delete section', run: deleteSection, danger: true },
]

let notebookItemContextMenu = {
    left: 0,
    top: 0,
    notebook: null,
}

function handleNotebookItemContextMenu(e, notebook) {
    const { left, top } = clampMenuPos(e)
    notebookItemContextMenu.left = left
    notebookItemContextMenu.top = top
    notebookItemContextMenu.notebook = notebook
}

let showMoveNotebookModal = false
let showMoveNotebookModalData = null
let showMoveNotebookModalSelectedProfileId = null

function startMoveNotebook(notebook) {
    showMoveNotebookModalSelectedProfileId = ''
    showMoveNotebookModalData = JSON.parse(JSON.stringify(notebook))
    showMoveNotebookModalData.profile_id = selectedProfileId
    showMoveNotebookModal = true
}

async function moveNotebook() {
    await fetchPlus.put(`/move-notebook/${showMoveNotebookModalData.id}`, {
        profileId: showMoveNotebookModalSelectedProfileId,
    })

    notebooks = notebooks.filter(
        (notebook) => notebook.id !== showMoveNotebookModalData.id,
    )

    if (activeSection.notebook_id === showMoveNotebookModalData.id) {
        activeSection = {}
    }

    if (activePage.notebook_id === showMoveNotebookModalData.id) {
        activePage = {}
    }

    showMoveNotebookModal = false
}

let showConfigureSectionSortOrderModal = false
let showConfigureSectionSortOrderModalData = null

function startConfigureSectionSortOrder(notebook) {
    showConfigureSectionSortOrderModalData = JSON.parse(
        JSON.stringify(notebook),
    )
    showConfigureSectionSortOrderModal = true
}

function configureSectionSortOrder() {
    fetchPlus.post(
        '/sections/sort-order/update',
        showConfigureSectionSortOrderModalData.sections.map((item) => ({
            sectionId: item.id,
            sortOrder: Number(item.sort_order),
        })),
    )

    let targetNotebook = notebooks.find(
        (notebook) => notebook.id === showConfigureSectionSortOrderModalData.id,
    )
    targetNotebook.sections = showConfigureSectionSortOrderModalData.sections
    targetNotebook.sections = targetNotebook.sections.sort(
        (a, b) => a.sort_order - b.sort_order,
    )
    notebooks = notebooks

    showConfigureSectionSortOrderModal = false
}

async function renameNotebook(notebook) {
    notebookItemContextMenu.notebook = null
    let newNotebookName = await showPrompt('Enter new notebook name', notebook.name)
    if (newNotebookName) {
        await fetchPlus.put(`/notebooks/name/${notebook.id}`, {
            notebookName: newNotebookName,
        })
        notebook.name = newNotebookName
        notebooks = notebooks
    }
}

async function deleteNotebook(deleted) {
    notebookItemContextMenu.notebook = null
    if (await showConfirm('Move this notebook to the recycle bin?', { confirmLabel: 'Move to recycle bin', danger: true })) {
        await fetchPlus.delete(`/notebooks/${deleted.id}`)
        notebooks = notebooks.filter((notebook) => notebook.id !== deleted.id)

        // set activeSection to {} if it belongs to the deleted notebook
        if (activeSection.notebook_id === deleted.id) {
            activeSection = {}
        }
        // set activePage to {} if it belongs to the deleted notebook
        if (activePage.notebook_id === deleted.id) {
            activePage = {}
        }
    }
}

const notebookMenuItems = [
    { text: 'Move notebook', run: startMoveNotebook },
    { text: 'Configure section sort order', run: startConfigureSectionSortOrder },
    { text: 'Rename notebook', run: renameNotebook },
    { text: 'Delete notebook', run: deleteNotebook, danger: true },
]

import { saveSoon } from '../helpers/pageLeaving.js'

// Another page or section can be open by the time it is saved.
const updatePageName = (e) => savePageName(activePage.id, e.target.innerText)
const savePageName = saveSoon(function (pageId, pageName) {
    fetchPlus.put(`/pages/name/${pageId}`, { pageName }).catch(tellSaveFailed)
    const page = pages.find((page) => page.id === pageId)
    if (!page) return
    page.name = pageName
    if (pageId === activePage.id) localStorage.setItem('activePage', JSON.stringify(page))
    pages = pages
}, 500)

import { logoutAccount } from '../helpers/account.js'

async function logout() {
    if (await showConfirm('Are you sure you want to logout?', { confirmLabel: 'Logout' })) {
        logoutAccount()
    }
}

function toggleNotebookExpanded(notebook) {
    notebook.expanded = !notebook.expanded
    notebooks = notebooks
    fetchPlus.put(`/notebooks/expanded/${notebook.id}`, {
        notebookExpanded: notebook.expanded ? 1 : 0,
    })
}

let showChangePasswordModal = false

let changePasswordObj = {
    currentPassword: '',
    newPassword: '',
    error: '',
}

function changePassword() {
    fetchPlus
        .post('/change-password', {
            currentPassword: changePasswordObj.currentPassword,
            newPassword: changePasswordObj.newPassword,
        })
        .then((response) => {
            if (response.hasOwnProperty('error')) {
                changePasswordObj.error = response.error
            } else {
                localStorage.setItem('password', changePasswordObj.newPassword)
                showChangePasswordModal = false
                changePasswordObj.error = ''
                showAlert('Password changed successfully!')
            }
            changePasswordObj.currentPassword = ''
            changePasswordObj.newPassword = ''
        })
}

let activeElement = null

function makeDraggableContainer(element, sidebarItemClass) {
    if (isTouchPrimary()) return

    function dragover(e) {
        if (pagesFilter !== '') {
            // disable drag sort order functionality when pages are filtered
            return
        }

        e.preventDefault()
        if (e.target.classList.contains(sidebarItemClass)) {
            if (e.target === activeElement.previousElementSibling) {
                // if item is before drag element
                e.target.insertAdjacentElement('beforebegin', activeElement)
            } else {
                // if item is after drag element
                e.target.insertAdjacentElement('afterend', activeElement)
            }
        }
        activeElement.classList.add('ghost')
    }

    function updateSortOrder() {
        if (pagesFilter !== '') {
            // disable drag sort order functionality when pages are filtered
            return
        }

        let pageIdsInOrder = Array.from(
            activeElement.parentElement.querySelectorAll('[draggable="true"'),
        ).map((item) => item.dataset.pageId)
        let pageIdsWithSortOrder = pageIdsInOrder.map((pageId, index) => {
            return {
                pageId,
                sortOrder: index + 1,
            }
        })
        fetchPlus.post('/pages/sort-order/update', pageIdsWithSortOrder)
        activeElement.classList.remove('ghost')
        activeElement = null
    }

    function drop(e) {
        e.preventDefault()
        updateSortOrder()
    }

    function dragend(e) {
        if (activeElement) {
            updateSortOrder()
        }
    }

    element.addEventListener('dragover', dragover)
    element.addEventListener('drop', drop)
    element.addEventListener('dragend', dragend)
}

function makeDraggableItem(element) {
    if (isTouchPrimary()) return

    element.draggable = true

    function dragstart(e) {
        if (pagesFilter !== '') {
            // disable drag sort order functionality when pages are filtered
            return
        }

        activeElement = e.target

        // hide drag image by setting it to transparent image - https://stackoverflow.com/a/49535378/4932305
        var img = new Image()
        img.src =
            'data:image/gif;base64,R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs='
        event.dataTransfer.setDragImage(img, 0, 0)
    }

    element.addEventListener('dragstart', (e) => dragstart(e))
}

function handlePagesSidebarItemClick(e, page) {
    if (e.ctrlKey) {
        return
    }
    e.preventDefault()
    activePage = page
}

eventStore.subscribe((event) => {
    if (
        event &&
        event.event === 'pageMovedToSection' &&
        event.data.sectionId === activeSection.id
    ) {
        fetchPages()
    }

    // Sent on a phone, whose list answers it, unless it was turned meanwhile.
    if (
        event?.event === 'pageAddedAfterClosing' &&
        !$phoneFrame &&
        event.data.page.section_id === activeSection.id
    ) {
        refreshPages().catch(() => {})
    }
})

import { switchAccount } from '../helpers/account'
import PageNav from './PageNav.svelte'
import PageContextMenu from './PageContextMenu.svelte'
import Page from './Page.svelte'
import Modal from './Modal.svelte'
import AddPageModal from './Modals/AddPageModal.svelte'
import BacklinksPanel from './BacklinksPanel.svelte'
import RecycleBin from './RecycleBin.svelte'
import ConnectMcpModal from './Modals/ConnectMcpModal.svelte'
import IntegrationsModal from './Modals/IntegrationsModal.svelte'

let showRecycleBin = false
let showConnectMcpModal = false
let showIntegrationsModal = false

let theme = getTheme()
initTheme()

function setTheme(value) {
    theme = value
    persistTheme(value)
}

function openRecycleBin() {
    showRecycleBin = true
    activePage = {}
}

// Below the notebooks on a phone.
const appActions = [
    { text: 'Connect AI Apps', run: () => (showConnectMcpModal = true) },
    { text: 'Integrations', run: () => (showIntegrationsModal = true) },
]
const accountActions = [
    { text: 'Switch Account', run: switchAccount },
    { text: 'Change Password', run: () => (showChangePasswordModal = true) },
    { text: 'Logout', run: logout },
]

/**
 * Opens a page from the phone's list or search, in whichever section, page
 * group or profile it is. `page` has at least an id, a section_id and, inside
 * a page group, a parent_id. `sectionPages` are the pages of its section when
 * the caller has them. Nothing changes until they are here, so a failed
 * connection leaves the open page as it is. `isWanted` tells whether this is
 * still the page asked for last, as another may be by then.
 */
async function openPageAnywhere(page, sectionPages, isWanted) {
    const { id, section_id: sectionId, parent_id: groupId, profile_id: profileId } = page
    const topId = groupId ?? id
    if (sectionId !== activeSection.id) {
        const isOtherProfile = profileId !== undefined && profileId !== selectedProfileId
        const [ahead, notebooksOfProfile] = await Promise.all([
            sectionPages ?? fetchPlus.get(`/pages/${sectionId}`),
            isOtherProfile ? fetchPlus.get(`/notebooks?profile_id=${profileId}`) : null,
        ])
        if (!isWanted()) return
        if (isOtherProfile) {
            notebooksAhead = { profileId, notebooks: notebooksOfProfile }
            selectedProfileId = profileId
            await tick()
            await notebooksRequest
        }
        // loadPages opens the page saved here once it has the section's pages.
        localStorage.setItem('activePage', JSON.stringify({ id: topId }))
        pagesAhead = { sectionId, pages: ahead, pageInGroupId: groupId ? id : undefined }
        activeSection = notebooks
            .flatMap((notebook) => notebook.sections)
            .find((section) => section.id === sectionId) ?? {
            id: sectionId,
            name: page.section_name,
            notebook_id: page.notebook_id,
        }
        await tick()
        await pagesRequest
        if (activePage.id === topId) {
            showRecycleBin = false
            return
        }
    }
    if (pagesSectionId !== sectionId) await pagesRequest
    // Made on another device since the list was loaded.
    if (isWanted() && !pages.some((item) => item.id === topId)) await fetchPages()
    if (!isWanted()) return
    const top = pages.find((item) => item.id === topId)
    if (!top) {
        showAlert('This page is no longer here.')
        return
    }

    const isShown = activePage.id === topId && !showRecycleBin
    showRecycleBin = false
    if (!groupId) {
        activePage = top
    } else if (isShown) {
        eventStore.set({ event: 'openPageInPageGroup', data: { pageGroupId: topId, pageId: id } })
        // Done with, so a page group opened later does not answer it too.
        eventStore.set(null)
    } else {
        openTopPage(top, id)
    }
}

function handleRecycleBinRestored() {
    fetchPlus.get(`/notebooks?profile_id=${selectedProfileId}`).then((response) => {
        notebooks = response
    })
}
</script>

<div class="frame">
    <nav class="journal-sidebar-hamburger" on:click={toggleSidebars}>
        <span class="tb-brand">Journals</span>
        <span class="tb-sep-v"></span>
        <div class="tb-profile" on:click|preventDefault|stopPropagation>
            <select bind:value={selectedProfileId} style="width: 9em">
                {#each profiles as profile}
                    <option value={profile.id}>{profile.name}</option>
                {/each}
            </select>
            <a
                href="#manage-profiles"
                on:click|preventDefault|stopPropagation={() =>
                    (showManageProfilesModal = true)}>Manage</a
            >
        </div>
        <span class="tb-sep-v"></span>
        <div class="tb-page-actions">
            {#if shouldShowPageNav(activePage)}
                <PageNav bind:activePage {activeSection} bind:showBacklinks></PageNav>
            {/if}
        </div>
        <span class="hide-on-small-screen">
            {#if $role === 'admin'}
                <a href="#admin" class="mr-1em">Admin Panel</a>
            {/if}
            <a
                href="#add-account"
                on:click|preventDefault|stopPropagation={switchAccount}
                class="mr-1em">Switch Account</a
            >
            <a
                href="#change-password"
                on:click|preventDefault|stopPropagation={() =>
                    (showChangePasswordModal = true)}
                class="mr-1em">Change Password</a
            >
        </span>
        <a
            href="#logout"
            on:click|preventDefault|stopPropagation={logout}
            class="mr-1em">Logout</a
        >
        <span class="tb-sep-v"></span>
        <span class="tb-theme-label">Theme:</span>
        <select
            value={theme}
            on:change={(e) => setTheme(e.target.value)}
            on:click|stopPropagation
        >
            <option value="golden">Golden</option>
            <option value="slate">Slate</option>
            <option value="forest">Forest</option>
            <option value="midnight">Midnight</option>
            <option value="rose">Rose</option>
        </select>
        <span class="tb-sep-v"></span>
        <button class="tb-hamburger" on:click|stopPropagation={toggleSidebars}>☰</button>
    </nav>
    <div
        class="grid-wrapper"
        class:left-open={leftOpen}
        class:right-open={rightOpen}
    >
        {#if !$phoneFrame}
        <nav
            class="journal-left-sidebar"
            class:open={leftOpen}
        >
            {#each notebooks as notebook}
                <div class="journal-sidebar-item-notebook">
                    <div
                        class="journal-sidebar-item journal-sidebar-item-notebook-name"
                        class:journal-sidebar-item-notebook-expanded={!notebook.expanded}
                        class:journal-sidebar-item-notebook-active={notebook.sections.some(s => s.id === activeSection.id)}
                        on:click={(e) => toggleNotebookExpanded(notebook)}
                        on:contextmenu|preventDefault={(e) =>
                            handleNotebookItemContextMenu(e, notebook)}
                    >
                        {notebook.name}
                        <div class="f-r">
                            {#if notebook.expanded}
                                -
                            {:else}
                                +
                            {/if}
                        </div>
                    </div>
                    {#if notebook.expanded}
                        <div>
                            {#each notebook.sections as section}
                                <div
                                    class="journal-sidebar-item"
                                    class:journal-sidebar-item-selected={activeSection.id ===
                                        section.id}
                                    on:click={() => {
                                        activeSection = section
                                        pagesFilter = '' // reset pages filter on section change
                                        showRecycleBin = false
                                    }}
                                    on:keyup={(e) => {
                                        if (e.key === 'Enter') {
                                            activeSection = section
                                            pagesFilter = '' // reset pages filter on section change
                                            showRecycleBin = false
                                        }
                                    }}
                                    tabindex="0"
                                    on:contextmenu|preventDefault={(e) =>
                                        handleSectionItemContextMenu(
                                            e,
                                            section,
                                            notebook,
                                        )}
                                >
                                    {section.name}
                                </div>
                            {/each}
                            <div
                                class="journal-sidebar-item journal-sidebar-action"
                                on:click={() => addSectionToNotebook(notebook)}
                            >
                                Add Section +
                            </div>
                        </div>
                    {/if}
                </div>
            {/each}
            <div class="journal-sidebar-item journal-sidebar-action" on:click={addNotebook}>
                Add Notebook +
            </div>
            <div
                class="journal-sidebar-item journal-sidebar-action"
                class:journal-sidebar-item-selected={showRecycleBin}
                on:click={openRecycleBin}
            >
                Recycle Bin
            </div>
            <div class="journal-sidebar-item journal-sidebar-action" on:click={() => (showConnectMcpModal = true)}>
                Connect AI Apps
            </div>
            <div class="journal-sidebar-item journal-sidebar-action" on:click={() => (showIntegrationsModal = true)}>
                Integrations
            </div>
        </nav>
        {/if}
        {#if showRecycleBin}
            <RecycleBin on:restored={handleRecycleBinRestored} />
        {:else}
            {#key activePage.id}
                <Page
                    {notebooks}
                    {activePage}
                    {updatePageName}
                    className="journal-page-container"
                ></Page>
            {/key}
        {/if}
        {#if !$phoneFrame}
        <nav
            class="journal-right-sidebar"
            class:open={rightOpen}
            use:makeDraggableContainer={'page-sidebar-item'}
        >
            {#if activeSection.id !== undefined && activeSection.id !== null}
                <div class="sidebar-filter-placeholder">
                    <input
                        type="search"
                        placeholder="Filter..."
                        class="sidebar-filter"
                        bind:value={pagesFilter}
                    />
                </div>
                {#if filteredPages.length > 0}
                    <div
                        class="journal-sidebar-item journal-sidebar-action"
                        on:click={() => {
                            addPageToTop = true
                            showAddPageModal = true
                        }}
                    >
                        Add Page +
                    </div>
                {/if}
                {#each filteredPages as page (page.id)}
                    <a
                        href={`/page/${page.id}`}
                        class="journal-sidebar-item page-sidebar-item"
                        class:journal-sidebar-item-selected={activePage.id ===
                            page.id}
                        on:click={(event) =>
                            handlePagesSidebarItemClick(event, page)}
                        on:keyup={(e) =>
                            e.key === 'Enter' && (activePage = page)}
                        tabindex="0"
                        on:contextmenu|preventDefault={(e) =>
                            handlePageItemContextMenu(e, page)}
                        data-page-id={page.id}
                        use:makeDraggableItem>{page.name}</a
                    >
                {/each}
                <div
                    class="journal-sidebar-item journal-sidebar-action"
                    on:click={() => {
                        addPageToTop = false
                        showAddPageModal = true
                    }}
                >
                    Add Page +
                </div>
            {/if}
        </nav>
        {/if}
    </div>
    {#if $phoneFrame}
        <PhoneNav
            {notebooks}
            notebooksLoaded={!firstLoadFetchNotebooks}
            {profiles}
            bind:selectedProfileId
            {activeSection}
            bind:activePage
            bind:pages
            pagesLoaded={pagesSectionId === activeSection.id}
            {pagesFailed}
            {fetchPages}
            {refreshPages}
            {notebooksFailed}
            {retryNotebooks}
            {showRecycleBin}
            {theme}
            {setTheme}
            {sectionMenuItems}
            {notebookMenuItems}
            {appActions}
            {accountActions}
            openPage={openPageAnywhere}
            {createSection}
            {addNotebook}
            {toggleNotebookExpanded}
            {openRecycleBin}
            manageProfiles={() => (showManageProfilesModal = true)}
        />
    {/if}
    {#if showBacklinks}
        <BacklinksPanel
            pageId={activePage.id}
            on:close={closeBacklinks}
        ></BacklinksPanel>
    {/if}
    {#if showAddPageModal}
        <AddPageModal
            sectionId={activeSection.id}
            notebookId={activeSection.notebook_id}
            {pages}
            {setPages}
            {setActivePage}
            {activePage}
            {addPageToTop}
            onClose={() => (showAddPageModal = false)}
        />
    {/if}
    {#if showConnectMcpModal}
        <ConnectMcpModal on:close-modal={() => (showConnectMcpModal = false)} />
    {/if}
    {#if showIntegrationsModal}
        <IntegrationsModal on:close-modal={() => (showIntegrationsModal = false)} />
    {/if}

    {#if showChangePasswordModal}
        <Modal on:close-modal={() => (showChangePasswordModal = false)}>
            <form on:submit|preventDefault={changePassword}>
                <h2 class="heading">Change Password</h2>
                <label
                    >Current Password<br />
                    <input
                        class="input w-100p"
                        type="password"
                        bind:value={changePasswordObj.currentPassword}
                        required
                        use:focus
                    />
                </label>
                <label class="d-b mt-0_5em"
                    >New Password<br />
                    <input
                        class="input w-100p"
                        type="password"
                        bind:value={changePasswordObj.newPassword}
                        required
                    />
                </label>
                <button class="btn-sm w-100p mt-1em">Update Password</button>
            </form>
            <div class="mt-1em red">
                {#if changePasswordObj.error}
                    Error: {changePasswordObj.error}
                {/if}
            </div>
        </Modal>
    {/if}

    {#if showMoveSectionModal}
        <Modal on:close-modal={() => (showMoveSectionModal = false)}>
            <h2 class="heading">Move Section</h2>
            <form on:submit|preventDefault={() => arrived(moveSection())}>
                <div>
                    Selected Section:
                    <div style="font-weight: bold">
                        {showMoveSectionModalData.name}
                    </div>
                </div>
                <div class="mt-1em">
                    <label>
                        Select Target Notebook<br />
                        <!-- svelte-ignore a11y-no-onchange -->
                        <select
                            class="input w-100p"
                            required
                            bind:value={showMoveSectionModalSelectedNotebookId}
                        >
                            <option></option>
                            {#each notebooks.filter((item) => item.id !== showMoveSectionModalData.notebook_id) as notebook}
                                <option value={notebook.id}
                                    >{notebook.name}</option
                                >
                            {/each}
                        </select>
                    </label>
                </div>
                <button class="btn-sm mt-1em w-100p">Move Section</button>
            </form>
        </Modal>
    {/if}
    {#if showMoveNotebookModal}
        <Modal on:close-modal={() => (showMoveNotebookModal = false)}>
            <h2 class="heading">Move Notebook</h2>
            <form on:submit|preventDefault={() => arrived(moveNotebook())}>
                <div>
                    Selected Notebook:
                    <div style="font-weight: bold">
                        {showMoveNotebookModalData.name}
                    </div>
                </div>
                <div class="mt-1em">
                    <label>
                        Select Target Profile<br />
                        <!-- svelte-ignore a11y-no-onchange -->
                        <select
                            class="input w-100p"
                            required
                            bind:value={showMoveNotebookModalSelectedProfileId}
                        >
                            <option></option>
                            {#each profiles.filter((item) => item.id !== showMoveNotebookModalData.profile_id) as profile}
                                <option value={profile.id}
                                    >{profile.name}</option
                                >
                            {/each}
                        </select>
                    </label>
                </div>
                <button class="btn-sm mt-1em w-100p">Move Notebook</button>
            </form>
        </Modal>
    {/if}
    {#if showConfigureSectionSortOrderModal}
        <Modal
            on:close-modal={() => (showConfigureSectionSortOrderModal = false)}
        >
            <h2 class="heading">Configure Section Sort Order</h2>
            <form on:submit|preventDefault={configureSectionSortOrder}>
                <div>
                    Selected Notebook:
                    <div style="font-weight: bold">
                        {showConfigureSectionSortOrderModalData.name}
                    </div>
                </div>
                <div class="mt-1em">
                    <table class="w-100p table">
                        {#each showConfigureSectionSortOrderModalData.sections as section}
                            <tr>
                                <td style="width: 1px">
                                    <input
                                        class="input"
                                        type="text"
                                        pattern="[0-9]+"
                                        bind:value={section.sort_order}
                                        style="width: 4em; text-align: center"
                                        required
                                    />
                                </td>
                                <td>{section.name}</td>
                            </tr>
                        {/each}
                    </table>
                </div>
                <button class="btn-sm mt-1em w-100p">Update Section Sort Order</button>
            </form>
        </Modal>
    {/if}
    {#if showManageProfilesModal}
        <Modal on:close-modal={() => (showManageProfilesModal = false)}>
            <h2 class="heading">Manage Profiles</h2>
            <div>
                <table class="w-100p table">
                    <thead>
                        <tr>
                            <th>Profile</th>
                            <th colspan="2">Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each profiles as profile}
                            <tr>
                                <td>{profile.name}</td>
                                {#if profile.id !== null}
                                    <td
                                        ><button
                                            class="btn-sm"
                                            on:click={() =>
                                                renameProfile(profile)}
                                            >Rename</button
                                        ></td
                                    >
                                    <td
                                        ><button
                                            class="btn-sm"
                                            on:click={() =>
                                                deleteProfile(profile.id)}
                                            >Delete</button
                                        ></td
                                    >
                                {:else}
                                    <td colspan="2"></td>
                                {/if}
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>
            <div class="mt-1em">
                <button class="btn-sm" on:click={addProfile}>Add Profile +</button>
            </div>
        </Modal>
    {/if}

    {#if sectionItemContextMenu.section}
        <div
            class="context-menu"
            style="left: {sectionItemContextMenu.left}px; top: {sectionItemContextMenu.top}px"
            use:clickOutside={() => {
                sectionItemContextMenu.section = null
                sectionItemContextMenu.notebook = null
            }}
        >
            {#each sectionMenuItems as { text, run }}
                <div
                    on:click={() =>
                        run(
                            sectionItemContextMenu.section,
                            sectionItemContextMenu.notebook,
                        )}
                >
                    {text}
                </div>
            {/each}
        </div>
    {/if}
    {#if notebookItemContextMenu.notebook}
        <div
            class="context-menu"
            style="left: {notebookItemContextMenu.left}px; top: {notebookItemContextMenu.top}px"
            use:clickOutside={() => (notebookItemContextMenu.notebook = null)}
        >
            {#each notebookMenuItems as { text, run }}
                <div on:click={() => run(notebookItemContextMenu.notebook)}>
                    {text}
                </div>
            {/each}
        </div>
    {/if}

    {#if pageItemContextMenu.page || pageContextMenuHasOpenModal || (activePage.id !== undefined && activePage.id !== null)}
        <PageContextMenu
            bind:pageItemContextMenu
            {fetchPages}
            bind:pages
            bind:activePage
            {notebooks}
            bind:hasOpenModal={pageContextMenuHasOpenModal}
        ></PageContextMenu>
    {/if}
</div>

<style>
.frame {
    display: grid;
    grid-template-rows: auto 1fr;
    height: 100%;
}

.journal-sidebar-hamburger {
    display: flex;
    align-items: center;
    height: 42px;
    padding: 0 14px;
    gap: 0;
    flex-shrink: 0;
    border-bottom: 1px solid var(--border-topbar);
    background-color: var(--bg-topbar);
    user-select: none;
}

.journal-sidebar-hamburger a {
    color: var(--color-tb-link);
    text-decoration: none;
}

.journal-sidebar-hamburger a:hover {
    color: var(--color-tb-hover);
}

.tb-brand {
    font-weight: 700;
    font-size: 16px;
    letter-spacing: -0.01em;
    flex-shrink: 0;
    margin-right: 8px;
}

.tb-sep-v {
    width: 1px;
    height: 16px;
    background: var(--border-topbar);
    margin: 0 10px;
    flex-shrink: 0;
}

.tb-profile {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
}

.tb-profile select,
.journal-sidebar-hamburger > select {
    appearance: none;
    border: 1px solid var(--border-select);
    background: var(--bg-select);
    border-radius: 5px;
    padding: 3px 22px 3px 8px;
    font-size: 14px;
    color: inherit;
    outline: none;
    cursor: pointer;
    font-family: inherit;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' stroke='%23999' stroke-width='1.5' fill='none' stroke-linecap='round'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 6px center;
}

.journal-sidebar-hamburger > select {
    font-size: 12px;
    opacity: 0.8;
    margin-right: 6px;
    padding: 3px 20px 3px 7px;
}

.tb-page-actions {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
}

.tb-hamburger {
    border: 1px solid var(--border-select);
    border-radius: 5px;
    background: none;
    cursor: pointer;
    padding: 4px 8px;
    font-size: 14px;
    color: var(--color-tb-link);
    font-family: inherit;
    flex-shrink: 0;
}

.tb-theme-label {
    font-size: 11px;
    color: var(--color-tb-link);
    flex-shrink: 0;
    margin-right: 4px;
}

.journal-sidebar-action {
    color: var(--color-utility);
}

.journal-sidebar-action:hover {
    background-color: var(--bg-utility-hover);
    color: inherit;
}

.journal-left-sidebar {
    background-color: var(--bg-sidebar);
    border-right: 0;
}

.journal-right-sidebar {
    background-color: var(--bg-sidebar);
    border-left: 0;
}

.grid-wrapper {
    display: grid;
    grid-template-columns: 15em 1fr 20em;
    overflow: auto;
}

/* Desktop: when only one side is hidden, content takes its space. */
.grid-wrapper:not(.left-open):not(.right-open) {
    grid-template-columns: 1fr;
}
.grid-wrapper.left-open:not(.right-open) {
    grid-template-columns: 15em 1fr;
}
.grid-wrapper:not(.left-open).right-open {
    grid-template-columns: 1fr 20em;
}

.journal-left-sidebar:not(.open),
.journal-right-sidebar:not(.open) {
    display: none;
}
.journal-left-sidebar.open,
.journal-right-sidebar.open {
    display: block;
}

.journal-sidebar-item {
    padding: 0.3em 0.9em;
    user-select: none;
}

:global(.journal-sidebar-item.ghost) {
    background-color: #f7f7f7 !important;
}

.journal-sidebar-item:hover {
    background-color: var(--bg-section-hover);
    cursor: pointer;
}

.journal-sidebar-item-selected,
.journal-sidebar-item-selected:hover {
    background-color: var(--bg-section-active);
}

.journal-sidebar-item-notebook:first-of-type {
    border-top: 1px solid var(--border-nb);
}

.journal-sidebar-item-notebook {
    border-bottom: 1px solid var(--border-nb);
}

.journal-sidebar-item-notebook-name {
    background-color: var(--bg-nb-header);
    padding-top: 0.4em;
    padding-bottom: 0.4em;
}

.journal-sidebar-item-notebook-active {
}

.journal-sidebar-item-notebook-name:hover {
    background-color: var(--bg-nb-header-hover);
}

.journal-sidebar-item-notebook-name:not(
    .journal-sidebar-item-notebook-expanded
) {
    border-bottom: 1px solid var(--border-nb);
}

.journal-left-sidebar,
.journal-right-sidebar,
:global(.journal-page-container) {
    overflow-y: auto;
    padding-top: 1.4em;
    padding-bottom: 1.4em;
}

:global(.journal-page-container) {
    padding-bottom: 0;
}

:global(
    .journal-left-sidebar.open
        + .journal-page:not(.PageType-RichText):not(.PageType-Spreadsheet):not(.PageType-SpreadsheetV2):not(.PageType-DrawIO):not(.PageType-Excalidraw):not(.PageType-MiniApp):not(.PageType-Kanban)
) {
    padding-left: 2em;
}

:global(
    .journal-left-sidebar:not(.open) + .journal-page:not(.PageType-RichText):not(.PageType-Spreadsheet):not(.PageType-SpreadsheetV2):not(.PageType-DrawIO):not(.PageType-Excalidraw):not(.PageType-MiniApp):not(.PageType-Kanban)
) {
    padding-left: 2rem;
}

:global(.journal-page-container.PageType-Spreadsheet),
:global(.journal-page-container.PageType-SpreadsheetV2),
:global(.journal-page-container.PageType-DrawIO),
:global(.journal-page-container.PageType-Excalidraw),
:global(.journal-page-container.PageType-MiniApp),
:global(.journal-page-container.PageType-Kanban) {
    padding-top: 0;
}

.mt-0_5em {
    margin-top: 0.5em;
}

.d-b {
    display: block;
}

.mr-1em {
    margin-right: 1em;
}

.red {
    color: red;
}

.f-r {
    float: right;
}

.sidebar-filter-placeholder {
    width: 100%;
    height: 1.6em;
}

.sidebar-filter {
    position: fixed;
    top: 50px;
    width: 20.9em;
    margin-left: 1px;
    background: var(--bg-section-active);
    border: 1px solid var(--border-select);
    border-radius: 5px;
    color: var(--color-section);
    font-family: inherit;
    font-size: 14px;
    padding: 0.25em 0.5em;
    outline: none;
}

.sidebar-filter::placeholder {
    color: var(--color-utility);
    opacity: 0.6;
}

table.table {
    border-collapse: collapse;
}

table.table th,
table.table td {
    border: 1px solid black;
}

a.page-sidebar-item {
    display: block;
    color: inherit;
    text-decoration: none;
}
</style>
