export function slugify(string) {
    return string
        .toLowerCase()
        .replace(/[^\w\- ]+/g, '')
        .replace(/ +/g, '-')
}

const LONGEST_NAME = 40

/** A name for a question about the thing it names, on one line. */
export function shortName(string) {
    const letters = [...string.replace(/\s+/g, ' ').trim()]
    return letters.length > LONGEST_NAME ? `${letters.slice(0, LONGEST_NAME).join('').trimEnd()}…` : letters.join('')
}
