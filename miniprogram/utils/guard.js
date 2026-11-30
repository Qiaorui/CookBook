// 白名单门禁：各 tab 页在 onShow 调用 ensureAuthorized()。
// - 本机模式：直接放行。
// - 云模式：等待 app.authReady（login 云函数结果），未授权则 reLaunch 到 auth 页拦截。
//
// 返回 Promise<boolean>：true=已授权可继续渲染；false=已拦截。
const cloud = require('./cloud.js')

function guard() {
  if (!cloud.enabled()) return Promise.resolve(true)
  const app = getApp()
  const ready = (app && app.authReady) || Promise.resolve({ status: 'approved' })
  return ready.then((a) => {
    if (a && a.status === 'approved') return true
    // 登录合规：未授权但用户选择了「先随便逛逛」-> 放行只读浏览，
    // 不再强制 reLaunch 拦截（用户取消登录后仍能使用基础功能）。
    if (app && app.isGuestBrowse && app.isGuestBrowse()) return true
    wx.reLaunch({ url: '/pages/auth/auth' })
    return false
  })
}

module.exports = { ensureAuthorized: guard }
