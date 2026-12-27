// Ranking for the phone's page search. The API finds the pages whose name, or
// text, has every word. This puts them in order and answers at once from what
// is already known while the API is still being asked.

export const searchWords = (query) => query.toLowerCase().split(/\s+/).filter(Boolean)

// The start of a name is its first word, so "[$] " in front of it does not count.
const bareName = (name) => name.toLowerCase().replace(/^(\[[^\]]*\]\s*|[^\p{L}\p{N}]+)+(?=.)/u, '')

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const NO_MATCH = 9

// 0 at the start, 1 at the start of a word, 2 inside a word.
function tier(name, word) {
    const lower = name.toLowerCase()
    if (lower.startsWith(word) || bareName(name).startsWith(word)) return 0
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(word)}`, 'u').test(lower)) return 1
    return lower.includes(word) ? 2 : NO_MATCH
}

const byName = (a, b) => bareName(a.name).localeCompare(bareName(b.name), undefined, { numeric: true })

/** A search result as the list shows it. The API names a page inside a page
 *  group "Group > Page", the list shows the two apart. */
export function toResult(hit) {
    const name = hit.parent_name ? hit.name.slice(hit.parent_name.length + ' > '.length) : hit.name
    return { ...hit, name }
}

/**
 * Orders `results` for `query`: every word in the page's name first, by how
 * well they match it, then with the name of its group, then in its text only,
 * in the order the API gave. Drops what matches in none of these ways.
 */
export function rankResults(query, results) {
    const words = searchWords(query)
    if (!words.length) return []
    return results
        .map((result, order) => {
            const tiers = words.map((word) => tier(result.name, word))
            const worst = Math.max(...tiers)
            const sum = tiers.reduce((total, each) => total + each, 0)
            if (worst < NO_MATCH) return { result, rank: worst, sum }
            const withGroup = `${result.parent_name ?? ''} ${result.name}`
            if (words.every((word) => tier(withGroup, word) < NO_MATCH)) return { result, rank: 3, sum: 0 }
            return { result, rank: result.snippet ? 4 : NO_MATCH, sum: order }
        })
        .filter(({ rank }) => rank < NO_MATCH)
        .sort((a, b) => a.rank - b.rank || a.sum - b.sum || byName(a.result, b.result))
        .map(({ result }) => result)
}

// Most page types are kept as JSON. These hold how a page is built, not what it
// says.
const BUILDING_KEYS = new Set(['type', 'id', 'level', 'href', 'src', 'target', 'class', 'file_path', 'timestamp'])
const JSON_VALUES = /"([^"\\]*)"\s*:\s*"((?:[^"\\]|\\.)*)(?:"|$)/g

const jsonValues = (text) =>
    [...text.matchAll(JSON_VALUES)].filter(([, key]) => !BUILDING_KEYS.has(key)).map(([, , value]) => value)

const plain = (text) =>
    text
        .replace(/\\[nrt]/g, ' ')
        .replace(/\\(["\\/])/g, '$1')
        .replace(/<[^>]*>/g, ' ')
        // A tag the snippet was cut in the middle of.
        .replace(/^[^<>]*>|<[^<>]*$/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ')

/**
 * The API's snippet as `{ before, match, after }`, plain text. The API cuts it
 * from the page as stored, so what is not text comes off, and the rest is
 * shown as text, never as HTML. Null when it only repeats the page's `name`,
 * which the row shows already.
 */
export function snippetParts(snippet, name) {
    const [start, marked] = snippet.split(/<mark>(.*)/s)
    if (marked === undefined || plain(snippet.replace(/<\/?mark>/g, '')).trim() === name) return null
    const [match, ...rest] = marked.split('</mark>')
    const end = rest.join('').replace(/<mark>/g, '')
    const json = /"\s*:/.test(start + end)
    const before = plain(json && start.includes('"') ? jsonValues(start).join(' ') : start)
    const after = plain(json ? [end.match(/^(?:[^"\\]|\\.)*/)[0], ...jsonValues(end)].join(' ') : end)
    return {
        // The match belongs in the first line, which is short on a phone.
        before: before.length > 28 ? '…' + before.slice(-28).replace(/^\S*\s/, '') : before.trimStart(),
        match: plain(match),
        after: after.slice(0, 80),
    }
}
