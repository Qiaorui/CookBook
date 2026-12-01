const app = getApp()
const store = require('../../utils/store.js')
const guard = require('../../utils/guard.js')
const photo = require('../../utils/photo.js')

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
    guest: false,       // 游客浏览态（未登录、选择"先逛逛"）
  },

  onLoad() {
    // 分类计数依赖可见范围（游客 vs 全量），等 onShow 里 auth 解析后再构建，
    // 避免冷启动用默认 auth 把游客算成全库。这里只初始化列表态。
    this.setData({ list: [], recent: [] })
  },

  onShow() {
    // 启动门：等 authReady 再决定渲染还是拦截，避免"先闪主页再被踢走"
    guard.ensureAuthorized().then((ok) => {
      if (!ok) return // 已 reLaunch 到 auth 页，本页不再渲染
      const full = app.isFullAccess()
      // 校验通过：渲染内容（先按可见范围构建分类，再刷新列表）
      this.setData({
        booting: false,
        wishCount: store.getWishlist().length,
        isAdmin: !!(app.globalData.auth && app.globalData.auth.isAdmin),
        guest: !full, // 未授权=游客：顶部给个「申请使用」入口
      })
      this.buildCategories()
      this.refreshList()
      this.buildRecent()
      // 云数据异步到达后再补一次
      if (app.cloudReady) app.cloudReady.then(() => {
        this.buildCategories()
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
    const recipes = app.visibleRecipes()
    // 游客只看到白名单里的分类；否则全部分类
    const cats = app.recipeCategories()
      .filter(c => recipes.some(r => r.category === c.key))
      .map(c => ({
        key: c.key,
        name: c.name,
        n: recipes.filter(r => r.category === c.key).length,
      }))
    cats.unshift({ key: 'all', name: '全部', n: recipes.length })
    this.setData({ categories: cats })
  },

  // 最近浏览（最多 6 个，瘦身渲染）
  buildRecent() {
    const visible = app.isFullAccess() ? null : app.GUEST_RECIPES
    const ids = store.getRecent()
      .filter(id => !visible || visible.indexOf(id) >= 0) // 游客只显示白名单内的
      .slice(0, 6)
    const recent = ids.map(id => {
      const r = app.getRecipe(id)
      return r ? app.decorateSummary(r) : null
    }).filter(Boolean)
    this.setData({ recent })
  },

  refreshList() {
    const kw = this.data.keyword.trim()
    const active = this.data.activeCat
    const matched = app.visibleRecipes()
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

    // 异步预热封面本地缓存：每缓存好一张就节流只刷新「那一张」的 cover，
    // 边下边出图，不必等 131 张全部下完（否则手机首次长时间一片占位）。
    if (app.isFullAccess()) {
      const sig = matched.map(r => r.id).join(',')
      this._listSig = sig
      // fileID -> 列表索引（同一张封面可能对应多个，取第一处即可）
      const fidToIdx = {}
      matched.forEach((it, i) => {
        const c = photo.getCover(it.id)
        if (c && fidToIdx[c] === undefined) fidToIdx[c] = i
      })
      let timer = null
      const pending = {}
      const flush = () => {
        timer = null
        if (this._listSig !== sig) return // 列表已变，丢弃
        const patch = {}
        Object.keys(pending).forEach(i => { patch['list[' + i + '].cover'] = pending[i] })
        if (Object.keys(patch).length) this.setData(patch)
      }
      app.warmCovers(matched.map(r => r.id), {
        onEach: (fileID, localPath) => {
          const i = fidToIdx[fileID]
          if (i !== undefined) pending[i] = localPath
          if (!timer) timer = setTimeout(flush, 200)
        },
      }).catch(() => {})
    }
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

  // 速查（已从 tabBar 移除，改为首页入口）
  goReference() {
    wx.navigateTo({ url: '/pages/reference/reference' })
  },

  // 游客浏览态：去申请使用（保留游客标记，返回首页仍可继续浏览）
  goApply() {
    wx.navigateTo({ url: '/pages/auth/auth' })
  },
})
