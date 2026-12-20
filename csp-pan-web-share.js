/**
 * @id csp-pan-web-share
 * @name 网盘影视分享站（PanWebShare / Wogg / 花卷）
 * @type vod
 * @version 1.0.0
 * @csp PanWebShare,Wogg,HJZhenCai
 * @description 适配 TVBox 订阅中的网盘影视分享类站点（PanWebShare / Wogg / HJZhenCai），解析详情中的网盘分享链接并自动交给已安装的网盘插件展开与播放。
 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const MAX_ITEMS = 60

const SHARE_URL_RE = /https?:\/\/(?:[a-zA-Z0-9-]+\.)*(?:pan\.quark\.cn|drive\.uc\.cn|pan\.baidu\.com|www\.123pan\.com|123pan\.com|www\.123pan\.cn|123pan\.cn|www\.123684\.com|123684\.com|www\.123865\.com|123865\.com|yun\.139\.com|caiyun\.139\.com|www\.guangyapan\.com|app\.guangyapan\.com|guangyapan\.com|cloud\.189\.cn|www\.alipan\.com|www\.aliyundrive\.com|115\.com|115cdn\.com|pan\.xunlei\.com)\/[^\s"'<>\\]+/gi

function decodeHtml(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripTags(s) {
  return decodeHtml(String(s || '').replace(/<[^>]+>/g, ' '))
}

function parseSites() {
  const raw = (host.runtime && typeof host.runtime.ext === 'string' ? host.runtime.ext : '').trim()
  const out = []
  const push = (u) => {
    const s = String(u || '').trim().replace(/\/+$/, '')
    if (/^https?:\/\//i.test(s) && !out.includes(s)) out.push(s)
  }
  if (raw) {
    try {
      const obj = JSON.parse(raw)
      if (obj && Array.isArray(obj.site)) obj.site.forEach(push)
      else if (obj && typeof obj.site === 'string') push(obj.site)
      else if (obj && typeof obj.url === 'string') push(obj.url)
    } catch (_) {
      const matches = raw.match(/https?:\/\/[^\s"',;\]}]+/gi) || []
      matches.forEach(push)
    }
  }
  return out
}

function absUrl(src, base) {
  const s = decodeHtml(src)
  if (!s || s.startsWith('data:')) return ''
  if (/^https?:\/\//i.test(s)) return s
  if (s.startsWith('//')) return 'https:' + s
  const origin = base.split('/').slice(0, 3).join('/')
  return s.startsWith('/') ? origin + s : origin + '/' + s
}

function orderedSites() {
  const sites = parseSites()
  const key = 'lastOk:' + sites.join('|')
  const last = (host.store.get(key) || '').trim()
  if (last && sites.includes(last)) {
    return [last, ...sites.filter(s => s !== last)]
  }
  return sites
}

function rememberSite(sites, okBase) {
  try { host.store.set('lastOk:' + sites.join('|'), okBase) } catch (_) {}
}

async function fetchHtml(pathOrUrl) {
  const rawSites = parseSites()
  const sites = orderedSites()
  if (!sites.length) throw new Error('parse: 订阅站点缺少 site 地址配置')
  const errors = []
  for (const base of sites) {
    const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : (base + pathOrUrl)
    try {
      const res = JSON.parse(await host.http.raw('GET', url, {
        headers: { 'User-Agent': UA, Referer: base + '/' },
        timeoutMs: 4500,
      }))
      if (res && res.status >= 200 && res.status < 400 && typeof res.body === 'string' && res.body.length > 200) {
        rememberSite(rawSites, base)
        return { html: res.body, base, url: res.url || url }
      }
      errors.push(base + ' HTTP ' + (res && res.status ? res.status : 'err'))
    } catch (e) {
      errors.push(base + ' ' + String(e && e.message ? e.message : e))
    }
  }
  throw new Error('network: 所有镜像均不可达（' + errors.slice(0, 2).join('；') + '）')
}

function detectStyle(html) {
  if (/\/voddetail\/\d+\.html/i.test(html) || /\/vodshow\//i.test(html)) return 'wogg'
  return 'maccms'
}

function parseCategories(html) {
  const seen = new Set()
  const out = []
  const re = /<a\b[^>]*href=["'][^"']*?(?:\/index\.php\/vod\/(?:show|type)\/id\/|\/vod(?:type|show)\/)(\d+)(?:[.\/?#-][^"']*)?["'][^>]*>([\s\S]*?)<\/a>/gi
  let m
  while ((m = re.exec(html))) {
    const id = m[1]
    const name = stripTags(m[2])
    if (!id || !name || name.length > 24 || seen.has(id)) continue
    if (/^(首页|主页|留言|求片|APP|下载|专题|排行|登录|注册)$/i.test(name)) continue
    seen.add(id)
    out.push({ id, name })
    if (out.length >= 16) break
  }
  return out
}

function parseCards(html, base) {
  const out = []
  const seen = new Set()
  const blocks = html.split(/<div\b[^>]*class=["'][^"']*\b(?:module-item|module-card-item|module-search-item)\b[^"']*["'][^>]*>/i).slice(1)
  for (const seg of blocks) {
    const chunk = seg.slice(0, 2800)
    const idMatch = /(?:\/index\.php\/vod\/detail\/id\/|\/voddetail\/)(\d+)\.html/i.exec(chunk)
    if (!idMatch) continue
    const id = idMatch[1]
    if (seen.has(id)) continue
    let title = ''
    const tAttr = /title=["']([^"']+)["']/i.exec(chunk)
    if (tAttr) title = decodeHtml(tAttr[1])
    if (!title) {
      const aText = /<a\b[^>]*href=["'][^"']*(?:detail\/id\/|voddetail\/)\d+\.html["'][^>]*>([\s\S]*?)<\/a>/i.exec(chunk)
      if (aText) title = stripTags(aText[1])
    }
    title = title.replace(/^(?:立刻播放|立即播放)[:：\s·-]*/, '').trim()
    if (!title) continue
    const imgMatch = /(?:data-original|data-src|src)=["']([^"']+)["']/i.exec(chunk)
    const cover = imgMatch ? absUrl(imgMatch[1], base) : ''
    const noteMatch = /class=["'][^"']*\b(?:module-item-text|module-item-note|video-serial)\b[^"']*["'][^>]*>([\s\S]*?)<\//i.exec(chunk)
    const subtitle = noteMatch ? stripTags(noteMatch[1]) : ''
    seen.add(id)
    out.push({
      id,
      title,
      cover: cover || undefined,
      subtitle: subtitle || undefined,
      kind: 'movie',
    })
    if (out.length >= MAX_ITEMS) break
  }
  return out
}

function panLineName(url) {
  const u = url.toLowerCase()
  if (u.includes('quark.cn')) return { code: 'quark', title: '夸克网盘' }
  if (u.includes('uc.cn')) return { code: 'uc', title: 'UC 网盘' }
  if (u.includes('baidu.com')) return { code: 'baidu', title: '百度网盘' }
  if (u.includes('123pan') || u.includes('123684') || u.includes('123865')) return { code: '123', title: '123 云盘' }
  if (u.includes('139.com')) return { code: '139', title: '移动云盘' }
  if (u.includes('guangyapan.com')) return { code: 'guangya', title: '光鸭云盘' }
  if (u.includes('alipan.com') || u.includes('aliyundrive.com')) return { code: 'ali', title: '阿里云盘' }
  if (u.includes('115.com') || u.includes('115cdn.com')) return { code: '115', title: '115 网盘' }
  if (u.includes('xunlei.com')) return { code: 'xunlei', title: '迅雷云盘' }
  if (u.includes('189.cn')) return { code: 'tianyi', title: '天翼云盘' }
  return { code: 'pan', title: '网盘分享' }
}

function extractShareLinks(html) {
  const found = []
  const seen = new Set()
  const add = (raw) => {
    const clean = decodeHtml(raw).replace(/[),.;\]}>]+$/, '')
    if (!clean || seen.has(clean)) return
    seen.add(clean)
    found.push(clean)
  }
  // 1) data-clipboard-text 优先
  const clipRe = /data-clipboard-text=["']([^"']+)["']/gi
  let m
  while ((m = clipRe.exec(html))) {
    const hits = m[1].match(SHARE_URL_RE) || []
    hits.forEach(add)
  }
  // 2) 全文直接链接
  const direct = html.match(SHARE_URL_RE) || []
  direct.forEach(add)
  // 3) URL 编码链接
  const encRe = /https%3A%2F%2F[a-zA-Z0-9%_\-.]+(?:quark|uc|baidu|123pan|123684|139|guangya)[a-zA-Z0-9%_\-.]+/gi
  const enc = html.match(encRe) || []
  for (const e of enc) {
    try { add(decodeURIComponent(e)) } catch (_) {}
  }
  return found
}

async function fetchDetailHtml(id) {
  const rawSites = parseSites()
  const sites = orderedSites()
  if (!sites.length) throw new Error('parse: 订阅站点缺少 site 地址配置')
  const styleKey = 'style:' + rawSites.join('|')
  const savedStyle = (host.store.get(styleKey) || '').trim()
  const paths = savedStyle === 'wogg'
    ? ['/voddetail/' + id + '.html', '/index.php/vod/detail/id/' + id + '.html']
    : ['/index.php/vod/detail/id/' + id + '.html', '/voddetail/' + id + '.html']
  const errors = []
  for (const base of sites) {
    for (const p of paths) {
      try {
        const res = JSON.parse(await host.http.raw('GET', base + p, {
          headers: { 'User-Agent': UA, Referer: base + '/' },
          timeoutMs: 3500,
        }))
        if (res && res.status >= 200 && res.status < 400 && typeof res.body === 'string' && res.body.length > 500) {
          if (/<h1\b|module-info|module-row-text|data-clipboard-text/i.test(res.body)) {
            rememberSite(rawSites, base)
            try { host.store.set(styleKey, p.startsWith('/voddetail/') ? 'wogg' : 'maccms') } catch (_) {}
            return { html: res.body, base }
          }
        }
      } catch (e) {
        errors.push(String(e && e.message ? e.message : e))
      }
    }
  }
  throw new Error('network: 无法打开详情页（' + errors.slice(0, 2).join('；') + '）')
}

globalThis.plugin = {
  id: 'csp-pan-web-share',
  capabilities: { vod: true, search: true },
  async home() {
    if (!parseSites().length) return []
    const { html, base } = await fetchHtml('/')
    try { host.store.set('style:' + parseSites().join('|'), detectStyle(html)) } catch (_) {}
    const cats = parseCategories(html)
    const items = parseCards(html, base)
    if (!cats.length && !items.length) throw new Error('parse: 首页未解析出分类或内容')
    return [{
      id: cats.length ? cats[0].id : 'latest',
      title: cats.length ? cats[0].name : '最新推荐',
      source: cats.length ? { type: 'category', categoryId: cats[0].id } : undefined,
      items,
    }]
  },
  async categories() {
    const { html } = await fetchHtml('/')
    const cats = parseCategories(html)
    return cats.length ? cats : [{ id: '1', name: '电影' }, { id: '2', name: '剧集' }]
  },
  async list({ categoryId = '1', page = 1 } = {}) {
    const tid = encodeURIComponent(String(categoryId || '1'))
    const pg = Math.max(1, Number(page) || 1)
    const { html: homeHtml } = await fetchHtml('/')
    const style = detectStyle(homeHtml)
    const path = style === 'wogg'
      ? ('/vodshow/' + tid + '--------' + pg + '---.html')
      : ('/index.php/vod/show/id/' + tid + (pg > 1 ? '/page/' + pg : '') + '.html')
    const { html, base } = await fetchHtml(path)
    const items = parseCards(html, base)
    return { items, page: pg, pageCount: items.length >= 10 ? pg + 1 : pg }
  },
  async search(keyword, page = 1) {
    if (!parseSites().length) return { items: [], page: 1, pageCount: 0, total: 0 }
    const q = String(keyword || '').trim()
    if (!q) return { items: [], page: 1, pageCount: 0, total: 0 }
    const pg = Math.max(1, Number(page) || 1)
    const { html: homeHtml } = await fetchHtml('/')
    const style = detectStyle(homeHtml)
    const enc = encodeURIComponent(q)
    const path = style === 'wogg'
      ? ('/index.php/vodsearch/' + enc + '----------' + pg + '---.html')
      : ('/index.php/vod/search/wd/' + enc + (pg > 1 ? '/page/' + pg : '') + '.html')
    const { html, base } = await fetchHtml(path)
    const items = parseCards(html, base)
    return { items, page: pg, pageCount: items.length >= 8 ? pg + 1 : pg }
  },
  async detail(id) {
    const { html, base } = await fetchDetailHtml(String(id))
    const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)
    const title = h1 ? stripTags(h1[1]) : ('资源 ' + id)
    const poster = /module-info-poster[\s\S]{0,600}?(?:data-original|data-src|src)=["']([^"']+)["']/i.exec(html)
    const cover = poster ? absUrl(poster[1], base) : undefined
    const intro = /(?:module-info-introduction-content|sqjj_a)[^>]*>([\s\S]*?)<\/(?:div|p)>/i.exec(html)
    const description = intro ? stripTags(intro[1]).slice(0, 600) : undefined
    const shares = extractShareLinks(html)
    if (!shares.length) throw new Error('not_found: 该条目暂未提供可用网盘分享链接')
    const groupCounts = new Map()
    const sourcesMap = new Map()
    const episodes = []
    for (const url of shares) {
      const info = panLineName(url)
      const n = (groupCounts.get(info.code) || 0) + 1
      groupCounts.set(info.code, n)
      if (!sourcesMap.has(info.code)) {
        sourcesMap.set(info.code, { code: info.code, title: info.title, count: 0 })
      }
      sourcesMap.get(info.code).count += 1
      episodes.push({
        id: url,
        title: info.title + ' 分享 ' + n,
        order: episodes.length + 1,
        flag: info.code,
      })
    }
    return {
      id: String(id),
      title,
      cover,
      description,
      kind: 'collection',
      sources: Array.from(sourcesMap.values()),
      episodes,
    }
  },
  async resolve(id, req = {}) {
    const target = String((req && (req.episodeId || req.episode_id)) || id || '')
    if (/^https?:\/\//i.test(target)) {
      return [{ url: target, kind: 'web_embed', label: '网盘分享（需安装对应网盘插件）' }]
    }
    throw new Error('unsupported: 请安装对应网盘插件以展开并播放分享链接')
  },
}
