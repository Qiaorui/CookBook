// 本地状态：点菜清单（按桌隔离）/ 采购勾选
const tables = require('./tables.js')
const CHECK_KEY = 'shopping_checked'

// 点菜清单现在按「当前桌」隔离（家庭日常 / 聚餐局）。
// getWishlist 等 API 保持同步读缓存，写操作同时更新缓存 + 云端。
function getWishlist() {
  const cur = tables.getCurrent()
  return cur ? tables.getItems(cur.id) : []
}

function isWished(id) {
  return getWishlist().indexOf(id) >= 0
}

// 返回 true 表示「已加入」（写缓存立即生效，云端异步）
// 返回 { added } 或 null（当前桌已结束/无桌，拒绝写入）
function toggleWish(id) {
  const cur = tables.getCurrent()
  if (!cur) return null
  if (cur.closed) return null // 已结束的桌只读，不允许加/减菜
  const list = tables.getItems(cur.id)
  const i = list.indexOf(id)
  let added
  if (i >= 0) {
    added = false
    tables.removeItem(id)
  } else {
    added = true
    tables.addItem(id)
  }
  return added
}

function removeWish(id) {
  const cur = tables.getCurrent()
  if (!cur || cur.closed) return
  tables.removeItem(id)
}

function clearWishlist() {
  const cur = tables.getCurrent()
  if (!cur || cur.closed) return
  tables.clearTable()
}

// 合并食材：同名合并，用量并列展示（不同单位用 + 连接）
// from 记录来源菜（id + name），避免同名菜（如两个"红烧肉/排骨"变体）被误合并。
function buildShopping(recipes) {
  const map = {}
  const order = []
  recipes.forEach(r => {
    (r.materials || []).forEach(m => {
      const name = m.name
      if (!map[name]) {
        map[name] = { name, amounts: [], from: [], fromIds: [] }
        order.push(name)
      }
      const e = map[name]
      // 兼容多列：amounts 是数组；取所有非空用量去重
      const amts = Array.isArray(m.amounts) ? m.amounts : (m.amount ? [m.amount] : [])
      amts.forEach(a => { if (a && e.amounts.indexOf(a) < 0) e.amounts.push(a) })
      if (e.fromIds.indexOf(r.id) < 0) { e.fromIds.push(r.id); if (e.from.indexOf(r.name) < 0) e.from.push(r.name) }
    })
  })
  return order.map(name => ({
    name,
    amountText: map[name].amounts.join(' + '),
    from: map[name].from,
    fromIds: map[name].fromIds,
  }))
}

function getChecked() {
  return wx.getStorageSync(CHECK_KEY) || {}
}

function setChecked(obj) {
  wx.setStorageSync(CHECK_KEY, obj)
}

// ---- 心愿单：自由填写的「想吃但菜单里没有的菜」 ----
// 每条: { id, text, note, done, createdAt }
//
// 云模式（utils/cloud.js 开启）下，心愿单存云数据库集合 `winnings`，
// 全家共享；本地 storage 只作缓存。本机模式下纯本地。
const cloud = require('./cloud.js')
const WISHES_KEY = 'free_wishes'
const WISH_COLLECTION = 'wishes'

function _readWishCache() {
  return wx.getStorageSync(WISHES_KEY) || []
}
function _writeWishCache(list) {
  wx.setStorageSync(WISHES_KEY, list)
}

// 心愿单是否走云：仅「家人/管理员」+ 云环境。宾客的心愿单纯本机（不碰全家共享心愿，
// 避免宾客清空/删改家人的云心愿）。
function _wishCloud() {
  if (!cloud.enabled()) return false
  try {
    const app = getApp()
    return !!(app && app.canUseFamily && app.canUseFamily())
  } catch (e) { return false }
}

function getWishes() {
  return _readWishCache()
}

// 启动时拉取云端全量 -> 覆盖本地缓存（以云端为准）
async function syncWishesFromCloud() {
  if (!_wishCloud()) return
  try {
    const coll = wx.cloud.database().collection(WISH_COLLECTION)
    const all = []
    let skip = 0
    const PAGE = 20 // 客户端 limit 上限 20，超过会被静默截断
    for (;;) {
      const res = await coll.orderBy('createdAt', 'desc').skip(skip).limit(PAGE).get()
      const batch = res.data || []
      all.push.apply(all, batch)
      if (batch.length < PAGE) break
      skip += PAGE
      if (skip > 5000) break // 安全阀
    }
    _writeWishCache(all.map(d => ({
      id: d._id, text: d.text, note: d.note || '', done: !!d.done, createdAt: d.createdAt || 0,
    })))
  } catch (e) {
    // 集合不存在 / 无权限 / 离线：保留旧缓存
  }
}

async function addWish(text, note) {
  const t = (text || '').trim()
  if (!t) return null
  const data = { text: t, note: (note || '').trim(), done: false, createdAt: Date.now() }

  if (_wishCloud()) {
    const res = await wx.cloud.database().collection(WISH_COLLECTION).add({ data })
    const item = Object.assign({ id: res._id }, data)
    _writeWishCache([item].concat(_readWishCache()))
    return item
  }

  const item = Object.assign({ id: 'w' + Date.now() + '_' + Math.floor(Math.random() * 1000) }, data)
  _writeWishCache([item].concat(_readWishCache()))
  return item
}

async function deleteWish(id) {
  if (_wishCloud()) {
    try { await wx.cloud.database().collection(WISH_COLLECTION).doc(id).remove() } catch (e) { /* 忽略 */ }
  }
  _writeWishCache(_readWishCache().filter(w => w.id !== id))
}

async function toggleWishDone(id) {
  const list = _readWishCache()
  const cur = list.find(w => w.id === id)
  if (!cur) return
  const next = !cur.done
  if (_wishCloud()) {
    try {
      await wx.cloud.database().collection(WISH_COLLECTION).doc(id).update({ data: { done: next } })
    } catch (e) { /* 忽略 */ }
  }
  _writeWishCache(list.map(w => (w.id === id ? Object.assign({}, w, { done: next }) : w)))
}

async function clearWishes() {
  if (_wishCloud()) {
    const list = _readWishCache()
    // 家庭场景数据量小，逐个删即可（批量建议上云函数）
    await Promise.all(list.map(w =>
      wx.cloud.database().collection(WISH_COLLECTION).doc(w.id).remove().catch(() => {})))
  }
  _writeWishCache([])
}

// ---- 最近浏览：本机记录最近看过的菜（id 列表），仅本机，无需云同步 ----
const RECENT_KEY = 'recent_recipes'
const RECENT_MAX = 10

function getRecent() {
  return wx.getStorageSync(RECENT_KEY) || []
}

function pushRecent(id) {
  if (!id) return
  const list = getRecent().filter(x => x !== id)
  list.unshift(id)
  wx.setStorageSync(RECENT_KEY, list.slice(0, RECENT_MAX))
}

module.exports = {
  getWishlist,
  isWished,
  toggleWish,
  removeWish,
  clearWishlist,
  buildShopping,
  getChecked,
  setChecked,
  getWishes,
  syncWishesFromCloud,
  addWish,
  deleteWish,
  toggleWishDone,
  clearWishes,
  getRecent,
  pushRecent,
}
