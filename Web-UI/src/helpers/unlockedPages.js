// The server answers "locked" for every page with a password. The app alone knows
// that one was unlocked.

export const isUnlocked = (page) => Boolean(page.password_exists) && page.locked === false

/** `loaded` pages, those unlocked among the pages `shown` before still so. */
export function keepUnlocked(loaded, shown) {
    const unlocked = new Set(shown.filter(isUnlocked).map((page) => page.id))
    return loaded.map((page) => (page.locked && unlocked.has(page.id) ? { ...page, locked: false } : page))
}
