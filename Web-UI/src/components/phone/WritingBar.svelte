<script>
// The bar while a page is written in: the buttons of its editor, and Done.
import { onDestroy } from 'svelte'
import Icon from './Icon.svelte'
import { onPhoneBack } from '../../helpers/phoneBack.js'
import { holdOutsideChanges } from '../../helpers/outsideChanges.js'
import { stopWriting } from '../../helpers/phoneWriting.js'

export let isTitle = false
export let tools = []
export let more = []

let moreOpen = false
let moreClosed = null
$: stepIntoMore(moreOpen)

function stepIntoMore(open) {
    if (open === Boolean(moreClosed)) return
    moreClosed?.()
    moreClosed = open ? onPhoneBack(() => (moreOpen = false)) : null
}
onDestroy(() => moreClosed?.())

async function use(tool) {
    moreOpen = false
    const release = holdOutsideChanges()
    try {
        await tool.run()
    } finally {
        release()
    }
}

function closeFromOutside({ target }) {
    if (moreOpen && !target.closest('.insert-more')) moreOpen = false
}
</script>

<svelte:window on:pointerdown|capture={closeFromOutside} />

<!-- The press is kept from taking the focus, so the keyboard and the caret stay. -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<div class="phone-bar writing" role="toolbar" aria-label="Writing" tabindex="-1" on:mousedown|preventDefault>
    {#if isTitle}
        <span class="hint">Page name</span>
    {/if}
    {#each tools as tool (tool.label)}
        {#if tool.icon}
            <button type="button" aria-label={tool.label} on:click={() => use(tool)}><Icon name={tool.icon} /></button>
        {:else}
            <button type="button" class:word={tool.word === tool.label} class:bold={tool.word !== tool.label} aria-label={tool.label} on:click={() => use(tool)}>{tool.word}</button>
        {/if}
    {/each}
    {#if more.length}
        <button
            type="button"
            class="insert-more"
            aria-label="Insert more"
            aria-expanded={moreOpen}
            on:click={() => (moreOpen = !moreOpen)}><Icon name="plus" /></button
        >
    {/if}
    <button type="button" class="btn done" on:click={stopWriting}>Done</button>
    {#if moreOpen}
        <div class="insert-more menu">
            {#each more as tool (tool.label)}
                <button type="button" on:click={() => use(tool)}>{tool.label}</button>
            {/each}
        </div>
    {/if}
</div>
