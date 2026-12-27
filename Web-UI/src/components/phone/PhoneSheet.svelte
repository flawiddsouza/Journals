<script context="module">
import { writable } from 'svelte/store'

// Every open sheet, the newest last.
const sheets = writable([])
</script>

<script>
// A sheet over the page: from the bottom, or the whole screen with `full`.
// `over` is a menu on top of another sheet, which stays in sight behind it.
// Any other sheet opened from a sheet takes its place until it closes.
import { onDestroy, onMount } from 'svelte'
import { onPhoneBack } from '../../helpers/phoneBack.js'

export let label
export let onClose
export let full = false
export let over = false

const self = {}
let element
let closed

// Before it is drawn, or it would count as covered at first, and a hidden
// field can't take the focus.
sheets.update((all) => [...all, { self, over }])

$: later = $sheets.slice($sheets.findIndex((sheet) => sheet.self === self) + 1)
$: covered = later.some((sheet) => !sheet.over)

onMount(() => {
    closed = onPhoneBack(() => onClose())
    // A field in the sheet may have taken the focus already.
    if (!element.contains(document.activeElement)) element.focus({ preventScroll: true })
})

onDestroy(() => {
    sheets.update((all) => all.filter((sheet) => sheet.self !== self))
    closed?.()
})
</script>

<div class="phone-layer" class:over class:covered>
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
    <div class="scrim" on:click={onClose}></div>
    <div class="sheet" class:full role="dialog" aria-modal="true" aria-label={label} tabindex="-1" bind:this={element}>
        <slot />
    </div>
</div>
