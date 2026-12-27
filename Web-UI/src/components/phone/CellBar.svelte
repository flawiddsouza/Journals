<script>
// The bar while a table's cell is written in: what fits the cell, the row's
// menu, Next and Done.
import { onDestroy } from 'svelte'
import Icon from './Icon.svelte'
import { onPhoneBack } from '../../helpers/phoneBack.js'
import { holdOutsideChanges } from '../../helpers/outsideChanges.js'
import { stopWriting } from '../../helpers/phoneWriting.js'

/** What the table offers for the cell, see `cellTools` in Table.svelte. */
export let cell

const SUGGESTIONS_AT_ONCE = 3

let formatOpen = false
let allSuggestions = false
let rowOpen = false
let rowClosed = null
$: stepIntoRow(rowOpen)
let shownFor = null
$: if (shownFor !== cell.node) {
    shownFor = cell.node
    allSuggestions = false
}
$: if (!cell.rowChanges) rowOpen = false

function stepIntoRow(open) {
    if (open === Boolean(rowClosed)) return
    rowClosed?.()
    rowClosed = open ? onPhoneBack(() => (rowOpen = false)) : null
}
onDestroy(() => rowClosed?.())

async function use(run) {
    rowOpen = false
    const release = holdOutsideChanges()
    try {
        await run()
    } finally {
        release()
    }
}

function closeFromOutside({ target }) {
    if (rowOpen && !target.closest('.row-menu')) rowOpen = false
}
</script>

<svelte:window on:pointerdown|capture={closeFromOutside} />

<!-- The press is kept from taking the focus, so the keyboard and the caret stay. -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<div class="phone-writing" on:mousedown|preventDefault>
    {#if formatOpen && cell.format}
        <div class="chips" role="group" aria-label="Format">
            {#each cell.format as { label, icon, run } (label)}
                <button type="button" on:click={() => use(run)}>
                    {#if icon}<Icon name={icon} size={20} />{:else}<b aria-hidden="true">B</b>{/if}{label}
                </button>
            {/each}
        </div>
    {/if}
    {#if cell.suggestions.length}
        <div class="chips suggestions" role="group" aria-label="Suggestions">
            {#each allSuggestions ? cell.suggestions : cell.suggestions.slice(0, SUGGESTIONS_AT_ONCE) as suggestion (suggestion)}
                <button type="button" on:click={() => use(() => cell.pick(suggestion))}>{suggestion}</button>
            {/each}
            {#if cell.suggestions.length > SUGGESTIONS_AT_ONCE && !allSuggestions}
                <button type="button" class="more" on:click={() => (allSuggestions = true)}
                    >{cell.suggestions.length - SUGGESTIONS_AT_ONCE} more</button
                >
            {/if}
        </div>
    {/if}
    <div class="phone-bar writing" role="toolbar" aria-label="Writing" tabindex="-1">
        <button type="button" aria-label="Undo" disabled={!cell.canUndo} on:click={() => use(cell.undo)}><Icon name="undo" /></button>
        <button type="button" aria-label="Redo" disabled={!cell.canRedo} on:click={() => use(cell.redo)}><Icon name="redo" /></button>
        {#if cell.format}
            <button
                type="button"
                class="format"
                class:on={formatOpen}
                aria-label="Bold, link and file"
                aria-pressed={formatOpen}
                on:click={() => (formatOpen = !formatOpen)}>Aa</button
            >
        {/if}
        {#if cell.rowChanges}
            <button type="button" class="word row-menu" aria-expanded={rowOpen} on:click={() => (rowOpen = !rowOpen)}>Row</button>
        {/if}
        <button type="button" class="word next" disabled={cell.isLast} on:click={() => use(cell.next)}>Next</button>
        <button type="button" class="btn done" on:click={stopWriting}>Done</button>
        {#if rowOpen && cell.rowChanges}
            <div class="row-menu menu">
                {#each cell.rowChanges as { label, danger, run } (label)}
                    <button type="button" class:danger on:click={() => use(run)}>{label}</button>
                {/each}
            </div>
        {/if}
    </div>
</div>
