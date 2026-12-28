import { token } from '../stores.js'
import { baseURL } from '../../config.js'
import { logoutAccount } from './account.js'
import { noteListChange } from './pageListAnswers.js'
import { holdLeaving, takeKeepalive } from './pageLeaving.js'
import { withPageRevision } from './pageRevisions.js'

// Saves of a page and its name are not to be lost when the tab closes.
const isPageSave = (method, url) => method.toUpperCase() === 'PUT' && /^\/pages\/(name\/)?\d+$/.test(url)

const request = function (method, url, data, headers = {}, release = null) {
    const isMultipart = data instanceof FormData
    const baseHeaders = isMultipart
        ? { Accept: 'application/json', Token: fetchPlus.headers['Token'] }
        : fetchPlus.headers
    // A full address goes where it says: the MCP sidecar is served from the
    // app's own address, not the API's.
    const address = /^https?:\/\//.test(url) ? url : baseURL + url
    const body = isMultipart ? data : JSON.stringify(data)
    const giveBack = release && takeKeepalive(body)
    const answer = fetch(address, {
        method: method.toUpperCase(),
        body,
        credentials: fetchPlus.credentials,
        headers: Object.assign({}, baseHeaders, headers),
        ...(giveBack && { keepalive: true }),
    })
        .then((res) => (res.ok ? res.json() : Promise.reject(res)))
        .catch((res) => {
            if (res.status === 401) {
                return refreshLogin(res).then(() => {
                    // Retry the original request with new token
                    const retryBaseHeaders = isMultipart
                        ? { Accept: 'application/json', Token: fetchPlus.headers['Token'] }
                        : fetchPlus.headers
                    return fetch(address, {
                        method: method.toUpperCase(),
                        body: isMultipart ? data : JSON.stringify(data),
                        credentials: fetchPlus.credentials,
                        headers: Object.assign({}, retryBaseHeaders, headers),
                    }).then((res2) =>
                        res2.ok ? res2.json() : Promise.reject(res2),
                    )
                })
            }
            return Promise.reject(res)
        })
    if (giveBack) {
        // From here on the browser sees it through.
        release()
        answer.then(giveBack, giveBack)
    }
    return answer
}

/**
 * A request answered 401: the token has expired. Logs in again with the saved
 * credentials and resolves to the new token, which fetchPlus.headers now
 * carries. When that fails it logs out and rejects with `failure`, the 401,
 * so a caller never loops.
 */
export function refreshLogin(failure) {
    return fetchPlus
        .post('/login', {
            username: localStorage.getItem('username'),
            password: localStorage.getItem('password'),
            refresh: true,
        })
        .then((response) => {
            if (response.hasOwnProperty('error')) {
                logoutAccount()
                return Promise.reject(failure)
            }
            localStorage.setItem('token', response.token)
            fetchPlus.token = response.token
            fetchPlus.headers['Token'] = response.token
            return response.token
        })
}

// Loading and saving page content goes through the revision check. Everything
// else is sent as it is. `isWorthAsking` is that of `holdLeaving`.
const fetchPlus = function (method, url, data, headers = {}, isWorthAsking = true) {
    const release = isPageSave(method, url) ? holdLeaving(isWorthAsking) : null
    const answer = withPageRevision(
        method,
        url,
        data,
        (dataToSend) => request(method, url, dataToSend, headers, release),
        isWorthAsking,
    )
    if (release) answer.then(release, release)
    noteListChange(method, url, answer)
    return answer
}

fetchPlus.token = null

token.subscribe((value) => {
    fetchPlus.token = value
})

fetchPlus.credentials = 'include'
fetchPlus.headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Token: fetchPlus.token,
}

const httpMethods = ['get', 'post', 'put', 'delete']
httpMethods.forEach((method) => {
    fetchPlus[method] = fetchPlus.bind(null, method)
})

export default fetchPlus
