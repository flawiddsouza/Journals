<script>
import { showConfirm, showPrompt } from '../../helpers/dialogs.js'
import { tellSaveFailed } from '../../helpers/pageRevisions.js'
export let pageId = null
export let viewOnly = false
export let pageContentOverride = undefined
export let style = ''

import fetchPlus from '../../helpers/fetchPlus.js'
import { dndzone, dragHandleZone, dragHandle } from 'svelte-dnd-action'
import { onDestroy, tick } from 'svelte'
import { flip } from 'svelte/animate'
import { saveSoon } from '../../helpers/pageLeaving.js'
import { isTouchPrimary } from '../../actions/touchGuard.js'
import { holdOutsideChanges } from '../../helpers/outsideChanges.js'
import { phoneFrame } from '../../helpers/phoneFrame.js'
import { writingTools } from '../../helpers/phoneWriting.js'
import { shortName } from '../../helpers/string.js'

let pageContent = null
let loaded = false
let boards = []
let flipDurationMs = 300

// On touch devices, require drag handles; desktop keeps free dragging.
const isTouch = isTouchPrimary()

function formatDate(dateString) {
    if (!dateString) return ''
    const date = new Date(dateString)
    return date.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    })
}

let editState = {
    cards: {}, // Will store cardId -> { isEditing, isEditingDescription, isNew }
}

function getCardEditState(cardId) {
    if (!editState.cards[cardId]) {
        editState.cards[cardId] = {
            isEditing: false,
            isEditingDescription: false,
            isNew: false,
        }
    }
    return editState.cards[cardId]
}

function setCardEditing(cardId, isEditing, isNew = false) {
    if (!editState.cards[cardId]) {
        editState.cards[cardId] = {
            isEditing: false,
            isEditingDescription: false,
            isNew: false,
        }
    }
    editState.cards[cardId].isEditing = isEditing
    editState.cards[cardId].isNew = isNew
    editState = { ...editState } // Trigger reactivity
}

function setCardEditingDescription(cardId, isEditingDescription) {
    if (!editState.cards[cardId]) {
        editState.cards[cardId] = {
            isEditing: false,
            isEditingDescription: false,
            isNew: false,
        }
    }
    editState.cards[cardId].isEditingDescription = isEditingDescription
    editState = { ...editState } // Trigger reactivity
}

// Custom action for selecting text in an input when mounted,
// but only if it's a new card
function selectTextOnMount(node) {
    // Check if the card is marked as new and needs text selection
    const cardId = node.dataset.cardId
    if (cardId && editState.cards[cardId]?.isNew) {
        setTimeout(() => node.select(), 0) // Use setTimeout to ensure DOM is ready
    }
    return {}
}

$: if (pageContentOverride !== undefined) {
    try {
        pageContent = JSON.parse(pageContentOverride)
        boards = pageContent.boards || defaultBoards()
        loaded = true
    } catch (e) {
        console.error('Error parsing page content', e)
        boards = defaultBoards()
        loaded = true
    }
}

$: fetchPage(pageId)

$: emptyMessage = (board) =>
    board.cards.length > 0
        ? null
        : viewOnly
          ? 'No cards'
          : 'Drag cards here or click + to add a card'

function defaultBoards() {
    return [
        {
            id: 'todo',
            title: 'To Do',
            cards: [],
        },
        {
            id: 'in-progress',
            title: 'In Progress',
            cards: [],
        },
        {
            id: 'done',
            title: 'Done',
            cards: [],
        },
    ]
}

function fetchPage(pageId) {
    if (pageId) {
        fetchPlus
            .get(`/pages/content/${pageId}`)
            .then((response) => {
                try {
                    pageContent = response.content
                        ? JSON.parse(response.content)
                        : { boards: defaultBoards() }
                    boards = pageContent.boards || defaultBoards()
                } catch (e) {
                    console.error('Error parsing page content', e)
                    boards = defaultBoards()
                }
                loaded = true
            })
            .catch((error) => {
                console.error('Error fetching page content', error)
                boards = defaultBoards()
                loaded = true
            })
    }
}

// Saving goes on while a title is typed. One that is empty for now keeps its name.
const titlesBefore = {}
const withTitle = (key, value) =>
    value?.id in titlesBefore && !value.title.trim()
        ? { ...value, title: titlesBefore[value.id] }
        : value

// Set once this board is off the screen. An open field still loses the focus and
// a drag still ends then, and when the page was loaded again after a change on
// another device, saving the old copy would undo that change. What was typed has
// been saved by then.
let gone = false

const savePageContent = saveSoon(function () {
    if (pageId === null || gone) {
        return
    }

    fetchPlus
        .put(`/pages/${pageId}`, {
            pageContent: JSON.stringify({ boards }, withTitle),
        })
        .catch(tellSaveFailed)
}, 500)
// After saveSoon's own, which sends what is still waiting.
onDestroy(() => (gone = true))

function handleAddCard(boardId) {
    const board = boards.find((b) => b.id === boardId)
    if (board) {
        const now = new Date().toISOString()
        // Create a new card at the top of the board
        const newCard = {
            id: Date.now().toString(),
            title: 'New Card',
            description: '',
            createdAt: now,
            updatedAt: now,
        }
        board.cards.unshift(newCard)
        titlesBefore[newCard.id] = newCard.title
        setCardEditing(newCard.id, true, true) // Mark as new card
        boards = boards // trigger svelte reactivity
        savePageContent()
    }
}

function handleEditCard(boardId, cardId) {
    const board = boards.find((b) => b.id === boardId)
    if (board) {
        const card = board.cards.find((c) => c.id === cardId)
        if (card) {
            titlesBefore[cardId] = card.title
            setCardEditing(cardId, true, false) // Not a new card
            boards = boards // trigger svelte reactivity
        }
    }
}

function handleEditCardDescription(boardId, cardId) {
    const board = boards.find((b) => b.id === boardId)
    if (board) {
        const card = board.cards.find((c) => c.id === cardId)
        if (card) {
            setCardEditingDescription(cardId, true)
            boards = boards // trigger svelte reactivity
        }
    }
}

function saveCardTitle(boardId, cardId, newTitle) {
    if (gone) return
    const board = boards.find((b) => b.id === boardId)
    if (board) {
        const card = board.cards.find((c) => c.id === cardId)
        if (card) {
            // Only update if the title isn't empty
            if (newTitle && newTitle.trim()) {
                card.title = newTitle.trim()
                setCardEditing(cardId, false)
                // Update the updatedAt timestamp
                card.updatedAt = new Date().toISOString()
                boards = boards // trigger svelte reactivity
                savePageContent()
            } else if (!newTitle.trim() && !card.description) {
                // Remove empty cards with no description
                handleDeleteCard(boardId, cardId)
            } else {
                returnTitle(card)
            }
        }
    }
}

/** An emptied title gets the name back that the page is saved with. */
function returnTitle(card) {
    if (!card.title.trim()) card.title = titlesBefore[card.id] ?? ''
    setCardEditing(card.id, false)
    boards = boards // trigger svelte reactivity
}

/** Enter only leaves the title, which saves it. A press that went on would
 *  answer the question about an emptied card as soon as it shows. */
function leaveOnEnter(e) {
    if (e.key !== 'Enter') return
    e.preventDefault()
    e.currentTarget.blur()
}

function saveCardDescription(boardId, cardId, newDescription) {
    const board = boards.find((b) => b.id === boardId)
    if (board) {
        const card = board.cards.find((c) => c.id === cardId)
        if (card) {
            card.description = newDescription
            setCardEditingDescription(cardId, false)
            // Update the updatedAt timestamp
            card.updatedAt = new Date().toISOString()
            boards = boards // trigger svelte reactivity
            savePageContent()
        }
    }
}

/** Which card's field is written in, and where in it. */
function noteField(field) {
    const { value, selectionStart, selectionEnd } = field
    return {
        cardId: field.dataset.cardId,
        isDescription: field.matches('textarea'),
        selection: value && [selectionStart, selectionEnd],
    }
}

/** Opens the field again on the board loaded in place of the one it was on. */
async function openField({ cardId, isDescription, selection }) {
    const board = boards.find(({ cards }) => cards.some(({ id }) => id === cardId))
    if (!board) return
    if (isDescription) handleEditCardDescription(board.id, cardId)
    else handleEditCard(board.id, cardId)
    await tick()
    const field = document.activeElement
    if (selection) field.setSelectionRange?.(...selection)
    // An emptied title is back with its name, for the next letter to replace.
    else field.select?.()
}

/** Asks with `dialog`. The page is not loaded again until it is answered: the
 *  answer would go into the old copy, and that would be saved over the new one. */
async function ask(dialog, ...about) {
    const release = holdOutsideChanges()
    try {
        return await dialog(...about)
    } finally {
        release()
    }
}

async function handleDeleteCard(boardId, cardId) {
    const board = boards.find((b) => b.id === boardId)
    const card = board?.cards.find((c) => c.id === cardId)
    if (card) {
        const name = shortName(card.title.trim() || titlesBefore[cardId] || '')
        const question =
            $phoneFrame && name
                ? `Delete the card "${name}"?`
                : 'Are you sure you want to delete this card?'
        if (await ask(showConfirm, question, { confirmLabel: 'Delete', danger: true })) {
            board.cards = board.cards.filter((c) => c.id !== cardId)
            delete editState.cards[cardId]
            boards = boards // trigger svelte reactivity
            savePageContent()
        } else if (!card.title.trim()) {
            returnTitle(card)
        }
    }
}

async function handleAddBoard() {
    const boardTitle = await ask(showPrompt, 'Enter board title:')
    if (boardTitle && boardTitle.trim()) {
        const now = new Date().toISOString()
        boards.push({
            id: Date.now().toString(),
            title: boardTitle,
            cards: [],
            createdAt: now,
            updatedAt: now,
        })
        boards = [...boards] // trigger reactivity
        savePageContent()
    }
}

async function handleEditBoard(boardId) {
    const board = boards.find((b) => b.id === boardId)
    if (board) {
        const boardTitle = await ask(showPrompt, 'Edit board title:', board.title)
        if (boardTitle && boardTitle.trim()) {
            board.title = boardTitle
            // Update the updatedAt timestamp
            board.updatedAt = new Date().toISOString()
            boards = [...boards] // trigger reactivity
            savePageContent()
        }
    }
}

async function handleDeleteBoard(boardId) {
    const board = boards.find((b) => b.id === boardId)
    if (board) {
        if (
            await ask(
                showConfirm,
                `Are you sure you want to delete the "${board.title}" board and all its cards?`,
                { confirmLabel: 'Delete', danger: true },
            )
        ) {
            boards = boards.filter((b) => b.id !== boardId)
            savePageContent()
        }
    }
}

// Handle drag and drop between boards
function handleBoardCardsDndConsider(e, boardId) {
    if (viewOnly) return

    const board = boards.find((b) => b.id === boardId)
    if (board) {
        board.cards = e.detail.items
        boards = [...boards] // trigger reactivity
    }
}

function handleBoardCardsDndFinalize(e, boardId) {
    if (viewOnly) return

    const board = boards.find((b) => b.id === boardId)
    if (board) {
        board.cards = e.detail.items
        boards = [...boards] // trigger reactivity
        savePageContent()
    }
}

// Handle drag and drop for rearranging boards
function handleBoardsDndConsider(e) {
    if (viewOnly) return
    boards = e.detail.items
}

function handleBoardsDndFinalize(e) {
    if (viewOnly) return
    boards = e.detail.items
    savePageContent()
}

// Cards are taller in the phone layout, so turning a phone would leave other cards
// in sight. This hears of the turn just before the layout changes.
let container = null
const topOf = (element) => element.getBoundingClientRect().top

onDestroy(
    phoneFrame.subscribe(() => {
        const places = []
        for (const column of container?.querySelectorAll('.kanban-cards') ?? []) {
            const card = [...column.children].find((each) => topOf(each) + each.offsetHeight > topOf(column))
            if (column.scrollTop > 0 && card) places.push({ column, card, above: (topOf(column) - topOf(card)) / card.offsetHeight })
        }
        tick().then(() => {
            for (const { column, card, above } of places) column.scrollTop += topOf(card) + above * card.offsetHeight - topOf(column)
        })
    }),
)

/** A click ends a drag that the keyboard started, as Escape does. The library
 *  would start dragging the clicked board instead, which takes the focus from
 *  the title or description the click opened. */
function endKeyboardDrag() {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
}
</script>

<!-- A drag zone may hold only its items. On any other child the library crashes
     when a drag starts from the keyboard, so "Add Board" sits over the zone and
     an empty board's text comes from CSS. -->
<!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
<div
    bind:this={container}
    class="kanban-container"
    class:view-only={viewOnly}
    {style}
    use:writingTools={{ hint: 'Card', tools: [], noteField, openField }}
    on:click|capture={endKeyboardDrag}
>
    {#if loaded}
        {#if isTouch}
            <!-- The finger decides where a drop lands, as the middle of a card is
                 off the screen by the time it reaches the next board. -->
            <section
                use:dragHandleZone={{
                    items: boards,
                    flipDurationMs,
                    type: 'boards',
                    dragDisabled: viewOnly,
                    dropTargetStyle: { outline: 'none' },
                    useCursorForDetection: true,
                }}
                on:consider={handleBoardsDndConsider}
                on:finalize={handleBoardsDndFinalize}
                class="kanban-boards"
            >
                {#each boards as board (board.id)}
                    <div
                        class="kanban-board"
                        animate:flip={{ duration: flipDurationMs }}
                    >
                        <div class="kanban-board-header">
                            <div class="board-title-row">
                                {#if !viewOnly}
                                    <!-- Not a <button>: the library ignores a press on one.
                                         It adds the button role and tab stop itself. -->
                                    <span
                                        class="drag-handle board-handle"
                                        use:dragHandle
                                        aria-label="Drag board"
                                        title="Drag board"
                                    ></span>
                                {/if}
                                <h2>{board.title}</h2>
                            </div>
                            {#if !viewOnly}
                                <div class="board-actions">
                                    <button
                                        class="icon-button"
                                        on:click={() => handleAddCard(board.id)}
                                        title="Add Card">+</button
                                    >
                                    <button
                                        class="icon-button"
                                        on:click={() =>
                                            handleEditBoard(board.id)}
                                        title="Edit Board">✎</button
                                    >
                                    <button
                                        class="icon-button delete"
                                        on:click={() =>
                                            handleDeleteBoard(board.id)}
                                        title="Delete Board">×</button
                                    >
                                </div>
                            {/if}
                        </div>

                        <section
                            use:dragHandleZone={{
                                items: board.cards,
                                flipDurationMs,
                                type: 'cards',
                                dragDisabled: viewOnly,
                                useCursorForDetection: true,
                            }}
                            on:consider={(e) =>
                                handleBoardCardsDndConsider(e, board.id)}
                            on:finalize={(e) =>
                                handleBoardCardsDndFinalize(e, board.id)}
                            class="kanban-cards"
                            data-empty-message={emptyMessage(board)}
                        >
                            {#each board.cards as card (card.id)}
                                <div
                                    class="kanban-card"
                                    animate:flip={{
                                        duration: flipDurationMs,
                                    }}
                                >
                                    <div class="kanban-card-header">
                                        {#if !viewOnly}
                                            <!-- Drag handle (touch-only) -->
                                            <span
                                                class="drag-handle"
                                                use:dragHandle
                                                aria-label="Drag card"
                                                title="Drag"
                                            ></span>
                                        {/if}
                                        {#if getCardEditState(card.id).isEditing && !viewOnly}
                                            <input
                                                type="text"
                                                class="card-title-input"
                                                bind:value={card.title}
                                                on:input={savePageContent}
                                                on:blur={() =>
                                                    saveCardTitle(
                                                        board.id,
                                                        card.id,
                                                        card.title,
                                                    )}
                                                on:keydown={leaveOnEnter}
                                                use:selectTextOnMount
                                                data-card-id={card.id}
                                                autofocus
                                                spellcheck="false"
                                            />
                                        {:else}
                                            <h3
                                                on:dblclick={() =>
                                                    !viewOnly &&
                                                    handleEditCard(
                                                        board.id,
                                                        card.id,
                                                    )}
                                            >
                                                {card.title}
                                            </h3>
                                        {/if}
                                        {#if !viewOnly}
                                            <div class="card-actions">
                                                <button
                                                    class="icon-button"
                                                    on:click={() =>
                                                        handleEditCard(
                                                            board.id,
                                                            card.id,
                                                        )}
                                                    title="Edit Title"
                                                    >✎</button
                                                >
                                                <button
                                                    class="icon-button"
                                                    on:click={() =>
                                                        handleEditCardDescription(
                                                            board.id,
                                                            card.id,
                                                        )}
                                                    title="Edit Description"
                                                    >✐</button
                                                >
                                                <button
                                                    class="icon-button delete"
                                                    on:click={() =>
                                                        handleDeleteCard(
                                                            board.id,
                                                            card.id,
                                                        )}
                                                    title="Delete Card"
                                                    >×</button
                                                >
                                            </div>
                                        {/if}
                                    </div>
                                    {#if getCardEditState(card.id).isEditingDescription && !viewOnly}
                                        <textarea
                                            class="card-description-input"
                                            data-card-id={card.id}
                                            bind:value={card.description}
                                            on:input={savePageContent}
                                            on:blur={() =>
                                                saveCardDescription(
                                                    board.id,
                                                    card.id,
                                                    card.description,
                                                )}
                                            autofocus
                                            spellcheck="false"
                                        ></textarea>
                                    {:else if card.description}
                                        <div
                                            class="kanban-card-description"
                                            on:dblclick={() =>
                                                !viewOnly &&
                                                handleEditCardDescription(
                                                    board.id,
                                                    card.id,
                                                )}
                                        >
                                            {card.description}
                                        </div>
                                    {/if}

                                    {#if card.createdAt}
                                        <div class="kanban-card-timestamp">
                                            Created: {formatDate(
                                                card.createdAt,
                                            )}
                                        </div>
                                    {/if}
                                </div>
                            {/each}
                        </section>
                    </div>
                {/each}
            </section>
        {:else}
            <!-- Desktop boards DnD -->
            <section
                use:dndzone={{
                    items: boards,
                    flipDurationMs,
                    type: 'boards',
                    dragDisabled: viewOnly,
                    dropTargetStyle: { outline: 'none' },
                }}
                on:consider={handleBoardsDndConsider}
                on:finalize={handleBoardsDndFinalize}
                class="kanban-boards"
            >
                {#each boards as board (board.id)}
                    <div
                        class="kanban-board"
                        animate:flip={{ duration: flipDurationMs }}
                    >
                        <div class="kanban-board-header">
                            <div class="board-title-row">
                                <h2>{board.title}</h2>
                            </div>
                            {#if !viewOnly}
                                <div class="board-actions">
                                    <button
                                        class="icon-button"
                                        on:click={() => handleAddCard(board.id)}
                                        title="Add Card">+</button
                                    >
                                    <button
                                        class="icon-button"
                                        on:click={() =>
                                            handleEditBoard(board.id)}
                                        title="Edit Board">✎</button
                                    >
                                    <button
                                        class="icon-button delete"
                                        on:click={() =>
                                            handleDeleteBoard(board.id)}
                                        title="Delete Board">×</button
                                    >
                                </div>
                            {/if}
                        </div>

                        <!-- Desktop cards DnD -->
                        <section
                            use:dndzone={{
                                items: board.cards,
                                flipDurationMs,
                                type: 'cards',
                                dragDisabled: viewOnly,
                            }}
                            on:consider={(e) =>
                                handleBoardCardsDndConsider(e, board.id)}
                            on:finalize={(e) =>
                                handleBoardCardsDndFinalize(e, board.id)}
                            class="kanban-cards"
                            data-empty-message={emptyMessage(board)}
                        >
                            {#each board.cards as card (card.id)}
                                <div
                                    class="kanban-card"
                                    animate:flip={{ duration: flipDurationMs }}
                                >
                                    <div class="kanban-card-header">
                                        {#if getCardEditState(card.id).isEditing && !viewOnly}
                                            <input
                                                type="text"
                                                class="card-title-input"
                                                bind:value={card.title}
                                                on:input={savePageContent}
                                                on:blur={() =>
                                                    saveCardTitle(
                                                        board.id,
                                                        card.id,
                                                        card.title,
                                                    )}
                                                on:keydown={leaveOnEnter}
                                                use:selectTextOnMount
                                                data-card-id={card.id}
                                                autofocus
                                                spellcheck="false"
                                            />
                                        {:else}
                                            <h3
                                                on:dblclick={() =>
                                                    !viewOnly &&
                                                    handleEditCard(
                                                        board.id,
                                                        card.id,
                                                    )}
                                            >
                                                {card.title}
                                            </h3>
                                        {/if}
                                        {#if !viewOnly}
                                            <div class="card-actions">
                                                <button
                                                    class="icon-button"
                                                    on:click={() =>
                                                        handleEditCard(
                                                            board.id,
                                                            card.id,
                                                        )}
                                                    title="Edit Title">✎</button
                                                >
                                                <button
                                                    class="icon-button"
                                                    on:click={() =>
                                                        handleEditCardDescription(
                                                            board.id,
                                                            card.id,
                                                        )}
                                                    title="Edit Description"
                                                    >✐</button
                                                >
                                                <button
                                                    class="icon-button delete"
                                                    on:click={() =>
                                                        handleDeleteCard(
                                                            board.id,
                                                            card.id,
                                                        )}
                                                    title="Delete Card"
                                                    >×</button
                                                >
                                            </div>
                                        {/if}
                                    </div>
                                    {#if getCardEditState(card.id).isEditingDescription && !viewOnly}
                                        <textarea
                                            class="card-description-input"
                                            data-card-id={card.id}
                                            bind:value={card.description}
                                            on:input={savePageContent}
                                            on:blur={() =>
                                                saveCardDescription(
                                                    board.id,
                                                    card.id,
                                                    card.description,
                                                )}
                                            autofocus
                                            spellcheck="false"
                                        ></textarea>
                                    {:else if card.description}
                                        <div
                                            class="kanban-card-description"
                                            on:dblclick={() =>
                                                !viewOnly &&
                                                handleEditCardDescription(
                                                    board.id,
                                                    card.id,
                                                )}
                                        >
                                            {card.description}
                                        </div>
                                    {/if}

                                    {#if card.createdAt}
                                        <div class="kanban-card-timestamp">
                                            Created: {formatDate(
                                                card.createdAt,
                                            )}
                                        </div>
                                    {/if}
                                </div>
                            {/each}
                        </section>
                    </div>
                {/each}
            </section>
        {/if}
        {#if !viewOnly}
            <div class="add-board" style:--boards={boards.length}>
                <button on:click={handleAddBoard}>Add Board +</button>
            </div>
        {/if}
    {:else}
        <div>Loading...</div>
    {/if}
</div>

<style>
/* The zone of the boards fills the row, so a board can be dropped anywhere in
   it. Add Board lies over it in the same cell, moved past the last board by the
   width and gap of each. */
.kanban-container {
    display: grid;
    grid-template: 100% / minmax(max-content, 1fr);
    height: 100%;
    overflow: auto;
    padding: 1rem 0;
}

.kanban-boards {
    grid-area: 1 / 1;
    display: flex;
    gap: 1rem;
    height: 100%;
    min-height: calc(100% - 2rem);
}

.kanban-board {
    background: #f4f5f7;
    border-radius: 3px;
    width: 300px;
    min-width: 300px;
    max-height: 100%;
    display: flex;
    flex-direction: column;
}

.kanban-board-header {
    padding: 0.75rem;
    border-bottom: 1px solid #ddd;
    display: flex;
    justify-content: space-between;
    align-items: center;
}

.kanban-board-header h2 {
    margin: 0;
    font-size: 1rem;
    font-weight: 500;
}

.board-title-row {
    display: flex;
    align-items: center;
    gap: 0.25rem;
}

.kanban-cards {
    padding: 0.75rem;
    overflow-y: auto;
    flex-grow: 1;
}

.kanban-card {
    background: white;
    border-radius: 3px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
    margin-bottom: 0.75rem;
    padding: 0.75rem;
    cursor: grab;
    position: relative;
}

.kanban-card:active {
    cursor: grabbing;
}

.kanban-card-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
}

/* Drag handle for card (mostly relevant on touch) */
.drag-handle {
    appearance: none;
    border: 0;
    background: transparent;
    width: 1.25rem;
    height: 1.25rem;
    margin-right: 0.25rem;
    cursor: grab;
    position: relative;
    flex: 0 0 auto;
}
.drag-handle::before,
.drag-handle::after {
    content: '';
    position: absolute;
    left: 0.125rem;
    right: 0.125rem;
    height: 3px;
    background: #bdbdbd;
    border-radius: 2px;
}
.drag-handle::before {
    top: 0.375rem;
}
.drag-handle::after {
    bottom: 0.375rem;
}
.drag-handle:active {
    cursor: grabbing;
}

.board-handle {
    width: 1rem;
    height: 1rem;
}

.kanban-card-header h3 {
    margin: 0;
    font-size: 1rem;
    font-weight: 500;
    word-break: break-word;
}

.kanban-card-description {
    margin-top: 0.5rem;
    white-space: pre-line;
    color: #555;
    word-break: break-word;
    font-size: 0.875rem;
}

.kanban-card-timestamp {
    margin-top: 0.5rem;
    color: #aaa;
    font-size: 0.75rem;
    font-style: italic;
}

.board-actions,
.card-actions {
    display: flex;
    gap: 0.25rem;
}

.icon-button {
    background: transparent;
    border: none;
    cursor: pointer;
    padding: 0.25rem;
    line-height: 1;
    font-size: 1rem;
}

.icon-button:hover {
    background: rgba(0, 0, 0, 0.05);
    border-radius: 3px;
}

.icon-button.delete:hover {
    color: #e11d48;
}

.add-board {
    grid-area: 1 / 1;
    justify-self: start;
    margin-left: calc(var(--boards) * (300px + 1rem));
    display: flex;
    align-items: flex-start;
    min-width: fit-content;
}

.add-board button {
    padding: 0.75rem;
    background: #f4f5f7;
    border: none;
    border-radius: 3px;
    cursor: pointer;
}

.add-board button:hover {
    background: #e4e5e7;
}

.kanban-cards[data-empty-message]::before {
    content: attr(data-empty-message);
    box-sizing: border-box;
    color: #8e8e8e;
    text-align: center;
    padding: 1rem;
    font-style: italic;
    border-radius: 3px;
    min-height: 50px;
    display: flex;
    align-items: center;
    justify-content: center;
}

.card-title-input {
    width: 100%;
    border: 1px solid #ddd;
    border-radius: 3px;
    padding: 0.25rem;
    font-size: 1rem;
    font-weight: 500;
    margin-right: 0.5rem;
    font-family: inherit;
}

.card-description-input {
    width: 100%;
    min-height: 80px;
    border: 1px solid #ddd;
    border-radius: 3px;
    padding: 0.25rem;
    margin-top: 0.5rem;
    resize: vertical;
    font-family: inherit;
    font-size: 0.875rem;
}

/* Mobile/touch ergonomics: allow natural panning and reduce accidental drags */
@media (pointer: coarse) {
    .kanban-cards {
        /* Up and down scrolls the list, sideways goes to the next board */
        touch-action: pan-x pan-y;
        -webkit-overflow-scrolling: touch;
    }
    .kanban-boards {
        /* Horizontal scroll between boards should be natural */
        touch-action: pan-x;
    }
    .kanban-board-header {
        /* allow horizontal panning except on the handle itself */
        touch-action: pan-x;
    }
    .kanban-card {
        /* Avoid misleading grab cursor on touch */
        cursor: default;
    }
    /* Only the handle should initiate drag on touch */
    .drag-handle {
        touch-action: none;
    }
}
</style>
