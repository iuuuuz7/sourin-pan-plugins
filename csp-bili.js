/**
 * @id csp-bili
 * @name 哔哩哔哩视频（Bili / BiliYS）
 * @type vod
 * @version 1.0.0
 * @csp Bili,BiliYS
 * @description 适配 TVBox 订阅中的 csp_Bili 与 csp_BiliYS，支持专题 JSON、公开关键词检索、分 P 详情与 MP4 直链播放（自动附带 Referer）。
 */
const API = 'https://api.bilibili.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const REFERER = 'https://www.bilibili.com/'

const MIXIN_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
  22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
]

const DEFAULT_CATS = [
  { id: '热门电影', name: '电影' },
  { id: '纪录片 4K', name: '纪录片' },
  { id: '国创 动漫', name: '国创动漫' },
  { id: '音乐 MV', name: '音乐' },
  { id: '科普 知识', name: '知识' },
  { id: '科技 数码', name: '科技' },
]

function parseExt() {
  const raw = (host.runtime && typeof host.runtime.ext === 'string' ? host.runtime.ext : '').trim()
  if (!raw) return {}
  if (raw.startsWith('{')) {
    try { return JSON.parse(raw) } catch (_) { return {} }
  }
  if (/^https?:\/\//i.test(raw)) return { json: raw }
  return { n: raw }
}

function getCookie() {
  const ext = parseExt()
  const c = (host.config.getString('cookie', '') || '').trim()
  if (c) return c
  return typeof ext.cookie === 'string' ? ext.cookie.trim() : ''
}

let cachedBuvid3 = ''

async function ensureBuvid3() {
  if (cachedBuvid3) return cachedBuvid3
  try {
    const res = JSON.parse(await host.http.raw('GET', API + '/x/frontend/finger/spi', { headers: { 'User-Agent': UA, Referer: REFERER }, timeoutMs: 8000 }))
    if (res && res.status >= 200 && res.status < 400) {
      const body = JSON.parse(res.body)
      const b3 = body && body.data && body.data.b_3
      if (typeof b3 === 'string' && b3) cachedBuvid3 = b3
    }
  } catch (_) {}
  return cachedBuvid3
}

function headers(extraCookie) {
  const h = { 'User-Agent': UA, Referer: REFERER, Origin: 'https://www.bilibili.com' }
  const ck = getCookie()
  if (ck && ck.includes('=') && !ck.startsWith('http')) h.Cookie = ck
  else if (extraCookie) h.Cookie = extraCookie
  return h
}

async function getJson(url, extraCookie) {
  const res = JSON.parse(await host.http.raw('GET', url, { headers: headers(extraCookie), timeoutMs: 12000 }))
  if (!res || res.status < 200 || res.status >= 400) throw new Error('network: B站接口 HTTP ' + (res && res.status))
  return JSON.parse(res.body)
}

async function wbiMixinKey() {
  const nav = await getJson(API + '/x/web-interface/nav')
  const img = (nav && nav.data && nav.data.wbi_img && nav.data.wbi_img.img_url) || ''
  const sub = (nav && nav.data && nav.data.wbi_img && nav.data.wbi_img.sub_url) || ''
  const stem = (u) => {
    const p = u.split('/').pop() || ''
    const dot = p.indexOf('.')
    return dot > 0 ? p.slice(0, dot) : p
  }
  const orig = stem(img) + stem(sub)
  if (orig.length < 64) return ''
  let key = ''
  for (let i = 0; i < 32; i++) key += orig[MIXIN_TAB[i]]
  return key
}

function signWbi(params, mixinKey) {
  const copy = { ...params, wts: String(Math.floor(Date.now() / 1000)) }
  const keys = Object.keys(copy).sort()
  const qs = keys.map(k => {
    const v = String(copy[k]).replace(/[!'()*]/g, '')
    return encodeURIComponent(k) + '=' + encodeURIComponent(v)
  }).join('&')
  if (!mixinKey) return qs
  const rid = host.util.md5(qs + mixinKey)
  return qs + '&w_rid=' + rid
}

function cleanTitle(s) {
  return String(s || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim()
}

function normPic(u) {
  const s = String(u || '').trim()
  if (!s) return undefined
  if (s.startsWith('//')) return 'https:' + s
  return s
}

async function loadDirectoryCats() {
  const ext = parseExt()
  if (ext.json && /^https?:\/\//i.test(ext.json)) {
    try {
      const res = JSON.parse(await host.http.raw('GET', ext.json, { headers: { 'User-Agent': UA }, timeoutMs: 10000 }))
      if (res && res.status >= 200 && res.status < 400) {
        const obj = JSON.parse(res.body)
        if (Array.isArray(obj.class) && obj.class.length) {
          return obj.class
            .map(c => ({ id: String(c.type_id || c.type_name || '').trim(), name: String(c.type_name || c.type_id || '').trim() }))
            .filter(c => c.id && c.name && !/^(我的关注|历史记录|最新动态|其他分区)$/.test(c.id))
            .slice(0, 24)
        }
      }
    } catch (_) {}
  }
  if (ext.n && typeof ext.n === 'string' && ext.n.trim()) {
    const theme = ext.n.trim()
    return [
      { id: theme, name: theme },
      { id: theme + ' 精选', name: '精选' },
      { id: theme + ' 合集', name: '合集' },
    ]
  }
  return DEFAULT_CATS
}

async function searchVideos(kw, page) {
  const pg = Math.max(1, Number(page) || 1)
  const b3 = await ensureBuvid3()
  const ck = b3 ? ('buvid3=' + b3) : ''
  const mixin = await wbiMixinKey().catch(() => '')
  const params = { search_type: 'video', keyword: kw, page: String(pg), page_size: '24' }
  const qs = signWbi(params, mixin)
  let body = await getJson(API + '/x/web-interface/wbi/search/type?' + qs, ck).catch(() => null)
  if (!body || body.code !== 0) {
    body = await getJson(API + '/x/web-interface/search/type?search_type=video&keyword=' + encodeURIComponent(kw) + '&page=' + pg, ck)
  }
  if (!body || body.code !== 0) throw new Error('network: B站检索受限（code=' + (body && body.code) + '）')
  const rows = (body.data && Array.isArray(body.data.result) ? body.data.result : [])
  const items = []
  for (const r of rows) {
    const bvid = String(r.bvid || '').trim()
    if (!bvid) continue
    items.push({
      id: bvid,
      title: cleanTitle(r.title),
      cover: normPic(r.pic),
      subtitle: [r.author, r.duration].filter(Boolean).join(' · ') || undefined,
      kind: 'movie',
    })
  }
  const numPages = Number(body.data && body.data.numPages) || pg
  return { items, page: pg, pageCount: Math.max(pg, numPages), total: Number(body.data && body.data.numResults) || items.length }
}

globalThis.plugin = {
  id: 'csp-bili',
  capabilities: { vod: true, search: true },
  config: [
    {
      key: 'cookie',
      kind: 'text',
      label: 'B站 Cookie（可选）',
      default: '',
      placeholder: '留空可使用匿名检索与基础清晰度',
    },
  ],
  async home() {
    const cats = await loadDirectoryCats()
    const first = cats[0] || DEFAULT_CATS[0]
    const page = await searchVideos(first.id, 1)
    return [{
      id: first.id,
      title: first.name,
      source: { type: 'category', categoryId: first.id },
      items: page.items,
    }]
  },
  async categories() {
    return loadDirectoryCats()
  },
  async list({ categoryId = '热门电影', page = 1 } = {}) {
    return searchVideos(String(categoryId || '热门电影'), page)
  },
  async search(keyword, page = 1) {
    const q = String(keyword || '').trim()
    if (!q) return { items: [], page: 1, pageCount: 0, total: 0 }
    return searchVideos(q, page)
  },
  async detail(id) {
    const raw = String(id || '').trim()
    const query = /^bv/i.test(raw) ? ('bvid=' + encodeURIComponent(raw)) : ('aid=' + encodeURIComponent(raw.replace(/^av/i, '')))
    const res = await getJson(API + '/x/web-interface/view?' + query)
    if (!res || res.code !== 0 || !res.data) throw new Error('not_found: 未找到该 B站视频')
    const d = res.data
    const bvid = d.bvid || raw
    const pages = Array.isArray(d.pages) && d.pages.length ? d.pages : [{ cid: d.cid, part: d.title }]
    const episodes = pages.filter(p => p && p.cid).map((p, i) => ({
      id: bvid + '|' + p.cid,
      title: pages.length <= 1 ? (d.title || '正片') : ('P' + (i + 1) + ' ' + (p.part || '')).trim(),
      order: i + 1,
      flag: 'bili',
    }))
    return {
      id: bvid,
      title: d.title || bvid,
      cover: normPic(d.pic),
      description: d.desc || undefined,
      kind: episodes.length > 1 ? 'series' : 'movie',
      sources: [{ code: 'bili', title: '哔哩哔哩', count: episodes.length }],
      episodes,
    }
  },
  async resolve(id, req = {}) {
    const target = (req && (req.episodeId || req.episode_id)) || id
    const [bvid, cid] = String(target || '').split('|')
    if (!bvid || !cid) throw new Error('not_found: 缺少视频标识')
    const mixin = await wbiMixinKey().catch(() => '')
    const qs = signWbi({ bvid, cid, qn: '80', fnval: '1', fourk: '1', platform: 'html5', high_quality: '1' }, mixin)
    const res = await getJson(API + '/x/player/wbi/playurl?' + qs)
      .catch(() => getJson(API + '/x/player/playurl?bvid=' + encodeURIComponent(bvid) + '&cid=' + encodeURIComponent(cid) + '&qn=64&fnval=1'))
    const durl = (res && res.data && Array.isArray(res.data.durl)) ? res.data.durl : []
    const out = []
    for (const seg of durl) {
      if (seg && typeof seg.url === 'string' && /^https?:\/\//i.test(seg.url)) {
        out.push({
          url: seg.url,
          kind: /\.m3u8(?:\?|$)/i.test(seg.url) ? 'hls' : 'mp4',
          label: 'B站直链',
          headers: { Referer: REFERER, 'User-Agent': UA },
          notWebReady: true,
        })
      }
    }
    if (!out.length) throw new Error('not_found: 未获取到 B站可播放直链')
    return out
  },
}
