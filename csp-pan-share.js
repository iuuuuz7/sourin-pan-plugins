/**
 * @id csp-pan-share
 * @name 网盘资源库（PanShare）
 * @type vod
 * @version 1.0.0
 * @csp PanShare
 * @description 适配 TVBox 订阅中的 csp_PanShare（share.json 网盘分享库），列出分享条目并交给已安装的网盘插件展开与播放。
 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const PAN_LABELS = {
  quark: '夸克网盘',
  uc: 'UC 网盘',
  baidu: '百度网盘',
  pan123: '123 云盘',
  guangya: '光鸭云盘',
  ali: '阿里云盘',
  '115': '115 网盘',
  tianyi: '天翼云盘',
  xl: '迅雷云盘',
  '139': '移动云盘',
}

function buildShareUrl(panKey, token) {
  const t = String(token || '').trim()
  if (!t || t === 'self') return ''
  if (/^https?:\/\//i.test(t)) return t
  switch (panKey) {
    case 'quark': return 'https://pan.quark.cn/s/' + t
    case 'uc': return 'https://drive.uc.cn/s/' + t
    case 'baidu': return 'https://pan.baidu.com/s/' + t
    case 'pan123': return 'https://www.123pan.com/s/' + t
    case 'guangya': return 'https://www.guangyapan.com/s/' + t
    case 'ali': return 'https://www.alipan.com/s/' + t
    case '115': return 'https://115cdn.com/s/' + t
    case 'tianyi': return 'https://cloud.189.cn/t/' + t
    case 'xl': return 'https://pan.xunlei.com/s/' + t
    case '139': return 'https://yun.139.com/shareweb/#/w/i/' + t
    default: return ''
  }
}

async function loadShares() {
  const ext = (host.runtime && typeof host.runtime.ext === 'string' ? host.runtime.ext : '').trim()
  if (!ext) throw new Error('parse: 分享配置为空，请检查 ext 指向的 share.json')
  let data
  if (ext.startsWith('{')) {
    data = JSON.parse(ext)
  } else if (/^https?:\/\//i.test(ext)) {
    const res = JSON.parse(await host.http.raw('GET', ext, { headers: { 'User-Agent': UA }, timeoutMs: 12000 }))
    if (!res || res.status < 200 || res.status >= 400) throw new Error('network: 无法读取 share.json')
    data = JSON.parse(res.body)
  } else {
    throw new Error('parse: 暂不支持本地路径 share.json')
  }
  const shares = (data && typeof data.shares === 'object' && data.shares) || {}
  const groups = new Map()
  for (const [panKey, list] of Object.entries(shares)) {
    if (!Array.isArray(list)) continue
    const items = []
    for (const raw of list) {
      const line = String(raw || '').trim()
      if (!line) continue
      const sp = line.indexOf(' ')
      const first = (sp > 0 ? line.slice(0, sp) : line).trim()
      const title = (sp > 0 ? line.slice(sp + 1) : first).trim() || first
      if (first === 'self') continue
      const url = buildShareUrl(panKey, first)
      if (!url) continue
      items.push({ id: encodeURIComponent(panKey + '|' + url + '|' + title), title, url, panKey })
    }
    if (items.length) groups.set(panKey, items)
  }
  return groups
}

globalThis.plugin = {
  id: 'csp-pan-share',
  capabilities: { vod: true, search: true },
  async home() {
    if (!(host.runtime && typeof host.runtime.ext === 'string' && host.runtime.ext.trim())) return []
    const groups = await loadShares()
    const shelves = []
    for (const [key, items] of groups.entries()) {
      shelves.push({
        id: key,
        title: PAN_LABELS[key] || key,
        source: { type: 'category', categoryId: key },
        items: items.slice(0, 30).map(x => ({ id: x.id, title: x.title, kind: 'collection' })),
      })
      if (shelves.length >= 6) break
    }
    return shelves
  },
  async categories() {
    const groups = await loadShares()
    return Array.from(groups.keys()).map(k => ({ id: k, name: PAN_LABELS[k] || k }))
  },
  async list({ categoryId = 'quark', page = 1 } = {}) {
    const groups = await loadShares()
    const all = groups.get(categoryId) || groups.values().next().value || []
    const size = 40
    const pg = Math.max(1, Number(page) || 1)
    const slice = all.slice((pg - 1) * size, pg * size)
    return {
      items: slice.map(x => ({ id: x.id, title: x.title, kind: 'collection' })),
      page: pg,
      pageCount: Math.max(1, Math.ceil(all.length / size)),
      total: all.length,
    }
  },
  async search(keyword, page = 1) {
    if (!(host.runtime && typeof host.runtime.ext === 'string' && host.runtime.ext.trim())) {
      return { items: [], page: 1, pageCount: 0, total: 0 }
    }
    const q = String(keyword || '').trim().toLowerCase()
    if (!q) return { items: [], page: 1, pageCount: 0, total: 0 }
    const groups = await loadShares()
    const hits = []
    for (const items of groups.values()) {
      for (const x of items) {
        if (x.title.toLowerCase().includes(q)) hits.push(x)
      }
    }
    const size = 40
    const pg = Math.max(1, Number(page) || 1)
    return {
      items: hits.slice((pg - 1) * size, pg * size).map(x => ({ id: x.id, title: x.title, kind: 'collection' })),
      page: pg,
      pageCount: Math.max(1, Math.ceil(hits.length / size)),
      total: hits.length,
    }
  },
  async detail(id) {
    const raw = decodeURIComponent(String(id || ''))
    const parts = raw.split('|')
    const panKey = parts[0] || 'pan'
    const url = parts[1] || ''
    const title = parts.slice(2).join('|') || '网盘分享'
    if (!/^https?:\/\//i.test(url)) throw new Error('not_found: 无效的分享条目')
    const lineName = PAN_LABELS[panKey] || '网盘分享'
    return {
      id: String(id),
      title,
      kind: 'collection',
      sources: [{ code: panKey, title: lineName, count: 1 }],
      episodes: [{ id: url, title, order: 1, flag: panKey }],
    }
  },
  async resolve(id, req = {}) {
    const target = String((req && (req.episodeId || req.episode_id)) || id || '')
    if (/^https?:\/\//i.test(target)) {
      return [{ url: target, kind: 'web_embed', label: '网盘分享（需安装对应网盘插件）' }]
    }
    throw new Error('unsupported: 请安装对应网盘插件以播放分享内容')
  },
}
