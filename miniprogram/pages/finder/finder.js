const app = getApp()
const guard = require('../../utils/guard.js')

Page({
  data: {
    picked: [],       // 已选食材关键词
    grouped: [],      // 常用食材按分类分组: [{cat,label,items:[kw...]}]
    query: '',        // 搜索食材
    searchHits: [],   // 搜索结果
    results: [],      // 能做的菜（瘦身版列表项）
    hasSearched: false,
    total: 0,
    pickerOpen: false, // 加料面板展开时，常用食材区重新铺开
    guest: false,      // 游客：找菜需授权（全库食材索引不外露）
  },

  onShow() {
    // 等 auth 解析后再判断可见范围（冷启动时默认 auth 会误判成已授权）
    guard.ensureAuthorized().then((ok) => {
      if (!ok) return // 已 reLaunch 到申请页，本页不再渲染
      const guest = !app.isFullAccess()
      this.setData({ guest })
      if (guest) {
        this.setData({ grouped: [] })
        return
      }
      this.buildGrouped()
    })
  },

  onLoad() {},

  // 常用推荐：排除基础调料(pantry)，按分类分组；香辛料单独归"香辛料"组并垫底。
  buildGrouped() {
    if (this._groupedBuilt) return // 已建过就复用（食材索引是静态数据）
    const idx = app.globalData.ingredients
    const labels = app.globalData.ingredientCategories || {}
    const order = ['veg', 'meat', 'seafood', 'egg_dairy', 'grain', 'fruit', 'seasoning', 'aromatic', 'other']
    // 脏碎词过滤：纯数字、单字、含 ml/g/L 量词残片、菜名残片
    const isJunk = kw => /^\d+$/.test(kw) || kw.length <= 1 ||
      /\d+\s*(ml|g|L|个|颗|根|片|勺|杯)/i.test(kw) ||
      /戚风|蛋糕|慕斯|炒饭|炖|备注|装饰|可选|配菜|蘸料|馅料/.test(kw)
    const buckets = {}
    Object.keys(idx).forEach(kw => {
      const e = idx[kw]
      if (e.pantry) return           // 基础调料不推荐
      if (e.recipes.length < 2) return // 至少 2 道菜才算常见（降到2，救回茄子/香菇/鸡腿等）
      if (isJunk(kw)) return
      const cat = e.aromatic ? 'aromatic' : (e.cat || 'other')
      ;(buckets[cat] = buckets[cat] || []).push(kw)
    })
    const grouped = []
    order.forEach(cat => {
      const arr = buckets[cat]
      if (!arr) return
      arr.sort((a, b) => idx[b].recipes.length - idx[a].recipes.length)
      grouped.push({ cat, label: cat === 'aromatic' ? '香辛料' : (labels[cat] || '其他'), items: arr.slice(0, 16) })
    })
    this._groupedBuilt = true
    this.setData({ grouped })
  },

  onQuery(e) {
    const raw = e.detail.value.trim()
    const idx = app.globalData.ingredients
    const syn = app.globalData.ingredientSynonyms || {}
    let hits = []
    if (raw) {
      // 同义词搜索：直接把输入也当同义词搜（输"番茄"也能命中"西红柿"的关键词）
      const terms = [raw]
      if (syn[raw]) terms.push(syn[raw])
      const seen = {}
      hits = Object.keys(idx)
        .filter(kw => terms.some(t => kw.indexOf(t) >= 0))
        .sort((a, b) => idx[b].recipes.length - idx[a].recipes.length)
        .slice(0, 40)
    }
    this.setData({ query: raw, searchHits: hits })
  },

  toggleIngredient(e) {
    const kw = e.currentTarget.dataset.kw
    const picked = this.data.picked.slice()
    const i = picked.indexOf(kw)
    if (i >= 0) picked.splice(i, 1)
    else picked.push(kw)
    // 选完自动收起食材区（结果立刻上移）；想继续加再点「继续加食材」
    this.setData({ picked, pickerOpen: false })
    this.compute()
  },

  removePicked(e) {
    const kw = e.currentTarget.dataset.kw
    this.setData({ picked: this.data.picked.filter(x => x !== kw) })
    this.compute()
  },

  clearPicked() {
    this.setData({ picked: [], pickerOpen: false })
    this.compute()
  },

  // 手动展开/收起「加食材」面板
  openPicker() { this.setData({ pickerOpen: true }) },
  closePicker() { this.setData({ pickerOpen: false }) },

  compute() {
    if (this.data.picked.length === 0) {
      this.setData({ results: [], hasSearched: false, total: 0 })
      return
    }
    // 游客：仅在白名单菜谱范围内反查（结果不暴露其他菜）
    let results = app.findByIngredients(this.data.picked)
    if (!app.isFullAccess()) {
      const allowed = app.GUEST_RECIPES
      results = results.filter(r => allowed.indexOf(r.id) >= 0)
    }
    this.setData({ results, hasSearched: true, total: results.length })

    // 预热结果封面本地缓存（有新缓存才重算一次）
    if (app.isFullAccess()) {
      const sig = results.map(r => r.id).join(',')
      this._resultSig = sig
      app.warmCovers(results.map(r => r.id)).then((changed) => {
        if (changed && this._resultSig === sig) this.compute()
      }).catch(() => {})
    }
  },

  goDetail(e) {
    wx.navigateTo({ url: '/pages/recipe/recipe?id=' + e.currentTarget.dataset.id + '&from=finder' })
  },
})
