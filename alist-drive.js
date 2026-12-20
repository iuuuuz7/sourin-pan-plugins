/**
 * @id alist-drive
 * @name AList 挂载网盘
 * @type pan
 * @version 1.0.0
 * @description 连接用户自建的 AList / OpenList 实例浏览、搜索并播放挂载的网盘视频。
 */
const VIDEO_EXT = /\.(mp4|m3u8|mkv|webm|flv|mov|ts|avi|m4v)$/i
const LINE = 'alist'

function baseUrl() {
  const raw = (host.config.getString('serverUrl', '') || '').trim().replace(/\/+$/, '')
  if (!/^https?:\/\/[^\s?#@]+$/i.test(raw)) return ''
  return raw
}

function rootPath() {
  const p = (host.config.getString('rootPath', '/') || '/').trim()
  if (!p || p === '/') return '/'
  return '/' + p.replace(/^\/+|\/+$/g, '')
}

function authHeaders() {
  const token = (host.config.getString('token', '') || '').trim()
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = token
  return headers
}

async function apiPost(path, payload) {
  const base = baseUrl()
  if (!base) throw new Error('unsupported: 请先在插件配置中填写 AList 服务器地址')
  const raw = await host.http.post(base + path, JSON.stringify(payload), { headers: authHeaders() })
  let data
  try {
    data = JSON.parse(raw)
  } catch (_) {
    throw new Error('parse: AList 返回内容不是有效 JSON')
  }
  if (!data || typeof data.code !== 'number') {
    throw new Error('parse: AList 响应缺少状态码')
  }
  if (data.code === 401 || data.code === 403) {
    throw new Error('unauthorized: 需要有效的 AList 访问令牌或登录权限')
  }
  if (data.code !== 200) {
    throw new Error('other: ' + (data.message || 'AList 请求失败'))
  }
  return data.data
}

function joinPath(dir, name) {
  const cleanDir = dir === '/' ? '' : dir.replace(/\/+$/, '')
  return cleanDir + '/' + name.replace(/^\/+/, '')
}

function toItem(dir, entry) {
  const fullPath = joinPath(dir, entry.name)
  return {
    id: encodeURIComponent(fullPath),
    title: entry.name,
    cover: entry.thumb || undefined,
    kind: entry.is_dir ? 'collection' : 'movie',
  }
}

globalThis.plugin = {
  id: 'alist-drive',
  capabilities: { vod: true, search: true },
  config: [
    {
      key: 'serverUrl',
      kind: 'text',
      label: '服务器地址',
      default: '',
      placeholder: 'https://alist.example.com',
      hint: '填写你自己的 AList / OpenList 地址',
    },
    {
      key: 'rootPath',
      kind: 'text',
      label: '起始目录',
      default: '/',
      placeholder: '/电影',
      hint: '留空或填 / 表示根目录',
    },
    {
      key: 'token',
      kind: 'text',
      label: '访问令牌（可选）',
      default: '',
      placeholder: '公开挂载可留空',
      hint: '私有目录需要填写 AList 后台生成的 Token',
    },
  ],
  categories: [{ id: 'root', name: '全部文件' }],

  async home() {
    if (!baseUrl()) return []
    const dir = rootPath()
    const data = await apiPost('/api/fs/list', { path: dir, page: 1, per_page: 40, refresh: false })
    const content = (data && Array.isArray(data.content) ? data.content : [])
      .filter(e => e && (e.is_dir || VIDEO_EXT.test(e.name || '')))
    return [
      {
        id: 'root',
        title: 'AList 挂载目录',
        source: { type: 'category', categoryId: 'root' },
        items: content.map(e => toItem(dir, e)),
      },
    ]
  },

  async list({ page = 1 }) {
    if (!baseUrl()) return { items: [], page, pageCount: 0, total: 0 }
    const dir = rootPath()
    const data = await apiPost('/api/fs/list', { path: dir, page, per_page: 40, refresh: false })
    const content = (data && Array.isArray(data.content) ? data.content : [])
      .filter(e => e && (e.is_dir || VIDEO_EXT.test(e.name || '')))
    const total = (data && typeof data.total === 'number') ? data.total : content.length
    return {
      items: content.map(e => toItem(dir, e)),
      page,
      pageCount: Math.max(1, Math.ceil(total / 40)),
      total,
    }
  },

  async search(keyword, page = 1) {
    if (!baseUrl()) return { items: [], page, pageCount: 0, total: 0 }
    const q = (keyword || '').trim()
    if (!q) return { items: [], page, pageCount: 0, total: 0 }
    const data = await apiPost('/api/fs/search', {
      parent: rootPath(),
      keywords: q,
      scope: 0,
      page,
      per_page: 40,
    })
    const content = (data && Array.isArray(data.content) ? data.content : [])
      .filter(e => e && !e.is_dir && VIDEO_EXT.test(e.name || ''))
    const total = (data && typeof data.total === 'number') ? data.total : content.length
    return {
      items: content.map(e => toItem(e.parent || rootPath(), e)),
      page,
      pageCount: Math.max(1, Math.ceil(total / 40)),
      total,
    }
  },

  async detail(id) {
    const fullPath = decodeURIComponent(id)
    const info = await apiPost('/api/fs/get', { path: fullPath })
    if (!info) throw new Error('not_found: 未找到该文件或目录')
    if (info.is_dir) {
      const listed = await apiPost('/api/fs/list', { path: fullPath, page: 1, per_page: 100, refresh: false })
      const files = (listed && Array.isArray(listed.content) ? listed.content : [])
        .filter(e => e && !e.is_dir && VIDEO_EXT.test(e.name || ''))
      return {
        id,
        title: info.name || fullPath,
        cover: info.thumb || undefined,
        kind: 'series',
        sources: [{ code: LINE, title: 'AList 直链', count: files.length }],
        episodes: files.map((f, idx) => ({
          id: encodeURIComponent(joinPath(fullPath, f.name)),
          title: f.name,
          flag: LINE,
          order: idx + 1,
        })),
      }
    }
    return {
      id,
      title: info.name || fullPath,
      cover: info.thumb || undefined,
      kind: 'movie',
      sources: [{ code: LINE, title: 'AList 直链', count: 1 }],
      episodes: [{ id, title: info.name || fullPath, flag: LINE, order: 1 }],
    }
  },

  async resolve(id, req = {}) {
    const targetId = (req && req.episodeId) ? req.episodeId : id
    const fullPath = decodeURIComponent(targetId)
    const info = await apiPost('/api/fs/get', { path: fullPath })
    const rawUrl = info && typeof info.raw_url === 'string' ? info.raw_url.trim() : ''
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
      throw new Error('unsupported: 该条目未返回可直接播放的媒体地址')
    }
    const kind = rawUrl.toLowerCase().includes('.m3u8') ? 'hls' : 'mp4'
    return [{ url: rawUrl, kind, label: 'AList 原画' }]
  },
}
