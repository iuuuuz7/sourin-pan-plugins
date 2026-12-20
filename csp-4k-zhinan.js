/**
 * @id csp-4k-zhinan
 * @name 4K 指南网盘站（4KZhinan）
 * @type vod
 * @version 1.0.0
 * @csp 4KZhinan
 * @description 适配 TVBox 订阅中的 csp_4KZhinan（OneNav / WordPress 4K 网盘资源站），解析详情中的网盘分享链接并交由网盘插件展开播放。
 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const SHARE_URL_RE = /https?:\/\/(?:[a-zA-Z0-9-]+\.)*(?:pan\.quark\.cn|drive\.uc\.cn|pan\.baidu\.com|www\.123pan\.com|123pan\.com|www\.123684\.com|yun\.139\.com|www\.guangyapan\.com|cloud\.189\.cn|www\.alipan\.com|115\.com|115cdn\.com|pan\.xunlei\.com)\/[^\s"'<>\\]+/gi

function siteBase() {
  const raw = (host.runtime && typeof host.runtime.ext === 'string' ? host.runtime.ext : '').trim()
  if (raw) {
    try {
      const obj = JSON.parse(raw)
      if (obj && Array.isArray(obj.site) && obj.site[0]) return String(obj.site[0]).replace(/\/+$/, '')
      if (obj && typeof obj.site === 'string') return obj.site.replace(/\/+$/, '')
    } catch (_) {
      const m = /https?:\/\/[^\s"',;\]}]+/i.exec(raw)
      if (m) return m[0].replace(/\/+$/, '')
    }
  }
  return 'https://4kzn.cc'
}

function decodeHtml(s) {
  return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}

async function getHtml(pathOrUrl) {
  const base = siteBase()
  const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : (base + pathOrUrl)
  const res = JSON.parse(await host.http.raw('GET', url, { headers: { 'User-Agent': UA, Referer: base + '/' }, timeoutMs: 12000 }))
  if (!res || res.status < 200 || res.status >= 400) throw new Error('network: 站点返回 HTTP ' + (res && res.status))
  return { html: res.body || '', base }
}

function parseArticles(html, base) {
  const out = []
  const seen = new Set()
  const parts = html.split(/<article\b/i).slice(1)
  for (const seg of parts) {
    const chunk = seg.slice(0, 3500)
    const link = /href=["']([^"']*\/book\/\d+\.html)["']/i.exec(chunk)
    if (!link) continue
    const href = /^https?:\/\//i.test(link[1]) ? link[1] : (base + (link[1].startsWith('/') ? '' : '/') + link[1])
    if (seen.has(href)) continue
    const h3 = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(chunk)
    const titleAttr = /title=["']([^"']+)["']/i.exec(chunk)
    const title = decodeHtml((h3 && h3[1]) || (titleAttr && titleAttr[1]) || '')
    if (!title) continue
    const img = /(?:data-src|data-original|src)=["'](https?:\/\/[^"']+)["']/i.exec(chunk)
    seen.add(href)
    out.push({ id: encodeURIComponent(href), title, cover: img ? img[1] : undefined, kind: 'movie' })
    if (out.length >= 50) break
  }
  return out
}

function parseCats(html) {
  const seen = new Set()
  const out = []
  const re = /href=["'][^"']*(\/books\/[a-zA-Z0-9_-]+)\/?["'][^>]*>([\s\S]*?)<\/a>/gi
  let m
  while ((m = re.exec(html))) {
    const id = m[1]
    const name = decodeHtml(m[2])
    if (!id || !name || name.length > 18 || seen.has(id)) continue
    seen.add(id)
    out.push({ id, name })
    if (out.length >= 12) break
  }
  return out.length ? out : [{ id: '/books/zuixin', name: '最新' }]
}

globalThis.plugin = {
  id: 'csp-4k-zhinan',
  capabilities: { vod: true, search: true },
  async home() {
    const { html, base } = await getHtml('/')
    const cats = parseCats(html)
    const items = parseArticles(html, base)
    return [{ id: cats[0].id, title: cats[0].name, source: { type: 'category', categoryId: cats[0].id }, items }]
  },
  async categories() {
    const { html } = await getHtml('/')
    return parseCats(html)
  },
  async list({ categoryId = '/books/zuixin', page = 1 } = {}) {
    const pg = Math.max(1, Number(page) || 1)
    const p = categoryId.replace(/\/+$/, '') + (pg > 1 ? '/page/' + pg + '/' : '')
    const { html, base } = await getHtml(p)
    const items = parseArticles(html, base)
    return { items, page: pg, pageCount: items.length >= 10 ? pg + 1 : pg }
  },
  async search(keyword, page = 1) {
    const q = String(keyword || '').trim()
    if (!q) return { items: [], page: 1, pageCount: 0, total: 0 }
    const pg = Math.max(1, Number(page) || 1)
    const p = (pg > 1 ? '/page/' + pg + '/' : '/') + '?s=' + encodeURIComponent(q)
    const { html, base } = await getHtml(p)
    const items = parseArticles(html, base)
    return { items, page: pg, pageCount: items.length >= 8 ? pg + 1 : pg }
  },
  async detail(id) {
    const url = decodeURIComponent(String(id || ''))
    const { html } = await getHtml(url)
    const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)
    const title = h1 ? decodeHtml(h1[1]) : '4K 资源'
    const links = Array.from(new Set((html.match(SHARE_URL_RE) || []).map(u => u.replace(/[),.;\]}>]+$/, ''))))
    if (!links.length) throw new Error('not_found: 详情页未发现网盘分享链接')
    return {
      id: String(id),
      title,
      kind: 'collection',
      sources: [{ code: 'pan', title: '网盘分享', count: links.length }],
      episodes: links.map((u, i) => ({ id: u, title: '网盘分享 ' + (i + 1), order: i + 1, flag: 'pan' })),
    }
  },
  async resolve(id, req = {}) {
    const target = String((req && (req.episodeId || req.episode_id)) || id || '')
    if (/^https?:\/\//i.test(target)) {
      return [{ url: target, kind: 'web_embed', label: '网盘分享（需安装对应网盘插件）' }]
    }
    throw new Error('unsupported: 请安装对应网盘插件')
  },
}
