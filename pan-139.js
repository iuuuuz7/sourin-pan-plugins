/**
 * @id pan-139
 * @name 中国移动云盘
 * @type pan
 * @version 1.1.1
 * @csp Pan139
 * @shareHosts yun.139.com,caiyun.139.com
 * @description 支持浏览器 Authorization / Cookie 登录浏览与播放个人移动云盘，同时免登录支持公开分享播放。
 */
const line = 'pan-139'
const drive = '中国移动云盘'
const personalBase = 'https://yun.139.com'
const outlinkEndpoint = 'https://share-kd-njs.yun.139.com/yun-share/richlifeApp/devapp/IOutLink/'
const ROOT_CATALOG = '00019700101000000001'
const authKey = 'caiyunAuth'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
const videoRe = /\.(mp4|m4v|mkv|mov|avi|webm|ts|flv|m3u8|rmvb|wmv)$/i
const pageSize = 100

function parsePersonalAuth(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return null
  let authorization = ''
  let orchesToken = ''
  let orchesAccount = ''
  let account = ''
  const cookies = []
  if (/^(bearer|basic)\s+/i.test(text) && !text.includes(';')) {
    authorization = text
  } else {
    for (const part of text.split(';')) {
      const p = part.trim()
      if (!p) continue
      const idx = p.indexOf('=')
      if (idx <= 0) continue
      const k = p.slice(0, idx).trim()
      const v = p.slice(idx + 1).trim().replace(/^["']|["']$/g, '').trim()
      if (!v) continue
      const kl = k.toLowerCase()
      if (kl === 'orches-c-token') {
        orchesToken = v
        cookies.push(k + '=' + v)
      } else if (kl === 'orches-c-account' || kl === 'orches-i-account-encrypt') {
        orchesAccount = v
        cookies.push(k + '=' + v)
      } else if (kl === 'authorization') {
        authorization = v
        cookies.push(k + '=' + v)
      } else if (kl === 'account') {
        account = v
      } else {
        cookies.push(k + '=' + v)
      }
    }
  }
  if (!authorization && !orchesToken && !cookies.length) return null
  return {
    authorization,
    orchesToken,
    orchesAccount,
    account,
    cookieHeader: cookies.join('; '),
  }
}

function loadAuth() {
  const raw = host.store.get(authKey)
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch (_) {
    return null
  }
}

function logout() {
  host.store.remove(authKey)
}

function session() {
  const auth = loadAuth()
  return auth ? { token: line, displayName: auth.account || drive } : null
}

async function rawPost(url, headers, body) {
  let res
  try {
    res = JSON.parse(await host.http.raw('POST', url, {
      headers,
      body: JSON.stringify(body),
      followRedirects: false,
      timeoutMs: 12000,
    }))
  } catch (_) {
    throw new Error('network: 暂时无法连接移动云盘')
  }
  if (!res || res.timeout) throw new Error('network: 移动云盘请求超时')
  if (!res.status) throw new Error('network: 移动云盘未响应')
  return res
}

async function postPersonal(auth, path, body) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Origin: personalBase,
    Referer: personalBase + '/w/',
    'User-Agent': UA,
    'x-yun-api-version': 'v1',
    'x-yun-app-channel': '10000034',
    'x-yun-channel-source': '10000034',
  }
  if (auth.authorization) headers.Authorization = auth.authorization
  if (auth.orchesToken) headers['ORCHES-C-TOKEN'] = auth.orchesToken
  if (auth.orchesAccount) headers['ORCHES-C-ACCOUNT'] = auth.orchesAccount
  if (auth.cookieHeader) headers.Cookie = auth.cookieHeader
  const res = await rawPost(personalBase + path, headers, body)
  if (res.status === 401 || res.status === 403) {
    throw new Error('unauthorized: 移动云盘凭据无效或已过期，请重新粘贴 Authorization 或 Cookie')
  }
  let payload
  try {
    payload = JSON.parse(res.body)
  } catch (_) {
    throw new Error('parse: 移动云盘未返回有效 JSON')
  }
  if (payload?.success === false || (payload?.code != null && String(payload.code) !== '0000' && String(payload.code) !== '0')) {
    const code = String(payload.code || payload.resultCode || '')
    if (['401', '403', '02080301', '200000401'].includes(code)) {
      throw new Error('unauthorized: 移动云盘登录态已过期，请重新粘贴凭据')
    }
    throw new Error('other: 移动云盘请求失败（' + (payload.message || payload.desc || code || '未知错误') + '）')
  }
  return payload
}

function parsePersonalEntries(payload) {
  const data = payload?.data?.getDiskResult || payload?.data || {}
  const dirs = Array.isArray(data.catalogList) ? data.catalogList : []
  const files = Array.isArray(data.contentList) ? data.contentList : (Array.isArray(data.items) ? data.items : [])
  const out = []
  for (const d of dirs) {
    const id = String(d?.catalogID || d?.fileId || '').trim()
    const name = String(d?.catalogName || d?.name || '').trim()
    if (id && name) out.push({ id, name, isDir: true })
  }
  for (const f of files) {
    const id = String(f?.contentID || f?.fileId || '').trim()
    const name = String(f?.contentName || f?.name || '').trim()
    if (!id || !name) continue
    const isDir = f?.type === 'folder' || f?.isFolder === true
    if (isDir || videoRe.test(name)) out.push({ id, name, isDir })
  }
  return out
}

async function listPersonalDir(auth, catalogId, page) {
  const p = Math.max(1, Number(page) || 1)
  const start = (p - 1) * pageSize + 1
  const cid = catalogId || ROOT_CATALOG
  const payload = await postPersonal(auth, '/orchestration/personalCloud/catalog/v1.0/getDisk', {
    commonAccountInfo: { account: auth.account || '', accountType: 1 },
    catalogID: cid,
    parentFileId: cid === ROOT_CATALOG ? '/' : cid,
    sortDirection: 0,
    startNumber: start,
    endNumber: start + pageSize - 1,
    filterType: 0,
    catalogSortType: 0,
    contentSortType: 0,
  })
  return parsePersonalEntries(payload)
}

async function login(_username, input) {
  const auth = parsePersonalAuth(input)
  if (!auth) {
    throw new Error('unauthorized: 请粘贴浏览器中的 Authorization（Bearer/Basic）或含 ORCHES-C-TOKEN 的 Cookie')
  }
  await listPersonalDir(auth, ROOT_CATALOG, 1)
  host.store.set(authKey, JSON.stringify(auth))
  return session()
}

function shareIdOf(url) {
  if (typeof url !== 'string' || url.length > 2048) return ''
  const m = /^https:\/\/(?:yun|caiyun)\.139\.com\/(?:shareweb\/#\/)?[wm]\/i\/([a-z0-9_-]{1,128})\/?$/i.exec(url.trim())
  return m ? m[1] : ''
}

function configuredShares() {
  const map = new Map()
  const ext = host.runtime?.ext || ''
  const cfg = host.config.getString('links', '') || ''
  for (const row of [typeof ext === 'string' ? ext : '', ...cfg.split(/[;；\r\n]/)]) {
    const parts = row.trim().split('|')
    const id = shareIdOf(parts.pop().trim())
    if (!id || parts.length > 1 || map.has(id)) continue
    const title = (parts[0] || '').trim() || '移动云盘公开分享 ' + (map.size + 1)
    map.set(id, { id: 'share:' + id, title, kind: 'collection' })
  }
  return Array.from(map.values())
}

async function readShare(method, request) {
  const auth = loadAuth()
  const hdrs = {
    'Content-Type': 'application/json; charset=UTF-8',
    Accept: 'application/json',
    Origin: 'https://yun.139.com',
    Referer: 'https://yun.139.com/shareweb/',
    'User-Agent': UA,
  }
  if (auth) {
    if (auth.mode === 'authorization') hdrs.Authorization = auth.value
    else if (auth.mode === 'cookie') hdrs.Cookie = auth.value
  }
  const account = (auth && auth.account) || ''
  const reqBody = { ...request, commonAccountInfo: { account, accountType: 1 } }
  if (reqBody.dlFromOutLinkReqV3 && account && !reqBody.dlFromOutLinkReqV3.account) {
    reqBody.dlFromOutLinkReqV3 = { ...reqBody.dlFromOutLinkReqV3, account }
  }
  const res = await rawPost(outlinkEndpoint + method, hdrs, reqBody)
  if ([401, 403].includes(res.status)) throw new Error('unauthorized: 该移动云盘分享需要登录或提取码')
  if ([404, 410].includes(res.status)) throw new Error('not_found: 公开分享已失效')
  if (res.status !== 200) throw new Error('network: 移动云盘分享接口返回 HTTP ' + res.status)
  let payload
  try {
    payload = JSON.parse(res.body)
  } catch (_) {
    throw new Error('parse: 无法读取移动云盘分享响应')
  }
  const code = String(payload?.resultCode ?? '')
  if (code === '200000401' || code === '99990001') {
    throw new Error('unauthorized: 请先登录移动云盘账号以获取播放直链')
  }
  if (code !== '0') throw new Error('unsupported: 该分享暂不可访问（resultCode=' + code + '）')
  return payload.data || {}
}

async function listShareVideos(linkID) {
  const queue = [{ folder: 'root', prefix: '' }]
  const visited = new Set(['root'])
  const files = []
  let reqs = 0
  while (queue.length && reqs < 12) {
    const { folder, prefix } = queue.shift()
    reqs++
    const data = await readShare('getOutLinkInfoV6', {
      getOutLinkInfoReq: {
        account: '', linkID, passwd: '', caSrt: 1, coSrt: 1, srtDr: 0,
        bNum: 1, eNum: 100, pCaID: folder,
      },
    })
    for (const dir of Array.isArray(data.caLst) ? data.caLst : []) {
      const child = String(dir?.path || dir?.caID || '')
      if (child && !visited.has(child)) {
        visited.add(child)
        queue.push({ folder: child, prefix: prefix + (dir.caName || '目录') + '/' })
      }
    }
    for (const f of Array.isArray(data.coLst) ? data.coLst : []) {
      const cid = String(f?.coID || '')
      const name = String(f?.coName || '')
      if (cid && name && videoRe.test(name)) {
        files.push({
          id: encodeURIComponent(JSON.stringify(['shareFile', linkID, cid, name])),
          title: prefix + name,
        })
      }
    }
  }
  if (!files.length) throw new Error('not_found: 该公开分享中没有可播放的视频')
  return files
}

async function resolvePersonalFile(auth, contentId, fileName) {
  const streams = []
  const seen = new Set()
  const headers = { Origin: personalBase, Referer: personalBase + '/', 'User-Agent': UA }
  try {
    const v = await postPersonal(auth, '/orchestration/personalCloud/uploadAndDownload/v1.0/downloadRequest', {
      commonAccountInfo: { account: auth.account || '', accountType: 1 },
      contentID: contentId,
      fileId: contentId,
      operation: 0,
      fileName,
    })
    const u = v?.data?.downloadURL || v?.data?.redirectionUrl || v?.data?.url || ''
    if (typeof u === 'string' && /^https?:\/\//i.test(u) && !seen.has(u)) {
      seen.add(u)
      streams.push({ url: u, kind: /\.m3u8(?:\?|$)/i.test(u) ? 'hls' : 'mp4', label: '移动云盘 · 原画', headers, notWebReady: true })
    }
  } catch (_) {}
  try {
    const v = await postPersonal(auth, '/orchestration/personalCloud/PlayUrl/v1.0/getPlayUrl', {
      commonAccountInfo: { account: auth.account || '', accountType: 1 },
      contentID: contentId,
      fileId: contentId,
    })
    const u = v?.data?.playUrl || v?.data?.url || v?.data?.mediaUrl || ''
    if (typeof u === 'string' && /^https?:\/\//i.test(u) && !seen.has(u)) {
      seen.add(u)
      streams.push({ url: u, kind: /\.m3u8(?:\?|$)/i.test(u) ? 'hls' : 'mp4', label: '移动云盘 · 转码流', headers, notWebReady: true })
    }
  } catch (_) {}
  if (!streams.length) throw new Error('unsupported: 移动云盘未返回可播放地址')
  return streams
}

function personalToItem(e) {
  return {
    id: encodeURIComponent(JSON.stringify([e.isDir ? 'pDir' : 'pFile', e.id, e.name])),
    title: e.name,
    kind: e.isDir ? 'collection' : 'movie',
  }
}

globalThis.plugin = {
  id: line,
  capabilities: {
    vod: true,
    search: true,
    share: true,
    login_required: false,
    login_supported: true,
    login_qr_supported: false,
    login_needs_username: false,
    login_hint: '移动云盘暂无公开扫码接口，请粘贴浏览器登录后的 Authorization 或含 ORCHES-C-TOKEN 的 Cookie；不登录也可浏览公开分享。',
  },
  config: [
    {
      key: 'links',
      kind: 'text',
      label: '公开分享链接（可选）',
      default: '',
      placeholder: '标题|https://yun.139.com/shareweb/#/w/i/xxxxxx',
      hint: '每行或分号分隔一条，无需登录即可播放公开分享',
    },
  ],
  categories: [
    { id: 'personal', name: '我的移动云盘' },
    { id: 'shares', name: '公开分享' },
  ],
  session,
  login,
  logout,
  forgetCredentials: logout,
  canHandleUrl: (url) => !!shareIdOf(url),
  async expandShare(url) {
    const linkID = shareIdOf(url)
    if (!linkID) throw new Error('unsupported: 仅支持移动云盘公开分享链接')
    const files = await listShareVideos(linkID)
    return {
      sources: [{ code: line, title: drive, count: files.length }],
      episodes: files.map((f, i) => ({ id: f.id, title: f.title, order: i + 1, flag: line })),
    }
  },
  async resolveShare(url, reqOrId) {
    const epId = typeof reqOrId === 'string'
      ? reqOrId
      : (reqOrId && typeof reqOrId === 'object' ? (reqOrId.episodeId || reqOrId.episode_id || reqOrId.id || '') : '')
    if (epId) return this.resolve(epId)
    const exp = await this.expandShare(url)
    if (!exp || !exp.episodes || !exp.episodes.length) {
      throw new Error('not_found: 分享中没有可播放的视频')
    }
    return this.resolve(exp.episodes[0].id)
  },
  async home() {
    const shelves = []
    const auth = loadAuth()
    if (auth) {
      const rows = await listPersonalDir(auth, ROOT_CATALOG, 1)
      shelves.push({
        id: 'personal',
        title: '我的移动云盘',
        source: { type: 'category', categoryId: 'personal' },
        items: rows.map(personalToItem),
      })
    }
    const shares = configuredShares()
    if (shares.length) {
      shelves.push({
        id: 'shares',
        title: '移动云盘公开分享',
        source: { type: 'category', categoryId: 'shares' },
        items: shares,
      })
    }
    return shelves
  },
  async list({ categoryId = 'personal', page = 1 } = {}) {
    if (categoryId === 'shares') {
      const shares = configuredShares()
      return { items: shares, page: 1, pageCount: 1, total: shares.length }
    }
    const auth = loadAuth()
    if (!auth) throw new Error('unauthorized: 请先粘贴移动云盘 Authorization 或 Cookie 登录')
    const rows = await listPersonalDir(auth, ROOT_CATALOG, page)
    return { items: rows.map(personalToItem), page, pageCount: rows.length >= pageSize ? page + 1 : page }
  },
  async search(keyword, page = 1) {
    const q = (keyword || '').trim()
    if (!q) return { items: [], page, pageCount: 0, total: 0 }
    const hits = []
    const auth = loadAuth()
    if (auth) {
      try {
        const v = await postPersonal(auth, '/orchestration/personalCloud/search/v1.0/searchByKeyword', {
          commonAccountInfo: { account: auth.account || '', accountType: 1 },
          keyword: q,
          catalogID: ROOT_CATALOG,
          startNumber: 1,
          endNumber: pageSize,
        })
        for (const e of parsePersonalEntries(v)) hits.push(personalToItem(e))
      } catch (_) {}
    }
    for (const s of configuredShares()) {
      if (s.title.toLowerCase().includes(q.toLowerCase())) hits.push(s)
    }
    return { items: hits, page: 1, pageCount: hits.length ? 1 : 0, total: hits.length }
  },
  async detail(id) {
    if (typeof id === 'string' && id.startsWith('share:')) {
      const files = await listShareVideos(id.slice(6))
      return {
        id,
        title: drive + '公开分享',
        kind: 'collection',
        sources: [{ code: line, title: drive, count: files.length }],
        episodes: files.map((f, i) => ({ id: f.id, title: f.title, order: i + 1, flag: line })),
      }
    }
    const auth = loadAuth()
    if (!auth) throw new Error('unauthorized: 请先登录移动云盘')
    let parsed
    try {
      parsed = JSON.parse(decodeURIComponent(id))
    } catch (_) {
      throw new Error('not_found: 无效的移动云盘条目')
    }
    const [kind, targetId, title] = parsed
    if (kind === 'pDir') {
      const rows = await listPersonalDir(auth, targetId, 1)
      const files = rows.filter(r => !r.isDir)
      if (!files.length) throw new Error('not_found: 该目录下没有可播放的视频')
      return {
        id,
        title,
        kind: 'collection',
        sources: [{ code: line, title: drive, count: files.length }],
        episodes: files.map((f, i) => ({ id: personalToItem(f).id, title: f.name, order: i + 1, flag: line })),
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
    const target = (req && (req.episodeId || req.episode_id)) || id
    let parsed
    try {
      parsed = JSON.parse(decodeURIComponent(target))
    } catch (_) {
      throw new Error('not_found: 无效的移动云盘播放条目')
    }
    if (parsed[0] === 'shareFile') {
      const [, linkID, coID] = parsed
      const data = await readShare('dlFromOutLinkV3', {
        dlFromOutLinkReqV3: { account: '', linkID, coIDLst: { item: [coID] } },
      })
      const url = data?.redrUrl || ''
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
        throw new Error('unsupported: 该公开分享不支持直接播放')
      }
      return [{ url, kind: /\.m3u8(?:\?|$)/i.test(url) ? 'hls' : 'mp4', label: '移动云盘 · 公开分享', headers: { Referer: 'https://yun.139.com/', 'User-Agent': UA }, notWebReady: true }]
    }
    const auth = loadAuth()
    if (!auth) throw new Error('unauthorized: 请先登录移动云盘')
    return resolvePersonalFile(auth, parsed[1], parsed[2] || '')
  },
}
