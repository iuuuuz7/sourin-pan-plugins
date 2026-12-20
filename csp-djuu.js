/**
 * @id csp-djuu
 * @name DJ 呦呦音乐（Djuu）
 * @type vod
 * @version 1.0.0
 * @csp Djuu
 * @description 适配 TVBox 订阅中的 csp_Djuu，提供 DJ 舞曲分类、搜索与音频直链播放。
 */
const BASE = 'https://m.djuu.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const CATS = [
  { id: '115', name: '中文舞曲' },
  { id: '116', name: '英文舞曲' },
  { id: '117', name: '电音慢摇' },
  { id: '118', name: '车载串烧' },
  { id: '119', name: '抖音热歌' },
]

function clean(s) {
  return String(s || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
}

async function getHtml(path) {
  const res = JSON.parse(await host.http.raw('GET', BASE + path, { headers: { 'User-Agent': UA, Referer: BASE + '/' }, timeoutMs: 10000 }))
  if (!res || res.status < 200 || res.status >= 400) throw new Error('network: Djuu HTTP ' + (res && res.status))
  return res.body || ''
}

function parseTracks(html) {
  const out = []
  const seen = new Set()
  const parts = html.split(/class=["'][^"']*djuu-list-item[^"']*["']/i).slice(1)
  for (const seg of parts) {
    const chunk = seg.slice(0, 1200)
    const idM = /(?:data-bs-id=["']|playone\(['"]|\/play\/)(\d+)/i.exec(chunk)
    if (!idM) continue
    const id = idM[1]
    if (seen.has(id)) continue
    const titleM = /<span[^>]*>([\s\S]*?)<\/span>/i.exec(chunk) || /title=["']([^"']+)["']/i.exec(chunk)
    const title = titleM ? clean(titleM[1]) : ('DJ ' + id)
    if (!title) continue
    seen.add(id)
    out.push({ id, title, kind: 'movie' })
    if (out.length >= 40) break
  }
  return out
}

globalThis.plugin = {
  id: 'csp-djuu',
  capabilities: { vod: true, search: true },
  categories: CATS,
  async home() {
    const html = await getHtml('/djlist/115_0_1_1.html')
    return [{ id: '115', title: '中文舞曲', source: { type: 'category', categoryId: '115' }, items: parseTracks(html) }]
  },
  async list({ categoryId = '115', page = 1 } = {}) {
    const pg = Math.max(1, Number(page) || 1)
    const html = await getHtml('/djlist/' + encodeURIComponent(String(categoryId || '115')) + '_0_1_' + pg + '.html')
    const items = parseTracks(html)
    return { items, page: pg, pageCount: items.length >= 15 ? pg + 1 : pg }
  },
  async search(keyword, page = 1) {
    const q = String(keyword || '').trim()
    if (!q) return { items: [], page: 1, pageCount: 0, total: 0 }
    const pg = Math.max(1, Number(page) || 1)
    const html = await getHtml('/search?musicname=' + encodeURIComponent(q) + '&page=' + pg)
    const items = parseTracks(html)
    return { items, page: pg, pageCount: items.length >= 10 ? pg + 1 : pg }
  },
  async detail(id) {
    const html = await getHtml('/play/' + encodeURIComponent(String(id)) + '.html')
    const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
    const title = t ? clean(t[1]).split('-')[0].trim() : ('DJ ' + id)
    return {
      id: String(id),
      title,
      kind: 'movie',
      sources: [{ code: 'djuu', title: 'DJ 呦呦网', count: 1 }],
      episodes: [{ id: String(id), title, order: 1, flag: 'djuu' }],
    }
  },
  async resolve(id, req = {}) {
    const tid = String((req && (req.episodeId || req.episode_id)) || id || '').trim()
    const res = JSON.parse(await host.http.raw('POST', BASE + '/play/music', {
      headers: { 'User-Agent': UA, Referer: BASE + '/play/' + tid + '.html', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'id=' + encodeURIComponent(tid),
      timeoutMs: 10000,
    }))
    if (!res || res.status < 200 || res.status >= 400) throw new Error('network: DJ 取流失败')
    const obj = JSON.parse(res.body)
    const url = (obj && obj.data && (obj.data.url || obj.data.playUrl)) || ''
    if (!/^https?:\/\//i.test(url)) throw new Error('not_found: 未获取到 DJ 音频地址')
    return [{ url, kind: 'audio_only', label: 'DJ 音频', headers: { Referer: BASE + '/', 'User-Agent': UA } }]
  },
}
