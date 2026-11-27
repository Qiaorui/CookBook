const app = getApp()
const guard = require('../../utils/guard.js')

Page({
  data: {
    picked: [],       // 已选食材关键词
    suggestions: [],  // 推荐常见食材（高频）
    query: '',        // 搜索食材
    searchHits: [],   // 搜索结果
    results: [],      // 能做的菜（瘦身版列表项）
    hasSearched: false,
    total: 0,
  },

  onShow() {
    guard.ensureAuthorized()
  },

  onLoad() {
    // 取高频食材做「常用」推荐：按使用它的菜数排序
    const idx = app.globalData.ingredients
    const list = Object.keys(idx)
      .map(kw => ({ kw, n: idx[kw].recipes.length }))
      .filter(x => x.n >= 3)          // 至少 3 道菜用到才算「常见」
      .sort((a, b) => b.n - a.n)
      .slice(0, 30)
      .map(x => x.kw)
    this.setData({ suggestions: list })
  },

  onQuery(e) {
    const q = e.detail.value.trim()
    const idx = app.globalData.ingredients
    let hits = []
    if (q) {
      hits = Object.keys(idx)
        .filter(kw => kw.indexOf(q) >= 0)
        .sort((a, b) => idx[b].recipes.length - idx[a].recipes.length)
        .slice(0, 40)
    }
    this.setData({ query: q, searchHits: hits })
  },

  toggleIngredient(e) {
    const kw = e.currentTarget.dataset.kw
    const picked = this.data.picked.slice()
    const i = picked.indexOf(kw)
    if (i >= 0) picked.splice(i, 1)
    else picked.push(kw)
    this.setData({ picked })
    this.compute()
  },

  removePicked(e) {
    const kw = e.currentTarget.dataset.kw
    this.setData({ picked: this.data.picked.filter(x => x !== kw) })
    this.compute()
  },

  clearPicked() {
    this.setData({ picked: [] })
    this.compute()
  },

  compute() {
    if (this.data.picked.length === 0) {
      this.setData({ results: [], hasSearched: false, total: 0 })
      return
    }
    const results = app.findByIngredients(this.data.picked)
    this.setData({ results, hasSearched: true, total: results.length })
  },

  goDetail(e) {
    wx.navigateTo({ url: '/pages/recipe/recipe?id=' + e.currentTarget.dataset.id + '&from=finder' })
  },
})
