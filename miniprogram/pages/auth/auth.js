const app = getApp()

Page({
  data: {
    status: 'none',   // none | pending | rejected | error
    isAdmin: false,
    openid: '',
    appliedName: '',  // 待审核时展示申请人称呼
    submitting: false,
  },

  onLoad() {
    this.recheck()
  },

  recheck() {
    const a = app.globalData.auth || {}
    if (a.status === 'approved') {
      wx.switchTab({ url: '/pages/index/index' })
      return
    }
    // 云函数返回 none 表示还没申请过
    this._name = a.name || ''  // 预填（被拒后重申请）
    this._note = ''
    this.setData({
      status: a.status || 'none',
      isAdmin: !!a.isAdmin,
      openid: a.openid || '',
      appliedName: a.name || '',
    })
  },

  onName(e) { this._name = e.detail.value },
  onNote(e) { this._note = e.detail.value },

  submitApply() {
    // 非受控输入：从实例字段读（避免 setData 回写打断中文输入法）
    const name = (this._name || '').trim()
    const note = (this._note || '').trim()
    if (!name) {
      wx.showToast({ title: '请填一个称呼，方便管理员认出你', icon: 'none' })
      return
    }
    this.setData({ submitting: true })
    wx.cloud.callFunction({
      name: 'login',
      data: { action: 'apply', name, note },
    }).then((res) => {
      this.setData({ submitting: false })
      const r = (res && res.result) || {}
      if (r.status === 'pending') {
        app.globalData.auth = Object.assign({}, app.globalData.auth, { status: 'pending', name })
        this.setData({ status: 'pending', appliedName: name })
        wx.showToast({ title: '申请已提交', icon: 'none' })
      } else if (r.status === 'approved') {
        // 已是授权用户（如管理员）：刷新 authReady 再进，避免被 guard 回踢
        app.refreshAuth().then(() => wx.switchTab({ url: '/pages/index/index' }))
      } else {
        wx.showToast({ title: '提交失败：' + (r.error || '未知'), icon: 'none' })
      }
    }).catch((e) => {
      this.setData({ submitting: false })
      console.error('[auth] 申请失败:', e)
      wx.showToast({ title: '提交失败，请重试', icon: 'none' })
    })
  },

  // 重新校验（已申请后点"刷新"）
  refresh() {
    wx.showLoading({ title: '检查中', mask: true })
    app.refreshAuth().then((a) => {
      wx.hideLoading()
      if (a.status === 'approved') {
        wx.switchTab({ url: '/pages/index/index' })
      } else {
        this.setData({ status: a.status || 'none', isAdmin: !!a.isAdmin, openid: a.openid || '' })
        wx.showToast({ title: a.status === 'pending' ? '还没通过，请稍后' : '尚未申请', icon: 'none' })
      }
    }).catch(() => {
      wx.hideLoading()
      wx.showToast({ title: '检查失败，请重试', icon: 'none' })
    })
  },

  goAdmin() {
    wx.navigateTo({ url: '/pages/admin/admin' })
  },
})
