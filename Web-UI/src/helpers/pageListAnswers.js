// A list of pages that is asked for while a page is being renamed, added, moved
// or changed otherwise can still have it as it was before. Shown, it would undo
// the change on screen, and the next save of a title would send the old one.

// PUT /pages/<id> saves what a page says, which changes no list.
const CHANGES_A_LIST = /^(DELETE \/pages\/|(POST|PUT) \/(pages$|pages\/(?!search$|\d+$)|move-page\/|duplicate-page\/))/

let changes = 0
const underWay = new Set()

/** Called by fetchPlus with every request it makes. */
export function noteListChange(method, url, request) {
    if (!CHANGES_A_LIST.test(`${method.toUpperCase()} ${url}`)) return
    changes++
    underWay.add(request)
    const done = () => underWay.delete(request)
    request.then(done, done)
}

/** What `ask` resolves to, asked again until no such change crossed it. With
 *  `showMeanwhile`, for a list not on screen yet, it asks at once and gives a
 *  first answer that was crossed to that. */
export async function askUncrossed(ask, showMeanwhile = null) {
    for (let show = showMeanwhile; ; show = null) {
        while (!show && underWay.size) await Promise.allSettled([...underWay])
        const isCrossed = underWay.size > 0
        const before = changes
        const answer = await ask()
        if (!isCrossed && changes === before) return answer
        show?.(answer)
    }
}
