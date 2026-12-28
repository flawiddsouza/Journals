<script>
import { showAlert, showConfirm, showPrompt } from '../../helpers/dialogs.js'
import { tellSaveFailed } from '../../helpers/pageRevisions.js'
export let pageId = null
/* svelte-ignore unused-export-let */
export let viewOnly = false
/* svelte-ignore unused-export-let */
export let pageContentOverride = undefined

import fetchPlus from '../../helpers/fetchPlus.js'
import debounce from '../../helpers/debounce.js'
import { holdOutsideChanges } from '../../helpers/outsideChanges.js'
import { saveSoon } from '../../helpers/pageLeaving.js'
import { onMount, tick } from 'svelte'
import { eventStore } from '../../stores.js'

import 'code-mirror-custom-element'
import MiniAppEditors from '../MiniAppEditors.svelte'
import MiniAppTemplates from '../MiniAppTemplates.svelte'
import AIChatPanel from '../../components/AIChatPanel.svelte'
import DataViewer from '../../components/DataViewer.svelte'
import { baseURL } from '../../../config.js'
import {
    grantIntegration,
    integrationClient,
    listIntegrationGrants,
    listIntegrations,
} from '../../helpers/integrations.js'

let iframe
// Track the current blob URL set on the iframe so we can revoke it on rebuild
let iframeSrcUrl = null
let configuration = false
let pendingConfigure = false
let showHelp = false
let showData = false
let showTemplates = false
let autoBuild = true
let contentReady = false
let aiOpen = false
let activeTab = 'html'
// Keys to force-refresh editors on external updates (AI/apply or fetch)
let htmlKey = 0
let cssKey = 0
let jsKey = 0
let modulesKey = 0
// Derived flag to unify read-only conditions
$: readOnlyMode = viewOnly || pageContentOverride !== undefined

// Flat modules (no folders). Each: { name: string, code: string }
// Type (js/css) is inferred from file extension
let modules = []
let selectedModuleIndex = -1
const MAX_MODULES = 12

function validModuleName(name) {
    if (typeof name !== 'string' || name.includes('/') || !name.trim().length) {
        return false
    }
    const lower = name.toLowerCase()
    return lower.endsWith('.js') || lower.endsWith('.css')
}

function addModule(name) {
    if (readOnlyMode) return
    if (modules.length >= MAX_MODULES)
        return showAlert(`Limit ${MAX_MODULES} modules`)
    const names = new Set(modules.map((m) => m.name))
    let filename = (name || '').trim()
    if (!filename) return showAlert('Please provide a filename like utils.js or styles.css')
    // Ensure extension and simple filename (no folders)
    const lower = filename.toLowerCase()
    if (!lower.endsWith('.js') && !lower.endsWith('.css')) {
        filename += '.js' // default to JS
    }
    if (!validModuleName(filename))
        return showAlert('Invalid name. Use something like utils.js or styles.css (no /).')
    if (names.has(filename))
        return showAlert(`A module named "${filename}" already exists.`)

    modules = [...modules, { name: filename, code: `` }]
    selectedModuleIndex = modules.length - 1
    modulesKey++
    buildAndRunDebounced()
    savePageContent()
}

async function renameModule(index) {
    if (readOnlyMode) return
    if (index < 0 || index >= modules.length) return
    const current = modules[index]
    const next = await showPrompt(
        'Rename module (must end with .js or .css, no folders):',
        current.name,
    )
    if (!next || next === current.name) return
    if (!validModuleName(next))
        return showAlert('Invalid name. Use something like utils.js or styles.css (no /).')
    if (modules.some((m, i) => i !== index && m.name === next))
        return showAlert('A module with this name already exists.')
    modules = modules.map((m, i) => (i === index ? { ...m, name: next } : m))
    modulesKey++
    buildAndRunDebounced()
    savePageContent()
}

async function deleteModule(index) {
    if (readOnlyMode) return
    if (index < 0 || index >= modules.length) return
    const m = modules[index]
    if (!(await showConfirm(`Delete module ${m.name}?`, { confirmLabel: 'Delete', danger: true }))) return
    const arr = modules.slice()
    arr.splice(index, 1)
    modules = arr
    if (selectedModuleIndex === index) selectedModuleIndex = -1
    else if (selectedModuleIndex > index) selectedModuleIndex--
    modulesKey++
    buildAndRunDebounced()
    savePageContent()
}

function onModuleSelect(index) {
    selectedModuleIndex = index
}

function handleModuleInput(e) {
    if (readOnlyMode) return
    if (selectedModuleIndex < 0 || selectedModuleIndex >= modules.length) return
    const code = e.target.value
    modules = modules.map((m, i) =>
        i === selectedModuleIndex ? { ...m, code } : m,
    )
    if (autoBuild) buildAndRunDebounced()
    savePageContent()
}

// Ensure only one of the info panels is open at a time
function togglePanel(panel) {
    if (panel === 'data') {
        const next = !showData
        showData = next
        if (next) {
            showHelp = false
            showTemplates = false
        }
    } else if (panel === 'help') {
        const next = !showHelp
        showHelp = next
        if (next) {
            showData = false
            showTemplates = false
        }
    } else if (panel === 'templates') {
        const next = !showTemplates
        showTemplates = next
        if (next) {
            showData = false
            showHelp = false
        }
    }
}

// Tabs keyboard support (Left/Right arrows)
const tabOrder = ['html', 'css', 'js', 'modules']
function onTabKeydown(e) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const idx = tabOrder.indexOf(activeTab)
        const next =
            e.key === 'ArrowRight'
                ? (idx + 1) % tabOrder.length
                : (idx - 1 + tabOrder.length) % tabOrder.length
        activeTab = tabOrder[next]
        // move focus to the newly selected tab
        const btn = document.getElementById('tab-' + activeTab)
        if (btn) btn.focus()
        e.preventDefault()
    }
}

// System prompt for AIChatPanel to make it MiniApp-aware and reusable
const aiSystemPrompt = `You are an assistant that generates or edits small, self-contained web mini apps for a sandboxed iframe editor.

 Environment:
 - Code runs inside an iframe. The editor injects CSS, HTML, and executes JS as a module script (<script type="module">). Top-level await is allowed.
- Persistent storage is available via a global async object Journals with methods: getItem(key), setItem(key, value), removeItem(key), clear(), keys(); plus file helpers: upload(file[, filename?]) and getFileUrl(pathOrUrl). All return Promises.
- Storage semantics: getItem/setItem accept and return JSON-serializable values via structured clone over postMessage. Do NOT JSON.stringify or JSON.parse; pass plain objects/arrays/primitives. Avoid functions, symbols, DOM nodes, and BigInt. Dates will be stored as strings.
 - You may use ESM imports for whitelisted libraries via an import map. For example, Vue is available as: import { createApp, ref, onMounted } from 'vue'.
 - You may import user JS modules via relative paths to flat files: import x from './utils.js'. The editor rewrites these to work in the sandbox.
 - You may import user CSS modules via @import in CSS: @import url('./styles-base.css'). CSS modules are injected as <style> tags in the head.
 - No external network resources or CDNs. Only bare specifiers provided by the import map are allowed (e.g., 'vue'). No relative/absolute URLs in import.

 Uploads:
 - You can upload a user-selected File or Blob via Journals.upload(file[, filename?]): Promise<string>. It returns a URL string to the uploaded file.
 - You can delete a previously uploaded file via Journals.deleteFile(pathOrUrl): Promise<boolean>.
 - Typical usage: const f = document.querySelector('input[type=file]').files[0]; const url = await Journals.upload(f); // url is a string.

 Integrations:
 - Outside services the user saved under Integrations are reached with Journals.integration(name), which has get(path), delete(path), post(path, body), put(path, body) and patch(path, body). path is relative to the integration's base address. Each resolves to { status, ok, headers, body, text(), json(), arrayBuffer(), blob() }, where body is the text, and throws on a non-2xx status. A request body may be a string, bytes (an ArrayBuffer, a typed array, a Blob or a File) or an object, which is sent as JSON. The saved token is added by Journals, never by your code. The first call asks the user to allow it.

 Assets:
 - Many media URLs require auth (cookies/headers) and cannot be loaded directly in the iframe via <img src>.
 - Use Journals.getFileUrl(pathOrUrl): Promise<string> to fetch the file from the parent with credentials and receive a blob URL to assign to src.

 Output format (strict):
 - Reply with fenced code blocks labeled exactly: html, css, javascript. Example: \`\`\`html ...\`\`\`.
 - To create or edit additional modules (JS or CSS), include ONE extra fenced block labeled exactly: modules. Its content must be JSON with an array property "upsert" listing objects of shape { "name": "utils.js", "code": "export ..." } or { "name": "styles-base.css", "code": "/* css */" }. Example:
     \`\`\`modules
     { "upsert": [
         { "name": "utils.js", "code": "export const add=(a,b)=>a+b" },
         { "name": "styles-base.css", "code": "body { margin: 0; }" }
     ] }
     \`\`\`
     Filenames must be flat (no folders) and end with .js or .css. Type is inferred from the file extension. Upsert means create new or replace existing by name.
 - When editing existing code, return ONLY the blocks that need changes; omit blocks that are unchanged. For any block you include, provide the FULL updated content of that block (not a diff or patch). Keep explanations very brief, after the code.
 - JS should attach event listeners with addEventListener and can use await directly at top-level (module script). If you import from 'vue', use the ESM API.
 - Style: use single quotes for strings, avoid semicolons, and format with readable multi-line code using 4-space indentation (no one-liners).

Constraints:
- Keep code minimal, accessible, and self-contained.
- Prefer semantic HTML and keyboard-friendly controls.
- Use Journals for any state that should persist across reloads.
- Do not use external CDNs, images, or libraries.`

let files = {
    html: `<div id="app">
    <div id="count">0</div>
    <div class="buttons">
        <button id="dec" aria-label="Decrement">-</button>
        <button id="inc" aria-label="Increment">+</button>
    </div>
</div>`,
    css: `body {
    font-family: Ubuntu, system-ui, sans-serif;
    margin: 0;
}

#app {
    display: inline-flex;
    align-items: center;
    gap: 8px;
}

#count {
    min-width: 2ch;
    text-align: right;
    font-weight: 600;
}

.buttons button {
    padding: 4px 8px;
}`,
    js: `let counter = (await Journals.getItem('counter')) || 0
const countEl = document.getElementById('count')
const set = async (val) => {
    counter = val
    countEl.textContent = counter
    await Journals.setItem('counter', counter)
}
countEl.textContent = counter
document.getElementById('inc').addEventListener('click', () => set(counter + 1))
document.getElementById('dec').addEventListener('click', () => set(counter - 1))`,
}
let kv = {}
// Template linkage state
let templateLink = {
    templateId: null,
    templateName: '',
    lastPulledRevision: null,
    latestRevision: null,
}

async function loadTemplateLink() {
    if (!pageId) return
    try {
        const d = await fetchPlus.get(`/miniapp/pages/${pageId}/template`)
        templateLink = {
            templateId: d.templateId || null,
            templateName: d.templateName || '',
            lastPulledRevision: d.lastPulledRevision || null,
            latestRevision: d.latestRevision || null,
        }
    } catch (e) {
        // ignore
    }
}

async function pullTemplate(revision = null) {
    if (!templateLink.templateId) return
    try {
        const body = {}
        if (revision) body.revision = revision
        await fetchPlus.post(`/miniapp/pages/${pageId}/pull`, body)
        await fetchPage(pageId)
        await loadTemplateLink()
        buildAndRun()
    } catch (e) {
        showAlert('Failed to pull template update')
    }
}
// Ensure files.modules persists in payload even if undefined in older pages

// If pageContentOverride is provided (history view), load from it and skip fetching/saving
$: if (pageContentOverride !== undefined) {
    contentReady = false
    const parsed = parseContent(pageContentOverride)
    if (parsed && parsed.files) {
        files = parsed.files
        kv = parsed.kv || {}
        modules =
            parsed.files && parsed.files.modules ? parsed.files.modules : []
    }
    contentReady = true
    htmlKey++
    cssKey++
    jsKey++
    modulesKey++
    tick().then(buildAndRun)
}

$: fetchPage(pageId)

function parseContent(content) {
    if (!content) return null
    try {
        return JSON.parse(content)
    } catch (e) {
        return null
    }
}

// A Mini App can run code its owner did not write, from a template, so it
// is asked about each integration once, and the answer is kept per page in
// the API. Pulling a template takes the permission away again
// (miniapp_routes.cr).
let integrationGrants = null
const integrationQuestions = new Map()
const integrationsRefused = new Set()

async function allowIntegration(name) {
    integrationGrants ??= listIntegrationGrants(pageId).then(
        (names) => new Set(names),
        () => new Set(),
    )
    const granted = await integrationGrants
    if (granted.has(name)) return
    if (integrationsRefused.has(name)) {
        throw new Error(`This Mini App is not allowed to use "${name}". Reload the page to be asked again.`)
    }
    if (!integrationQuestions.has(name)) {
        const question = (async () => {
            const integration = (await listIntegrations()).find((candidate) => candidate.name === name)
            if (!integration) {
                throw new Error(`There is no integration named "${name}". Add it under Integrations in the sidebar.`)
            }
            const allow = await showConfirm(
                [
                    `This Mini App wants to use your "${name}" integration.`,
                    `It could then send any request to ${integration.baseUrl} with the headers saved there, such as a token. Allow it only if you trust this Mini App's code.`,
                    'You can take this back under Integrations in the sidebar.',
                ].join('\n\n'),
                { confirmLabel: 'Allow', cancelLabel: "Don't allow" },
            )
            if (!allow) {
                integrationsRefused.add(name)
                throw new Error(`This Mini App is not allowed to use "${name}".`)
            }
            await grantIntegration(pageId, integration.id)
            granted.add(name)
        })()
        integrationQuestions.set(name, question)
        question.finally(() => integrationQuestions.delete(name)).catch(() => {})
    }
    await integrationQuestions.get(name)
}

function fetchPage(id) {
    // Don't fetch when we have an override (history preview) or missing id
    if (!id || pageContentOverride !== undefined) return
    integrationGrants = null
    integrationsRefused.clear()
    contentReady = false
    fetchPlus.get(`/pages/content/${id}`).then((resp) => {
        const raw = resp.content
        const parsed = parseContent(raw)
        if (parsed && parsed.files) {
            files = parsed.files
            kv = parsed.kv || {}
            modules =
                parsed.files && parsed.files.modules ? parsed.files.modules : []
        }
        contentReady = true
        // External content load -> refresh editors
        htmlKey++
        cssKey++
        jsKey++
        modulesKey++
        buildAndRun()
    })
}

const savePageContent = saveSoon(async function () {
    // Do not save when viewing history or explicitly view-only
    if (readOnlyMode) return
    const payload = JSON.stringify({ files: { ...files, modules }, kv })
    try {
        await fetchPlus.put(`/pages/${pageId}`, { pageContent: payload })
    } catch (e) {
        console.error(e)
        tellSaveFailed(e)
    }
}, 500)

function handleEditorInput(kind, e) {
    if (readOnlyMode) return
    files = { ...files, [kind]: e.target.value }
    if (autoBuild) buildAndRunDebounced()
    savePageContent()
}

function handleAIApply(e) {
    if (readOnlyMode) return
    const delta = e.detail || {}
    // Apply html/css/js edits
    const fileDelta = {}
    if ('html' in delta) fileDelta.html = delta.html
    if ('css' in delta) fileDelta.css = delta.css
    if ('js' in delta) fileDelta.js = delta.js
    if (Object.keys(fileDelta).length) {
        files = { ...files, ...fileDelta }
        if ('html' in fileDelta) htmlKey++
        if ('css' in fileDelta) cssKey++
        if ('js' in fileDelta) jsKey++
    }

    // Handle module upserts if provided: [{ name, code }]
    if (Array.isArray(delta.modulesUpsert) && delta.modulesUpsert.length) {
        const byName = new Map(modules.map((m) => [m.name, m]))
        for (const item of delta.modulesUpsert) {
            if (!item || typeof item.name !== 'string') continue
            const name = item.name.trim()
            const lower = name.toLowerCase()
            // Accept both .js and .css
            if (!name || /\//.test(name) || (!lower.endsWith('.js') && !lower.endsWith('.css')))
                continue
            const code = String(item.code ?? '')
            byName.set(name, { name, code })
        }
        modules = Array.from(byName.values())
        modulesKey++
    }
    buildAndRun()
    savePageContent()
}

function clearData() {
    if (readOnlyMode) return
    kv = {}
    savePageContent()
    // inform iframe to clear its cache too (rebuild)
    buildAndRun()
}

function buildSrcdoc() {
    // Inject bridge first, then bootstrap that sets import map (if needed) and runs user JS as a module
    const bridge = `
<script>
(() => {
    const pending = new Map();
    let seq = 0;

    window.addEventListener('message', ev => {
        if (!ev.data) return;
        if (
            ev.data.type !== 'MiniAppStorageResponse' &&
            ev.data.type !== 'MiniAppUploadResponse' &&
            ev.data.type !== 'MiniAppFetchAssetResponse' &&
            ev.data.type !== 'MiniAppLoadLibraryResponse' &&
            ev.data.type !== 'MiniAppDeleteResponse' &&
            ev.data.type !== 'MiniAppIntegrationResponse'
        ) return;
        const { requestId, result } = ev.data;
        const resolver = pending.get(requestId);
        if (resolver) { resolver(result); pending.delete(requestId); }
    });

    // Loading the page again would empty a field that was typed in, so the page
    // is told while there is text that the app has not stored. A field counts
    // until it says again what it said before, or the app hides or removes it.
    const textsBefore = new Map();
    let isTyped = false;
    let typedTimer = null;
    const textOf = field => 'value' in field ? field.value : field.textContent;
    const tellTyped = now => parent.postMessage({ type:'MiniAppTyped', isTyped: isTyped = now }, '*');

    function checkTyped(){
        textsBefore.forEach((text, field) => {
            if (field.isConnected && textOf(field) !== text) return;
            textsBefore.delete(field);
            // An app that draws itself anew at each letter puts another field in its place.
            const next = document.activeElement;
            if (!field.isConnected && next && textOf(next) === textOf(field)) textsBefore.set(next, text);
        });
        const now = [...textsBefore.keys()].some(field => field.checkVisibility?.({ visibilityProperty: true }) ?? true);
        if (now !== isTyped) tellTyped(now);
        if (!textsBefore.size) { clearInterval(typedTimer); typedTimer = null; }
    }

    // Comes with typing and pasting only, not with a tick, a choice or a slider.
    window.addEventListener('beforeinput', ev => {
        const field = ev.composedPath()[0];
        if (!textsBefore.has(field)) textsBefore.set(field, textOf(field));
        setTimeout(checkTyped);
        // An app emptying or hiding a field sends no event.
        typedTimer ??= setInterval(checkTyped, 500);
    }, true);

    // The app that ran here before may have ended with text in a field.
    tellTyped(false);

    function call(method, key, value){
        const requestId = 'r'+(++seq);
        parent.postMessage({ type:'MiniAppStorage', method, key, value, requestId }, '*');
        // The page can't know which field the app has stored, so all count as stored.
        if (method !== 'getItem' && method !== 'keys') { textsBefore.clear(); checkTyped(); }
        return new Promise(res => pending.set(requestId, res));
    }

    async function callUpload(file, filename){
        const requestId = 'r'+(++seq);
        let name = filename;
        let fileData = null;
        let mime = '';
        try {
            if (file && typeof file.arrayBuffer === 'function') {
                fileData = await file.arrayBuffer();
                mime = file.type || '';
                if (!name && file.name) name = file.name;
            }
        } catch (e) {
            // fall back to posting the File/Blob directly
        }

        if (fileData) {
            // Prefer transferring raw bytes to avoid structured clone edge cases
            parent.postMessage({ type:'MiniAppUpload', fileData, mime, filename: name, requestId }, '*', [fileData]);
        } else {
            parent.postMessage({ type:'MiniAppUpload', file, filename: name, requestId }, '*');
        }
        return new Promise(res => pending.set(requestId, res));
    }

    function callFetchAsset(url){
        const requestId = 'r'+(++seq);
        parent.postMessage({ type:'MiniAppFetchAsset', url, requestId }, '*');
        return new Promise(res => pending.set(requestId, res));
    }

    function callDelete(url){
        const requestId = 'r'+(++seq);
        parent.postMessage({ type:'MiniAppDelete', url, requestId }, '*');
        return new Promise(res => pending.set(requestId, res));
    }

    function callIntegration(name, method, path, options){
        const requestId = 'r'+(++seq);
        const opts = options || {};
        parent.postMessage({ type:'MiniAppIntegration', name, method, path, body: opts.body, headers: opts.headers || {}, requestId }, '*');
        return new Promise(res => pending.set(requestId, res)).then(result => {
            const answer = result && result.response;
            const response = answer && makeResponse(answer);
            if (result && result.error) {
                const error = new Error(result.error);
                if (response) error.response = response;
                throw error;
            }
            return response;
        });
    }

    // The answer as bytes, read the ways a fetch Response is, but synchronous.
    // Mirrors integrationResponse in helpers/integrations.js.
    function makeResponse(answer){
        const contentType = answer.headers['content-type'] || '';
        let text;
        const decode = () => {
            const match = /charset=([^;]+)/i.exec(contentType);
            const charset = match ? match[1].trim().replace(/^"|"$/g, '') : 'utf-8';
            try { return new TextDecoder(charset).decode(answer.bytes) }
            catch (e) { return new TextDecoder().decode(answer.bytes) }
        };
        return {
            status: answer.status,
            ok: answer.status >= 200 && answer.status < 300,
            headers: answer.headers,
            get body(){ return this.text() },
            text(){ if (text === undefined) text = decode(); return text },
            json(){ return JSON.parse(this.text()) },
            arrayBuffer(){ return answer.bytes.slice(0) },
            blob(){ return new Blob([answer.bytes], { type: contentType }) }
        };
    }

    // Same shape as integration(name) in a Table's pull script.
    function integration(name){
        const request = (method, path, options) => callIntegration(name, method, path, options);
        return {
            request,
            get: (path, options) => request('GET', path, options),
            delete: (path, options) => request('DELETE', path, options),
            post: (path, body, options) => request('POST', path, Object.assign({}, options, { body })),
            put: (path, body, options) => request('PUT', path, Object.assign({}, options, { body })),
            patch: (path, body, options) => request('PATCH', path, Object.assign({}, options, { body })),
        };
    }

    function callLoadLibrary(name){
        const requestId = 'r'+(++seq);
        parent.postMessage({ type:'MiniAppLoadLibrary', name, requestId }, '*');
        return new Promise(res => pending.set(requestId, res));
    }

    window.Journals = {
        async getItem(k){ return call('getItem', k) },
        async setItem(k, v){ return call('setItem', k, v) },
        async removeItem(k){ return call('removeItem', k) },
        async clear(){ return call('clear') },
        async keys(){ return call('keys') },
        async upload(file, filename){ return callUpload(file, filename) },
        async deleteFile(pathOrUrl){ return callDelete(pathOrUrl) },
        integration,
        async getFileUrl(url){
            const res = await callFetchAsset(url)
            if (!res || !res.buffer) return null
            try {
                const blob = new Blob([res.buffer], { type: res.mime || 'application/octet-stream' })
                return URL.createObjectURL(blob)
            } catch (e) { return null }
        }
    };

    // Expose loader for bootstrap
    window.__MiniAppCallLoadLibrary = callLoadLibrary;
})();
<\/script>`

    // Helper: rewrite relative imports "./name.js" to bare "name.js" for flat modules
    function rewriteRelImports(src) {
        if (!src) return ''
        try {
            // static import from
            src = src.replace(
                /(import\s+[^;]*?from\s+)(['"])\.\/([^'"\n]+?\.js)\2/g,
                (m, p1, q, name) => `${p1}${q}${name}${q}`,
            )
            // export from
            src = src.replace(
                /(export\s+[^;]*?from\s+)(['"])\.\/([^'"\n]+?\.js)\2/g,
                (m, p1, q, name) => `${p1}${q}${name}${q}`,
            )
            // dynamic import('...')
            src = src.replace(
                /(import\s*\(\s*)(['"])\.\/([^'"\n]+?\.js)\2(\s*\))/g,
                (m, p1, q, name, p4) => `${p1}${q}${name}${q}${p4}`,
            )
        } catch (_) {}
        return src
    }

    // Detect if any code references 'vue' via static or dynamic import
    const needsVue = (() => {
        const test = (s) =>
            /\bfrom\s+['\"]vue['\"]|import\s*\(\s*['\"]vue['\"]\s*\)/.test(
                s || '',
            )
        if (test(files.js)) return true
        for (const m of modules || []) if (test(m.code)) return true
        return false
    })()
    const userJsLiteral = JSON.stringify(rewriteRelImports(files.js || ''))
    // Separate JS and CSS modules by file extension
    const jsModules = (modules || []).filter((m) => !m.name.toLowerCase().endsWith('.css'))
    const cssModules = (modules || []).filter((m) => m.name.toLowerCase().endsWith('.css'))

    // Prepare JS modules payload with rewritten code
    const jsModulesPayload = JSON.stringify(
        jsModules.map((m) => ({
            name: m.name,
            code: rewriteRelImports(m.code || ''),
        })),
    )

    // Build CSS module style tags with data-module attribute for identification
    const cssModuleStyles = cssModules
        .map((m) => `    <style data-module="${m.name}">${m.code || ''}</style>`)
        .join('\n')

    return `<!doctype html>
<html>
<head>
    <meta charset="utf-8" />
    <style>${files.css || ''}</style>
${cssModuleStyles}
</head>
<body>
    ${files.html || ''}
    ${bridge}
    <script>
    (async () => {
        try {
            const NEEDS_VUE = ${needsVue ? 'true' : 'false'};
            const MODULES = ${jsModulesPayload};
            // If Vue is needed, request its ESM code from parent and set an import map to a blob URL created inside the iframe
            if (NEEDS_VUE && typeof window.__MiniAppCallLoadLibrary === 'function') {
                const res = await window.__MiniAppCallLoadLibrary('vue');
                if (res && res.ok && res.code) {
                    const libBlob = new Blob([res.code], { type: 'text/javascript' });
                    const libUrl = URL.createObjectURL(libBlob);
                    // Build combined imports map (vue + modules)
                    const imports = { vue: libUrl };
                    for (const m of MODULES) {
                        try {
                            const b = new Blob([m.code || ''], { type: 'text/javascript' });
                            const u = URL.createObjectURL(b);
                            // Map bare filename (e.g., 'utils.js')
                            imports[m.name] = u;
                        } catch (_) {}
                    }
                    const im = document.createElement('script');
                    im.type = 'importmap';
                    im.textContent = JSON.stringify({ imports });
                    document.head.appendChild(im);
                }
            }
            // If Vue isn't needed, we may still need an import map for JS modules
            if (!NEEDS_VUE && Array.isArray(MODULES) && MODULES.length > 0) {
                const imports = {};
                for (const m of MODULES) {
                    try {
                        const b = new Blob([m.code || ''], { type: 'text/javascript' });
                        const u = URL.createObjectURL(b);
                        imports[m.name] = u;
                    } catch (_) {}
                }
                const im = document.createElement('script');
                im.type = 'importmap';
                im.textContent = JSON.stringify({ imports });
                document.head.appendChild(im);
            }
            // Now run the user's JS as a module so static imports work
            const userCode = ${userJsLiteral};
            const jsBlob = new Blob([userCode], { type: 'text/javascript' });
            const jsUrl = URL.createObjectURL(jsBlob);
            const s = document.createElement('script');
            s.type = 'module';
            s.src = jsUrl;
            document.body.appendChild(s);
            // Optionally revoke later; keep alive while running
            s.addEventListener('load', () => { /* URL.revokeObjectURL(jsUrl) */ });
        } catch (e) { console.error(e); }
    })();
    <\/script>
</body>
</html>`
}

function buildAndRun() {
    if (!iframe || !contentReady) return
    // Swap from about:srcdoc to a blob URL so DevTools can open it as a resource
    try {
        const html = buildSrcdoc()
        const blob = new Blob([html], { type: 'text/html' })
        const url = URL.createObjectURL(blob)
        // Revoke previous blob URL to avoid leaks
        if (iframeSrcUrl) {
            try {
                URL.revokeObjectURL(iframeSrcUrl)
            } catch (_) {}
        }
        iframeSrcUrl = url
        iframe.src = url
    } catch (e) {
        console.error('Failed to build iframe content', e)
    }
}

const buildAndRunDebounced = debounce(buildAndRun, 200)

// Set while the app has text typed in a field that it has not stored.
let release = null
function holdWhileTyped(isTyped) {
    if (isTyped) return (release ??= holdOutsideChanges())
    release?.()
    release = null
}

function handleStorageRequest(ev) {
    if (!iframe || ev.source !== iframe.contentWindow) return
    const msg = ev.data
    if (!msg) return

    if (msg.type === 'MiniAppTyped') return holdWhileTyped(msg.isTyped)

    // Storage API
    if (msg.type === 'MiniAppStorage') {
        let result
        try {
            switch (msg.method) {
                case 'getItem':
                    result = kv[msg.key]
                    break
                case 'setItem':
                    kv[msg.key] = msg.value
                    if (!readOnlyMode) {
                        savePageContent()
                    }
                    result = true
                    break
                case 'removeItem':
                    delete kv[msg.key]
                    if (!readOnlyMode) {
                        savePageContent()
                    }
                    result = true
                    break
                case 'clear':
                    kv = {}
                    if (!readOnlyMode) {
                        savePageContent()
                    }
                    result = true
                    break
                case 'keys':
                    result = Object.keys(kv)
                    break
                default:
                    result = null
            }
        } catch (e) {
            result = null
        }
        ev.source.postMessage(
            {
                type: 'MiniAppStorageResponse',
                requestId: msg.requestId,
                result,
            },
            '*',
        )
        return
    }

    // Upload API
    if (msg.type === 'MiniAppUpload') {
        // Disallow in read-only contexts
        if (readOnlyMode) {
            ev.source.postMessage(
                {
                    type: 'MiniAppUploadResponse',
                    requestId: msg.requestId,
                    result: null,
                },
                '*',
            )
            return
        }
        let filename = msg.filename || 'upload.bin'
        let blob
        if (msg.fileData) {
            // Reconstruct a Blob from transferred bytes
            blob = new Blob([msg.fileData], {
                type: msg.mime || 'application/octet-stream',
            })
        } else {
            const fileOrBlob = msg.file
            blob = fileOrBlob
            if (!filename && fileOrBlob && fileOrBlob.name)
                filename = fileOrBlob.name
        }
        ;(async () => {
            try {
                const data = new FormData()
                data.append('image', blob, filename)
                const resp = await fetchPlus.post(`/upload-image/${pageId}`, data)
                ev.source.postMessage(
                    {
                        type: 'MiniAppUploadResponse',
                        requestId: msg.requestId,
                        result: resp.filename ?? null,
                    },
                    '*',
                )
            } catch (e) {
                console.error('MiniAppUpload failed', e)
                ev.source.postMessage(
                    {
                        type: 'MiniAppUploadResponse',
                        requestId: msg.requestId,
                        result: null,
                    },
                    '*',
                )
            }
        })()
        return
    }

    // Fetch protected asset and return bytes
    if (msg.type === 'MiniAppFetchAsset') {
        ;(async () => {
            try {
                const url = `${baseURL}/uploads/images/${msg.url}`
                const resp = await fetch(url, {
                    method: 'GET',
                    headers: { Token: localStorage.getItem('token') },
                    credentials: 'include',
                })
                if (!resp.ok) throw new Error('Failed to fetch asset: ' + url)
                const mime = resp.headers.get('Content-Type') || ''
                const buf = await resp.arrayBuffer()
                ev.source.postMessage(
                    {
                        type: 'MiniAppFetchAssetResponse',
                        requestId: msg.requestId,
                        result: { buffer: buf, mime },
                    },
                    '*',
                    [buf],
                )
            } catch (e) {
                ev.source.postMessage(
                    {
                        type: 'MiniAppFetchAssetResponse',
                        requestId: msg.requestId,
                        result: null,
                    },
                    '*',
                )
            }
        })()
        return
    }

    // Delete previously uploaded asset by path or URL
    if (msg.type === 'MiniAppDelete') {
        if (readOnlyMode) {
            ev.source.postMessage(
                {
                    type: 'MiniAppDeleteResponse',
                    requestId: msg.requestId,
                    result: false,
                },
                '*',
            )
            return
        }
        ;(async () => {
            try {
                const resp = await fetch(
                    `${baseURL}/page-uploads/delete-by-path`,
                    {
                        method: 'DELETE',
                        headers: {
                            'Content-Type': 'application/json',
                            Accept: 'application/json',
                            Token: localStorage.getItem('token'),
                        },
                        credentials: 'include',
                        body: JSON.stringify({ pageId, path: `uploads/images/${msg.url}` }),
                    },
                )
                const ok = resp.ok
                ev.source.postMessage(
                    {
                        type: 'MiniAppDeleteResponse',
                        requestId: msg.requestId,
                        result: ok,
                    },
                    '*',
                )
            } catch (e) {
                ev.source.postMessage(
                    {
                        type: 'MiniAppDeleteResponse',
                        requestId: msg.requestId,
                        result: false,
                    },
                    '*',
                )
            }
        })()
        return
    }

    if (msg.type === 'MiniAppIntegration') {
        const source = ev.source
        const reply = (result, transfer = []) =>
            source.postMessage({ type: 'MiniAppIntegrationResponse', requestId: msg.requestId, result }, '*', transfer)
        ;(async () => {
            try {
                if (pageContentOverride !== undefined) {
                    throw new Error('Integrations are not available in a history preview.')
                }
                // The name that was allowed is the name that is called.
                const name = String(msg.name ?? '')
                await allowIntegration(name)
                const response = await integrationClient(name).request(msg.method, msg.path, {
                    body: msg.body,
                    headers: msg.headers,
                })
                const bytes = response.arrayBuffer()
                reply({ response: { status: response.status, headers: response.headers, bytes } }, [bytes])
            } catch (e) {
                const answer = e?.response
                const bytes = answer?.arrayBuffer()
                reply(
                    {
                        error: e?.message || String(e),
                        response: answer ? { status: answer.status, headers: answer.headers, bytes } : undefined,
                    },
                    bytes ? [bytes] : [],
                )
            }
        })()
        return
    }

    // Library loader: serve vendored ESM source code (whitelisted)
    if (msg.type === 'MiniAppLoadLibrary') {
        ;(async () => {
            try {
                // Whitelist map; extend as needed. Keep prod build for minimal footprint.
                const libMap = {
                    vue: '/libs/vue@3.x/vue.esm-browser.prod.js',
                }
                const path = libMap[msg.name]
                if (!path) {
                    ev.source.postMessage(
                        {
                            type: 'MiniAppLoadLibraryResponse',
                            requestId: msg.requestId,
                            result: { ok: false },
                        },
                        '*',
                    )
                    return
                }
                const resp = await fetch(path, { credentials: 'include' })
                if (!resp.ok) throw new Error('Failed to fetch ' + path)
                const code = await resp.text()
                ev.source.postMessage(
                    {
                        type: 'MiniAppLoadLibraryResponse',
                        requestId: msg.requestId,
                        result: { ok: true, code },
                    },
                    '*',
                )
            } catch (e) {
                console.error('MiniAppLoadLibrary failed', e)
                ev.source.postMessage(
                    {
                        type: 'MiniAppLoadLibraryResponse',
                        requestId: msg.requestId,
                        result: { ok: false },
                    },
                    '*',
                )
            }
        })()
        return
    }
}

onMount(() => {
    window.addEventListener('message', handleStorageRequest)
    const unsub = eventStore.subscribe((evt) => {
        if (!evt || !evt.event) return
        // Ignore configuration events when viewing history or explicitly view-only
        if (readOnlyMode) return
        if (evt.event === 'configureMiniApp') {
            // Defer entering configuration until content is ready
            if (!contentReady) {
                pendingConfigure = true
                eventStore.set(null)
                return
            }
            configuration = true
            // Clear the event so new subscribers don't receive stale value
            eventStore.set(null)
            tick().then(buildAndRun)
        } else if (evt.event === 'exitConfigureMiniApp') {
            pendingConfigure = false
            configuration = false
            // Clear the event so new subscribers don't receive stale value
            eventStore.set(null)
            tick().then(buildAndRun)
        }
    })
    loadTemplateLink()
    return () => {
        window.removeEventListener('message', handleStorageRequest)
        holdWhileTyped(false)
        if (typeof unsub === 'function') unsub()
        // Cleanup any blob URL allocated for the iframe
        if (iframeSrcUrl) {
            try {
                URL.revokeObjectURL(iframeSrcUrl)
            } catch (_) {}
            iframeSrcUrl = null
        }
    }
})

// If configuration was requested while loading, enter as soon as content is ready
$: if (pendingConfigure && contentReady && !configuration) {
    pendingConfigure = false
    configuration = true
    tick().then(buildAndRun)
}
</script>

<div class="pos-r miniapp-root">
    {#if !configuration}
        <div class="miniapp-preview pos-r" aria-busy={!contentReady}>
            {#if !contentReady}
                <div class="loading-overlay" role="status" aria-live="polite">
                    <div class="spinner" aria-hidden="true"></div>
                    <div>Loading mini app…</div>
                </div>
            {/if}
            <iframe
                title="Mini App"
                sandbox="allow-scripts allow-modals allow-downloads allow-forms allow-popups allow-popups-to-escape-sandbox"
                bind:this={iframe}
            ></iframe>
        </div>
    {:else}
        <div
            class="miniapp"
            class:hasPanel={showHelp || showData || showTemplates}
        >
            <div class="toolbar">
                <label class="autobuild-toggle"
                    ><input
                        type="checkbox"
                        bind:checked={autoBuild}
                        on:change={() => {
                            if (autoBuild) buildAndRun()
                        }}
                    /> Auto build</label
                >
                <button
                    on:click={buildAndRun}
                    disabled={autoBuild}
                    title={autoBuild
                        ? 'Disable Auto build to use Run'
                        : 'Run the mini app'}>Run</button
                >
                <button on:click={() => (aiOpen = true)}>AI Chat</button>
                {#if templateLink.templateId}
                    <div class="template-badge" title="Linked template">
                        <span class="name">{templateLink.templateName}</span>
                        <span class="rev"
                            >rev {templateLink.lastPulledRevision} / {templateLink.latestRevision}</span
                        >
                        {#if templateLink.latestRevision && templateLink.lastPulledRevision && templateLink.latestRevision > templateLink.lastPulledRevision}
                            <button
                                class="linklike"
                                on:click={() => pullTemplate(null)}
                                >Pull latest</button
                            >
                        {/if}
                    </div>
                {/if}
                <div class="spacer"></div>
                <button
                    class="linklike"
                    title="Show stored data for this mini app"
                    on:click={() => togglePanel('data')}>Stored Data</button
                >
                <button
                    class="linklike"
                    title="Show Mini App API help"
                    on:click={() => togglePanel('help')}>Mini App API</button
                >
                <button
                    class="linklike"
                    title="Browse and apply Mini App templates"
                    on:click={() => togglePanel('templates')}>Templates</button
                >
            </div>
            {#if showHelp}
                <div class="miniapp-help" role="note" aria-label="Mini App API">
                    <div class="miniapp-help-title">
                        Journals API inside the iframe
                    </div>
                    <div class="miniapp-help-body">
                        <p>
                            Your JS runs in a sandboxed iframe with an async
                            storage object <code>Journals</code>:
                        </p>
                        <pre><code
                                >// All methods return Promises
const n = (await Journals.getItem('counter')) || 0
await Journals.setItem('counter', n + 1)
await Journals.removeItem('counter')
const keys = await Journals.keys() // ["counter", ...]
await Journals.clear()

// Upload a user-selected file and get back a URL string
const input = document.querySelector('input[type=file]')
const file = input.files[0]
const url = await Journals.upload(file)
// e.g. set <img alt="" src="url" /> or save in storage

// Resolve a protected file URL/path to a usable blob URL
const imgUrl = await Journals.getFileUrl('/uploads/images/abc.png')
// Then set it on an element: img.src = imgUrl
// Delete an uploaded file by its returned URL/path
await Journals.deleteFile('/uploads/images/abc.png')

// Call a service saved under Integrations in the sidebar.
// The first call asks you to allow it for this page.
const answer = await Journals.integration('GitHub').get('/user/repos')
const repos = answer.json()
</code></pre>
                        <p>Available methods:</p>
                        <table
                            class="miniapp-methods"
                            aria-label="Journals API methods"
                        >
                            <thead>
                                <tr>
                                    <th scope="col">Method</th>
                                    <th scope="col">Description</th>
                                    <th scope="col">Resolves to</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr>
                                    <td><code>getItem(key)</code></td>
                                    <td
                                        >Read a value by <code>key</code>;
                                        resolves to <code>undefined</code> if absent.</td
                                    >
                                    <td><code>any | undefined</code></td>
                                </tr>
                                <tr>
                                    <td><code>setItem(key, value)</code></td>
                                    <td
                                        >Save a JSON-serializable <code
                                            >value</code
                                        >
                                        under <code>key</code>.</td
                                    >
                                    <td><code>true</code></td>
                                </tr>
                                <tr>
                                    <td><code>removeItem(key)</code></td>
                                    <td
                                        >Delete the stored entry for <code
                                            >key</code
                                        >.</td
                                    >
                                    <td><code>true</code></td>
                                </tr>
                                <tr>
                                    <td><code>clear()</code></td>
                                    <td
                                        >Remove all keys stored by this mini
                                        app.</td
                                    >
                                    <td><code>true</code></td>
                                </tr>
                                <tr>
                                    <td><code>keys()</code></td>
                                    <td
                                        >List all keys stored by this mini app.</td
                                    >
                                    <td><code>string[]</code></td>
                                </tr>
                                <tr>
                                    <td
                                        ><code>upload(file[, filename])</code
                                        ></td
                                    >
                                    <td
                                        >Upload a <code>File</code> or
                                        <code>Blob</code> and receive its URL.</td
                                    >
                                    <td><code>string (URL) | null</code></td>
                                </tr>
                                <tr>
                                    <td><code>getFileUrl(pathOrUrl)</code></td>
                                    <td
                                        >Return a blob URL for protected files
                                        (adds auth on your behalf).</td
                                    >
                                    <td
                                        ><code>string (blob URL) | null</code
                                        ></td
                                    >
                                </tr>
                                <tr>
                                    <td><code>deleteFile(pathOrUrl)</code></td>
                                    <td
                                        >Delete a previously uploaded file owned
                                        by this page.</td
                                    >
                                    <td><code>boolean</code></td>
                                </tr>
                                <tr>
                                    <td><code>integration(name)</code></td>
                                    <td
                                        >A service saved under Integrations:
                                        <code>get</code>, <code>post</code>,
                                        <code>put</code>, <code>patch</code> and
                                        <code>delete</code> by path. Throws on
                                        an error status.</td
                                    >
                                    <td
                                        ><code>&#123; status, headers, text(), json(), arrayBuffer(), blob() &#125;</code
                                        ></td
                                    >
                                </tr>
                            </tbody>
                        </table>
                        <p class="miniapp-help-note">
                            Notes: Storage is persisted per page and scoped to
                            this mini app. Store plain values—no
                            JSON.stringify/parse needed. Values must be
                            JSON-serializable; Dates become strings and BigInt
                            is not supported.
                        </p>

                        <div
                            class="miniapp-help-title"
                            style="margin-top:0.75rem"
                        >
                            Using Vue
                        </div>
                        <p>
                            Vue 3 ESM is available via a bare import <code
                                >'vue'</code
                            >. No CDN needed. Mount into an element that exists
                            in your HTML.
                        </p>
                        <pre><code
                                >// HTML
// &lt;div id="app"&gt;&lt;/div&gt;

// JS
import &#123; createApp, ref, onMounted &#125; from 'vue'

const App = &#123;
    setup() &#123;
        const count = ref((await Journals.getItem('count')) || 0)
        const inc = async () =&gt; &#123; count.value++; await Journals.setItem('count', count.value) &#125;
        onMounted(() =&gt; console.log('mounted'))
        return &#123; count, inc &#125;
    &#125;,
    template: `&lt;button @click="inc" aria-label="Increment"&gt;Count: &#123;&#123; count &#125;&#125;&lt;button&gt;`
&#125;

createApp(App).mount('#app')
</code></pre>
                        <p class="miniapp-help-note">
                            Tips: JS runs as a module with top-level <code
                                >await</code
                            > allowed. Keep imports to 'vue' and your own modules
                            only.
                        </p>

                        <div
                            class="miniapp-help-title"
                            style="margin-top:0.75rem"
                        >
                            Modules
                        </div>
                        <p>
                            Add extra JS or CSS files from the Modules tab. Filenames
                            must be flat (no folders) and end with <code
                                >.js</code
                            > or <code>.css</code>
                            (e.g., <code>utils.js</code>, <code>styles-base.css</code>).
                        </p>
                        <pre><code
                                >// In utils.js
export function sum(a, b) &#123; return a + b &#125;

// In main JS
import &#123; sum &#125; from './utils.js'

document.getElementById('result').textContent = sum(2, 3)

/* In styles-base.css */
body &#123; margin: 0; padding: 0; &#125;

/* In main CSS */
@import url('./styles-base.css');
@import url('./styles-buttons.css');
</code></pre>
                        <ul>
                            <li>
                                JS modules: Import using <code>'./filename.js'</code>. The
                                editor maps these under the hood.
                            </li>
                            <li>
                                CSS modules: Use <code>@import url('./filename.css')</code> in your main CSS or other CSS modules.
                                These are injected as &lt;style&gt; tags in the head.
                            </li>
                            <li>
                                Keep modules simple and self-contained. No
                                network imports or folders.
                            </li>
                            <li>
                                Rename/delete modules from the Modules list;
                                update your imports accordingly.
                            </li>
                        </ul>
                    </div>
                </div>
            {/if}
            {#if showTemplates}
                <div
                    style="margin-top: 1rem; margin-bottom: 1rem; overflow: auto;"
                >
                    <MiniAppTemplates
                        {pageId}
                        {templateLink}
                        on:applied={() => {
                            fetchPage(pageId)
                            loadTemplateLink()
                            showTemplates = false
                        }}
                    />
                </div>
            {/if}
            {#if showData}
                <div style="margin-top: 0.5rem;"></div>
                <DataViewer
                    {kv}
                    readOnly={readOnlyMode}
                    on:clearData={clearData}
                />
            {/if}
            <div class="panes">
                <MiniAppEditors
                    {files}
                    {modules}
                    readOnly={readOnlyMode}
                    {activeTab}
                    {htmlKey}
                    {cssKey}
                    {jsKey}
                    {modulesKey}
                    {selectedModuleIndex}
                    on:tabChange={(e) => (activeTab = e.detail)}
                    on:fileInput={(e) =>
                        handleEditorInput(e.detail.kind, {
                            target: { value: e.detail.value },
                        })}
                    on:moduleAdd={(e) => addModule(e.detail && e.detail.name)}
                    on:moduleRename={(e) => renameModule(e.detail.index)}
                    on:moduleDelete={(e) => deleteModule(e.detail.index)}
                    on:moduleSelect={(e) => onModuleSelect(e.detail.index)}
                    on:moduleInput={(e) => {
                        const { index, code } = e.detail
                        if (readOnlyMode) return
                        if (index < 0 || index >= modules.length) return
                        modules = modules.map((m, i) =>
                            i === index ? { ...m, code } : m,
                        )
                        if (autoBuild) buildAndRunDebounced()
                        savePageContent()
                    }}
                />
                <div class="miniapp-frame pos-r" aria-busy={!contentReady}>
                    {#if !contentReady}
                        <div
                            class="loading-overlay"
                            role="status"
                            aria-live="polite"
                        >
                            <div class="spinner" aria-hidden="true"></div>
                            <div>Loading mini app…</div>
                        </div>
                    {/if}
                    <iframe
                        title="Mini App"
                        sandbox="allow-scripts allow-modals allow-downloads allow-forms allow-popups allow-popups-to-escape-sandbox"
                        bind:this={iframe}
                    ></iframe>
                </div>
            </div>
            <AIChatPanel
                open={aiOpen}
                on:close={() => (aiOpen = false)}
                on:apply={handleAIApply}
                initialContext={aiSystemPrompt}
                codeContext={{ ...files, modules }}
            />
        </div>
    {/if}
</div>

<style>
.miniapp-root {
    height: 100%;
    overflow: hidden;
}

.miniapp {
    height: 100%;
    display: grid;
    grid-template-rows: auto 1fr;
}

.miniapp.hasPanel {
    grid-template-rows: auto auto 1fr;
}

.toolbar {
    display: flex;
    gap: 0.5rem;
}

.toolbar .spacer {
    flex: 1;
}
.template-badge {
    display: inline-flex;
    gap: 0.4rem;
    align-items: center;
    padding: 0 0.4rem;
    background: #eef6ff;
    border: 1px solid #c7e1ff;
    border-radius: 4px;
    color: #0b65c2;
    font-size: 0.9rem;
}
.template-badge .name {
    font-weight: 600;
}
.template-badge .rev {
    color: #2563eb;
}
.toolbar .linklike {
    background: none;
    border: none;
    padding: 0;
    color: #0b65c2;
    cursor: pointer;
    text-decoration: underline;
}

.panes {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
    height: 100%;
    overflow: hidden;
}

iframe {
    width: 100%;
    height: 100%;
    border: 0;
    background: white;
    display: block;
}

.miniapp-preview {
    height: 100%;
    overflow: hidden;
}

.miniapp-frame {
    height: 100%;
}

.pos-r {
    position: relative;
}

.miniapp-help {
    margin: 0.25rem 0 0.5rem;
    border: 1px solid #d0d7de;
    border-radius: 6px;
    background: #f6f8fa;
    color: #24292f;
    font-size: 0.9rem;
    overflow: auto;
}
.miniapp-help-title {
    font-weight: 600;
    padding: 0.4rem 0.6rem;
    border-bottom: 1px solid #d0d7de;
}
.miniapp-help-body {
    padding: 0.6rem;
}
.miniapp-help pre {
    margin: 0.4rem 0;
    padding: 0.5rem;
    background: #fff;
    border: 1px solid #e5e7eb;
    border-radius: 4px;
    overflow: auto;
}
.miniapp-help code {
    font-family:
        ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas,
        'Liberation Mono', 'Courier New', monospace;
}

.miniapp-methods {
    width: auto;
    max-width: 100%;
    border-collapse: collapse;
    margin-top: 0.4rem;
    background: #fff;
}
.miniapp-methods th,
.miniapp-methods td {
    border: 1px solid #e5e7eb;
    padding: 0.45rem 0.6rem;
    vertical-align: top;
}
.miniapp-methods thead th {
    background: #f0f3f6;
    font-weight: 600;
    text-align: left;
}
.miniapp-methods code {
    white-space: nowrap;
}

/* Loading overlay */
.loading-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    background: rgba(255, 255, 255, 0.85);
    color: #111827;
    z-index: 10;
    font-weight: 500;
}
.spinner {
    width: 24px;
    height: 24px;
    border: 3px solid #e5e7eb;
    border-top-color: #0b65c2;
    border-radius: 50%;
    animation: spin 1s linear infinite;
}
@keyframes spin {
    to {
        transform: rotate(360deg);
    }
}
</style>
