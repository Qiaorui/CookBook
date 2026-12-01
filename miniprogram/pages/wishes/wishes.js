const app = getApp()
const store = require('../../utils/store.js')
const guard = require('../../utils/guard.js')

function roleLabel(role) {
  if (role === 'admin') return '管理员'
  if (role === 'family') return '家人'
  if (role === 'guest') return '宾客'
  return ''
}

Page({
  data: {
    wishes: [],
    newWish: '',
    newNote: '',
    isAdmin: false,
    emptyHint: '',
  },

  onShow() {
    // 等 auth 解析后再读角色/可见范围（冷启动默认 auth 会误判）
    guard.ensureAuthorized().then((ok) => {
      if (!ok) return // 已 reLaunch 到申请页
      this.refresh()
      store.syncWishesFromCloud().then(() => this.refresh()).catch(() => {})
    })
  },

  onPullDownRefresh() {
    store.syncWishesFromCloud()
      .then(() => { this.refresh(); wx.stopPullDownRefresh() })
      .catch(() => { this.refresh(); wx.stopPullDownRefresh() })
  },

  refresh() {
    const a = app.globalData.auth || {}
    const wishes = store.getWishes().map(w => Object.assign({}, w, {
      roleLabel: roleLabel(w.role),
      byName: w.byName || '匿名',
    }))
    this.setData({
      wishes,
      isAdmin: !!a.isAdmin,
      emptyHint: a.isAdmin
        ? '家人和宾客写下的心愿都会出现在这里'
        : '写下你想吃的，做饭的人就能看到',
    })
  },

  // 受控输入 + 实例变量兜底（部分基础库中文输入法会被 setData 打断）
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
      this.setData({ newWish: '', newNote: '' }, () => this.refresh())
      wx.showToast({ title: '已加入心愿单', icon: 'none' })
    }).catch(() => {
      wx.showToast({ title: '添加失败，请重试', icon: 'none' })
    })
  },

  deleteWish(e) {
    store.deleteWish(e.currentTarget.dataset.id).then(() => this.refresh())
  },

  toggleWishDone(e) {
    store.toggleWishDone(e.currentTarget.dataset.id).then(() => this.refresh())
  },

  // 点击正文：展开/收起长备注
  toggleWishExpand(e) {
    const id = e.currentTarget.dataset.id
    const wishes = this.data.wishes.map(w =>
      w.id === id ? Object.assign({}, w, { expanded: !w.expanded }) : w)
    this.setData({ wishes })
  },

  clearWishes() {
    if (this.data.wishes.length === 0) return
    wx.showModal({
      title: '清空心愿单',
      content: this.data.isAdmin ? '确定清空所有人的心愿吗？' : '确定清空你的心愿吗？',
      success: (res) => {
        if (res.confirm) store.clearWishes().then(() => this.refresh())
      },
    })
  },
})
