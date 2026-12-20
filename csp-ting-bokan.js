/**
 * @id csp-ting-bokan
 * @name 博看听书（TingBokan）
 * @type vod
 * @version 1.0.0
 * @csp TingBokan
 * @description 适配 TVBox 订阅中的 csp_TingBokan，提供 18 个有声书分类、搜索与直链音频播放。
 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const BASE_API = 'https://api.bookan.com.cn'
const BASE_SEARCH = 'https://es.bookan.com.cn'
const CATS = [
  { id: '1303', name: '故事会' },
  { id: '1304', name: '儿童文学' },
  { id: '1305', name: '少年读物' },
  { id: '1306', name: '文艺少年' },
  { id: '1307', name: '青春励志' },
  { id: '1308', name: '个人提升' },
  { id: '1309', name: '育儿心经' },
  { id: '1310', name: '心理哲学' },
  { id: '1311', name: '家庭健康' },
  { id: '1312', name: '历史小说' },
  { id: '1313', name: '科技科普' },
  { id: '1314', name: '经典必读' },
  { id: '1315', name: '商业财经' },
  { id: '1316', name: '红色岁月' },
  { id: '1317', name: '音乐戏剧' },
  { id: '1318', name: '社会观察' },
  { id: '1319', name: '相声评书' },
  { id: '1320', name: '国学经典' },
]

async function getJson(url) {
  const res = JSON.parse(await host.http.raw('GET', url, { headers: { 'User-Agent': UA }, timeoutMs: 10000 }))
  if (!res || res.status < 200 || res.status >= 400) throw new Error('network: 博看接口 HTTP ' + (res && res.status))
  const obj = JSON.parse(res.body)
  if (!obj || obj.code !== 0) throw new Error('parse: 博看接口返回 code=' + (obj && obj.code))
  return obj.data || {}
}

function mapBook(b) {
  return {
    id: String(b.id || ''),
    title: String(b.name || b.title || ''),
    cover: b.cover || undefined,
    subtitle: (b.extra && b.extra.author) || b.press || undefined,
    kind: 'series',
  }
}

globalThis.plugin = {
  id: 'csp-ting-bokan',
  capabilities: { vod: true, search: true },
  categories: CATS,
  async home() {
    const data = await getJson(BASE_API + '/voice/book/list?instance_id=25304&page=1&category_id=1303&num=24')
    const items = (Array.isArray(data.list) ? data.list : []).map(mapBook).filter(x => x.id && x.title)
    return [{ id: '1303', title: '故事会', source: { type: 'category', categoryId: '1303' }, items }]
  },
  async list({ categoryId = '1303', page = 1 } = {}) {
    const pg = Math.max(1, Number(page) || 1)
    const data = await getJson(BASE_API + '/voice/book/list?instance_id=25304&page=' + pg + '&category_id=' + encodeURIComponent(String(categoryId || '1303')) + '&num=24')
    const items = (Array.isArray(data.list) ? data.list : []).map(mapBook).filter(x => x.id && x.title)
    return { items, page: pg, pageCount: Number(data.last_page) || pg }
  },
  async search(keyword, page = 1) {
    const q = String(keyword || '').trim()
    if (!q) return { items: [], page: 1, pageCount: 0, total: 0 }
    const pg = Math.max(1, Number(page) || 1)
    const data = await getJson(BASE_SEARCH + '/api/v3/voice/book?instanceId=25304&keyword=' + encodeURIComponent(q) + '&pageNum=' + pg + '&limitNum=20')
    const items = (Array.isArray(data.list) ? data.list : []).map(mapBook).filter(x => x.id && x.title)
    return { items, page: pg, pageCount: Number(data.last_page) || pg }
  },
  async detail(id) {
    const data = await getJson(BASE_API + '/voice/album/units?album_id=' + encodeURIComponent(String(id)) + '&page=1&num=200&order=1')
    const units = Array.isArray(data.list) ? data.list : []
    const eps = units.filter(u => u && typeof u.file === 'string' && /^https?:\/\//i.test(u.file)).map((u, i) => ({
      id: u.file,
      title: String(u.title || ('第 ' + (i + 1) + ' 集')),
      order: i + 1,
      flag: 'bokan',
    }))
    if (!eps.length) throw new Error('not_found: 该专辑暂无可播放音频')
    return {
      id: String(id),
      title: eps[0].title.replace(/^\d+\.\s*/, ''),
      kind: 'series',
      sources: [{ code: 'bokan', title: '博看听书', count: eps.length }],
      episodes: eps,
    }
  },
  async resolve(id, req = {}) {
    const url = String((req && (req.episodeId || req.episode_id)) || id || '').trim()
    if (!/^https?:\/\//i.test(url)) throw new Error('not_found: 无效音频地址')
    return [{ url, kind: 'audio_only', label: '博看听书', headers: { 'User-Agent': UA } }]
  },
}
