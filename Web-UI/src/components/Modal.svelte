<script>
import { createEventDispatcher } from 'svelte'
import { onMount } from 'svelte'
import { get } from 'svelte/store'
import { onPhoneBack } from '../helpers/phoneBack.js'
import { phoneFrame } from '../helpers/phoneFrame.js'

export let width = undefined
export let backdrop = true

const dispatch = createEventDispatcher()

// Only a click on the backdrop itself. Asking whether the target sits inside
// the dialog fails for a button its own click removed, such as one that swaps
// a list for a form, and the dialog would close under the person.
function closeModal(event) {
    if (event.target !== event.currentTarget) {
        return
    }
    dispatch('close-modal')
}

onMount(() => {
    const escapeHandler = (event) => {
        if (event.key === 'Escape') {
            dispatch('close-modal')
        }
    }

    document.addEventListener('keyup', escapeHandler)
    const closed = get(phoneFrame)
        ? onPhoneBack(() => dispatch('close-modal'), { escape: false })
        : null

    return () => {
        closed?.()
        document.removeEventListener('keyup', escapeHandler)
    }
})
</script>

{#if backdrop}<div class="dialog-background"></div>{/if}
<div class="modal-container" on:click={closeModal}>
    <dialog open style={width ? `width:${width}` : undefined}>
        <slot></slot>
    </dialog>
</div>

<style>
.dialog-background {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 1;
    width: 100vw;
    height: 100vh;
    background-color: rgba(0, 0, 0, 0.4);
}

.modal-container {
    position: fixed;
    top: 0;
    left: 0;
    width: 100vw;
    height: 100vh;
    display: grid;
    place-items: center;
    z-index: 2;
}

dialog {
    padding: 14px;
    background: var(--bg-section-active);
    color: var(--color-section);
    border: 1px solid var(--border-nb);
    border-radius: 8px;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
    max-height: calc(100dvh - 40px);
    overflow-y: auto;
}

@media (max-width: 768px) {
    dialog {
        max-width: calc(100vw - 32px);
    }
}
</style>
