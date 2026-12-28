export const SPREADSHEET_V2_SCHEMA_VERSION = 1

export function focusSpreadsheetV2CellEditor({
    cellEditorActivatedContextKey,
    cellEditorUnitId,
    univerContextService,
    univerEditorService,
    univerInstanceService,
}) {
    if (
        !univerContextService?.getContextValue(
            cellEditorActivatedContextKey,
        ) ||
        !univerInstanceService ||
        !cellEditorUnitId
    )
        return false

    univerInstanceService.setCurrentUnitForType(cellEditorUnitId)
    univerInstanceService.focusUnit(cellEditorUnitId)

    const cellEditor = univerEditorService?.getEditor(cellEditorUnitId)
    const cellEditorRanges = cellEditor?.getSelectionRanges()
    if (cellEditorRanges?.length) {
        cellEditor.setSelectionRanges(cellEditorRanges)
    }

    return true
}

export function focusSpreadsheetV2Workbook({
    workbookUnitId,
    univerInstanceService,
}) {
    if (!workbookUnitId || !univerInstanceService) return false

    univerInstanceService.setCurrentUnitForType(workbookUnitId)
    univerInstanceService.focusUnit(workbookUnitId)

    return true
}

function disposeUniverListener(listener) {
    if (typeof listener?.dispose === 'function') listener.dispose()
    else listener?.unsubscribe?.()
}

export function installUniverScrollRepaint(
    renderManager,
    workbookId,
    scheduleFrame = globalThis.requestAnimationFrame,
    cancelFrame = globalThis.cancelAnimationFrame,
) {
    const scene = renderManager?.getRenderUnitById?.(workbookId)?.scene
    const viewport = scene?.getMainViewport?.()
    if (!scene || !viewport) return null

    let disposed = false
    let repaintFrame
    const makeDirtyForScrolling = scene.makeDirtyForScrolling
    const makeDirtyForScrollingResolved = () => scene.makeDirty(true)
    scene.makeDirtyForScrolling = makeDirtyForScrollingResolved

    const queueRepaint = () => {
        if (repaintFrame !== undefined) cancelFrame(repaintFrame)
        repaintFrame = scheduleFrame(() => {
            repaintFrame = undefined
            if (disposed) return
            scene.makeDirty(true)
            void scene.requestRender()
        })
    }
    const scrollbarListener = viewport.onScrollByBar$?.subscribeEvent(
        ({ isBarDragEnd }) => {
            if (!isBarDragEnd) return
            queueRepaint()
        },
    )
    return {
        dispose() {
            disposed = true
            disposeUniverListener(scrollbarListener)
            if (repaintFrame !== undefined) cancelFrame(repaintFrame)
            if (scene.makeDirtyForScrolling === makeDirtyForScrollingResolved)
                scene.makeDirtyForScrolling = makeDirtyForScrolling
        },
    }
}

export function parseSpreadsheetV2Content(pageContent) {
    if (
        pageContent === null ||
        pageContent === undefined ||
        pageContent === ''
    ) {
        return null
    }

    const content = JSON.parse(pageContent)

    if (
        !content ||
        Array.isArray(content) ||
        content.schemaVersion !== SPREADSHEET_V2_SCHEMA_VERSION ||
        !content.workbook ||
        typeof content.workbook !== 'object' ||
        Array.isArray(content.workbook)
    ) {
        throw new Error('This page does not contain a Spreadsheet v2 workbook.')
    }

    return content.workbook
}

export function parseSpreadsheetV2ActiveSheetId(pageContent) {
    if (
        pageContent === null ||
        pageContent === undefined ||
        pageContent === ''
    ) {
        return null
    }

    const content = JSON.parse(pageContent)
    return typeof content.activeSheetId === 'string'
        ? content.activeSheetId
        : null
}

export function parseSpreadsheetV2ViewStateBySheetId(pageContent) {
    if (
        pageContent === null ||
        pageContent === undefined ||
        pageContent === ''
    ) {
        return {}
    }

    const content = JSON.parse(pageContent)
    const viewStateBySheetId = content.viewStateBySheetId

    return viewStateBySheetId &&
        typeof viewStateBySheetId === 'object' &&
        !Array.isArray(viewStateBySheetId)
        ? viewStateBySheetId
        : {}
}

// What Univer writes anew for a cell with formatted text when it is opened and
// left again, the height a row takes by itself (`ah`), and the zoom, which is
// part of the place being looked at.
const UNCHANGED_KEYS = ['paragraphId', 'sectionId', 'pageSize', 'ah', 'zoomRatio']

function withoutUnchanged(value) {
    if (value === null || typeof value !== 'object') return value
    if (Array.isArray(value)) return value.length ? value.map(withoutUnchanged) : null

    // The value and its type repeat the formatted text or follow from the formula.
    const isWorkedOut = value.p || value.f
    const kept = {}
    let isEmpty = true
    for (const key of Object.keys(value).sort()) {
        if (UNCHANGED_KEYS.includes(key)) continue
        if ((key === 'v' || key === 't') && isWorkedOut) continue

        let part = value[key]
        if (key === 'p' && part?.body) part = { ...part, id: null, title: null, locale: null }
        part = withoutUnchanged(part)
        if (part === null || part === undefined) continue
        kept[key] = part
        isEmpty = false
    }
    return isEmpty ? null : kept
}

/** The workbook as text that stays the same until a person changes something in
 *  it, such as a cell. For comparing, not for saving. */
export function stringifySpreadsheetV2Cells(workbook) {
    return JSON.stringify(withoutUnchanged(workbook))
}

export function stringifySpreadsheetV2Content(
    workbook,
    activeSheetId = null,
    viewStateBySheetId = {},
) {
    return JSON.stringify({
        schemaVersion: SPREADSHEET_V2_SCHEMA_VERSION,
        workbook,
        ...(activeSheetId ? { activeSheetId } : {}),
        ...(Object.keys(viewStateBySheetId).length
            ? { viewStateBySheetId }
            : {}),
    })
}
