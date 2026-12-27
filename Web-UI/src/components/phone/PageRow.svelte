<script>
import Icon, { pageTypeIcon } from './Icon.svelte'
import { hold } from '../../actions/hold.js'

export let page
// Where the page is, for a result from somewhere else.
export let path = ''
export let here = false
export let onHold = null
</script>

<!-- The press is kept from taking the focus, so the keyboard stays up while searching. -->
<button
    type="button"
    class="page-row"
    class:here
    aria-current={here ? 'page' : undefined}
    data-page-id={page.id}
    on:mousedown|preventDefault
    on:click
    use:hold={onHold}
>
    <i><Icon name={pageTypeIcon(page.type)} size={20} /></i>
    <span class="text">
        <span class="name">{page.name}</span>
        {#if path}<small>{path}</small>{/if}
        <slot />
    </span>
</button>

<style>
.page-row {
    position: relative;
    display: flex;
    align-items: flex-start;
    gap: 14px;
    width: 100%;
    min-height: 49px;
    padding: 13px 16px 13px 18px;
    border: 0;
    background: none;
    text-align: left;
    touch-action: manipulation;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
}

i {
    flex: none;
    display: block;
    height: 22px;
    padding-top: 1px;
    color: var(--color-tb-link);
    opacity: 0.85;
}

.text {
    flex: 1;
    min-width: 0;
}

.name {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
    font-size: 16.5px;
    line-height: 22px;
}

small {
    display: block;
    margin-top: 1px;
    font-size: 13px;
    line-height: 17px;
    color: var(--quiet);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.here .name {
    font-weight: 700;
}

.here::before {
    content: '';
    position: absolute;
    left: 0;
    top: 9px;
    bottom: 9px;
    width: 4px;
    border-radius: 0 3px 3px 0;
    background: var(--color-pa-btn);
}
</style>
