// The width of each column of a table on a phone. It comes from what the column
// holds, so that as much of the table as possible shows at once.

// A longer text wraps at this width.
const LONGEST = 200
// A text of more lines than this gets the whole screen.
const LINES = 6
const NARROWEST = 34
// A cell's padding and border.
const AROUND = 17

const sum = (numbers) => numbers.reduce((total, number) => total + number, 0)

/** Returns `{ widths, upright }`, a number and a yes or no for each column.
 *  `screen` is the width there is. Every column is
 *  `{ set, wraps, filterable, label }`, where `set` is its width from Configure
 *  Table. The table must be drawn, with a row in it. */
export function columnWidths(table, screen, columns) {
    const { content, words, em, font } = readWidths(table)
    const pen = document.createElement('canvas').getContext('2d')
    pen.font = `700 ${font}`
    const widthOf = (text) => Math.ceil(pen.measureText(text).width)
    // A name may take two lines.
    const nameWidth = ({ label, filterable }) =>
        Math.max(...label.split(/\s+/).map(widthOf), /\s/.test(label) ? widthOf(label) * 0.56 : 0) + (filterable ? em * 1.6 : 0)

    const all = columns.map((column, index) => {
        const { set, wraps } = column
        const holds = content[index]
        const name = nameWidth(column) + AROUND
        const longest = holds > LONGEST * LINES ? screen - 47 : LONGEST
        return {
            set,
            isLong: !set && holds > LONGEST,
            isMark: !set && holds - AROUND <= em * 1.9 && name > NARROWEST,
            width: set ? Math.min(set, screen - 30) : Math.max(NARROWEST, wraps ? Math.min(holds, longest + AROUND) : holds, name),
            least: set || !wraps ? 0 : Math.max(NARROWEST, words[index], name),
        }
    })
    let widths = all.map(({ width }) => width)
    const upright = all.map(() => false)

    // Three columns of single marks or more: their names stand upright.
    if (sum(widths) > screen && all.filter(({ isMark }) => isMark).length > 2) {
        all.forEach(({ isMark }, index) => {
            if (!isMark) return
            upright[index] = true
            widths[index] = Math.max(NARROWEST, content[index])
        })
    }

    // A table a little too wide fits when its longer texts wrap sooner.
    const least = all.map((column, index) => (upright[index] || !column.least ? widths[index] : Math.min(widths[index], column.least)))
    if (sum(widths) > screen && sum(widths) < screen * 1.2 && sum(least) <= screen) {
        const share = (sum(widths) - screen) / (sum(widths) - sum(least))
        widths = widths.map((width, index) => width - (width - least[index]) * share)
    }

    if (sum(widths) > screen + 1) widths = showNextColumn(widths, screen, all, upright)
    else if (all.some(({ isLong }) => isLong)) {
        const more = (screen - sum(widths)) / all.filter(({ isLong }) => isLong).length
        widths = widths.map((width, index) => (all[index].isLong ? width + more : width))
    } else widths = widths.map((width) => (width * screen) / sum(widths))

    // Whole numbers whose sum is the rounded sum, so a table that fits stays that wide.
    const edgeAfter = (index) => Math.round(sum(widths.slice(0, index + 1)))
    return { widths: widths.map((_, index) => edgeAfter(index) - (index ? edgeAfter(index - 1) : 0)), upright }
}

// What each column holds, on one line and with every word on its own.
function readWidths(table) {
    const { fontSize, fontFamily } = getComputedStyle(table)
    const row = table.tBodies[0].rows[0]
    const read = (kind) => {
        table.classList.add(kind)
        const widths = [...row.cells].map((cell) => Math.ceil(cell.getBoundingClientRect().width))
        table.classList.remove(kind)
        return widths
    }
    table.classList.add('measuring')
    const content = read('on-one-line')
    const words = read('word-by-word')
    table.classList.remove('measuring')
    return { content, words, em: parseFloat(fontSize), font: `${fontSize} ${fontFamily}` }
}

// Widens the columns a little until the next one shows in part wherever the
// table comes to rest. Without it a table can look as if it ended there.
function showNextColumn(widths, screen, all, upright) {
    const hasMarks = upright.includes(true)
    let best = widths
    let lowest = Infinity
    for (let grow = 1; grow < 1.36; grow += 0.01) {
        for (let growMarks = hasMarks ? 1 : grow; growMarks < 1.36; growMarks += hasMarks ? 0.02 : 1) {
            const tried = widths.map((width, index) =>
                all[index].set ? width : Math.min(width * (upright[index] ? growMarks : grow), Math.max(width, screen - 30)),
            )
            let score = (grow - 1) * 40 + (hasMarks ? (growMarks - 1) * 40 : 0)
            for (let first = 0; first < tried.length && sum(tried.slice(first)) > screen + 1; first++) {
                let next = first
                let taken = 0
                while (taken + tried[next] <= screen) taken += tried[next++]
                const inSight = screen - taken
                const hidden = tried[next] - inSight
                const isSmall = tried[next] < 60
                score += Math.max(0, (isSmall ? 13 : 30) - inSight)
                score += Math.max(0, (isSmall ? 9 : Math.max(16, tried[next] * 0.34)) - hidden)
            }
            if (score < lowest) {
                lowest = score
                best = tried
            }
        }
    }
    return best
}

/** The width `node`, a cell being written in, would like, up to where its text
 *  wraps when it does. */
export function wantedWidth(node, screen, wraps) {
    const range = document.createRange()
    range.selectNodeContents(node)
    const { whiteSpace } = node.style
    node.style.whiteSpace = 'nowrap'
    const { width } = range.getBoundingClientRect()
    node.style.whiteSpace = whiteSpace
    return Math.ceil(Math.min(wraps ? Math.min(LONGEST + AROUND, screen - 30) : Infinity, width + AROUND + 3))
}
