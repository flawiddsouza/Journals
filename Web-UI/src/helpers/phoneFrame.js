// What the phone layout of the app shares between the frame and the pages in it.

import { writable } from 'svelte/store'

/** True while the app is drawn for a phone. The page on its own at /page/<id>
 *  has no such layout, so it is false there at any width. */
export const phoneFrame = writable(false)

/** The menus behind the ⋯ button: one entry per open page, `{ page, tools,
 *  items }`, the page in the section list first and the page inside a page
 *  group or Favorites after it. */
export const pageMenus = writable([])

const parts = new Map()

/** PageNav gives a page's tools and PageContextMenu its actions. `owner` is
 *  any value of their own, `part` is null once they have nothing to offer. */
export function offerPageMenu(owner, part) {
    if (part) parts.set(owner, part)
    else if (!parts.delete(owner)) return
    const byDepth = new Map()
    for (const { depth, page, ...menu } of parts.values()) {
        if (page?.id === undefined || page?.id === null) continue
        byDepth.set(depth, { tools: [], items: [], ...byDepth.get(depth), page, ...menu })
    }
    pageMenus.set([...byDepth.keys()].sort((a, b) => a - b).map((depth) => byDepth.get(depth)))
}

/** The menu of one page, section or notebook: `{ title, items, page }`. Each
 *  item's `run` is given `page`, which only the tabs of a page group or
 *  Favorites need. */
export const itemMenu = writable(null)

/** Svelte context: how many page groups and Favorites a page sits inside. */
export const PAGE_DEPTH = 'pageDepth'

/** `{ text, label, run }`: a line above the bar about the open page, with one
 *  button. Null for none. */
export const pageNote = writable(null)
