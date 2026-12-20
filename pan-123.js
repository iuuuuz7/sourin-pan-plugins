/**
 * @id pan-123
 * @name 123 云盘
 * @type pan
 * @version 1.1.1
 * @csp Pan123
 * @shareHosts www.123pan.com,123pan.com,www.123pan.cn,123pan.cn,www.123684.com,123684.com
 * @description 支持 123 云盘账号密码登录与开放平台访问令牌，浏览、搜索并播放个人视频。
 */
const line = 'pan-123'
const drive = '123 云盘'
const openApi = 'https://open-api.123pan.com'
const loginUrl = 'https://login.123pan.com/api/user/sign_in'
const webListUrl = 'https://www.123pan.cn/b/api/file/list/new'
const webDownloadUrl = 'https://www.123pan.com/b/api/file/download_info'
const webHost = 'https://www.123pan.com'
const UA_DART = 'Dart/2.19(dart:io)'
const UA_WEB = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36'
const authKey = 'pan123Auth'
const legacyKey = 'openAccess'
const videoRe = /\.(mp4|m4v|mkv|mov|avi|webm|ts|flv|m3u8|rmvb|wmv)$/i

function redact(text, secret) {
  if (!secret || typeof text !== 'string') return String(text || '')
  return text.split(secret).join('***')
}

function summarize(text) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim()
  return flat.length <= 240 ? flat : flat.slice(0, 240) + '…'
}

function maskAccount(acc) {
  const s = String(acc || '').trim()
  if (s.length <= 4) return drive
  return s.slice(0, 2) + '***' + s.slice(-2)
}

function loadAuth() {
  const raw = host.store.get(authKey)
  if (raw) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && (parsed.mode === 'web' || parsed.mode === 'open') && typeof parsed.token === 'string' && parsed.token) {
        return parsed
      }
    } catch (_) {}
  }
  const legacy = (host.store.get(legacyKey) || '').trim()
  if (legacy) return { mode: 'open', token: legacy, displayName: drive }
  return null
}

function saveAuth(auth) {
  host.store.set(authKey, JSON.stringify(auth))
  host.store.remove(legacyKey)
}

function logout() {
  host.store.remove(authKey)
  host.store.remove(legacyKey)
}

function session() {
  const auth = loadAuth()
  return auth ? { token: line, displayName: auth.displayName || drive } : null
}

function authorized() {
  const auth = loadAuth()
  if (!auth) throw new Error('unauthorized: 请先使用 123 云盘账号密码或开放平台令牌登录')
  return auth
}

async function rawReq(method, url, headers, body, timeoutMs) {
  const opts = { headers: headers || {}, followRedirects: false }
  if (body != null) opts.body = typeof body === 'string' ? body : JSON.stringify(body)
  if (timeoutMs) opts.timeoutMs = timeoutMs
  let res
  try {
    res = JSON.parse(await host.http.raw(method, url, opts))
  } catch (_) {
    throw new Error('network: 暂时无法连接 123 云盘')
  }
  if (!res || res.timeout) throw new Error('network: 123 云盘请求超时')
  if (!res.status) throw new Error('network: 123 云盘未响应')
  return res
}

function tokenFromBody(body) {
  try {
    const v = JSON.parse(body)
    const t = v?.data?.token
    if (typeof t === 'string' && t.trim()) return { v, token: t.trim() }
    return { v, token: '' }
  } catch (_) {
    return { v: null, token: '' }
  }
}

async function loginWithPassword(account, secret) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/plain, */*',
    referer: webHost,
    origin: webHost,
    platform: 'web',
    'user-agent': UA_DART,
    'app-version': '3',
  }
  const variants = [
    {
      name: 'passport',
      body: JSON.stringify({ passport: account, password: secret, remember: true }),
      ok: (v) => v && String(v.message || '').trim() === 'success',
    },
    {
      name: 'mail',
      body: JSON.stringify({ mail: account, password: secret, type: 1 }),
      ok: (v) => v && Number(v.code) === 200,
    },
  ]
  const attempts = []
  for (const variant of variants) {
    const res = await rawReq('POST', loginUrl, headers, variant.body, 10000)
    const { v, token } = tokenFromBody(res.body)
    if (variant.ok(v) && token) {
      saveAuth({ mode: 'web', token, displayName: maskAccount(account) })
      return session()
    }
    const msg = v && (v.message || v.msg) ? String(v.message || v.msg) : summarize(res.body)
    attempts.push(variant.name + ' HTTP ' + res.status + '：' + redact(msg, secret))
  }
  throw new Error('unauthorized: ' + redact('123 云盘账号密码登录失败（' + attempts.join('；') + '）', secret))
}

async function openRequest(path, token) {
  const res = await rawReq('GET', openApi + path, {
    Authorization: 'Bearer ' + token,
    Platform: 'open_platform',
    'Content-Type': 'application/json',
  }, null, 12000)
  let payload
  if (res.status === 200) {
    try {
      payload = JSON.parse(res.body)
    } catch (_) {
      throw new Error('parse: 无法读取 123 开放平台返回内容')
    }
  }
  const code = payload && Number.isInteger(payload.code) ? payload.code : res.status
  if (code === 401 || code === 403) {
    if (code === 401 && loadAuth()?.token === token) logout()
    throw new Error('unauthorized: 123 开放平台令牌无效或已过期')
  }
  if (code === 5066 || code === 404) throw new Error('not_found: 123 云盘文件不存在')
  if (code === 5113) throw new Error('unsupported: 123 云盘可用下载流量不足')
  if (code === 429) throw new Error('network: 请求过于频繁，请稍后重试')
  if (code !== 0) throw new Error('other: 123 开放平台请求失败（code=' + code + '）')
  if (!payload?.data || typeof payload.data !== 'object') throw new Error('parse: 123 开放平台未返回数据')
  return payload.data
}

async function webRequest(url, token) {
  const res = await rawReq('GET', url, {
    Authorization: 'Bearer ' + token,
    referer: webHost,
    origin: webHost,
    platform: 'android',
    'app-version': '3',
    'user-agent': UA_DART,
    Accept: 'application/json, text/plain, */*',
  }, null, 12000)
  let payload
  try {
    payload = JSON.parse(res.body)
  } catch (_) {
    throw new Error('parse: 123 云盘未返回有效 JSON（HTTP ' + res.status + '）')
  }
  const code = payload && payload.code != null ? Number(payload.code) : 0
  if (res.status === 401 || code === 401 || code === 20101) {
    if (loadAuth()?.token === token) logout()
    throw new Error('unauthorized: 123 云盘登录已过期，请重新登录')
  }
  if (res.status < 200 || res.status >= 300 || (code !== 0 && code !== 200)) {
    throw new Error('other: 123 云盘请求失败（code=' + code + '）' + (payload?.message ? '：' + payload.message : ''))
  }
  return payload
}

async function login(username, input) {
  const acc = typeof username === 'string' ? username.trim() : ''
  const secret = typeof input === 'string' ? input : ''
  const trimmed = secret.trim()
  if (!trimmed) throw new Error('unauthorized: 请输入 123 云盘密码或开放平台访问令牌')
  if (!acc || acc.toLowerCase() === 'token' || acc.toLowerCase() === 'open') {
    if (!/^[a-z0-9._~+/-]{1,8192}={0,2}$/i.test(trimmed)) {
      throw new Error('unauthorized: 请填写 123 云盘账号，或使用有效的开放平台访问令牌')
    }
    await openRequest('/api/v2/file/list?parentFileId=0&limit=1', trimmed)
    saveAuth({ mode: 'open', token: trimmed, displayName: drive + '（令牌）' })
    return session()
  }
  return loginWithPassword(acc, secret)
}

function rootParent() {
  const raw = (host.config.getString('rootParent', '0') || '0').trim()
  return /^\d+$/.test(raw) ? raw : '0'
}

async function listWebDir(parent, keyword, page, token) {
  const p = Math.max(1, Number(page) || 1)
  const url = webListUrl +
    '?driveId=0&limit=100&next=0&orderBy=file_name&orderDirection=asc' +
    '&parentFileId=' + encodeURIComponent(parent || '0') +
    '&trashed=false&SearchData=' + encodeURIComponent(keyword || '') +
    '&Page=' + p + '&OnlyLookAbnormalFile=0'
  const payload = await webRequest(url, token)
  const arr = payload?.data?.InfoList || payload?.data?.infoList
  if (!Array.isArray(arr)) throw new Error('parse: 123 云盘目录格式异常')
  const rows = []
  for (const it of arr) {
    const fileId = String(it?.FileId ?? it?.fileId ?? '').trim()
    const name = String(it?.FileName ?? it?.fileName ?? '').trim()
    if (!fileId || !name) continue
    const etag = String(it?.Etag ?? it?.etag ?? it?.ETag ?? '').trim()
    const s3 = String(it?.S3KeyFlag ?? it?.S3keyFlag ?? it?.s3KeyFlag ?? it?.s3keyFlag ?? '').trim()
    const size = Number(it?.Size ?? it?.size ?? 0) || 0
    const rawType = it?.Type ?? it?.type
    const isDir = (rawType === 1 || rawType === '1') || (!etag && !s3 && size === 0 && !videoRe.test(name))
    if (!isDir && !videoRe.test(name)) continue
    rows.push({ fileId, name, isDir, etag, s3, size })
  }
  return { rows, more: arr.length >= 100 }
}

async function listOpenDir(parent, keyword, page, token) {
  const p = Math.max(1, Number(page) || 1)
  let cursor = null
  for (let i = 1; i <= Math.min(p, 16); i++) {
    let path = '/api/v2/file/list?parentFileId=' + encodeURIComponent(parent || '0') + '&limit=100'
    if (keyword) path += '&searchData=' + encodeURIComponent(keyword)
    if (cursor != null) path += '&lastFileId=' + cursor
    const data = await openRequest(path, token)
    const list = Array.isArray(data.fileList) ? data.fileList : []
    const next = data.lastFileId === -1 ? null : data.lastFileId
    if (i === p) {
      const rows = []
      for (const f of list) {
        if (!f || !f.fileId || !f.filename || f.trashed !== 0 || f.status > 100) continue
        const isDir = f.type === 1
        if (!isDir && !(f.type === 0 && (f.category === 2 || videoRe.test(f.filename)))) continue
        rows.push({ fileId: String(f.fileId), name: String(f.filename), isDir, etag: '', s3: '', size: Number(f.size || 0) || 0 })
      }
      return { rows, more: next != null }
    }
    if (next == null) return { rows: [], more: false }
    cursor = next
  }
  return { rows: [], more: false }
}

function toItem(row, mode) {
  return {
    id: encodeURIComponent(JSON.stringify([mode, row.isDir ? 'dir' : 'file', row.fileId, row.name, row.etag || '', row.s3 || '', row.size || 0])),
    title: row.name,
    kind: row.isDir ? 'collection' : 'movie',
  }
}

async function collectFolderVideos(parentId, auth) {
  const queue = [{ id: parentId, prefix: '' }]
  const seen = new Set([parentId])
  const files = []
  let reqs = 0
  while (queue.length && reqs < 10) {
    const cur = queue.shift()
    reqs++
    const { rows } = auth.mode === 'web'
      ? await listWebDir(cur.id, '', 1, auth.token)
      : await listOpenDir(cur.id, '', 1, auth.token)
    for (const r of rows) {
      if (seen.has(r.fileId)) continue
      seen.add(r.fileId)
      if (r.isDir) queue.push({ id: r.fileId, prefix: cur.prefix + r.name + '/' })
      else files.push({ id: toItem(r, auth.mode).id, title: cur.prefix + r.name })
    }
  }
  return files
}

async function resolveItem(parsed, auth) {
  const [, kind, fileId, name, etag, s3, size] = parsed
  if (kind !== 'file' || !fileId) throw new Error('not_found: 无效的 123 云盘文件条目')
  if (auth.mode === 'web') {
    const url = webDownloadUrl +
      '?fileId=' + encodeURIComponent(fileId) +
      '&fileName=' + encodeURIComponent(name) +
      '&etag=' + encodeURIComponent(etag || '') +
      '&s3keyFlag=' + encodeURIComponent(s3 || '') +
      '&size=' + (Number(size) || 0) +
      '&driveId=0'
    const payload = await webRequest(url, auth.token)
    const d = payload.data || payload
    const dl = d.DownloadUrl || d.downloadUrl || d.download_url || ''
    if (typeof dl !== 'string' || !/^https?:\/\//i.test(dl)) {
      throw new Error('unsupported: 123 云盘未返回可播放下载地址')
    }
    return [{
      url: dl,
      kind: /\.m3u8(?:\?|$)/i.test(dl) ? 'hls' : 'mp4',
      label: '123 云盘 · 原画',
      headers: { Referer: webHost + '/', Origin: webHost, 'User-Agent': UA_WEB },
      notWebReady: true,
    }]
  }
  const data = await openRequest('/api/v1/file/download_info?fileId=' + encodeURIComponent(fileId), auth.token)
  const dl = data.downloadUrl || data.DownloadUrl || ''
  if (typeof dl !== 'string' || !/^https?:\/\//i.test(dl)) {
    throw new Error('unsupported: 123 开放平台未返回下载地址')
  }
  return [{ url: dl, kind: /\.m3u8(?:\?|$)/i.test(dl) ? 'hls' : 'mp4', label: '123 云盘 · 开放平台原画', notWebReady: true }]
}

globalThis.plugin = {
  id: line,
  capabilities: {
    vod: true,
    search: true,
    login_required: true,
    login_supported: true,
    login_qr_supported: false,
    login_needs_username: true,
    login_hint: '请输入 123 云盘手机号/邮箱与密码登录；若使用开放平台令牌，账号填 token 并在密码框粘贴令牌。',
  },
  config: [
    {
      key: 'rootParent',
      kind: 'text',
      label: '起始目录 ID',
      default: '0',
      placeholder: '0',
      hint: '默认 0 表示根目录',
    },
  ],
  categories: [{ id: 'root', name: '我的 123 云盘' }],
  session,
  login,
  logout,
  forgetCredentials: logout,
  async home() {
    const auth = loadAuth()
    if (!auth) return []
    const { rows } = auth.mode === 'web'
      ? await listWebDir(rootParent(), '', 1, auth.token)
      : await listOpenDir(rootParent(), '', 1, auth.token)
    return [{
      id: 'root',
      title: '我的 123 云盘',
      source: { type: 'category', categoryId: 'root' },
      items: rows.map(r => toItem(r, auth.mode)),
    }]
  },
  async list({ page = 1 } = {}) {
    const auth = authorized()
    const p = Math.max(1, Number(page) || 1)
    const { rows, more } = auth.mode === 'web'
      ? await listWebDir(rootParent(), '', p, auth.token)
      : await listOpenDir(rootParent(), '', p, auth.token)
    return { items: rows.map(r => toItem(r, auth.mode)), page: p, pageCount: more ? p + 1 : p }
  },
  async search(keyword, page = 1) {
    const auth = authorized()
    const q = (keyword || '').trim()
    if (!q) return { items: [], page, pageCount: 0, total: 0 }
    const p = Math.max(1, Number(page) || 1)
    const { rows, more } = auth.mode === 'web'
      ? await listWebDir(rootParent(), q, p, auth.token)
      : await listOpenDir(rootParent(), q, p, auth.token)
    return { items: rows.map(r => toItem(r, auth.mode)), page: p, pageCount: more ? p + 1 : p }
  },
  async detail(id) {
    const auth = authorized()
    let parsed
    try {
      parsed = JSON.parse(decodeURIComponent(id))
    } catch (_) {
      throw new Error('not_found: 无效的 123 云盘条目')
    }
    if (!Array.isArray(parsed) || parsed.length < 4) throw new Error('not_found: 无效的 123 云盘条目')
    const [, kind, fileId, title] = parsed
    if (kind === 'dir') {
      const files = await collectFolderVideos(fileId, auth)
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
      episodes: [{ id, title, order: 1, flag: line }],
    }
  },
  async resolve(id, req = {}) {
    const auth = authorized()
    const target = (req && (req.episodeId || req.episode_id)) || id
    let parsed
    try {
      parsed = JSON.parse(decodeURIComponent(target))
    } catch (_) {
      throw new Error('not_found: 无效的 123 云盘条目')
    }
    if (!Array.isArray(parsed) || parsed.length < 4) throw new Error('not_found: 无效的 123 云盘条目')
    return resolveItem(parsed, auth)
  },
}
