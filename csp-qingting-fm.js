/**
 * @id csp-qingting-fm
 * @name 蜻蜓 FM 电台（QingtingFM）
 * @type vod
 * @version 1.0.0
 * @csp QingtingFM
 * @description 适配 TVBox 订阅中的 csp_QingtingFM，提供全国电台分类、搜索与实时音频流播放。
 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const REF = 'https://www.qtfm.cn'
const CATS = [
  { id: '433', name: '国家台' },
  { id: '3', name: '北京' },
  { id: '83', name: '上海' },
  { id: '217', name: '广东' },
  { id: '545', name: '音乐台' },
  { id: '436', name: '戏曲曲艺' },
]

async function gql(query) {
  const res = JSON.parse(await host.http.raw('POST', 'https://webbff.qtfm.cn/www', {
    headers: { 'User-Agent': UA, Referer: REF, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
    timeoutMs: 10000,
  }))
  if (!res || res.status < 200 || res.status >= 400) throw new Error('network: 蜻蜓 FM 请求失败')
  return JSON.parse(res.body)
}

async function listCat(cid, page) {
  const pg = Math.max(1, Number(page) || 1)
  const data = await gql('{\n  radioPage(cid:' + Number(cid) + ', page:' + pg + '){\n    contents\n  }\n}')
  const items = ((data && data.data && data.data.radioPage && data.data.radioPage.contents && data.data.radioPage.contents.items) || [])
    .map(r => ({
      id: String(r.id),
      title: String(r.title || ''),
      cover: r.imgUrl || undefined,
      subtitle: r.desc || undefined,
      kind: 'movie',
    }))
    .filter(r => r.id && r.title)
  return { items, page: pg, pageCount: items.length >= 10 ? pg + 1 : pg }
}

globalThis.plugin = {
  id: 'csp-qingting-fm',
  capabilities: { vod: true, search: true },
  categories: CATS,
  async home() {
    const res = await listCat(CATS[0].id, 1)
    return [{ id: CATS[0].id, title: CATS[0].name, source: { type: 'category', categoryId: CATS[0].id }, items: res.items }]
  },
  async list({ categoryId = '433', page = 1 } = {}) {
    return listCat(categoryId || '433', page)
  },
  async search(keyword, page = 1) {
    const q = String(keyword || '').trim().replace(/"/g, '')
    if (!q) return { items: [], page: 1, pageCount: 0, total: 0 }
    const pg = Math.max(1, Number(page) || 1)
    const data = await gql('{ searchResultsPage(keyword:"' + q + '", page:' + pg + ', include:"channel_live") { searchData } }')
    const rows = (data && data.data && data.data.searchResultsPage && data.data.searchResultsPage.searchData) || []
    const items = rows.map(r => ({
      id: String(r.id),
      title: String(r.title || ''),
      cover: r.cover || undefined,
      subtitle: r.description || undefined,
      kind: 'movie',
    })).filter(r => r.id && r.title)
    return { items, page: pg, pageCount: items.length >= 10 ? pg + 1 : pg }
  },
  async detail(id) {
    const res = JSON.parse(await host.http.raw('GET', 'https://webapi.qtfm.cn/api/pc/radio/' + encodeURIComponent(String(id)), {
      headers: { 'User-Agent': UA, Referer: REF },
      timeoutMs: 10000,
    }))
    const album = (res && res.status === 200 ? JSON.parse(res.body).album : null) || {}
    const title = album.title || ('电台 ' + id)
    return {
      id: String(id),
      title,
      cover: album.cover || undefined,
      description: album.description || undefined,
      kind: 'movie',
      sources: [{ code: 'radio', title: '蜻蜓直播', count: 1 }],
      episodes: [{ id: String(id), title, order: 1, flag: 'radio' }],
    }
  },
  async resolve(id, req = {}) {
    const rid = String((req && (req.episodeId || req.episode_id)) || id || '').trim()
    if (!/^\d+$/.test(rid)) throw new Error('not_found: 无效电台 ID')
    return [
      {
        url: 'https://lhttp.qingting.fm/live/' + rid + '/64k.mp3',
        kind: 'audio_only',
        label: '蜻蜓 FM 64k',
        headers: { Referer: REF, 'User-Agent': UA },
        notWebReady: true,
      },
      {
        url: 'https://lhttp-hw.qtfm.cn/live/' + rid + '/64k.mp3',
        kind: 'audio_only',
        label: '蜻蜓 FM 备用 64k',
        headers: { Referer: REF, 'User-Agent': UA },
        notWebReady: true,
      },
    ]
  },
}
