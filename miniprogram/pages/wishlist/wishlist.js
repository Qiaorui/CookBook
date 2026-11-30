const app = getApp()
const store = require('../../utils/store.js')
const tables = require('../../utils/tables.js')
const guard = require('../../utils/guard.js')

Page({
  data: {
    tab: 'ordered', // 'ordered' 已点 | 'wish' 心愿单
    items: [],
    wishes: [],
    wishCount: 0,
    // 当前桌
    table: null,         // { id, name, type }
    isParty: false,
    // 加菜选择器
    pickerOpen: false,
    keyword: '',
    activeCat: 'all',
    cats: [],
    pickerList: [],
    // 心愿单输入
    newWish: '',
    newNote: '',
    // 聚餐选择弹层
    partyPickerOpen: false,
    partyListLoading: false,
    openParties: [],
    newPartyName: '',
  },

  onLoad(query) {
    // 经分享链接进入某一局：?joinTable=xxx
    if (query && query.joinTable) {
      this._joinId = query.joinTable
      // 持久化：若未授权被 guard 拦到申请页，审批通过后可回来继续加入
      try { wx.setStorageSync('pending_join', query.joinTable) } catch (e) {}
    }
  },

  onShow() {
    this._visible = true
    // 从申请页经 switchTab 回来时，onLoad 不会再触发，需在此补读待加入标记
    if (this._joinId === undefined) {
      try { this._joinId = wx.getStorageSync('pending_join') || null } catch (e) { this._joinId = null }
    }
    // 等 auth 解析后再 refresh（否则首帧 isFullAccess/canUseFamily 会读到默认值）
    guard.ensureAuthorized().then((ok) => {
      if (!ok || !this._visible) return // 已 reLaunch 到申请页 / 页面已隐藏
      this.refresh()
    })
    const afterCloud = () => {
      // 若页面在异步完成前已隐藏/卸载，不再开 watch（避免泄漏）
      if (!this._visible) return Promise.resolve()
      if (this._joinId) {
        const joinId = this._joinId
        this._joinId = null // 本次已处理，避免重复触发
        // 未授权：不调 joinParty 读云。游客弹窗引导申请；pending_join 保留，
        // 审批通过后 goAfterAuth 会带回来继续加入。
        if (!app.isFullAccess()) {
          if (app.isGuestBrowse()) {
            wx.showModal({
              title: '需要授权',
              content: '加入别人的聚餐需要管理员通过。现在去申请？',
              confirmText: '去申请',
              cancelText: '先逛逛',
              success: (r) => {
                if (r.confirm) {
                  app.exitGuestBrowse()
                  wx.reLaunch({ url: '/pages/auth/auth' }) // 保留 pending_join
                } else {
                  // 明确放弃加入：清掉待加入标记，避免每次进点菜都弹窗
                  try { wx.removeStorageSync('pending_join') } catch (e) {}
                }
              },
            })
          }
          // 非 guest_browse 的未授权：guard 已/将 reLaunch 到 auth，pending_join 自然保留
          return
        }
        // 已授权：真正加入
        return tables.joinParty(joinId).then((ptr) => {
          if (ptr) {
            try { wx.removeStorageSync('pending_join') } catch (e) {}
            wx.showToast({ title: '已加入「' + ptr.name + '」', icon: 'none' })
            return tables.pullCurrent()
              .then(() => { if (!this._visible) return; this.refresh(); this.startWatch() })
          }
          // 加入失败（局已结束/不存在）：清标记并提示
          try { wx.removeStorageSync('pending_join') } catch (e) {}
          wx.showToast({ title: '该聚餐已结束或不存在', icon: 'none' })
          if (!this._visible) return
          this.refresh(); this.startWatch()
        })
      }
      // 先确保当前桌正确（家人重新解析到共享云日常，修复旧缓存导致的各看各的），再拉数据
      return tables.ensureCurrent(app.canUseFamily())
        .then(() => Promise.all([
          tables.pullCurrent(),
          store.syncWishesFromCloud(),
        ]))
        .then(() => { if (!this._visible) return; this.refresh(); this.startWatch() })
    }
    if (app.cloudReady) {
      app.cloudReady.then(afterCloud).catch(() => this.refresh())
    } else {
      afterCloud()
    }
  },

  onHide() {
    this._visible = false
    tables.unwatch()
  },

  onUnload() {
    this._visible = false
    tables.unwatch()
  },

  // 实时监听当前桌：别人点菜，这里自动刷新
  startWatch() {
    if (!this._visible) return
    tables.watchCurrent(() => this.refresh())
  },

  onPullDownRefresh() {
    const done = () => { this.refresh(); wx.stopPullDownRefresh() }
    Promise.all([tables.pullCurrent(), store.syncWishesFromCloud()])
      .then(done).catch(done)
  },

  refresh() {
    const ids = store.getWishlist()
    // 游客只解析白名单内的菜（防止本机缓存残留其他菜 id）
    const allowed = app.isFullAccess() ? null : app.GUEST_RECIPES
    const items = ids
      .filter(id => !allowed || allowed.indexOf(id) >= 0)
      .map(id => app.getRecipe(id)).filter(Boolean).map(r => app.decorate(r))
    const wishes = store.getWishes()
    const cur = tables.getCurrent()
    const isParty = cur && cur.type === 'party'
    this.setData({
      items,
      wishes,
      wishCount: items.length,
      table: cur,
      isParty,
      isLocal: !!(cur && cur.local),      // 本机桌（宾客日常）：不共享
      closed: !!(cur && cur.closed),       // 当前局已结束 -> 只读
      noTable: !cur,                       // 理论上不会有（人人有日常）
      allowFamily: app.canUseFamily(),     // 家人/管理员：日常=云端共享；宾客：本机
    })
    if (this.data.pickerOpen) this.buildPicker()
  },

  // 切换桌后统一处理：拉新桌菜品 + 刷新 + 重绑 watch
  switchTableContext() {
    return tables.pullCurrent()
      .then(() => { this.refresh(); this.startWatch() })
      .catch(() => { this.refresh(); this.startWatch() })
  },

  // ---- 桌子：开一局 / 回家庭 / 归档 ----
  // 打开「聚餐选择」弹层：先列进行中的局，再新开
  openPartyPicker() {
    // 仅家人/管理员能发起聚餐（宾客只能经分享加入）
    if (!app.canUseFamily()) {
      wx.showToast({ title: '宾客不能发起聚餐，请让主人家邀请你', icon: 'none', duration: 2500 })
      return
    }
    this.setData({ partyPickerOpen: true, partyListLoading: true, openParties: [], newPartyName: '' })
    tables.listOpenParties().then((list) => {
      // 排除当前正在的局（不必重复显示给自己）
      const cur = tables.getCurrent()
      const curId = cur ? cur.id : ''
      const filtered = list.filter(p => p.id !== curId)
      this.setData({ openParties: filtered, partyListLoading: false })
    }).catch(() => this.setData({ partyListLoading: false }))
  },

  closePartyPicker() {
    this.setData({ partyPickerOpen: false })
  },

  noop() {},

  onNewPartyName(e) {
    this.setData({ newPartyName: e.detail.value })
  },

  // 点进行中的局 -> 切换进入
  enterParty(e) {
    const { id, name } = e.currentTarget.dataset
    this.setData({ partyPickerOpen: false })
    tables.switchTo({ id, name, type: 'party' }).then(() => {
      this.setData({ tab: 'ordered' }, () => this.switchTableContext())
      wx.showToast({ title: '已进入「' + name + '」', icon: 'none' })
    })
  },

  // 新开一局
  createParty() {
    const name = (this.data.newPartyName || '').trim() || '聚餐'
    wx.showLoading({ title: '创建中', mask: true })
    tables.createParty(name).then((ptr) => {
      wx.hideLoading()
      this.setData({ partyPickerOpen: false, newPartyName: '', tab: 'ordered' }, () => this.switchTableContext())
      if (ptr && ptr.localOnly) {
        wx.showToast({ title: '已开本机局（云未通，不可共享）', icon: 'none', duration: 3000 })
      } else {
        wx.showToast({ title: '已开「' + ptr.name + '」', icon: 'none' })
      }
    }).catch((e) => {
      wx.hideLoading()
      console.error('[party] 创建失败:', e)
      wx.showToast({ title: '创建失败，请重试', icon: 'none' })
    })
  },

  backToFamily() {
    const allow = app.canUseFamily()
    tables.backToDaily(allow).then((p) => {
      this.switchTableContext()
      if (p) wx.showToast({ title: '已回到日常', icon: 'none' })
    })
  },

  goHistory() {
    wx.navigateTo({ url: '/pages/history/history' })
  },

  archiveParty() {
    wx.showModal({
      title: '结束这顿饭',
      content: '归档后这桌会保存但不再显示。',
      success: (res) => {
        if (!res.confirm) return
        tables.archiveCurrent(app.canUseFamily()).then((r) => {
          if (r && r.ok === false) {
            wx.showToast({ title: '只有发起人或家人能结束这桌', icon: 'none' })
            return
          }
          this.switchTableContext()
          wx.showToast({ title: '已结束这桌', icon: 'none' })
        })
      },
    })
  },

  // 分享当前聚餐局（onShareAppMessage 由 button open-type=share 触发）
  onShareAppMessage() {
    const cur = tables.getCurrent()
    if (cur && cur.type === 'party') {
      return {
        title: '来一起点菜：' + cur.name,
        path: '/pages/wishlist/wishlist?joinTable=' + cur.id,
      }
    }
    return { title: '家庭食谱 · 一起点菜', path: '/pages/index/index' }
  },

  // 分段切换
  switchTab(e) {
    this.setData({ tab: e.currentTarget.dataset.tab })
  },

  // ---- 心愿单 ----
  // 受控输入：value 绑 data，bindinput 回写。中文输入法在部分基础库下会被打断，
  // 故同时把值存到实例变量兜底，提交时优先用 data、为空则用实例变量。
  onWishInput(e) {
    this._newWish = e.detail.value
    this.setData({ newWish: e.detail.value })
  },

  onNoteInput(e) {
    this._newNote = e.detail.value
    this.setData({ newNote: e.detail.value })
  },

  addWish() {
    const text = (this.data.newWish || this._newWish || '').trim()
    if (!text) {
      wx.showToast({ title: '写点想吃的吧', icon: 'none' })
      return
    }
    const note = (this.data.newNote || this._newNote || '').trim()
    store.addWish(text, note).then((item) => {
      if (!item) return
      this._newWish = ''
      this._newNote = ''
      this.setData({ newWish: '', newNote: '' })
      this.refresh()
      wx.showToast({ title: '已加入心愿单', icon: 'none' })
    }).catch(() => {
      wx.showToast({ title: '添加失败，请重试', icon: 'none' })
    })
  },

  deleteWish(e) {
    store.deleteWish(e.currentTarget.dataset.id).then(() => this.refresh())
  },

  // 点击心愿正文：展开/收起长备注
  toggleWishExpand(e) {
    const id = e.currentTarget.dataset.id
    const wishes = this.data.wishes.map(w =>
      w.id === id ? Object.assign({}, w, { expanded: !w.expanded }) : w)
    this.setData({ wishes })
  },

  toggleWishDone(e) {
    store.toggleWishDone(e.currentTarget.dataset.id).then(() => this.refresh())
  },

  clearWishes() {
    if (this.data.wishes.length === 0) return
    wx.showModal({
      title: '清空心愿单',
      content: '确定清空所有心愿吗？',
      success: (res) => {
        if (res.confirm) {
          store.clearWishes().then(() => this.refresh())
        }
      },
    })
  },

  // 点开看做法（从点菜场景进入详情）
  goDetail(e) {
    wx.navigateTo({ url: '/pages/recipe/recipe?id=' + e.currentTarget.dataset.id + '&from=wishlist' })
  },

  remove(e) {
    if (this.data.closed) {
      wx.showToast({ title: '这桌已结束，只能查看', icon: 'none' })
      return
    }
    store.removeWish(e.currentTarget.dataset.id)
    this.refresh()
  },

  clearAll() {
    if (this.data.closed) {
      wx.showToast({ title: '这桌已结束，只能查看', icon: 'none' })
      return
    }
    if (this.data.items.length === 0) return
    wx.showModal({
      title: '清空点菜清单',
      content: '确定要清空这桌所有已点的菜吗？',
      success: (res) => {
        if (res.confirm) {
          store.clearWishlist()
          this.refresh()
        }
      },
    })
  },

  goShopping() {
    if (this.data.items.length === 0) return
    wx.switchTab({ url: '/pages/shopping/shopping' })
  },

  // ---- 加菜选择器 ----
  openPicker() {
    if (this.data.closed) {
      wx.showToast({ title: '这桌已结束，只能查看', icon: 'none' })
      return
    }
    // 只列当前可见菜谱里出现的分类（游客仅 asia/baking 中命中的）
    const visible = app.visibleRecipes()
    const cats = [{ key: 'all', name: '全部' }].concat(
      app.recipeCategories().filter(c => visible.some(r => r.category === c.key))
    )
    this.setData({ pickerOpen: true, cats }, () => this.buildPicker())
  },

  closePicker() {
    this.setData({ pickerOpen: false, keyword: '' })
  },

  buildPicker() {
    const kw = this.data.keyword.trim()
    const active = this.data.activeCat
    const wished = store.getWishlist()
    const list = app.visibleRecipes()
      .filter(r => active === 'all' || r.category === active)
      .filter(r => {
        if (!kw) return true
        return r.name.indexOf(kw) >= 0 || r.materials.some(m => m.name.indexOf(kw) >= 0)
      })
      .map(r => Object.assign(app.decorate(r), {
        wished: wished.indexOf(r.id) >= 0,
      }))
    this.setData({ pickerList: list })
  },

  onPickerSearch(e) {
    this.setData({ keyword: e.detail.value }, () => this.buildPicker())
  },

  onPickerCat(e) {
    this.setData({ activeCat: e.currentTarget.dataset.key }, () => this.buildPicker())
  },

  togglePick(e) {
    const added = store.toggleWish(e.currentTarget.dataset.id)
    if (added === null) {
      wx.showToast({ title: '这桌已结束，不能点菜', icon: 'none' })
      this.closePicker()
      return
    }
    this.buildPicker()
    this.setData({
      items: store.getWishlist().map(id => app.getRecipe(id)).filter(Boolean).map(r => app.decorate(r)),
    })
  },
})
