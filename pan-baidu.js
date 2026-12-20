/**
 * @id pan-baidu
 * @name 百度网盘
 * @type pan
 * @version 1.1.1
 * @csp PanBaidu
 * @description 支持百度网盘 App 扫码登录、Cookie 登录与开放平台 OAuth 令牌，浏览、搜索并播放个人视频。
 */
const line = 'pan-baidu'
const drive = '百度网盘'
const authKey = 'baiduAuth'
const legacyKey = 'oauthAccess'
const pendingKey = 'baiduQrPending'
const xpanApi = 'https://pan.baidu.com/rest/2.0/xpan/'
const pageSize = 100
const videoRe = /\.(mp4|m4v|mkv|mov|avi|webm|ts|flv|m3u8|rmvb|wmv)$/i
const UA_WEB = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36'
const UA_PAN = 'pan.baidu.com'

function parseCookies(setCookies) {
  if (!Array.isArray(setCookies)) return ''
  const map = new Map()
  for (const raw of setCookies) {
    if (typeof raw !== 'string') continue
    const pair = raw.split(';')[0].trim()
    const idx = pair.indexOf('=')
    if (idx <= 0) continue
    const k = pair.slice(0, idx).trim()
    if (k) map.set(k, pair)
  }
  return Array.from(map.values()).join('; ')
}

function mergeCookies(base, extra) {
  const map = new Map()
  for (const src of [base || '', extra || '']) {
    for (const part of src.split(';')) {
      const kv = part.trim()
      const idx = kv.indexOf('=')
      if (idx <= 0) continue
      const k = kv.slice(0, idx).trim()
      if (k) map.set(k, kv)
    }
  }
  return Array.from(map.values()).join('; ')
}

function hasBduss(cookie) {
  return typeof cookie === 'string' && /(?:^|;\s*)BDUSS=[^;]+/.test(cookie)
}

function loadAuth() {
  const raw = host.store.get(authKey)
  if (raw) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && (parsed.mode === 'cookie' || parsed.mode === 'oauth') && typeof parsed.value === 'string' && parsed.value) {
        return parsed
      }
    } catch (_) {}
  }
  const legacy = (host.store.get(legacyKey) || '').trim()
  if (legacy) return { mode: 'oauth', value: legacy, displayName: drive }
  return null
}

function saveAuth(auth) {
  host.store.set(authKey, JSON.stringify(auth))
  host.store.remove(legacyKey)
}

function logout() {
  host.store.remove(authKey)
  host.store.remove(legacyKey)
  host.store.remove(pendingKey)
}

function session() {
  const auth = loadAuth()
  return auth ? { token: line, displayName: auth.displayName || drive } : null
}

function authorized() {
  const auth = loadAuth()
  if (!auth) throw new Error('unauthorized: 请先扫码或粘贴凭据登录百度网盘')
  return auth
}

function validPath(path) {
  return typeof path === 'string' && /^\/[^\\\x00-\x1f]+$/.test(path) &&
    !path.split('/').slice(1).some(part => !part || part === '.' || part === '..')
}

function rootDir() {
  const p = (host.config.getString('rootPath', '/') || '/').trim().replace(/\/+$/, '') || '/'
  if (p !== '/' && !validPath(p)) throw new Error('unsupported: 根目录必须以 / 开头')
  return p
}

async function rawGet(url, headers, timeoutMs) {
  const opts = { headers: headers || {}, followRedirects: false }
  if (timeoutMs) opts.timeoutMs = timeoutMs
  let res
  try {
    res = JSON.parse(await host.http.raw('GET', url, opts))
  } catch (_) {
    throw new Error('network: 暂时无法连接百度网盘')
  }
  if (!res) throw new Error('network: 百度网盘未响应')
  return res
}

function parseJsonPreserveFsId(text) {
  return JSON.parse(text.replace(/("fs_id"\s*:\s*)(\d{16,20})(?=\s*[,}])/g, '$1"$2"'))
}

function checkErrno(code, auth) {
  if (code == null || code === 0 || code === '0') return
  const n = Number(code)
  if ([-6, 110, 111, 20016, 20017, 31045, 401].includes(n)) {
    const cur = loadAuth()
    if (cur && auth && cur.value === auth.value) logout()
    throw new Error('unauthorized: 百度网盘登录已过期，请重新扫码或授权')
  }
  if ([403, 20011, 20013, 31024, 42213].includes(n)) {
    throw new Error('unauthorized: 无权访问该百度网盘目录')
  }
  if ([-9, 404, 31066].includes(n)) throw new Error('not_found: 未找到百度网盘文件或目录')
  if (n === 31034 || n === 429) throw new Error('network: 请求过于频繁，请稍后重试')
  throw new Error('other: 百度网盘请求失败（errno=' + code + '）')
}

async function qrLoginStart() {
  const url = 'https://passport.baidu.com/v2/api/getqrcode?lp=pc&qrloginfrom=pc'
  const res = await rawGet(url, {
    'User-Agent': UA_WEB,
    Accept: 'application/json, text/plain, */*',
    Referer: 'https://pan.baidu.com/',
  }, 10000)
  if (res.timeout) throw new Error('network: 获取百度二维码超时')
  if (res.status < 200 || res.status >= 300) {
    throw new Error('network: 百度二维码接口返回 HTTP ' + res.status)
  }
  let data
  try {
    data = JSON.parse(res.body)
  } catch (_) {
    throw new Error('parse: 百度二维码接口未返回有效 JSON')
  }
  if (typeof data.errno === 'number' && data.errno !== 0) {
    throw new Error('other: 百度取码失败（errno=' + data.errno + '）')
  }
  const sign = String(data.sign || data?.data?.sign || '').trim()
  let imgUrl = String(data.imgurl || data?.data?.imgurl || '').trim()
  if (!sign || !imgUrl) throw new Error('parse: 百度取码响应缺少 sign 或 imgurl')
  if (!/^https?:\/\//i.test(imgUrl)) imgUrl = 'https://' + imgUrl.replace(/^\/+/, '')
  const imageUrl = imgUrl + '&logPage=traceId%3Apc_loginv5_1742970205%2ClogPage%3Aloginv5'
  const seedCookies = parseCookies(res.setCookie)
  host.store.set(pendingKey, JSON.stringify({ sign, cookies: seedCookies, createdAt: Date.now() }))
  return {
    key: sign,
    url: imgUrl,
    imageUrl,
    hint: '请用百度网盘 App 扫描二维码并在手机上确认',
  }
}

async function qrLoginPoll(key) {
  const sign = typeof key === 'string' ? key.trim() : ''
  if (!sign) return { status: 'expired', message: '二维码已失效，请重新获取' }
  let pending = null
  try {
    pending = JSON.parse(host.store.get(pendingKey) || 'null')
  } catch (_) {}
  if (!pending || pending.sign !== sign) {
    return { status: 'expired', message: '二维码已失效，请重新获取' }
  }
  const unicastUrl = 'https://passport.baidu.com/channel/unicast?channel_id=' + encodeURIComponent(sign)
  const headers = {
    'User-Agent': UA_WEB,
    Accept: 'application/json, text/plain, */*',
    Referer: 'https://pan.baidu.com/',
  }
  if (pending.cookies) headers.Cookie = pending.cookies
  const res = await rawGet(unicastUrl, headers, 3000)
  if (res.timeout) {
    return { status: 'pending', message: '等待扫码…' }
  }
  if (!res.status || res.status < 200 || res.status >= 300) {
    return { status: 'pending', message: '等待扫码…' }
  }
  const pollCookies = mergeCookies(pending.cookies || '', parseCookies(res.setCookie))
  let payload
  try {
    payload = JSON.parse(res.body)
  } catch (_) {
    return { status: 'pending', message: '等待扫码…' }
  }
  if (typeof payload.errno === 'number' && payload.errno !== 0) {
    if (payload.errno === 2) {
      host.store.remove(pendingKey)
      return { status: 'expired', message: '二维码已过期，请重新获取' }
    }
    return { status: 'pending', message: '等待扫码…' }
  }
  let cv = null
  if (typeof payload.channel_v === 'string' && payload.channel_v.trim()) {
    try { cv = JSON.parse(payload.channel_v.trim()) } catch (_) {}
  } else if (payload.channel_v && typeof payload.channel_v === 'object') {
    cv = payload.channel_v
  }
  if (!cv) return { status: 'pending', message: '等待扫码…' }
  if (cv.status === 1) return { status: 'scanned', message: '已扫码，请在手机上确认登录' }
  if (cv.status !== 0 || typeof cv.v !== 'string' || !cv.v.trim()) {
    return { status: 'pending', message: '等待扫码…' }
  }
  const exchangeUrl = 'https://passport.baidu.com/v3/login/main/qrbdusslogin?v=' + Date.now() + '&bduss=' + encodeURIComponent(cv.v.trim())
  const exRes = await rawGet(exchangeUrl, {
    'User-Agent': UA_WEB,
    Accept: 'application/json, text/plain, */*',
    Referer: 'https://pan.baidu.com/',
    Cookie: pollCookies,
  }, 10000)
  if (exRes.timeout) throw new Error('network: 换取百度登录态超时')
  const stepCookie = parseCookies(exRes.setCookie)
  if (!hasBduss(stepCookie)) {
    return { status: 'pending', message: '已确认扫码，正在获取登录态…' }
  }
  let merged = mergeCookies(pollCookies, stepCookie)
  try {
    const mainRes = await rawGet('https://pan.baidu.com/disk/main?from=homeFlow', {
      'User-Agent': UA_WEB,
      Referer: 'https://pan.baidu.com/',
      Cookie: merged,
    }, 10000)
    const extra = parseCookies(mainRes.setCookie)
    if (extra) merged = mergeCookies(merged, extra)
  } catch (_) {}
  if (!hasBduss(merged)) throw new Error('unauthorized: 未获取到有效 BDUSS 登录态')
  saveAuth({ mode: 'cookie', value: merged, displayName: drive })
  host.store.remove(pendingKey)
  return {
    status: 'confirmed',
    message: '登录成功：' + drive,
    session: { token: line, displayName: drive },
  }
}

async function listDir(dir, start, limit, auth) {
  let url
  let headers
  if (auth.mode === 'cookie') {
    url = 'https://pan.baidu.com/api/list?dir=' + encodeURIComponent(dir) +
      '&order=name&desc=0&start=' + start + '&limit=' + limit + '&web=1&channel=chunlei&clienttype=0'
    headers = { 'User-Agent': UA_WEB, Referer: 'https://pan.baidu.com/disk/main', Cookie: auth.value }
  } else {
    url = xpanApi + 'file?method=list&dir=' + encodeURIComponent(dir) +
      '&order=name&start=' + start + '&limit=' + limit + '&access_token=' + encodeURIComponent(auth.value)
    headers = { 'User-Agent': UA_PAN }
  }
  const res = await rawGet(url, headers, 12000)
  if (res.timeout) throw new Error('network: 百度网盘目录请求超时')
  if (res.status >= 400) checkErrno(res.status, auth)
  let data
  try {
    data = parseJsonPreserveFsId(res.body)
  } catch (_) {
    throw new Error('parse: 无法读取百度网盘目录响应')
  }
  checkErrno(data?.errno ?? data?.error_code, auth)
  const list = data.list ?? data.data?.list
  if (!Array.isArray(list)) throw new Error('parse: 百度网盘未返回文件列表')
  return list
}

async function searchFiles(keyword, page, auth) {
  const dir = rootDir()
  let url
  let headers
  if (auth.mode === 'cookie') {
    url = 'https://pan.baidu.com/api/search?key=' + encodeURIComponent(keyword) +
      '&dir=' + encodeURIComponent(dir) + '&recursion=1&page=' + page + '&num=' + pageSize + '&web=1&channel=chunlei&clienttype=0'
    headers = { 'User-Agent': UA_WEB, Referer: 'https://pan.baidu.com/disk/main', Cookie: auth.value }
  } else {
    url = xpanApi + 'file?method=search&key=' + encodeURIComponent(keyword) +
      '&dir=' + encodeURIComponent(dir) + '&recursion=1&page=' + page + '&num=' + pageSize +
      '&access_token=' + encodeURIComponent(auth.value)
    headers = { 'User-Agent': UA_PAN }
  }
  const res = await rawGet(url, headers, 12000)
  if (res.timeout) throw new Error('network: 百度网盘搜索超时')
  if (res.status >= 400) checkErrno(res.status, auth)
  let data
  try {
    data = parseJsonPreserveFsId(res.body)
  } catch (_) {
    throw new Error('parse: 无法读取百度网盘搜索结果')
  }
  checkErrno(data?.errno ?? data?.error_code, auth)
  return Array.isArray(data.list) ? data.list : []
}

async function login(_username, input) {
  const raw = typeof input === 'string' ? input.trim() : ''
  if (!raw) throw new Error('unauthorized: 请粘贴百度网盘 Cookie（含 BDUSS）或开放平台访问令牌')
  if (hasBduss(raw)) {
    const auth = { mode: 'cookie', value: raw, displayName: drive }
    await listDir(rootDir(), 0, 1, auth)
    saveAuth(auth)
    return session()
  }
  if (/^[a-z0-9._~+/-]{1,8192}={0,2}$/i.test(raw)) {
    const auth = { mode: 'oauth', value: raw, displayName: drive }
    await listDir(rootDir(), 0, 1, auth)
    saveAuth(auth)
    return session()
  }
  throw new Error('unauthorized: 请输入包含 BDUSS 的 Cookie 或有效的百度开放平台访问令牌')
}

function fileIdOk(id) {
  return typeof id === 'string' && /^[1-9]\d{0,19}$/.test(id)
}

function filterEntries(rows) {
  return rows.filter(row => {
    if (!row || typeof row.path !== 'string') return false
    if (row.isdir === 1) return true
    return row.isdir === 0 && fileIdOk(String(row.fs_id)) && (row.category === 1 || videoRe.test(row.path))
  })
}

function toItem(row) {
  const folder = row.isdir === 1
  const name = row.server_filename || row.filename || row.path.split('/').pop() || '百度文件'
  return {
    id: encodeURIComponent(JSON.stringify([folder ? 'dir' : 'file', folder ? row.path : String(row.fs_id), name, row.path])),
    title: name,
    kind: folder ? 'collection' : 'movie',
  }
}

async function collectFolderVideos(dir, auth) {
  const queue = [dir]
  const seen = new Set([dir])
  const files = []
  let reqs = 0
  while (queue.length && reqs < 10) {
    const cur = queue.shift()
    reqs++
    const rows = filterEntries(await listDir(cur, 0, pageSize, auth))
    for (const r of rows) {
      if (r.isdir === 1) {
        if (!seen.has(r.path)) {
          seen.add(r.path)
          queue.push(r.path)
        }
      } else {
        const name = r.server_filename || r.filename || r.path.split('/').pop()
        files.push({
          id: encodeURIComponent(JSON.stringify(['file', String(r.fs_id), name, r.path])),
          title: name,
        })
      }
    }
  }
  return files
}

async function resolveFile(fsId, filePath, auth) {
  const streams = []
  const metaUrl = auth.mode === 'cookie'
    ? xpanApi + 'multimedia?method=filemetas&fsids=[' + fsId + ']&dlink=1&thumb=0&extra=1&needmedia=1&web=1&channel=chunlei&clienttype=0'
    : xpanApi + 'multimedia?method=filemetas&fsids=[' + fsId + ']&dlink=1&thumb=0&access_token=' + encodeURIComponent(auth.value)
  const metaHeaders = auth.mode === 'cookie'
    ? { 'User-Agent': UA_WEB, Referer: 'https://pan.baidu.com/disk/main', Cookie: auth.value }
    : { 'User-Agent': UA_PAN }
  const res = await rawGet(metaUrl, metaHeaders, 12000)
  if (!res.timeout && res.status === 200) {
    const data = parseJsonPreserveFsId(res.body)
    checkErrno(data?.errno ?? data?.error_code, auth)
    const entry = (Array.isArray(data.list) ? data.list : []).find(e => String(e.fs_id) === fsId)
    if (entry && typeof entry.dlink === 'string' && /^https:\/\//i.test(entry.dlink)) {
      const playUrl = auth.mode === 'oauth'
        ? entry.dlink + (entry.dlink.includes('?') ? '&' : '?') + 'access_token=' + encodeURIComponent(auth.value)
        : entry.dlink
      const playHeaders = auth.mode === 'cookie'
        ? { 'User-Agent': UA_PAN, Cookie: auth.value, Referer: 'https://pan.baidu.com/disk/main' }
        : { 'User-Agent': UA_PAN }
      streams.push({ url: playUrl, kind: 'mp4', label: '百度网盘 · 原画', headers: playHeaders, notWebReady: true })
    }
  }
  if (auth.mode === 'cookie' && filePath) {
    const hlsUrl = 'https://pan.baidu.com/api/streaming?path=' + encodeURIComponent(filePath) +
      '&type=M3U8_AUTO_1080&app_id=250528&clienttype=0&channel=chunlei&web=1'
    streams.push({
      url: hlsUrl,
      kind: 'hls',
      label: '百度网盘 · 在线转码',
      headers: { 'User-Agent': UA_WEB, Cookie: auth.value, Referer: 'https://pan.baidu.com/disk/main' },
      notWebReady: true,
    })
  }
  if (!streams.length) throw new Error('unsupported: 百度网盘未返回可播放地址')
  return streams
}

globalThis.plugin = {
  id: line,
  capabilities: {
    vod: true,
    search: true,
    login_required: true,
    login_supported: true,
    login_qr_supported: true,
    login_needs_username: false,
    login_hint: '推荐使用百度网盘 App 扫码登录；也可在「其它方式」粘贴含 BDUSS 的 Cookie 或开放平台访问令牌。',
  },
  config: [
    {
      key: 'rootPath',
      kind: 'text',
      label: '起始目录',
      default: '/',
      placeholder: '/我的视频',
      hint: '留空或填 / 表示根目录',
    },
  ],
  categories: [{ id: 'root', name: '我的百度网盘' }],
  session,
  login,
  logout,
  forgetCredentials: logout,
  qrLoginStart,
  qrLoginPoll,
  async home() {
    const auth = loadAuth()
    if (!auth) return []
    const rows = filterEntries(await listDir(rootDir(), 0, pageSize, auth))
    return [{
      id: 'root',
      title: '我的百度网盘',
      source: { type: 'category', categoryId: 'root' },
      items: rows.map(toItem),
    }]
  },
  async list({ page = 1 } = {}) {
    const auth = authorized()
    const p = Math.max(1, Number(page) || 1)
    const rows = await listDir(rootDir(), (p - 1) * pageSize, pageSize, auth)
    return {
      items: filterEntries(rows).map(toItem),
      page: p,
      pageCount: rows.length >= pageSize ? p + 1 : p,
    }
  },
  async search(keyword, page = 1) {
    const auth = authorized()
    const q = (keyword || '').trim()
    if (!q) return { items: [], page, pageCount: 0, total: 0 }
    const p = Math.max(1, Number(page) || 1)
    const rows = await searchFiles(q, p, auth)
    return {
      items: filterEntries(rows).map(toItem),
      page: p,
      pageCount: rows.length >= pageSize ? p + 1 : p,
    }
  },
  async detail(id) {
    const auth = authorized()
    let parsed
    try {
      parsed = JSON.parse(decodeURIComponent(id))
    } catch (_) {
      throw new Error('not_found: 无效的百度网盘条目')
    }
    if (!Array.isArray(parsed) || parsed.length < 3) throw new Error('not_found: 无效的百度网盘条目')
    const [kind, target, title, path] = parsed
    if (kind === 'dir') {
      const files = await collectFolderVideos(target, auth)
      if (!files.length) throw new Error('not_found: 该目录下没有可播放的视频')
      return {
        id,
        title,
        kind: 'collection',
        sources: [{ code: line, title: drive, count: files.length }],
        episodes: files.map((f, i) => ({ id: f.id, title: f.title, order: i + 1, flag: line })),
      }
    }
    return {
      id,
      title,
      kind: 'movie',
      sources: [{ code: line, title: drive, count: 1 }],
      episodes: [{ id: encodeURIComponent(JSON.stringify(['file', target, title, path || ''])), title, order: 1, flag: line }],
    }
  },
  async resolve(id, req = {}) {
    const auth = authorized()
    const target = (req && (req.episodeId || req.episode_id)) || id
    let parsed
    try {
      parsed = JSON.parse(decodeURIComponent(target))
    } catch (_) {
      throw new Error('not_found: 无效的百度网盘播放条目')
    }
    if (!Array.isArray(parsed) || parsed[0] !== 'file' || !fileIdOk(String(parsed[1]))) {
      throw new Error('not_found: 无效的百度网盘视频 ID')
    }
    return resolveFile(String(parsed[1]), parsed[3] || '', auth)
  },
}
