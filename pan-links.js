/**
 * @id pan-links
 * @name 我的网盘分享
 * @type pan
 * @version 1.1.1
 * @description 搜索自填的公开分享，播放前验证媒体；不处理账号、提取码或私有接口。
 */
const line = 'share'
const hint = '请使用无需登录、可直接播放的公开链接'

// QuickJS 不依赖浏览器 URL、DOM 或已移除的专用接口。
function address(text) {
  if (typeof text !== 'string' || text.length > 4096 || /[\s\x00-\x1f\x7f?#@|;；\\<>"']|%(?![0-9a-f]{2})/i.test(text)) return null
  const m = /^https:\/\/([^/]+)(\/.*)?$/i.exec(text)
  if (!m || m[1].length > 253) return null
  const domain = m[1].toLowerCase()
  const parts = domain.split('.')
  if (parts.length < 2 || !/^[a-z]{2,63}$/.test(parts[parts.length - 1])) return null
  if (/(?:^|\.)(?:localhost|local|internal|lan|home|arpa)$/.test(domain)) return null
  if (parts.some(p => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(p))) return null
  return 'https://' + domain + (m[2] || '/')
}

function entries() {
  const rows = []
  const seen = new Set()
  const config = host.config.getString('links', '') || ''
  for (const raw of config.split(/[;；\r\n]/)) {
    const fields = raw.split('|')
    if (fields.length !== 2) continue
    const title = fields[0].trim()
    const url = address(fields[1].trim())
    if (!title || !url || seen.has(url) || /[\uD800-\uDFFF]/u.test(url)) continue
    seen.add(url)
    rows.push({ id: encodeURIComponent(url), title, url })
  }
  return rows
}

function summary(item) {
  return { id: item.id, title: item.title, kind: 'movie' }
}

function pageOf(rows, page) {
  const size = 40
  const start = (page - 1) * size
  return { items: rows.slice(start, start + size).map(summary), page,
    pageCount: Math.ceil(rows.length / size), total: rows.length }
}

function attribute(tag, name) {
  // Skip other quoted attributes, including captions that happen to contain “src=”.
  const attrs = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g
  let match
  while ((match = attrs.exec(tag))) {
    if (match[1].toLowerCase() === name) return (match[2] || match[3] || match[4] || '').trim()
  }
  return ''
}

function mediaUrl(src, page) {
  if (!src || src.startsWith('//') || /[?#@\\]|&[#a-z0-9]+;/i.test(src)) return null
  if (/^https:\/\//i.test(src)) return address(src)
  if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return null
  const origin = page.split('/').slice(0, 3).join('/')
  const base = page.slice(0, page.lastIndexOf('/') + 1)
  return address(src.startsWith('/') ? origin + src : base + src)
}

// 只处理单一媒体声明；不执行网页脚本，不从页面中的任意 URL 猜测视频。
function pageMedia(body, page) {
  const clean = body.replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
  if (/<base\b/i.test(clean)) return null
  const videos = clean.match(/<video\b[^>]*>/gi) || []
  if (videos.length > 1) return null
  if (videos.length === 1) {
    const direct = attribute(videos[0], 'src')
    if (direct) return mediaUrl(direct, page)
    const video = /<video\b[^>]*>([\s\S]*?)<\/video\s*>/i.exec(clean)
    if (!video) return null
    for (const tag of video[1].match(/<source\b[^>]*>/gi) || []) {
      const url = mediaUrl(attribute(tag, 'src'), page)
      if (url) return url
    }
    return null
  }
  const candidates = new Set()
  for (const tag of clean.match(/<meta\b[^>]*>/gi) || []) {
    if (!/^og:video(?::url|:secure_url)?$/i.test(attribute(tag, 'property'))) continue
    const url = mediaUrl(attribute(tag, 'content'), page)
    if (url) candidates.add(url)
  }
  return candidates.size === 1 ? Array.from(candidates)[0] : null
}

async function inspect(url) {
  if (!host.playback || typeof host.playback.probe !== 'function') {
    throw new Error('unsupported: 请使用支持媒体探测的源影版本')
  }
  let report
  try {
    report = JSON.parse(await host.playback.probe(url))
  } catch (_) {
    throw new Error('network: 暂时无法检查分享链接，请稍后重试')
  }
  if (report && [401, 403].includes(report.statusCode)) {
    throw new Error('unsupported: 当前链接不允许直接访问，请改用公开媒体直链')
  }
  if (report && [404, 410].includes(report.statusCode)) {
    throw new Error('not_found: 该分享不存在或已失效')
  }
  if (!report || report.verdict === 'unreachable' || !(report.statusCode >= 200 && report.statusCode < 300)) {
    throw new Error('network: 分享链接无法访问，请检查是否有效')
  }
  if (report.verdict === 'drm') throw new Error('unsupported: 该视频需要受保护的播放环境')
  if (report.verdict === 'dash_unsupported') throw new Error('unsupported: 当前不支持此视频格式')
  const final = address(report.finalUrl || url)
  if (!final) throw new Error('unsupported: ' + hint)
  const type = String(report.contentType || '').split(';')[0].trim().toLowerCase()
  if (report.verdict === 'not_a_stream' && (type === 'text/html' || type === 'application/xhtml+xml')) {
    return { page: final }
  }
  if (report.verdict === 'playable') {
    if (report.kind === 'Hls' && /^(?:application|audio)\/(?:vnd\.apple\.|x-)?mpegurl$/.test(type)) return { kind: 'hls' }
    if (report.kind === 'Mp4' && type.startsWith('video/')) return { kind: 'mp4' }
    if (report.kind === 'AudioOnly' && type.startsWith('audio/')) return { kind: 'audio_only' }
  }
  throw new Error('unsupported: 未检测到音视频，请检查分享链接')
}

async function resolveMedia(url) {
  const probe = await inspect(url)
  if (probe.kind) return [{ url, kind: probe.kind }]
  let response
  try {
    const headers = { Range: 'bytes=0-131071', Accept: 'text/html,application/xhtml+xml' }
    response = JSON.parse(await host.http.raw('GET', probe.page, { headers }))
  } catch (_) {
    throw new Error('network: 暂时无法读取分享页，请稍后重试')
  }
  if (!response || ![200, 206].includes(response.status) || typeof response.body !== 'string') {
    throw new Error('network: 分享页无法访问，请检查是否有效')
  }
  const media = pageMedia(response.body.slice(0, 131072), probe.page)
  if (media && media !== url && media !== probe.page) {
    const verified = await inspect(media)
    if (verified.kind) return [{ url: media, kind: verified.kind }]
  }
  throw new Error('unsupported: 分享页没有可直接播放的视频，请改用公开媒体直链')
}

globalThis.plugin = {
  id: 'pan-links',
  capabilities: { vod: true, search: true },
  config: [{ key: 'links', kind: 'text', label: '公开分享列表', default: '',
    placeholder: '片名|https://…；片名|https://…',
    hint: '多项用分号分隔。只填公开链接，不含提取码、参数或账号信息。' }],
  categories: [{ id: line, name: '我的分享' }],
  async home() {
    return [{ id: line, title: '我的分享', source: { type: 'category', categoryId: line },
      items: entries().slice(0, 40).map(summary) }]
  },
  async list({ categoryId, page = 1 }) {
    return pageOf(!categoryId || categoryId === line ? entries() : [], page)
  },
  async search(keyword, page = 1) {
    const query = keyword.trim().toLowerCase()
    return pageOf(entries().filter(row => row.title.toLowerCase().includes(query)), page)
  },
  async detail(id) {
    const item = entries().find(row => row.id === id)
    if (!item) throw new Error('not_found: 该分享已从列表移除')
    return { ...summary(item), sources: [{ code: line, title: '公开分享', count: 1 }],
      episodes: [{ id: item.id, title: item.title, flag: line, order: 1 }] }
  },
  async resolve(id, req = {}) {
    // 旧目录以链接本身作剧集 ID。仅兼容当前列表里同一条目的旧值。
    const item = entries().find(row => row.id === id || row.url === id)
    if (!item || (req.episodeId && req.episodeId !== item.id && req.episodeId !== item.url)) return []
    if ([req.sourceCode, req.flag].some(code => code && code !== line && code !== 'default' && code !== '网盘')) return []
    return resolveMedia(item.url)
  },
}
