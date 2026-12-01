const data = require('./data/recipes.js')
const theme = require('./utils/theme.js')
const photo = require('./utils/photo.js')
const covers = require('./utils/covers.js')
const imgcache = require('./utils/imgcache.js')
const cloud = require('./utils/cloud.js')
const store = require('./utils/store.js')
const tables = require('./utils/tables.js')

// 菜谱类目（可在「菜谱」页筛选）；其余为「速查」参考资料
const RECIPE_CATS = ['asia', 'western', 'baking', 'drinks']

App({
  onLaunch() {
    // 配置了云开发环境才初始化（照片 + 心愿单 + 点菜都走云）。
    // 用 try/catch 包住：即使云初始化失败（环境未开通/ID 有误），
    // 也不能让 onLaunch 中断——否则整个小程序白屏。
    this.cloudReady = Promise.resolve()
    // 默认：本机模式放行；云模式在下面被 checkAuth 覆盖（失败时按 none 保守处理）
    this.authReady = Promise.resolve({ status: cloud.enabled() ? 'none' : 'approved', isAdmin: false })
    try {
      if (cloud.enabled()) {
        wx.cloud.init({ env: cloud.CLOUD_ENV, traceUser: true })
        // 先做白名单校验，拿到 role 后再决定落哪张桌（客人不落家庭桌）
        this.authReady = this.checkAuth()
        this.cloudReady = Promise.all([
          photo.syncFromCloud(),
          // 心愿单要按用户过滤（角色/管理员），必须等 auth 解析后再同步
          this.authReady.then(() => store.syncWishesFromCloud()),
          this.authReady.then(() => tables.ensureCurrent(this.canUseFamily()))
            .then(() => { if (tables.getCurrent()) return tables.pullCurrent() }),
        ]).catch(e => { console.error('[cloud] 启动同步失败:', e) })
      } else {
        // 本机模式：初始化本地家庭桌（幂等），不做白名单
        tables.ensureCurrent(true)
      }
    } catch (e) {
      console.error('[cloud] init failed, 回退本机模式:', e)
      // 云模式下初始化失败：保守不放行（authReady 已是 none）
    }
  },

  // 调用 login 云函数做白名单校验，结果写入 globalData.auth
  checkAuth() {
    return wx.cloud.callFunction({ name: 'login', data: { action: 'status' } })
      .then(res => {
        const r = (res && res.result) || {}
        const auth = {
          status: r.status || 'none',
          role: r.role || (r.isAdmin ? 'admin' : ''), // 'admin' | 'family' | 'guest' | ''
          isAdmin: !!r.isAdmin,
          openid: r.openid || '',
          name: r.name || '',
        }
        this.globalData.auth = auth
        // 已授权：清掉游客浏览标记，避免残留掩蔽后续的权限撤销
        if (auth.status === 'approved') {
          try { wx.removeStorageSync('guest_browse') } catch (e) {}
        }
        return auth
      })
      .catch(e => {
        console.error('[auth] login 云函数失败:', e)
        // 云函数未部署/出错：安全默认按 none（不放行）
        const auth = { status: 'none', role: '', isAdmin: false, openid: '', error: String(e) }
        this.globalData.auth = auth
        return auth
      })
  },

  // 是否为家人/管理员（决定「日常」是云端共享桌 还是 本机私桌）
  // 家人/管理员：日常=云端共享；宾客：日常=本机（自己玩，不上云）
  canUseFamily() {
    const a = this.globalData.auth || {}
    return a.isAdmin || a.role === 'family' || a.role === 'admin'
  },

  // 游客浏览模式（登录合规）：未授权用户可在申请页选择「先随便逛逛」，
  // 只读浏览菜谱/速查等；涉及身份或云端写入（上传照片、管理）仍需授权。
  // 合规要求：不得强制登录，用户拒绝登录后应仍能使用小程序的基础功能。
  isGuestBrowse() {
    try { return !!wx.getStorageSync('guest_browse') } catch (e) { return false }
  },
  enterGuestBrowse() {
    try { wx.setStorageSync('guest_browse', true) } catch (e) {}
  },
  exitGuestBrowse() {
    try { wx.removeStorageSync('guest_browse') } catch (e) {}
  },

  // 游客可见的白名单：仅这两道菜（审核用样例）+ 空速查。
  // 未登录游客能看到真实可用的内容，但全家菜谱库不暴露。
  GUEST_RECIPES: ['asia-001', 'baking-001'],

  // 当前用户能否看到完整内容（菜谱库 / 速查 / 云端功能）。
  // 以真实授权状态为准：approved = 全部；其余（游客）= 白名单两菜 + 空速查。
  isFullAccess() {
    const a = this.globalData.auth || {}
    return a.status === 'approved'
  },

  // 游客过滤：白名单内的菜谱子集
  guestRecipes() {
    const ids = this.GUEST_RECIPES
    return this.globalData.recipes.filter(r => ids.indexOf(r.id) >= 0)
  },

  // 取当前可见的菜谱列表（游客走白名单，已授权走全量）
  visibleRecipes() {
    return this.isFullAccess() ? this.globalData.recipes : this.guestRecipes()
  },

  // 重新校验（管理页审批后、或申请后刷新用）。
  // 关键：同步更新 app.authReady，否则 guard 会一直读到启动时的旧快照
  // （导致"批准后仍被拦截/无限跳转"、或"撤销授权后仍能用"）。
  refreshAuth() {
    if (!cloud.enabled()) {
      this.globalData.auth = { status: 'approved', role: 'admin', isAdmin: true, openid: '' }
      this.authReady = Promise.resolve(this.globalData.auth)
      return this.authReady
    }
    this.authReady = this.checkAuth()
    return this.authReady
  },

  globalData: {
    recipes: data.recipes,
    references: data.references,
    categories: data.categories,
    ingredients: data.ingredients || {},
    ingredientCategories: data.ingredientCategories || {},
    ingredientSynonyms: data.ingredientSynonyms || {},
    materialCategories: data.materialCategories || {},
    auth: { status: 'approved', isAdmin: false, openid: '' },
  },

  getRecipe(id) {
    return this.globalData.recipes.find(r => r.id === id)
  },

  recipeCategories() {
    return this.globalData.categories.filter(c => RECIPE_CATS.indexOf(c.key) >= 0)
  },

  // 食材反查：给定我有的食材关键词列表，返回能做的菜（按命中食材数降序）
  findByIngredients(keywords) {
    const idx = this.globalData.ingredients
    const syn = this.globalData.ingredientSynonyms || {}
    // 用户选的可能是同义词变体（如"番茄"），先在索引里归一到主名，并用主名展示
    const kws = []
    const disp = {} // 主名 -> 展示名（用主名，索引里就是这个）
    ;(keywords || []).filter(Boolean).forEach(kw => {
      const canon = syn[kw] || kw
      if (kws.indexOf(canon) < 0) { kws.push(canon); disp[canon] = canon }
    })
    if (kws.length === 0) return []

    // 统计每道菜命中了几个所选食材
    const hit = {} // recipeId -> { count, matched: [kw] }
    kws.forEach(kw => {
      const entry = idx[kw]
      if (!entry) return
      entry.recipes.forEach(id => {
        if (!hit[id]) hit[id] = { count: 0, matched: [] }
        hit[id].count++
        hit[id].matched.push(kw)
      })
    })

    const recipes = this.globalData.recipes
    const byId = {}
    recipes.forEach(x => { byId[x.id] = x })
    const idx2 = this.globalData.ingredients
    return Object.keys(hit).map(id => {
      const r = byId[id]
      if (!r) return null
      const d = this.decorateSummary(r)
      d.matchedCount = hit[id].count
      d.matched = hit[id].matched
      d.totalKws = kws.length
      d.missing = kws.filter(k => hit[id].matched.indexOf(k) < 0)
      // 缺的是不是「只剩基础调料」——这类基本等于能做，应排前面
      d.missingOnlyPantry = d.missing.length > 0 && d.missing.every(k => {
        const e = idx2[k]
        return e && e.pantry
      })
      return d
    }).filter(Boolean)
      .sort((a, b) => {
        // 1) 命中越多越靠前
        if (b.matchedCount !== a.matchedCount) return b.matchedCount - a.matchedCount
        // 2) 命中数相同：只差基础调料的排前面（基本能做）
        if (a.missingOnlyPantry !== b.missingOnlyPantry) return a.missingOnlyPantry ? -1 : 1
        return 0
      })
  },

  // 封面优先级：app 内上传的云端照片 > 打包手绘图 > emoji 兜底。
  // 游客不读云端相册（不暴露全家照片）：跳过云端封面，只用打包 assets 或 emoji。
  // 云封面若已本地缓存，直接返回本地路径（避免每次从云拉、隔天又被系统清缓存）。
  coverOf(id) {
    const cloudCover = this.isFullAccess() ? photo.getCover(id) : ''
    if (!cloudCover) return covers.assetFor(id) || ''
    return imgcache.cached(cloudCover) || cloudCover
  },

  // 列表缩略图专用：命中本地压缩图才返回路径，否则返回 ''（让 wxml 走 emoji 占位）。
  // 关键：绝不回退到 cloud:// 原图 —— 否则快速滑动时一堆未缓存项同时拉 2.27MB 原图，
  // 网络瞬间打满、看起来"全部重新下载、巨慢"。未缓存的后台压缩好后会重刷顶上来。
  thumbCover(id) {
    const cloudCover = this.isFullAccess() ? photo.getCover(id) : ''
    if (cloudCover) return imgcache.cached(cloudCover) // 未缓存 -> ''
    return covers.assetFor(id) || '' // 无云图：打包手绘或 emoji；游客也走这里
  },

  // 预热一批菜品封面的本地缓存：下载缺失的到 USER_DATA_PATH。
  // opts.onEach(fileID, localPath)：每缓存好一张回调一次，便于「边下边出图」。
  // 返回 Promise<boolean>：是否有新缓存写入（有则调用方应重刷列表以显示本地路径）。
  warmCovers(recipeIds, opts) {
    if (!this.isFullAccess()) return Promise.resolve(false)
    const fileIDs = []
    ;(recipeIds || []).forEach(id => {
      const c = photo.getCover(id)
      if (c && c.indexOf('cloud://') === 0) fileIDs.push(c)
    })
    return imgcache.resolveMany(fileIDs, opts && opts.concurrency, opts && { onEach: opts.onEach })
  },

  // 给列表项补上封面所需字段：真实照片(如有) + 渐变主题 + emoji
  decorate(r) {
    return Object.assign({}, r, {
      cover: this.thumbCover(r.id),
      coverStyle: theme.coverStyle(r.category),
      emoji: theme.emojiFor(r.name),
    })
  },

  // 列表专用的「瘦身」版：只带列表要显示的字段，不带 materials/steps 全量。
  // 详情页仍用完整 recipe（从 getRecipe 取），这里只服务于列表渲染性能。
  decorateSummary(r) {
    return {
      id: r.id,
      name: r.name,
      variant: r.variant,
      categoryName: r.categoryName,
      materialCount: r.materials.length,
      cover: this.thumbCover(r.id),
      coverStyle: theme.coverStyle(r.category),
      emoji: theme.emojiFor(r.name),
    }
  },
})
