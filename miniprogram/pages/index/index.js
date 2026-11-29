const app = getApp()
const store = require('../../utils/store.js')
const guard = require('../../utils/guard.js')

Page({
  data: {
    booting: true,   // 启动校验中：先显示加载层，避免未授权者闪现主页
    categories: [],
    activeCat: 'all',
    keyword: '',
    list: [],       // 列表项（瘦身版）
    recent: [],     // 最近浏览（快捷区）
    wishCount: 0,
    total: 0,             // 当前筛选结果数
    activeCatName: '全部', // 当前分类名，用于标题
    isAdmin: false,
  },

  onLoad() {
    // 分类是本地数据，先备好；内容等校验通过再渲染
    this.buildCategories()
  },

  onShow() {
    // 启动门：等 authReady 再决定渲染还是拦截，避免"先闪主页再被踢走"
    guard.ensureAuthorized().then((ok) => {
      if (!ok) return // 已 reLaunch 到 auth 页，本页不再渲染
      // 校验通过：渲染内容
      this.setData({
        booting: false,
        wishCount: store.getWishlist().length,
        isAdmin: !!(app.globalData.auth && app.globalData.auth.isAdmin),
      })
      this.refreshList()
      this.buildRecent()
      // 云数据异步到达后再补一次
      if (app.cloudReady) app.cloudReady.then(() => {
        this.refreshList()
        this.buildRecent()
      })
    })
  },

  onPullDownRefresh() {
    // 下拉刷新：真正重拉云封面映射，再重算列表
    const done = () => { this.refreshList(); this.buildRecent(); wx.stopPullDownRefresh() }
    const photo = require('../../utils/photo.js')
    photo.syncFromCloud()
      .then(done)
      .catch(done)
  },

  // 分类 chips（带计数）
  buildCategories() {
    const recipes = app.globalData.recipes
    const cats = app.recipeCategories().map(c => ({
      key: c.key,
      name: c.name,
      n: recipes.filter(r => r.category === c.key).length,
    }))
    cats.unshift({ key: 'all', name: '全部', n: recipes.length })
    this.setData({ categories: cats })
  },

  // 最近浏览（最多 6 个，瘦身渲染）
  buildRecent() {
    const ids = store.getRecent().slice(0, 6)
    const recent = ids.map(id => {
      const r = app.getRecipe(id)
      return r ? app.decorateSummary(r) : null
    }).filter(Boolean)
    this.setData({ recent })
  },

  refreshList() {
    const kw = this.data.keyword.trim()
    const active = this.data.activeCat
    const matched = app.globalData.recipes
      // 有搜索词时全局搜（忽略分类），否则按分类筛
      .filter(r => kw || active === 'all' || r.category === active)
      .filter(r => {
        if (!kw) return true
        return r.name.indexOf(kw) >= 0 ||
          r.materials.some(m => m.name.indexOf(kw) >= 0)
      })
      .map(r => app.decorateSummary(r))

    // 标题里的分类名
    let catName = '全部'
    if (kw) catName = '搜索结果'
    else {
      const c = this.data.categories.find(x => x.key === active)
      if (c) catName = c.name
    }

    this.setData({ list: matched, total: matched.length, activeCatName: catName })
  },

  onSearch(e) {
    // 搜索 = 全局搜；开始搜索时分类高亮归位「全部」
    const kw = e.detail.value
    const patch = { keyword: kw }
    if (kw.trim()) patch.activeCat = 'all'
    this.setData(patch, () => this.refreshList())
  },

  onCat(e) {
    this.setData({ activeCat: e.currentTarget.dataset.key }, () => this.refreshList())
  },

  goDetail(e) {
    wx.navigateTo({ url: '/pages/recipe/recipe?id=' + e.currentTarget.dataset.id + '&from=menu' })
  },

  goAdmin() {
    wx.navigateTo({ url: '/pages/admin/admin' })
  },
})
