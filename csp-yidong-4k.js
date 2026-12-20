/**
 * @id csp-yidong-4k
 * @name 移动 4K 免扫（Yidong4K）
 * @type vod
 * @version 1.0.0
 * @csp Yidong4K
 * @description 适配 TVBox 订阅中的 csp_Yidong4K，获取移动云盘公开分享链接并由中国移动云盘插件免登录展开播放。
 */
const BASE = 'https://vidsite.cloudseekr.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const CATS = [
  { id: '1', name: '电影' },
  { id: '2', name: '剧集' },
  { id: '3', name: '动漫' },
  { id: '4', name: '纪录片' },
  { id: '5', name: '综艺' },
]

function fprint() {
  return host.util.md5('AiNewYiDong4K_' + Date.now() + '_' + Math.floor(Math.random() * 1e9))
}

async function postApi(path, body) {
  const res = JSON.parse(await host.http.raw('POST', BASE + path, {
    headers: {
      Origin: BASE,
      Referer: BASE + '/vid/app/',
      'User-Agent': UA,
      'Content-Type': 'application/json; charset=utf-8',
      Accept: 'application/json, text/plain, */*',
    },
    body: JSON.stringify(body),
    timeoutMs: 10000,
  }))
  if (!res || res.status < 200 || res.status >= 400) throw new Error('network: 移动 4K 接口 HTTP ' + (res && res.status))
  const obj = JSON.parse(res.body)
  if (!obj || String(obj.code) !== '000000') throw new Error('parse: 移动 4K 返回 code=' + (obj && obj.code))
  return obj.data || {}
}

function mapItem(r) {
  return {
    id: String(r.id || ''),
    title: String(r.title || ''),
    cover: r.appCoverUrl || r.coverUrl || undefined,
    subtitle: r.remark || undefined,
    kind: 'collection',
  }
}

globalThis.plugin = {
  id: 'csp-yidong-4k',
  capabilities: { vod: true, search: true },
  categories: CATS,
  async home() {
    const data = await postApi('/vidsite/vs/qryPageColumnVideo', { columnId: 1, cateIdList: [0, 0, 0], pageIndex: 1, pageSize: 18 })
    const items = (Array.isArray(data.list) ? data.list : []).map(mapItem).filter(x => x.id && x.title)
    return [{ id: '1', title: '电影', source: { type: 'category', categoryId: '1' }, items }]
  },
  async list({ categoryId = '1', page = 1 } = {}) {
    const pg = Math.max(1, Number(page) || 1)
    const data = await postApi('/vidsite/vs/qryPageColumnVideo', {
      columnId: Number(categoryId) || 1,
      cateIdList: [0, 0, 0],
      pageIndex: pg,
      pageSize: 18,
    })
    const items = (Array.isArray(data.list) ? data.list : []).map(mapItem).filter(x => x.id && x.title)
    const total = Number(data.total) || items.length
    return { items, page: pg, pageCount: Math.max(pg, Math.ceil(total / 18)), total }
  },
  async search(keyword, page = 1) {
    const q = String(keyword || '').trim()
    if (!q) return { items: [], page: 1, pageCount: 0, total: 0 }
    const pg = Math.max(1, Number(page) || 1)
    const data = await postApi('/vidsite/vs/qryPageColumnVideo', {
      columnId: 0,
      cateIdList: [0, 0, 0],
      pageIndex: pg,
      pageSize: 18,
      searchKey: q,
    })
    const items = (Array.isArray(data.list) ? data.list : []).map(mapItem).filter(x => x.id && x.title)
    const total = Number(data.total) || items.length
    return { items, page: pg, pageCount: Math.max(pg, Math.ceil(total / 18)), total }
  },
  async detail(id) {
    const vid = Number(id)
    const fp = fprint()
    try { await postApi('/vidsite/vs/addAccessRecord', { videoId: vid, fprint: fp }) } catch (_) {}
    const d = await postApi('/vidsite/vs/qryVideoDetail', { videoId: vid, fprint: fp })
    const shareUrl = String(d.resUrl || '').trim()
    if (!/^https?:\/\//i.test(shareUrl)) throw new Error('not_found: 未找到移动云盘分享地址')
    return {
      id: String(id),
      title: String(d.title || ('资源 ' + id)),
      cover: d.appCoverUrl || undefined,
      description: d.remark || undefined,
      kind: 'collection',
      sources: [{ code: '139', title: '移动云盘', count: 1 }],
      episodes: [{ id: shareUrl, title: String(d.title || '移动云盘分享'), order: 1, flag: '139' }],
    }
  },
  async resolve(id, req = {}) {
    const target = String((req && (req.episodeId || req.episode_id)) || id || '')
    if (/^https?:\/\//i.test(target)) {
      return [{ url: target, kind: 'web_embed', label: '移动云盘分享（需启用中国移动云盘插件）' }]
    }
    throw new Error('unsupported: 请启用中国移动云盘插件以展开并播放')
  },
}
