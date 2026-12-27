// Sets the row's own scroll position, as scrollIntoView would also scroll the
// page. `peek` leaves that much of the next tab in sight, so a row that goes on
// looks like one.
export function scrollTabIntoView(row, peek = 0) {
    const tab = row?.querySelector('a.active')
    if (!tab) return
    const left = tab.offsetLeft - peek
    const right = tab.offsetLeft + tab.offsetWidth + peek
    if (left < row.scrollLeft) {
        row.scrollLeft = left
    } else if (right > row.scrollLeft + row.clientWidth) {
        row.scrollLeft = right - row.clientWidth
    }
}
