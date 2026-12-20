/**
 * @id pan-guangya
 * @name 光鸭云盘
 * @type pan
 * @version 1.1.1
 * @csp PanGuangya
 * @shareHosts www.guangyapan.com,app.guangyapan.com,guangyapan.com
 * @description 支持光鸭云盘零配置设备码扫码登录与访问令牌登录，浏览、搜索并播放个人视频。
 */
const line = 'pan-guangya'
const drive = '光鸭云盘'
const apiRoot = 'https://api.guangyapan.com/userres/v1/'
const oauthRoot = 'https://account.guangyapan.com/v1/auth/'
const DEFAULT_CLIENT_ID = 'aMe-8VSlkrbQXpUR'
const DEFAULT_SCOPE = 'user'
const DEVICE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:device_code'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36'
const videoRe = /\.(mp4|m4v|mkv|mov|avi|webm|ts|flv|m3u8|rmvb|wmv)$/i
const accessKey = 'driveAccess'
const pendingKey = 'pendingAuthorization'
const pageSize = 50

function logout() {
  host.store.remove(accessKey)
  host.store.remove(pendingKey)
}

function stored(key) {
  const raw = host.store.get(key)
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch (_) {
    return null
  }
}

function extractToken(raw) {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!s) return ''
  if (/^bearer\s+/i.test(s) && !s.includes(';')) return s.replace(/^bearer\s+/i, '').trim()
  if (s.startsWith('{')) {
    try {
      const v = JSON.parse(s)
      const t = v.access_token || v.token || ''
      if (typeof t === 'string' && t.trim()) return t.trim()
    } catch (_) {}
  }
  for (const part of s.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim().toLowerCase()
    if (k === 'access_token' || k === 'token' || k === 'authorization') {
      const val = part.slice(idx + 1).trim().replace(/^["']|["']$/g, '').replace(/^bearer\s+/i, '').trim()
      if (val) return val
    }
  }
  if (!s.includes('=') && !s.includes(';') && !/\s/.test(s)) return s
  return ''
}

function current() {
  const grant = stored(accessKey)
  if (!grant || typeof grant.access !== 'string' || !grant.access) return null
  if (grant.expiresAt && grant.expiresAt * 1000 <= Date.now()) {
    host.store.remove(accessKey)
    return null
  }
  return grant
}

function session() {
  const grant = current()
  return grant ? { token: line, displayName: drive, expiresAt: grant.expiresAt || undefined } : null
}

function authorized() {
  const grant = current()
  if (!grant) throw new Error('unauthorized: 请先扫码或粘贴令牌登录光鸭云盘')
  return grant.access
}

async function postJson(url, body, access) {
  const headers = {
    'User-Agent': UA,
    'Content-Type': 'application/json; charset=utf-8',
    Accept: 'application/json',
  }
  if (access) headers.Authorization = 'Bearer ' + access
  let res
  try {
    res = JSON.parse(await host.http.raw('POST', url, {
      headers,
      body: JSON.stringify(body),
      followRedirects: false,
      timeoutMs: 12000,
    }))
  } catch (_) {
    throw new Error('network: 暂时无法连接光鸭云盘')
  }
  if (!res || res.timeout) throw new Error('network: 光鸭云盘请求超时')
  if (!res.status) throw new Error('network: 光鸭云盘未响应')
  if (access && (res.status === 401 || res.status === 403)) {
    if (res.status === 401 && current()?.access === access) host.store.remove(accessKey)
    throw new Error('unauthorized: 光鸭云盘登录已失效，请重新扫码')
  }
  let payload
  try {
    payload = JSON.parse(res.body)
  } catch (_) {
    throw new Error('parse: 光鸭云盘未返回有效 JSON（HTTP ' + res.status + '）')
  }
  if (!access) {
    return { status: res.status, payload }
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error('network: 光鸭云盘接口返回 HTTP ' + res.status)
  }
  if (payload.code === 401 || payload.code === 403) {
    if (payload.code === 401 && current()?.access === access) host.store.remove(accessKey)
    throw new Error('unauthorized: 光鸭云盘登录已失效，请重新扫码')
  }
  if ((payload.code != null && payload.code !== 0) || payload.success === false) {
    throw new Error('other: 光鸭云盘请求失败（' + (payload.msg || payload.message || 'code=' + payload.code) + '）')
  }
  return { status: res.status, payload: payload.data || {} }
}

function effectiveClientId() {
  return (host.config.getString('clientId', '') || '').trim() || DEFAULT_CLIENT_ID
}

function effectiveScope() {
  return (host.config.getString('scope', '') || '').trim() || DEFAULT_SCOPE
}

async function qrLoginStart() {
  const clientId = effectiveClientId()
  const scope = effectiveScope()
  const { status, payload } = await postJson(oauthRoot + 'device/code', {
    client_id: clientId,
    scope,
  }, null)
  if (status < 200 || status >= 300) {
    throw new Error('network: 光鸭设备码接口返回 HTTP ' + status)
  }
  const code = typeof payload?.device_code === 'string' ? payload.device_code.trim() : ''
  const verifyUrl = String(payload?.verification_uri_complete || payload?.verification_url || payload?.verification_uri || '').trim()
  if (!code || !/^https:\/\//i.test(verifyUrl)) {
    throw new Error('parse: 光鸭未返回有效的扫码授权地址')
  }
  const expiresIn = Number(payload?.expires_in) > 0 ? Number(payload.expires_in) : 300
  const interval = Number(payload?.interval) > 0 ? Math.max(2, Number(payload.interval)) : 3
  const key = host.util.sha256(code + ':' + Date.now()).slice(0, 32)
  host.store.set(pendingKey, JSON.stringify({
    key,
    code,
    clientId,
    interval,
    next: 0,
    expiresAt: Date.now() + expiresIn * 1000,
  }))
  return {
    key,
    url: verifyUrl,
    hint: '请用光鸭云盘 App 或微信扫描二维码并在手机上确认登录',
  }
}

async function qrLoginPoll(key) {
  const pending = stored(pendingKey)
  if (!pending || pending.key !== key) {
    return { status: 'expired', message: '二维码已失效，请重新获取' }
  }
  if (pending.expiresAt && Date.now() >= pending.expiresAt) {
    host.store.remove(pendingKey)
    return { status: 'expired', message: '二维码已过期，请重新获取' }
  }
  if (pending.next && Date.now() < pending.next) {
    return { status: 'pending', message: '等待扫码确认…' }
  }
  pending.next = Date.now() + (pending.interval || 3) * 1000
  host.store.set(pendingKey, JSON.stringify(pending))
  const { status, payload } = await postJson(oauthRoot + 'token', {
    client_id: pending.clientId,
    device_code: pending.code,
    grant_type: DEVICE_GRANT_TYPE,
  }, null)
  const err = String(payload?.error || '').trim()
  if (err === 'authorization_pending') {
    return { status: 'pending', message: '等待扫码确认…' }
  }
  if (err === 'slow_down') {
    pending.interval = (pending.interval || 3) + 5
    pending.next = Date.now() + pending.interval * 1000
    host.store.set(pendingKey, JSON.stringify(pending))
    return { status: 'pending', message: '等待扫码确认…' }
  }
  if (err === 'expired_token') {
    host.store.remove(pendingKey)
    return { status: 'expired', message: '二维码已过期，请重新获取' }
  }
  if (err === 'access_denied') {
    host.store.remove(pendingKey)
    return { status: 'failed', message: '已取消光鸭云盘授权' }
  }
  const accessToken = typeof payload?.access_token === 'string' ? payload.access_token.trim() : ''
  if (status !== 200 || !accessToken) {
    if (status === 400 && !err) return { status: 'pending', message: '等待扫码确认…' }
    host.store.remove(pendingKey)
    return { status: 'failed', message: '光鸭未批准授权（' + (err || 'HTTP ' + status) + '）' }
  }
  const expiresIn = Number(payload?.expires_in)
  const expiresAt = expiresIn > 0 ? Math.floor(Date.now() / 1000) + expiresIn : undefined
  host.store.set(accessKey, JSON.stringify({ access: accessToken, expiresAt }))
  host.store.remove(pendingKey)
  return {
    status: 'confirmed',
    message: '登录成功：' + drive,
    session: session(),
  }
}

async function login(_username, input) {
  const token = extractToken(input)
  if (!token) throw new Error('unauthorized: 请粘贴有效的光鸭访问令牌')
  await readPage('', 1, token)
  host.store.set(accessKey, JSON.stringify({ access: token }))
  host.store.remove(pendingKey)
  return session()
}

async function readPage(parentId, page, access) {
  const { payload: data } = await postJson(apiRoot + 'file/get_file_list', {
    parentId: parentId || '',
    page: Math.max(1, Number(page) || 1),
    pageSize,
    orderBy: 'name',
    sortType: 'asc',
  }, access)
  const list = Array.isArray(data.list) ? data.list : []
  const rows = []
  for (const f of list) {
    if (!f || typeof f.fileId !== 'string' || !f.fileId || typeof f.fileName !== 'string' || !f.fileName) continue
    const isDir = f.resType === 'folder'
    if (isDir || videoRe.test(f.fileName)) {
      rows.push({ key: f.fileId, title: f.fileName, folder: isDir })
    }
  }
  return { rows, more: list.length >= pageSize }
}

async function folderFiles(root, query) {
  const access = authorized()
  const queue = [{ parent: root, path: '' }]
  const visited = new Set([root])
  const files = []
  let reqs = 0
  while (queue.length && reqs < 12) {
    const { parent, path } = queue.shift()
    reqs++
    const { rows } = await readPage(parent, 1, access)
    for (const row of rows) {
      if (visited.has(row.key)) continue
      visited.add(row.key)
      if (row.folder) queue.push({ parent: row.key, path: path + row.title + '/' })
      else if (!query || row.title.toLowerCase().includes(query)) files.push({ key: row.key, title: path + row.title })
    }
  }
  return files
}

function toItem(row) {
  return {
    id: encodeURIComponent(JSON.stringify([row.key, row.title, row.folder])),
    title: row.title,
    kind: row.folder ? 'collection' : 'movie',
  }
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
    login_hint: '推荐直接扫码登录（已内置默认应用参数，无需手动填写）；也可在「其它方式」粘贴光鸭访问令牌。',
  },
  config: [
    {
      key: 'clientId',
      kind: 'text',
      label: '应用 Client ID（可选）',
      default: '',
      placeholder: '留空使用内置默认参数',
      hint: '普通用户留空即可直接扫码',
    },
    {
      key: 'scope',
      kind: 'text',
      label: '授权范围 Scope（可选）',
      default: '',
      placeholder: '留空默认 user',
      hint: '普通用户留空即可',
    },
  ],
  categories: [{ id: 'root', name: '我的光鸭云盘' }],
  session,
  login,
  logout,
  forgetCredentials: logout,
  qrLoginStart,
  qrLoginPoll,
  async home() {
    const grant = current()
    if (!grant) return []
    const { rows } = await readPage('', 1, grant.access)
    return [{
      id: 'root',
      title: '我的光鸭云盘',
      source: { type: 'category', categoryId: 'root' },
      items: rows.map(toItem),
    }]
  },
  async list({ page = 1 } = {}) {
    const access = authorized()
    const p = Math.max(1, Number(page) || 1)
    const { rows, more } = await readPage('', p, access)
    return { items: rows.map(toItem), page: p, pageCount: more ? p + 1 : p }
  },
  async search(keyword, page = 1) {
    authorized()
    const q = (keyword || '').trim().toLowerCase()
    if (!q) return { items: [], page, pageCount: 0, total: 0 }
    const rows = await folderFiles('', q)
    const p = Math.max(1, Number(page) || 1)
    return {
      items: rows.slice((p - 1) * pageSize, p * pageSize).map(r => toItem({ ...r, folder: false })),
      page: p,
      pageCount: Math.max(1, Math.ceil(rows.length / pageSize)),
      total: rows.length,
    }
  },
  async detail(id) {
    authorized()
    let row
    try {
      row = JSON.parse(decodeURIComponent(id))
    } catch (_) {
      throw new Error('not_found: 无效的光鸭云盘条目')
    }
    if (!Array.isArray(row) || row.length < 3) throw new Error('not_found: 无效的光鸭云盘条目')
    const [key, title, folder] = row
    const files = folder ? await folderFiles(key, '') : [{ key, title }]
    if (!files.length) throw new Error('not_found: 该目录下没有可播放的视频')
    return {
      id,
      title,
      kind: folder ? 'collection' : 'movie',
      sources: [{ code: line, title: drive, count: files.length }],
      episodes: files.map((f, i) => ({
        id: encodeURIComponent(JSON.stringify([f.key, f.title, false])),
        title: f.title,
        order: i + 1,
        flag: line,
      })),
    }
  },
  async resolve(id, req = {}) {
    const access = authorized()
    const target = (req && (req.episodeId || req.episode_id)) || id
    let row
    try {
      row = JSON.parse(decodeURIComponent(target))
    } catch (_) {
      throw new Error('not_found: 无效的光鸭云盘条目')
    }
    const fileId = Array.isArray(row) ? row[0] : ''
    if (!fileId) throw new Error('not_found: 缺少光鸭文件 ID')
    const { payload: data } = await postJson(apiRoot + 'get_res_download_url', { fileId }, access)
    const url = typeof data.signedURL === 'string' ? data.signedURL.trim() : ''
    if (!/^https:\/\//i.test(url)) throw new Error('unsupported: 光鸭云盘未返回有效下载地址')
    return [{ url, kind: /\.m3u8(?:\?|$)/i.test(url) ? 'hls' : 'mp4', label: '光鸭云盘 · 原画', headers: { 'User-Agent': UA }, notWebReady: true }]
  },
}
