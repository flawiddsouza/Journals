// Svelte action: a long press, or a right click, as the lists of the app take
// it. iPhones send no contextmenu event, so the press is timed here. With no
// callback it does nothing and leaves the browser's own menu alone.

const HOLD_MS = 480
const MOVED_PX = 9

// The finger lifting after a long press is not a tap, on the row or on the menu
// that is under it by then. What starts the next press ends the wait for it.
function swallowClick() {
    const swallow = (event) => {
        event.stopImmediatePropagation()
        event.preventDefault()
        done()
    }
    const done = () => {
        document.removeEventListener('click', swallow, true)
        document.removeEventListener('pointerdown', done, true)
        document.removeEventListener('keydown', done, true)
    }
    document.addEventListener('click', swallow, true)
    document.addEventListener('pointerdown', done, true)
    document.addEventListener('keydown', done, true)
}

export function hold(node, callback) {
    let timer
    let startX
    let startY
    let fired = false

    function fire() {
        if (fired) return
        fired = true
        clearTimeout(timer)
        swallowClick()
        callback()
    }

    const handlers = {
        pointerdown(event) {
            fired = false
            if (!callback || event.pointerType === 'mouse') return
            startX = event.clientX
            startY = event.clientY
            clearTimeout(timer)
            timer = setTimeout(fire, HOLD_MS)
        },
        pointermove(event) {
            if (Math.hypot(event.clientX - startX, event.clientY - startY) > MOVED_PX) clearTimeout(timer)
        },
        pointerup: () => clearTimeout(timer),
        pointercancel: () => clearTimeout(timer),
        contextmenu(event) {
            if (!callback) return
            event.preventDefault()
            fire()
        },
    }
    for (const type in handlers) node.addEventListener(type, handlers[type])

    return {
        update(newCallback) {
            callback = newCallback
        },
        destroy: () => clearTimeout(timer),
    }
}
