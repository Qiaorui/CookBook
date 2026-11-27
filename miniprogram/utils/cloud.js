// 云开发配置 —— 照片封面、心愿单等共用同一开关。
//
// 留空 = 纯本机模式（游客 AppID 也能用，数据只在本机）。
// 填入你的微信云开发环境 ID（如 'cloud1-xxxxxx'）= 开启云同步（家人共享）。
//
// 开启步骤见 README「云开发」一节：换 AppID -> 开通云开发 -> 建集合 -> 填环境 ID。
const CLOUD_ENV = 'cloud1-d3glplli46396713f'

function enabled() {
  return !!(CLOUD_ENV && typeof wx !== 'undefined' && wx.cloud)
}

module.exports = { CLOUD_ENV, enabled }
