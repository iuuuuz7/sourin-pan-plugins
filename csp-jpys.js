/**
 * @id csp-jpys
 * @name 金牌影视（Jpys）
 * @type vod
 * @version 1.0.0
 * @csp Jpys
 * @description 适配 TVBox 订阅中的 csp_Jpys，支持 ext 多域名探活与签名接口检索、详情及直链解析。
 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const SIGN_KEY = 'cb808529bae6b6be45ecfab29a4889bc'
const CATS = [
  { id: '1', name: '电影' },
  { id: '2', name: '剧集' },
  { id: '3', name: '综艺' },
  { id: '4', name: '动漫' },
]

function domains() {
  const raw = (host.runtime && typeof host.runtime.ext === 'string' ? host.runtime.ext : '').trim()
  const out = []
  for (const part of raw.split(/[,;\s]+/)) {
    const u = part.trim().replace(/\/+$/, '')
    if (/^https?:\/\//i.test(u) && !out.includes(u)) out.push(u)
  }
  return out
}

function signedHeaders(signQuery) {
  const t = String(Date.now())
  const full = signQuery ? (signQuery + '&key=' + SIGN_KEY + '&t=' + t) : ('key=' + SIGN_KEY + '&t=' + t)
  const sign = host.util.sha1(host.util.md5(full))
  return {
    'User-Agent': UA,
    sign,
    T: t,
    Deviceid: '550e8400-e29b-41d4-a716-446655440000',
  }
}

async function apiGet(path, signQuery) {
  const list = domains()
  if (!list.length) throw new Error('parse: 订阅缺少 Jpys 域名配置')
  const errors = []
  for (const base of list) {
    try {
      const h = signedHeaders(signQuery)
      h.Referer = base + '/'
      const res = JSON.parse(await host.http.raw('GET', base + path, { headers: h, timeoutMs: 8000 }))
      if (res && res.status >= 200 && res.status < 300) {
        const obj = JSON.parse(res.body)
        if (obj && (obj.code === 200 || obj.data)) return obj.data
      }
      errors.push(base + ' HTTP ' + (res && res.status))
    } catch (e) {
      errors.push(base + ' ' + String(e && e.message ? e.message : e))
    }
  }
  throw new Error('network: Jpys 所有域名不可用（' + errors.slice(0, 2).join('；') + '）')
}

function mapVod(r) {
  return {
    id: String(r.vodId || r.id || ''),
    title: String(r.vodName || r.name || ''),
    cover: r.vodPic || undefined,
    subtitle: r.vodRemarks || r.vodClass || undefined,
    kind: 'movie',
  }
}

globalThis.plugin = {
  id: 'csp-jpys',
  capabilities: { vod: true, search: true },
  categories: CATS,
  async home() {
    if (!domains().length) return []
    const data = await apiGet('/api/mw-movie/anonymous/video/list?type1=1&pageNum=1&area=&year=', 'area=&pageNum=1&type1=1&year=')
    const items = ((data && data.list) || []).map(mapVod).filter(x => x.id && x.title)
    return [{ id: '1', title: '电影', source: { type: 'category', categoryId: '1' }, items }]
  },
  async list({ categoryId = '1', page = 1 } = {}) {
    const tid = String(categoryId || '1')
    const pg = Math.max(1, Number(page) || 1)
    const data = await apiGet(
      '/api/mw-movie/anonymous/video/list?type1=' + encodeURIComponent(tid) + '&pageNum=' + pg + '&area=&year=',
      'area=&pageNum=' + pg + '&type1=' + tid + '&year='
    )
    const items = ((data && data.list) || []).map(mapVod).filter(x => x.id && x.title)
    return { items, page: pg, pageCount: Number(data && data.totalPage) || pg, total: Number(data && data.totalCount) || items.length }
  },
  async search(keyword, page = 1) {
    if (!domains().length) return { items: [], page: 1, pageCount: 0, total: 0 }
    const q = String(keyword || '').trim()
    if (!q) return { items: [], page: 1, pageCount: 0, total: 0 }
    const pg = Math.max(1, Number(page) || 1)
    const data = await apiGet(
      '/api/mw-movie/anonymous/video/searchByWordPageable?keyword=' + encodeURIComponent(q) + '&pageNum=' + pg + '&pageSize=24',
      'keyword=' + q + '&pageNum=' + pg + '&pageSize=24'
    )
    const items = ((data && data.list) || []).map(mapVod).filter(x => x.id && x.title)
    return { items, page: pg, pageCount: Number(data && data.totalPage) || pg, total: Number(data && data.totalCount) || items.length }
  },
  async detail(id) {
    const vid = String(id || '').trim()
    const data = await apiGet('/api/mw-movie/anonymous/video/detail?id=' + encodeURIComponent(vid), 'id=' + vid)
    if (!data) throw new Error('not_found: 未找到详情')
    const eps = ((data.episodeList) || []).map((e, i) => ({
      id: vid + '|' + String(e.nid || e.id || (i + 1)),
      title: String(e.name || ('第' + (i + 1) + '集')),
      order: i + 1,
      flag: 'jpys',
    }))
    return {
      id: vid,
      title: String(data.vodName || ''),
      cover: data.vodPic || undefined,
      description: data.vodContent || undefined,
      kind: eps.length > 1 ? 'series' : 'movie',
      sources: [{ code: 'jpys', title: '金牌线路', count: eps.length }],
      episodes: eps,
    }
  },
  async resolve(id, req = {}) {
    const target = (req && (req.episodeId || req.episode_id)) || id
    const [vid, nid] = String(target || '').split('|')
    if (!vid || !nid) throw new Error('not_found: 缺少集数 ID')
    const data = await apiGet(
      '/api/mw-movie/anonymous/v2/video/episode/url?clientType=1&id=' + encodeURIComponent(vid) + '&nid=' + encodeURIComponent(nid),
      'clientType=1&id=' + vid + '&nid=' + nid
    )
    const list = (data && Array.isArray(data.list)) ? data.list : []
    const streams = list.filter(x => x && /^https?:\/\//i.test(String(x.url || ''))).map(x => ({
      url: String(x.url),
      kind: /\.m3u8(?:\?|$)/i.test(String(x.url)) ? 'hls' : 'mp4',
      label: String(x.resolutionName || '标清'),
      headers: { 'User-Agent': UA },
      notWebReady: true,
    }))
    if (!streams.length) throw new Error('not_found: 未返回有效播放地址')
    return streams
  },
}
