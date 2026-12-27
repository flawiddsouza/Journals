<script>
// One version of a page, as the page type draws it, with what it changed for
// the types that can tell.
import Spreadsheet from './PageTypes/Spreadsheet.svelte'
import SpreadsheetV2 from './PageTypes/SpreadsheetV2.svelte'
import DrawIO from './PageTypes/DrawIO.svelte'
import Excalidraw from './PageTypes/Excalidraw.svelte'
import MiniApp from './PageTypes/MiniApp.svelte'
import VersatileCalculator from './PageTypes/VersatileCalculator.svelte'
import TaskList from './PageTypes/TaskList.svelte'
import FlatPageHistoryPreview from './FlatPageHistoryPreview.svelte'
import TableHistoryPreview from './TableHistoryPreview.svelte'

export let page
export let content = null
export let contentOlder = ''
export let hasOlder = false
export let loading = false
export let failed = false
</script>

{#if ['FlatPage', 'FlatPageV2', 'Table'].includes(page.type)}
    {#if loading}
        <div class="page-history-message">Loading history...</div>
    {:else if failed}
        <div class="page-history-message">Could not load this history item.</div>
    {:else if page.type === 'Table'}
        <TableHistoryPreview
            pageContent={content}
            pageContentOlder={contentOlder}
            {hasOlder}
        />
    {:else}
        <FlatPageHistoryPreview
            pageContent={content}
            pageContentOlder={contentOlder}
            pageType={page.type}
            style="font-size: {page.font_size || '14'}{page.font_size_unit ||
                'px'}; font-family: {page.font || 'Ubuntu'}"
        />
    {/if}
{/if}
{#if page.type === 'Spreadsheet'}
    <Spreadsheet pageContentOverride={content}></Spreadsheet>
{/if}
{#if page.type === 'SpreadsheetV2'}
    {#key content}
        <SpreadsheetV2
            pageContentOverride={content}
            viewOnly={true}
        ></SpreadsheetV2>
    {/key}
{/if}
{#if page.type === 'DrawIO'}
    {#key content}
        <DrawIO pageContentOverride={content}></DrawIO>
    {/key}
{/if}
{#if page.type === 'Excalidraw'}
    {#key content}
        <Excalidraw
            pageContentOverride={content}
            viewOnly={true}
        ></Excalidraw>
    {/key}
{/if}
{#if page.type === 'MiniApp'}
    <MiniApp pageContentOverride={content}></MiniApp>
{/if}
{#if page.type === 'VersatileCalculator'}
    <VersatileCalculator pageContentOverride={content}></VersatileCalculator>
{/if}
{#if page.type === 'TaskList'}
    <TaskList
        pageContentOverride={content}
        viewOnly={true}
    ></TaskList>
{/if}
