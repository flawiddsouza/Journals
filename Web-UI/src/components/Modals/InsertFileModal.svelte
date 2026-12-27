<script>
import { showAlert } from '../../helpers/dialogs.js'
import Modal from '../Modal.svelte'
import { createLoader } from '../../helpers/loader.js'
import {
    restoreCursorPosition,
    insertElementAtCursor,
} from '../../helpers/cursorHelpers.js'
import { createEventDispatcher, onDestroy } from 'svelte'
import { baseURL } from '../../../config.js'
import fetchPlus from '../../helpers/fetchPlus.js'
import { holdOutsideChanges } from '../../helpers/outsideChanges.js'
import { phoneFrame } from '../../helpers/phoneFrame.js'

export let pageId = null
export let savedCursorPosition = null
export let contentEditableDivToFocus = null
export let showInsertFileModal = false
export let insertFileModalLinkLabel = ''
export let onInsertLink = null
export let onInsertImage = null

let insertFileModalFile = null
let insertFileModalType = 'file'
let takeFromClipboard = false

// The upload goes on after the form has closed.
let uploading = false
const release = $phoneFrame ? holdOutsideChanges() : () => {}
onDestroy(() => uploading || release())

async function uploadFile() {
    let clipboardItem = null
    let clipboardItemFileName = undefined

    if (takeFromClipboard) {
        try {
            const clipboardItems = await navigator.clipboard.read()
            if (clipboardItems.length === 0) {
                showAlert('No items found in the clipboard.')
                return
            } else {
                const firstClipboardItem = clipboardItems[0]

                // for some reason, even when we copy an image, the first type is text/html
                // so we remove it from the types array
                // we only bring it back if it's the only type available

                const types = firstClipboardItem.types.filter(
                    (type) => type !== 'text/html',
                )
                let type = null

                if (types.length === 0) {
                    type = firstClipboardItem.types[0]
                } else {
                    type = types[0]
                }

                if (type === 'image/png') {
                    clipboardItemFileName = 'clipboard.png'
                }

                if (type === 'text/plain') {
                    clipboardItemFileName = 'clipboard.txt'
                }

                clipboardItem = await firstClipboardItem.getType(type)
            }
        } catch (error) {
            showAlert(
                'An error occurred while reading the clipboard: ' +
                    error.message,
            )
            return
        }
    }

    showInsertFileModal = false
    contentEditableDivToFocus.focus({ preventScroll: $phoneFrame })
    restoreCursorPosition(savedCursorPosition)

    if (insertFileModalType === 'url') {
        if (insertFileModalLinkLabel === '') {
            if (onInsertImage) {
                onInsertImage(insertFileModalFile)
            } else {
                document.execCommand(
                    'insertHTML',
                    false,
                    `<img style="max-width: 100%" loading="lazy" src="${insertFileModalFile}">`,
                )
            }
        } else if (onInsertLink) {
            onInsertLink(insertFileModalFile, insertFileModalLinkLabel)
        } else {
            document.execCommand(
                'insertHTML',
                false,
                `<a href="${insertFileModalFile}" target="_blank" contenteditable="false">${insertFileModalLinkLabel}</a>`,
            )
        }

        insertFileModalFile = null
        insertFileModalLinkLabel = ''
    } else if (insertFileModalType === 'file') {
        const loader = createLoader()
        uploading = true

        var data = new FormData()
        if (takeFromClipboard) {
            data.append('image', clipboardItem, clipboardItemFileName)
        } else {
            data.append('image', insertFileModalFile[0])
        }

        fetchPlus.post(`/upload-image/${pageId}`, data)
            .then((response) => {
                loader.remove()
                if (insertFileModalLinkLabel === '') {
                    if (onInsertImage) {
                        onInsertImage(baseURL + '/' + response.imageUrl)
                    } else {
                        document.execCommand(
                            'insertHTML',
                            false,
                            `<img style="max-width: 100%" loading="lazy" src="${baseURL + '/' + response.imageUrl}">`,
                        )
                    }
                } else if (onInsertLink) {
                    onInsertLink(baseURL + '/' + response.imageUrl, insertFileModalLinkLabel)
                } else {
                    let anchorTag = document.createElement('a')
                    anchorTag.href = baseURL + '/' + response.imageUrl
                    anchorTag.target = '_blank'
                    anchorTag.contentEditable = false
                    anchorTag.textContent = insertFileModalLinkLabel
                    insertElementAtCursor(anchorTag)
                    contentEditableDivToFocus.dispatchEvent(new Event('input'))
                }

                insertFileModalFile = null
                insertFileModalLinkLabel = ''
            }, () => {
                loader.remove()
                showAlert('File Upload Failed')
            })
            .finally(release)
    }
}

function close() {
    showInsertFileModal = false
    if (!$phoneFrame) return
    // Back to writing, where the form was opened from.
    contentEditableDivToFocus.focus({ preventScroll: true })
    restoreCursorPosition(savedCursorPosition)
}

function focus(element) {
    element.focus()
}
</script>

<Modal on:close-modal={close}>
    <form class="insert-file" on:submit|preventDefault={uploadFile}>
        <h2>Insert File</h2>
        <a
            href="#from-url"
            on:click|preventDefault={() => (insertFileModalType = 'url')}
            class:td-n={insertFileModalType === 'url'}>From URL</a
        >
        |
        <a
            href="#from-file"
            on:click|preventDefault={() => (insertFileModalType = 'file')}
            class:td-n={insertFileModalType === 'file'}>From File</a
        >
        {#if insertFileModalType === 'url'}
            <label class="d-b mt-1em"
                >From URL<br />
                <input
                    class="input w-100p"
                    type="text"
                    bind:value={insertFileModalFile}
                    required
                    use:focus
                />
            </label>
        {:else}
            <label class="d-b mt-1em"
                >From File<br />
                <input
                    type="file"
                    bind:files={insertFileModalFile}
                    required
                    class="w-100p"
                    use:focus
                    disabled={takeFromClipboard}
                />
            </label>
            <label
                class="mt-1em"
                style="user-select: none; display: flex; align-items: center;"
            >
                <div>
                    <input
                        type="checkbox"
                        style="margin-left: 0;"
                        bind:checked={takeFromClipboard}
                    />
                </div>
                <div>Take from clipboard instead of file</div>
            </label>
        {/if}
        <label class="d-b mt-1em"
            >Link Label<br />
            <input
                class="input w-100p"
                type="text"
                bind:value={insertFileModalLinkLabel}
            />
        </label>
        <div style="width: 16rem; margin-top: 0.3rem">
            If link label is provided, inserted file will be inserted as a link
            instead of a image.
        </div>
        <button class="w-100p mt-1em">Add</button>
    </form>
</Modal>

<style>
.td-n {
    text-decoration: none;
}

.d-b {
    display: block;
}
</style>
