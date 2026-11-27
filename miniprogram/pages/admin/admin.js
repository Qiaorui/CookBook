const app = getApp()

Page({
  data: {
    tab: 'pending', // pending | all
    users: [],
    loading: true,
    error: '',
  },

  onShow() {
    // 等 auth 解析完再判断管理员（冷启动直接进管理页时更稳）
    const ready = app.authReady || Promise.resolve()
    ready.then(() => {
      if (!(app.globalData.auth && app.globalData.auth.isAdmin)) {
        wx.showToast({ title: '仅管理员可用', icon: 'none' })
        setTimeout(() => wx.navigateBack(), 800)
        return
      }
      this.load()
    })
  },

  switchTab(e) {
    this.setData({ tab: e.currentTarget.dataset.tab }, () => this.load())
  },

  load() {
    this.setData({ loading: true, error: '' })
    const action = this.data.tab === 'pending' ? 'listPending' : 'listAll'
    wx.cloud.callFunction({ name: 'admin', data: { action } })
      .then(res => {
        const r = (res && res.result) || {}
        if (!r.ok) {
          this.setData({ loading: false, error: r.error || '加载失败' })
          return
        }
        const users = (r.users || []).map(u => ({
          openid: u._openid,
          name: u.name || '(未填称呼)',
          note: u.note || '',
          status: u.status,
          role: u.role || '',
          roleLabel: u.role === 'family' ? '家人' : (u.role === 'guest' ? '客人' : ''),
          createdAt: u.createdAt ? this.fmt(u.createdAt) : '',
        }))
        this.setData({ loading: false, users })
      })
      .catch(e => {
        console.error('[admin] 调用失败:', e)
        this.setData({ loading: false, error: '云函数未部署或出错：' + (e.errMsg || e.message || '') })
      })
  },

  fmt(ts) {
    const d = new Date(ts)
    const p = n => (n < 10 ? '0' + n : n)
    return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
  },

  act(e) {
    if (this._busy) return // 防连点重复提交
    const { openid, op, role } = e.currentTarget.dataset
    const data = { action: op, openid }
    if (role) data.role = role // approve 时带 family/guest
    this._busy = true
    wx.cloud.callFunction({ name: 'admin', data })
      .then(res => {
        const r = (res && res.result) || {}
        if (r.ok) {
          wx.showToast({ title: '已处理', icon: 'none' })
          this.load()
        } else {
          wx.showToast({ title: r.error || '失败', icon: 'none' })
        }
      })
      .catch(() => wx.showToast({ title: '调用失败', icon: 'none' }))
      .then(() => { this._busy = false })
  },
})
