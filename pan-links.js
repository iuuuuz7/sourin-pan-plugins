/**
 * @id pan-links
 * @name 我的网盘分享
 * @version 1.0.0
 * @description 仅从用户填写的公开分享列表检索，登录与取流由宿主处理。
 */
function entries() {
  const value = host.config.getString('links', '')
  const list = []
  const seen = new Set()
  for (const line of value.split(/[;；\n]/)) {
    const separator = line.indexOf('|')
    const title = line.slice(0, separator).trim()
    const url = line.slice(separator + 1).trim()
    if (separator < 1 || !title || !/^https:\/\/[^\s?#@]+$/.test(url)) continue
    if (!host.pan.isShareUrl(url) || seen.has(url)) continue
    seen.add(url)
    list.push({ id: 'pan-links:' + encodeURIComponent(url), title, url })
  }
  return list
}

globalThis.plugin = {
  id: 'pan-links',
  capabilities: { vod: true, search: true },
  config: [{ key: 'links', kind: 'text', label: '公开分享列表', default: '',
    hint: '每项填写 片名|公开分享链接，多项用中文分号分隔' }],
  async home() { return [] },
  async categories() { return [] },
  async search(keyword, page) {
    const query = keyword.trim().toLowerCase()
    const matches = entries().filter(item => item.title.toLowerCase().includes(query))
    const items = page > 1 ? [] : matches.map(({ id, title }) => ({ id, title, kind: 'series' }))
    return { items, page, total: matches.length }
  },
  async detail(id) {
    const item = entries().find(row => row.id === 'pan-links:' + id)
    if (!item) throw new Error('请检查分享列表')
    return { id: item.id, title: item.title, kind: 'series', sources: [],
      episodes: [{ id: item.url, title: item.title, flag: '网盘', order: 1 }] }
  },
  async resolve(id) {
    const item = entries().find(row => row.url === id || row.id === 'pan-links:' + id)
    return item ? [{ url: item.url, kind: 'mp4' }] : []
  },
}
