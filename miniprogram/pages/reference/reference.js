const app = getApp()
const guard = require('../../utils/guard.js')

Page({
  data: {
    refs: [],      // 过滤后用于显示
    keyword: '',
    total: 0,      // 全部条目数（搜索无结果时提示用）
  },

  onShow() {
    guard.ensureAuthorized()
  },

  onLoad() {
    // 整理成扁平可搜索的条目：[{groupKey, groupName, title, text}]
    const flat = []
    app.globalData.references.forEach(r => {
      r.sections.forEach(s => {
        flat.push({
          key: r.key,
          groupName: r.name,
          title: s.subtitle || s.title,
          text: s.text,
        })
      })
    })
    this._flat = flat
    this.setData({ total: flat.length })
    this.apply()
  },

  onSearch(e) {
    this.setData({ keyword: e.detail.value }, () => this.apply())
  },

  clearSearch() {
    this.setData({ keyword: '' }, () => this.apply())
  },

  apply() {
    const kw = this.data.keyword.trim()
    const items = kw
      ? this._flat.filter(x => x.title.indexOf(kw) >= 0 || x.text.indexOf(kw) >= 0)
      : this._flat
    // 按 groupName 分组回原结构
    const groups = []
    const idx = {}
    items.forEach(it => {
      if (idx[it.groupName] === undefined) {
        idx[it.groupName] = groups.length
        groups.push({ name: it.groupName, sections: [] })
      }
      groups[idx[it.groupName]].sections.push(it)
    })
    this.setData({ refs: groups })
  },
})
