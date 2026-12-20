/**
 * @id pan-quark
 * @name 夸克网盘
 * @type pan
 * @version 1.1.1
 * @csp PanQuark
 * @shareHosts pan.quark.cn
 * @description 支持夸克 App 扫码登录与 Cookie 登录，浏览、搜索并播放个人网盘与分享视频。
 */
const line = 'pan-quark'
const drive = '夸克网盘'
const apiRoot = 'https://drive-pc.quark.cn/1/clouddrive/'
const shareHost = 'https://pan.quark.cn'
const prFr = 'pr=ucpro&fr=pc'
const pageSize = 50
const tempDirName = 'sourin-temp'
const cookieKey = 'quarkCookie'
const accountKey = 'quarkAccount'
const pendingKey = 'quarkQrPending'
const videoRe = /\.(mp4|m4v|mkv|mov|avi|webm|ts|flv|m3u8|rmvb|wmv)$/i

const UA_QR = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/3.0.1 Chrome/100.0.4896.160 Electron/18.3.5.12-a038f7b798 Safari/537.36 Channel/pckk_other_ch'
const UA_POLL = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36'
const UA_CLIENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.56 Chrome/100.0.4896.160 Electron/18.3.5.12 Safari/537.36 Channel/pckk_other_ch'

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

function getCookie() {
  return (host.store.get(cookieKey) || '').trim()
}

function getAccount() {
  return (host.store.get(accountKey) || '').trim() || drive
}

function session() {
  return getCookie() ? { token: line, displayName: getAccount() } : null
}

function logout() {
  host.store.remove(cookieKey)
  host.store.remove(accountKey)
  host.store.remove(pendingKey)
}

async function rawReq(method, url, headers, body, timeoutMs) {
  const opts = { headers: headers || {}, followRedirects: false }
  if (body != null) opts.body = typeof body === 'string' ? body : JSON.stringify(body)
  if (timeoutMs) opts.timeoutMs = timeoutMs
  let res
  try {
    res = JSON.parse(await host.http.raw(method, url, opts))
  } catch (_) {
    throw new Error('network: 暂时无法连接夸克网盘')
  }
  if (!res || res.timeout) throw new Error('network: 夸克网盘请求超时')
  if (!res.status) throw new Error('network: 夸克网盘未响应')
  return res
}

function parseJson(text, label) {
  try {
    const v = JSON.parse(text)
    if (v && typeof v === 'object') return v
  } catch (_) {}
  throw new Error('parse: 无法解析夸克' + (label || '接口') + '响应')
}

function extractQrToken(data) {
  const t = data?.data?.members?.token || data?.data?.token || ''
  return typeof t === 'string' ? t.trim() : ''
}

function extractTicket(data) {
  const t = data?.data?.service_ticket || data?.data?.members?.service_ticket || ''
  return typeof t === 'string' ? t.trim() : ''
}

function extractAccount(data) {
  const d = data?.data || {}
  for (const k of ['nickname', 'nick_name', 'user_name', 'name']) {
    if (typeof d[k] === 'string' && d[k].trim()) return d[k].trim()
  }
  return drive
}

async function qrLoginStart() {
  const url = 'https://uop.quark.cn/cas/ajax/getTokenForQrcodeLogin?client_id=532&v=1.2'
  const res = await rawReq('GET', url, {
    'User-Agent': UA_QR,
    Accept: 'application/json, text/plain, */*',
  }, null, 10000)
  if (res.status < 200 || res.status >= 300) {
    throw new Error('network: 夸克二维码接口返回 HTTP ' + res.status)
  }
  const payload = parseJson(res.body, '二维码')
  if (typeof payload.status === 'number' && payload.status !== 2000000) {
    throw new Error('other: 夸克取码失败（status=' + payload.status + '）' + (payload.message ? '：' + payload.message : ''))
  }
  const token = extractQrToken(payload)
  if (!token) throw new Error('parse: 夸克响应缺少二维码 token')
  const qrUrl = 'https://su.quark.cn/4_eMHBJ?token=' + encodeURIComponent(token) +
    '&client_id=532&ssb=weblogin&uc_param_str=&uc_biz_str=S%3Acustom%7COPT%3ASAREA%400%7COPT%3AIMMERSIVE%401%7COPT%3ABACK_BTN_STYLE%400'
  host.store.set(pendingKey, JSON.stringify({ token, createdAt: Date.now() }))
  return {
    key: token,
    url: qrUrl,
    hint: '请用夸克 App 扫描二维码并在手机上确认',
  }
}

async function qrLoginPoll(key) {
  const token = typeof key === 'string' ? key.trim() : ''
  if (!token) return { status: 'expired', message: '二维码已失效，请重新获取' }
  const pollUrl = 'https://uop.quark.cn/cas/ajax/getServiceTicketByQrcodeToken?client_id=532&v=1.2&token=' + encodeURIComponent(token)
  const res = await rawReq('GET', pollUrl, {
    'User-Agent': UA_POLL,
    Accept: 'application/json, text/plain, */*',
    Referer: 'https://pan.quark.cn/',
  }, null, 10000)
  let payload
  try {
    payload = JSON.parse(res.body)
  } catch (_) {
    return { status: 'pending', message: '等待扫码…' }
  }
  const ticket = extractTicket(payload)
  if (!ticket) {
    const code = typeof payload?.status === 'number' ? payload.status : null
    if (code === 50004001) return { status: 'pending', message: '等待扫码…' }
    if (code === 2000000) return { status: 'failed', message: '夸克未返回登录票据，请重新获取二维码' }
    const low = String(payload?.message || res.body || '').toLowerCase()
    if (low.includes('expire') || low.includes('过期')) {
      host.store.remove(pendingKey)
      return { status: 'expired', message: '二维码已过期，请重新获取' }
    }
    if (low.includes('scan') || low.includes('已扫')) {
      return { status: 'scanned', message: '已扫码，请在手机上确认登录' }
    }
    return { status: 'pending', message: '等待扫码…' }
  }
  const infoUrl = 'https://pan.quark.cn/account/info?st=' + encodeURIComponent(ticket) + '&lw=scan'
  const infoRes = await rawReq('GET', infoUrl, {
    'User-Agent': UA_POLL,
    Accept: 'application/json, text/plain, */*',
    Referer: 'https://pan.quark.cn/',
  }, null, 10000)
  const ck = parseCookies(infoRes.setCookie)
  if (!ck) throw new Error('unauthorized: 夸克已确认扫码但未返回登录 Cookie')
  let account = drive
  try {
    account = extractAccount(JSON.parse(infoRes.body))
  } catch (_) {}
  host.store.set(cookieKey, ck)
  host.store.set(accountKey, account)
  host.store.remove(pendingKey)
  return {
    status: 'confirmed',
    message: '登录成功：' + account,
    session: { token: line, displayName: account },
  }
}

async function login(_username, input) {
  const ck = typeof input === 'string' ? input.trim() : ''
  if (!ck || !ck.includes('=')) {
    throw new Error('unauthorized: 请粘贴有效的夸克网盘 Cookie')
  }
  const res = await rawReq('GET', apiRoot + 'file/sort?' + prFr + '&uc_param_str=&pdir_fid=0&_page=1&_size=1&_fetch_total=1&_fetch_sub_dirs=0&_sort=file_type:asc,file_name:asc', {
    'User-Agent': UA_CLIENT,
    Accept: 'application/json, text/plain, */*',
    Referer: shareHost + '/',
    Cookie: ck,
  }, null, 10000)
  if (res.status === 401 || res.status === 403) {
    throw new Error('unauthorized: 夸克 Cookie 无效或已过期')
  }
  const payload = parseJson(res.body, '登录校验')
  if (payload.code && payload.code !== 0) {
    throw new Error('unauthorized: 夸克 Cookie 校验失败（code=' + payload.code + '）')
  }
  const merged = mergeCookies(ck, parseCookies(res.setCookie))
  host.store.set(cookieKey, merged)
  host.store.set(accountKey, drive)
  return session()
}

async function driveJson(method, path, body, ck, referer) {
  const cookie = ck || getCookie()
  const headers = {
    'User-Agent': UA_CLIENT,
    Accept: 'application/json, text/plain, */*',
    Referer: referer || shareHost + '/',
  }
  if (cookie) headers.Cookie = cookie
  if (body != null) headers['Content-Type'] = 'application/json'
  const res = await rawReq(method, apiRoot + path, headers, body, 12000)
  const updated = parseCookies(res.setCookie)
  const merged = updated && cookie ? mergeCookies(cookie, updated) : cookie
  if (updated && !ck && cookie) host.store.set(cookieKey, merged)
  if (res.status === 401) {
    if (!ck) logout()
    throw new Error('unauthorized: 夸克登录已失效，请重新扫码登录')
  }
  const payload = parseJson(res.body, '网盘')
  if (payload.code === 31001) {
    if (!ck) logout()
    throw new Error('unauthorized: 夸克登录已失效，请重新扫码登录')
  }
  if (res.status < 200 || res.status >= 300 || (payload.code != null && payload.code !== 0)) {
    throw new Error('other: 夸克接口失败（HTTP ' + res.status + '，code=' + (payload.code ?? '未知') + '）')
  }
  return { payload, cookie: merged }
}

function parseEntries(payload) {
  const list = payload?.data?.list
  if (!Array.isArray(list)) return []
  const out = []
  for (const it of list) {
    const fid = typeof it?.fid === 'string' ? it.fid.trim() : ''
    const name = typeof it?.file_name === 'string' ? it.file_name.trim() : ''
    if (!fid || !name) continue
    const isDir = typeof it.dir === 'boolean' ? it.dir : (it.file_type === 0)
    if (!isDir && !videoRe.test(name)) continue
    out.push({
      fid,
      name,
      isDir,
      size: Number(it.size || it.file_size || 0) || 0,
      fidToken: typeof it.share_fid_token === 'string' ? it.share_fid_token.trim() : '',
    })
  }
  return out
}

function parseShareSpec(raw) {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  const m = /^https:\/\/pan\.quark\.cn\/s\/([A-Za-z0-9_-]{1,128})(?:\?(.*))?$/i.exec(text)
  if (!m) return null
  let passcode = ''
  if (m[2]) {
    const pm = /(?:^|&)pwd=([^&]+)/i.exec(m[2])
    if (pm) {
      try { passcode = decodeURIComponent(pm[1]).trim() } catch (_) { passcode = pm[1].trim() }
    }
  }
  return { shareId: m[1], passcode }
}

function canHandleUrl(url) {
  return !!parseShareSpec(url)
}

function configuredShares() {
  const items = new Map()
  const ext = host.runtime?.ext || ''
  const cfg = host.config.getString('links', '') || ''
  const rawList = [canHandleUrl(ext) ? '夸克分享|' + ext : ext, cfg].join('\n').split(/[;；\r\n]/)
  for (const row of rawList) {
    const parts = row.split('|').map(s => s.trim()).filter(Boolean)
    if (!parts.length) continue
    let title = ''
    let link = ''
    let passcode = ''
    if (parts.length === 1 && canHandleUrl(parts[0])) {
      link = parts[0]
      title = '夸克分享 ' + (items.size + 1)
    } else if (parts.length >= 2 && canHandleUrl(parts[1])) {
      title = parts[0]
      link = parts[1]
      passcode = parts[2] || ''
    } else {
      continue
    }
    const spec = parseShareSpec(link)
    if (!spec || items.has(spec.shareId)) continue
    const pwd = passcode || spec.passcode
    items.set(spec.shareId, {
      id: 'share_root:' + spec.shareId + (pwd ? ':' + encodeURIComponent(pwd) : ''),
      title,
      kind: 'collection',
    })
  }
  return Array.from(items.values())
}

async function listPersonalDir(fid, page) {
  const p = Math.max(1, Number(page) || 1)
  const { payload } = await driveJson(
    'GET',
    'file/sort?' + prFr + '&uc_param_str=&pdir_fid=' + encodeURIComponent(fid || '0') +
      '&_page=' + p + '&_size=' + pageSize + '&_fetch_total=1&_fetch_sub_dirs=1&_sort=file_type:asc,file_name:asc',
    null,
    null,
    shareHost + '/'
  )
  const rows = parseEntries(payload)
  const total = Number(payload?.metadata?._total || rows.length)
  return {
    rows,
    page: p,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    total,
  }
}

async function collectPersonalVideos(rootFid, maxDirs = 8) {
  const queue = [{ fid: rootFid, prefix: '' }]
  const seen = new Set([rootFid])
  const videos = []
  let dirs = 0
  while (queue.length && dirs < maxDirs) {
    const cur = queue.shift()
    dirs++
    const { rows } = await listPersonalDir(cur.fid, 1)
    for (const r of rows) {
      if (seen.has(r.fid)) continue
      seen.add(r.fid)
      if (r.isDir) {
        queue.push({ fid: r.fid, prefix: cur.prefix + r.name + '/' })
      } else {
        videos.push({ id: 'file:' + r.fid, title: cur.prefix + r.name })
      }
    }
  }
  return videos
}

function qualityRank(res) {
  return ({ '4k': 1, '2k': 2, super: 3, high: 4, normal: 5, low: 6 })[res] || 7
}

function qualityLabel(res, isRaw) {
  if (isRaw) return '原画'
  return ({ '4k': '4K', '2k': '2K', super: '超清', high: '高清', normal: '标清', low: '流畅' })[res] || '视频播放'
}

async function resolvePersonalFid(fid) {
  const ck = getCookie()
  if (!ck) throw new Error('unauthorized: 请先扫码登录夸克网盘')
  const streams = []
  const seen = new Set()
  try {
    const { payload, cookie } = await driveJson('POST', 'file/v2/play?' + prFr, {
      fid,
      resolutions: 'normal,low,high,super,2k,4k',
      supports: 'fmp4,fmp4_av,m3u8,dolby_vision',
    }, ck, shareHost)
    const variants = Array.isArray(payload?.data?.video_list) ? payload.data.video_list : []
    const ranked = []
    for (const v of variants) {
      const accessible = v?.accessable === true
      const ts = String(v?.trans_status || '')
      const isRaw = ts === 'raw'
      if (!accessible || (!isRaw && ts !== 'success')) continue
      const u = v?.video_info?.url
      if (typeof u !== 'string' || !/^https:\/\//i.test(u) || seen.has(u)) continue
      seen.add(u)
      const res = String(v?.resolution || '')
      ranked.push({
        rank: isRaw ? 0 : qualityRank(res),
        stream: {
          url: u,
          kind: /\.m3u8(?:\?|$)/i.test(u) ? 'hls' : 'mp4',
          label: '夸克 · ' + qualityLabel(res, isRaw),
          headers: { Cookie: cookie, Referer: shareHost + '/', 'User-Agent': UA_CLIENT },
          notWebReady: true,
        },
      })
    }
    ranked.sort((a, b) => a.rank - b.rank)
    for (const r of ranked) streams.push(r.stream)
  } catch (_) {}

  if (!streams.length) {
    const { payload, cookie } = await driveJson('POST', 'file/download?' + prFr, { fids: [fid] }, ck, shareHost + '/')
    const arr = Array.isArray(payload?.data) ? payload.data : []
    for (const item of arr) {
      const u = item?.download_url
      if (typeof u === 'string' && /^https:\/\//i.test(u) && !seen.has(u)) {
        seen.add(u)
        streams.push({
          url: u,
          kind: /\.m3u8(?:\?|$)/i.test(u) ? 'hls' : 'mp4',
          label: '夸克 · 原画直链',
          headers: { Cookie: cookie, Referer: shareHost + '/', 'User-Agent': UA_CLIENT },
          notWebReady: true,
        })
      }
    }
  }
  if (!streams.length) throw new Error('unsupported: 夸克未返回可播放地址')
  return streams
}

async function getShareToken(shareId, passcode) {
  const { payload } = await driveJson('POST', 'share/sharepage/token?' + prFr, {
    pwd_id: shareId,
    passcode: passcode || '',
  }, getCookie() || '', shareHost + '/s/' + shareId)
  const stoken = payload?.data?.stoken
  if (typeof stoken !== 'string' || !stoken.trim()) {
    throw new Error('unauthorized: 分享已失效或需要提取码')
  }
  return stoken.trim()
}

async function listShareVideos(shareId, passcode) {
  const stoken = await getShareToken(shareId, passcode)
  const queue = [{ pdir: '0', prefix: '' }]
  const seen = new Set(['0'])
  const files = []
  let reqs = 0
  while (queue.length && reqs < 12) {
    const cur = queue.shift()
    reqs++
    const path = 'share/sharepage/detail?' + prFr +
      '&pwd_id=' + encodeURIComponent(shareId) +
      '&stoken=' + encodeURIComponent(stoken) +
      '&pdir_fid=' + encodeURIComponent(cur.pdir) +
      '&force=0&_page=1&_size=50&_fetch_total=1&_sort=file_type:asc,updated_at:desc'
    const { payload } = await driveJson('GET', path, null, getCookie() || '', shareHost + '/s/' + shareId)
    for (const e of parseEntries(payload)) {
      if (seen.has(e.fid)) continue
      seen.add(e.fid)
      if (e.isDir) {
        queue.push({ pdir: e.fid, prefix: cur.prefix + e.name + '/' })
      } else {
        files.push({
          id: 'share:' + shareId + ':' + e.fid + ':' + encodeURIComponent(e.fidToken) + ':' + encodeURIComponent(passcode || ''),
          title: cur.prefix + e.name,
        })
      }
    }
  }
  if (!files.length) throw new Error('not_found: 该夸克分享中没有可播放的视频')
  return files
}

async function ensureTempDir(ck) {
  const { payload } = await driveJson(
    'GET',
    'file/sort?' + prFr + '&uc_param_str=&pdir_fid=0&_page=1&_size=50&_fetch_total=1&_fetch_sub_dirs=1&_sort=file_type:asc,file_name:asc',
    null,
    ck,
    shareHost + '/'
  )
  const list = Array.isArray(payload?.data?.list) ? payload.data.list : []
  for (const it of list) {
    if (it && it.file_name === tempDirName && (it.dir === true || it.file_type === 0) && it.fid) {
      return String(it.fid)
    }
  }
  try {
    const { payload: mk } = await driveJson('POST', 'file?' + prFr, {
      pdir_fid: '0',
      file_name: tempDirName,
      dir_path: '',
      dir_init_lock: false,
    }, ck, shareHost + '/')
    if (mk?.data?.fid) return String(mk.data.fid)
  } catch (_) {}
  return '0'
}

async function saveShareFile(shareId, passcode, fid, fidToken) {
  const ck = getCookie()
  if (!ck) throw new Error('unauthorized: 播放夸克分享需要先扫码登录夸克网盘')
  const stoken = await getShareToken(shareId, passcode)
  const toDir = await ensureTempDir(ck)
  const { payload: save } = await driveJson('POST', 'share/sharepage/save?' + prFr, {
    fid_list: [fid],
    fid_token_list: [fidToken],
    to_pdir_fid: toDir,
    pwd_id: shareId,
    stoken,
    pdir_fid: toDir,
    scene: 'link',
  }, ck, shareHost + '/s/' + shareId)
  const taskId = save?.data?.task_id
  if (!taskId) throw new Error('other: 夸克分享转存未返回任务 ID')
  for (let i = 0; i < 12; i++) {
    const { payload: task } = await driveJson(
      'GET',
      'task?' + prFr + '&task_id=' + encodeURIComponent(taskId) + '&retry_index=' + i,
      null,
      ck,
      shareHost + '/s/' + shareId
    )
    const status = task?.data?.status
    if (status === 2) {
      const topFid = task?.data?.save_as?.save_as_top_fids?.[0] ||
        task?.data?.save_as?.top_fid ||
        task?.data?.save_as?.save_as?.top_fid
      if (topFid) return String(topFid)
      throw new Error('parse: 夸克转存完成但未返回文件 ID')
    }
    if (status === 3) throw new Error('other: 夸克分享转存失败')
  }
  throw new Error('network: 夸克分享转存超时，请稍后重试')
}

async function expandShare(url) {
  const spec = parseShareSpec(url)
  if (!spec) throw new Error('unsupported: 仅支持夸克网盘分享链接')
  const files = await listShareVideos(spec.shareId, spec.passcode)
  return {
    sources: [{ code: line, title: drive, count: files.length }],
    episodes: files.map((f, i) => ({ id: f.id, title: f.title, order: i + 1, flag: line })),
  }
}

async function resolveShare(url, reqOrId) {
  const epId = typeof reqOrId === 'string'
    ? reqOrId
    : (reqOrId && typeof reqOrId === 'object' ? (reqOrId.episodeId || reqOrId.episode_id || reqOrId.id || '') : '')
  if (epId) return resolve(epId)
  const exp = await expandShare(url)
  if (!exp || !exp.episodes || !exp.episodes.length) {
    throw new Error('not_found: 分享中没有可播放的视频')
  }
  return resolve(exp.episodes[0].id)
}

async function resolve(id, req = {}) {
  const target = (req && (req.episodeId || req.episode_id)) || id
  if (typeof target !== 'string' || !target.trim()) throw new Error('not_found: 缺少播放条目 ID')
  id = target
  if (id.startsWith('file:')) {
    return resolvePersonalFid(id.slice(5).split(':')[0])
  }
  if (id.startsWith('share:')) {
    const parts = id.split(':')
    const shareId = parts[1] || ''
    const fid = parts[2] || ''
    const fidToken = decodeURIComponent(parts[3] || '')
    const passcode = decodeURIComponent(parts[4] || '')
    const savedFid = await saveShareFile(shareId, passcode, fid, fidToken)
    return resolvePersonalFid(savedFid)
  }
  return resolvePersonalFid(id)
}

function personalToItem(r) {
  return {
    id: (r.isDir ? 'dir:' : 'file:') + r.fid + ':' + encodeURIComponent(r.name),
    title: r.name,
    kind: r.isDir ? 'collection' : 'movie',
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
    login_qr_supported: true,
    login_needs_username: false,
    login_hint: '推荐使用夸克 App 扫码登录；也可在「其它方式」粘贴夸克网盘 Cookie。',
  },
  config: [
    {
      key: 'links',
      kind: 'text',
      label: '夸克分享链接（可选）',
      default: '',
      placeholder: '标题|https://pan.quark.cn/s/xxxxxx|提取码(可选)',
      hint: '每行或分号分隔一条，登录后可直接浏览个人网盘',
    },
  ],
  categories: [
    { id: 'personal', name: '我的夸克网盘' },
    { id: 'shares', name: '已配置分享' },
  ],
  session,
  login,
  logout,
  forgetCredentials: logout,
  qrLoginStart,
  qrLoginPoll,
  canHandleUrl,
  expandShare,
  resolveShare,
  async home() {
    const shelves = []
    if (getCookie()) {
      const { rows } = await listPersonalDir('0', 1)
      shelves.push({
        id: 'personal',
        title: '我的夸克网盘',
        source: { type: 'category', categoryId: 'personal' },
        items: rows.map(personalToItem),
      })
    }
    const shares = configuredShares()
    if (shares.length) {
      shelves.push({
        id: 'shares',
        title: '夸克分享',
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
    if (!getCookie()) throw new Error('unauthorized: 请先扫码或粘贴 Cookie 登录夸克网盘')
    const { rows, page: p, pageCount, total } = await listPersonalDir('0', page)
    return { items: rows.map(personalToItem), page: p, pageCount, total }
  },
  async search(keyword, page = 1) {
    const q = (keyword || '').trim()
    if (!q) return { items: [], page, pageCount: 0, total: 0 }
    const hits = []
    if (getCookie()) {
      try {
        const p = Math.max(1, Number(page) || 1)
        const { payload } = await driveJson(
          'GET',
          'file/search?' + prFr + '&q=' + encodeURIComponent(q) + '&_page=' + p + '&_size=' + pageSize + '&_fetch_total=1&_sort=file_type:desc,updated_at:desc&_is_hl=1',
          null,
          null,
          shareHost + '/'
        )
        for (const r of parseEntries(payload)) hits.push(personalToItem(r))
      } catch (_) {}
    }
    for (const s of configuredShares()) {
      if (s.title.toLowerCase().includes(q.toLowerCase())) hits.push(s)
    }
    return { items: hits, page: 1, pageCount: hits.length ? 1 : 0, total: hits.length }
  },
  async detail(id) {
    if (typeof id !== 'string' || !id.trim()) throw new Error('not_found: 无效的夸克网盘条目')
    if (id.startsWith('share_root:')) {
      const parts = id.split(':')
      const shareId = parts[1] || ''
      const pwd = decodeURIComponent(parts[2] || '')
      const files = await listShareVideos(shareId, pwd)
      return {
        id,
        title: '夸克分享',
        kind: 'collection',
        sources: [{ code: line, title: drive, count: files.length }],
        episodes: files.map((f, i) => ({ id: f.id, title: f.title, order: i + 1, flag: line })),
      }
    }
    if (id.startsWith('dir:')) {
      const rest = id.slice(4)
      const sep = rest.indexOf(':')
      const fid = sep >= 0 ? rest.slice(0, sep) : rest
      const title = sep >= 0 ? decodeURIComponent(rest.slice(sep + 1)) : drive
      const files = await collectPersonalVideos(fid)
      if (!files.length) throw new Error('not_found: 该目录下没有可播放的视频')
      return {
        id,
        title,
        kind: 'collection',
        sources: [{ code: line, title: drive, count: files.length }],
        episodes: files.map((f, i) => ({ id: f.id, title: f.title, order: i + 1, flag: line })),
      }
    }
    if (id.startsWith('file:')) {
      const rest = id.slice(5)
      const sep = rest.indexOf(':')
      const fid = sep >= 0 ? rest.slice(0, sep) : rest
      const title = sep >= 0 ? decodeURIComponent(rest.slice(sep + 1)) : drive
      return {
        id,
        title,
        kind: 'movie',
        sources: [{ code: line, title: drive, count: 1 }],
        episodes: [{ id: 'file:' + fid, title, order: 1, flag: line }],
      }
    }
    throw new Error('not_found: 无法识别的夸克网盘条目')
  },
  resolve,
}
