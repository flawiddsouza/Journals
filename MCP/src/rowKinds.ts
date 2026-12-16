import { diffArrays } from 'diff'

/**
 * rowDiff.js diffRows, reduced to the order of changes, for page history and
 * for what a Table button's script changed.
 */

export type Row = Record<string, string>

// An empty cell and a missing one read the same, and key order means nothing.
function rowKey(row: Row): string {
  return JSON.stringify(
    Object.keys(row)
      .filter((key) => row[key] !== '' && row[key] !== null && row[key] !== undefined)
      .sort()
      .map((key) => [key, row[key]]),
  )
}

export type RowChange = { type: 'same' | 'add' | 'remove' | 'change' }

/** A run of removed rows followed by added ones is read as rows changed in
 *  place, paired in order. */
export function diffRowKinds(before: Row[], after: Row[]): RowChange[] {
  const parts = diffArrays(before.map(rowKey), after.map(rowKey))
  const changes: RowChange[] = []
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!
    if (!part.added && !part.removed) {
      for (let k = 0; k < part.value.length; k++) changes.push({ type: 'same' })
      continue
    }
    const next = parts[i + 1]
    let removedCount = part.removed ? part.value.length : 0
    let addedCount = part.added ? part.value.length : 0
    if (next && (next.added || next.removed) && next.added !== part.added) {
      if (next.removed) removedCount = next.value.length
      else addedCount = next.value.length
      i++
    }
    const paired = Math.min(removedCount, addedCount)
    for (let k = 0; k < paired; k++) changes.push({ type: 'change' })
    for (let k = paired; k < removedCount; k++) changes.push({ type: 'remove' })
    for (let k = paired; k < addedCount; k++) changes.push({ type: 'add' })
  }
  return changes
}

/** How many rows were added, changed and removed, as tableButtons.js counts them. */
export function countRowChanges(before: Row[], after: Row[]): { added: number; changed: number; removed: number } {
  const counts = { added: 0, changed: 0, removed: 0 }
  for (const { type } of diffRowKinds(before, after)) {
    if (type === 'add') counts.added++
    else if (type === 'change') counts.changed++
    else if (type === 'remove') counts.removed++
  }
  return counts
}
