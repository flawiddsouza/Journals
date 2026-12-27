// A small notebook the specs own, served in place of the API to the real app.

const reply = (route, body, status = 200) =>
  route.fulfill({
    status,
    json: body,
    headers: {
      'Access-Control-Allow-Origin': new URL(route.request().frame().url()).origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'content-type, token, accept',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE',
    },
  })

const doc = (lines) =>
  JSON.stringify({ type: 'doc', content: lines.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) })

/** Signs in and answers every request of the app. Returns the state behind the
 *  answers: the pages, the requests made, and `fail(pattern)` / `delay(pattern,
 *  ms)` for the paths that are to go wrong or take long. With `late(pattern, ms)`
 *  it is the answer that takes long, so it says how things were when asked. */
export async function serveNotebook(page, { open = null, theme = 'golden' } = {}) {
  const sections = [
    { id: 11, name: 'House', notebook_id: 1 },
    { id: 12, name: 'Recipes', notebook_id: 1 },
    { id: 21, name: 'Garden', notebook_id: 2 },
  ]
  const pages = []
  const add = (id, section_id, name, more = {}) => {
    const made = {
      id, section_id, name, notebook_id: sections.find((section) => section.id === section_id).notebook_id,
      type: 'FlatPage', parent_id: null, view_only: false, password_exists: false, locked: false,
      hide_title: false, created_at: '2026-01-05 10:00:00', content: `<div>About ${name}</div>`, ...more,
    }
    pages.push(made)
    return made
  }
  add(101, 11, 'Shopping list')
  add(102, 11, 'Long notes', { type: 'FlatPageV2', content: doc(Array.from({ length: 90 }, (_, i) => `Line ${i + 1}`)) })
  add(103, 11, 'Bills')
  add(121, 12, 'Apple cake')
  add(122, 12, 'Bean stew')
  add(211, 21, 'Seasons', { type: 'PageGroup', content: '' })
  add(212, 21, 'Spring', { parent_id: 211 })
  add(213, 21, 'Autumn', { parent_id: 211 })
  add(214, 21, 'Plan for the garden beds')
  for (let i = 1; i <= 30; i++) add(300 + i, 21, `Bed ${i}`)

  const failing = new Set()
  const delays = new Map()
  const lates = new Map()
  const state = {
    pages,
    recycled: { notebooks: [], sections: [], pages: [], integrations: [] },
    requests: [],
    fail: (pattern) => failing.add(pattern),
    work: () => failing.clear(),
    delay: (pattern, ms) => delays.set(pattern, ms),
    late: (pattern, ms) => lates.set(pattern, ms),
  }
  const sectionOf = (made) => sections.find((section) => section.id === made.section_id)
  const listed = ({ content, ...made }) => made
  const origin = 'http://phone-test.invalid'

  await page.route('**/config.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: `export const baseURL = '${origin}'` }),
  )
  await page.route(`${origin}/**`, async (route) => {
    const request = route.request()
    const method = request.method()
    const path = new URL(request.url()).pathname
    if (method === 'OPTIONS') return reply(route, {})
    const json = async (route, body) => {
      const now = structuredClone(body)
      for (const [pattern, ms] of lates) if (pattern.test(`${method} ${path}`)) await new Promise((done) => setTimeout(done, ms))
      return reply(route, now)
    }
    const body = request.postDataJSON?.() ?? null
    state.requests.push({ method, path, body })
    for (const [pattern, ms] of delays) if (pattern.test(`${method} ${path}`)) await new Promise((done) => setTimeout(done, ms))
    for (const pattern of failing) if (pattern.test(`${method} ${path}`)) return route.abort('internetdisconnected')

    const id = Number(path.match(/(\d+)$/)?.[1])
    const found = pages.find((made) => made.id === id)
    if (path === '/profiles') return json(route, [{ id: null, name: 'Default' }, { id: 5, name: 'Work' }])
    if (path === '/pages/sort-order/update') {
      const inOrder = [...body].sort((a, b) => a.sortOrder - b.sortOrder).map(({ pageId }) => pages.find((made) => made.id === Number(pageId)))
      const rest = pages.filter((made) => !inOrder.includes(made))
      pages.splice(0, pages.length, ...inOrder, ...rest)
      return json(route, { success: true })
    }
    if (path === '/favorites-pages') return json(route, [{ id: 400, name: 'Daily' }])
    if (path === '/recycle-bin') return json(route, state.recycled)
    if (path === '/notebooks') {
      return json(route, [{ id: 1, name: 'Home' }, { id: 2, name: 'Allotment' }].map((notebook) => ({
        ...notebook, expanded: true, sections: sections.filter((section) => section.notebook_id === notebook.id),
      })))
    }
    if (path === '/pages/search') {
      const words = body.query.toLowerCase().split(/\s+/).filter(Boolean)
      const hits = pages.filter((made) => {
        const text = body.searchContent ? `${made.name} ${made.content ?? ''}` : made.name
        return words.every((word) => text.toLowerCase().includes(word))
      })
      const groupOf = (made) => pages.find((group) => group.id === made.parent_id)?.name ?? null
      return json(route, hits.slice(0, body.limit).map((made) => ({
        ...listed(made),
        name: groupOf(made) ? `${groupOf(made)} > ${made.name}` : made.name,
        section_name: sectionOf(made).name,
        notebook_name: made.notebook_id === 1 ? 'Home' : 'Allotment',
        parent_name: groupOf(made),
        ...(body.searchContent && { snippet: (made.content ?? '').replace(/<[^>]*>/g, '').replace(words[0], (word) => `<mark>${word}</mark>`) }),
      })))
    }
    if (path.startsWith('/page-group/')) return json(route, pages.filter((made) => made.parent_id === id).map(listed))
    if (path.startsWith('/pages/content/')) return json(route, { content: found ? found.content : '', revision: found?.revision ?? 'one' })
    if (path.startsWith('/pages/revision/')) return json(route, { revision: found?.revision ?? 'one' })
    if (path.startsWith('/pages/info/')) return json(route, listed(found))
    if (path.startsWith('/page-uploads/')) return json(route, [])
    if (path.startsWith('/page-history/')) return json(route, [{ id: 7, page_id: id, pinned: 0, created_at: '2026-01-06 09:30:00' }])
    if (path === '/pages' && method === 'POST') {
      const made = add(900 + pages.length, body.sectionId, body.pageName, { type: body.pageType, parent_id: body.pageParentId, content: null })
      return json(route, { insertedRowId: made.id, createdAt: made.created_at })
    }
    if (path.startsWith('/duplicate-page/')) {
      add(900 + pages.length, found.section_id, `${found.name} (copy)`, { parent_id: found.parent_id })
      return json(route, { success: true })
    }
    if (path.startsWith('/pages/name/')) found.name = body.pageName
    else if (method === 'PUT' && /^\/pages\/\d+$/.test(path)) found.content = body.pageContent
    else if (method === 'DELETE' && path.startsWith('/pages/')) pages.splice(pages.indexOf(found), 1)
    else if (method === 'GET' && path.startsWith('/pages/')) {
      return json(route, pages.filter((made) => made.section_id === id && !made.parent_id).map(listed))
    }
    return json(route, { success: true })
  })

  const opened = pages.find((made) => made.id === open)
  await page.addInitScript(
    ({ theme, opened, section }) => {
      if (localStorage.getItem('token')) return
      localStorage.setItem('token', 'test')
      localStorage.setItem('username', 'tester')
      localStorage.setItem('theme', theme)
      if (!opened) return
      localStorage.setItem('activeSection', JSON.stringify(section))
      localStorage.setItem('activePage', JSON.stringify(opened))
    },
    { theme, opened: opened && listed(opened), section: opened && sectionOf(opened) },
  )
  return state
}
