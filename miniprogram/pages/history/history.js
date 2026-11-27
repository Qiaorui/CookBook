const app = getApp()
const tables = require('../../utils/tables.js')
const guard = require('../../utils/guard.js')

Page({
  data: {
    parties: [],     // 历史聚餐局列表
    loading: true,
    detail: null,    // 当前展开查看的一局 { name, createdAt, dishes:[...] }
  },

  onShow() {
    guard.ensureAuthorized()
    // 等 auth 解析完再决定 scope（否则冷启动时 admin 会被当宾客，只看到 mine）
    const ready = app.authReady || Promise.resolve()
    ready.then(() => this.load()).catch(() => this.load())
  },

  load() {
    this.setData({ loading: true })
    // 家人/管理员看全部历史；宾客只看自己参与过的
    const scope = app.canUseFamily() ? 'all' : 'mine'
    tables.listArchivedParties(scope).then((list) => {
      const parties = list.map(p => ({
        id: p.id,
        name: p.name,
        date: p.createdAt ? this.fmtDate(p.createdAt) : '',
      }))
      this.setData({ parties, loading: false })
    }).catch(() => this.setData({ loading: false }))
  },

  fmtDate(ts) {
    const d = new Date(ts)
    const p = n => (n < 10 ? '0' + n : n)
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  },

  // 展开某局看吃了什么
  openParty(e) {
    const { id, name, date } = e.currentTarget.dataset
    wx.showLoading({ title: '加载', mask: true })
    tables.getTableItems(id).then((ids) => {
      wx.hideLoading()
      const dishes = ids.map(id => app.getRecipe(id)).filter(Boolean).map(r => app.decorateSummary(r))
      this.setData({ detail: { id, name, date, dishes } })
    }).catch(() => wx.hideLoading())
  },

  closeDetail() {
    this.setData({ detail: null })
  },

  noop() {},

  goRecipe(e) {
    wx.navigateTo({ url: '/pages/recipe/recipe?id=' + e.currentTarget.dataset.id + '&from=history' })
  },
})
