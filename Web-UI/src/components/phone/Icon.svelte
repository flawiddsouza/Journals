<script context="module">
const PATHS = {
    search: 'M11 5a6 6 0 100 12 6 6 0 000-12zM15.5 15.5L20 20',
    text: 'M5 6h14M5 11h14M5 16h9',
    table: 'M4 5h16v14H4zM4 10h16M10 5v14',
    board: 'M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v12h-4z',
    app: 'M8 8l-4 4 4 4M16 8l4 4-4 4',
    draw: 'M4 20l1-5L16 4l4 4L9 19zM14 6l4 4',
    group: 'M3 8h7l2-3h9v14H3zM3 8h18',
    star: 'M12 4l2.4 5 5.6.7-4.1 3.8 1.1 5.5-5-2.8-5 2.8 1.1-5.5L4 9.7 9.6 9z',
    calc: 'M6 4h12v16H6zM9 8h6M9 12h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01',
    tasks: 'M5 6l1.5 1.5L9 5M5 13l1.5 1.5L9 12M12 7h8M12 14h8',
    back: 'M15 5l-7 7 7 7',
    next: 'M9 5l7 7-7 7',
    down: 'M6 9l6 6 6-6',
    plus: 'M12 5v14M5 12h14',
    close: 'M6 6l12 12M18 6L6 18',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    menu: 'M4 7h16M4 12h16M4 17h16',
    done: 'M5 12l5 5 9-10',
    undo: 'M9 7L4 12l5 5M4 12h10a5 5 0 010 10h-1',
    redo: 'M15 7l5 5-5 5M20 12H10a5 5 0 000 10h1',
    first: 'M18 6l-6 6 6 6M8 6v12',
    last: 'M6 6l6 6-6 6M16 6v12',
    check: 'M4 5h14v14H4zM8 12l3 3 5-6',
    list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
    picture: 'M4 5h16v14H4zM4 16l5-5 4 4 3-2 4 4M15 9h.01',
    link: 'M10 14a4 4 0 006 0l3-3a4 4 0 00-6-6l-1 1M14 10a4 4 0 00-6 0l-3 3a4 4 0 006 6l1-1',
    indent: 'M4 6h16M11 12h9M11 18h9M4 10l4 4-4 4',
    outdent: 'M4 6h16M11 12h9M11 18h9M8 10l-4 4 4 4',
}

const PAGE_TYPE_ICONS = {
    Table: 'table',
    Spreadsheet: 'table',
    SpreadsheetV2: 'table',
    Kanban: 'board',
    MiniApp: 'app',
    PageGroup: 'group',
    Favorites: 'star',
    TaskList: 'tasks',
    VersatileCalculator: 'calc',
    DrawIO: 'draw',
    Excalidraw: 'draw',
}

export const pageTypeIcon = (type) => PAGE_TYPE_ICONS[type] ?? 'text'
</script>

<script>
export let name
export let size = 24
</script>

<svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width={name === 'more' ? 3 : 1.8}
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"><path d={PATHS[name]} /></svg
>
