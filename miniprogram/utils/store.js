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
// 每条: { id, text, note, done, createdAt, by, byName, role }
//
// 云模式 + 已授权（含宾客）：存云数据库集合 `wishes`。
// 可见性：管理员看全部；家人/宾客只看自己的（每个人的「点单板」，做饭的人统览）。
//   实现上按 by(openid) 过滤 —— 集合权限是全员可读写，属 UI 级隔离（家用足够）。
// 未授权（游客浏览态）/ 无云：走本机 storage。
const cloud = require('./cloud.js')
const WISH_COLLECTION = 'wishes'

function _auth() {
  try { return (getApp() && getApp().globalData && getApp().globalData.auth) || {} } catch (e) { return {} }
}
function _isApproved() { return _auth().status === 'approved' }
function _isAdmin() { return !!_auth().isAdmin }
function _openid() { return _auth().openid || '' }
function _byName() { return _auth().name || '未署名' }
function _role() {
  const a = _auth()
  return a.role || (a.isAdmin ? 'admin' : 'guest')
}

// 心愿单是否走云：已授权 + 云环境（宾客也走；仅游客浏览态走本机）
function _wishCloud() { return cloud.enabled() && _isApproved() }

// 缓存按用户隔离：换账号不串数据
function _wishKey() { return 'free_wishes:' + ((cloud.enabled() && _openid()) || 'local') }
function _readWishCache() {
  try { return wx.getStorageSync(_wishKey()) || [] } catch (e) { return [] }
}
function _writeWishCache(list) {
  try { wx.setStorageSync(_wishKey(), list) } catch (e) {}
}

// ---------- 旧版本心愿单迁移 ----------
// 旧版本：宾客心愿只存本机（全局 key 'free_wishes'）；家人/管理员上云（本机只是云端快照）。
// 新版本：已授权用户一律上云，缓存 key 改为按用户隔离 free_wishes:<openid>。
// 若不迁移，宾客在旧版写的心愿会「凭空消失」（数据还在旧 key，但新代码不读它）。
const LEGACY_WISHES_KEY = 'free_wishes'
const LEGACY_MARK_PREFIX = 'legacy_wish_migrated:'

function _legacyList() {
  try {
    const v = wx.getStorageSync(LEGACY_WISHES_KEY)
    return Array.isArray(v) ? v : []
  } catch (e) { return [] }
}
function _normLegacy(w) {
  return Object.assign({}, w, {
    by: w.by || '',
    byName: w.byName || _byName(),
    role: w.role || _role(),
  })
}

// 未授权（游客浏览态）：把旧全局缓存合并进按用户隔离的新 key（不删旧 key，留给后续可能的云迁移）
function _migrateLegacyLocal() {
  const old = _legacyList()
  if (!old.length) return
  const seen = {}
  const list = []
  _readWishCache().concat(old.map(_normLegacy)).forEach((w) => {
    if (w && w.id && !seen[w.id]) { seen[w.id] = 1; list.push(w) }
  })
  _writeWishCache(list)
}

// 已授权用户：宾客的老本机心愿迁移上云；家人/管理员的老本机数据只是云端快照，直接丢弃。
// 逐条上传 + 本机标记，失败可安全重试、不重复。
async function migrateLegacyWishes() {
  const old = _legacyList()
  if (!old.length) return
  // 未授权或 openid 未就绪（冷启动 auth 未解析）：先只做本机合并，别误传云
  if (!_wishCloud() || !_openid()) { _migrateLegacyLocal(); return }
  const a = _auth()
  const wasCloudBacked = a.isAdmin || a.role === 'family' || a.role === 'admin'
  if (wasCloudBacked) {
    try { wx.removeStorageSync(LEGACY_WISHES_KEY) } catch (e) {} // 云端快照，丢弃即可
    return
  }
  // 宾客：旧版只在本机 -> 上传到云端（带 by/byName/role）
  const markKey = LEGACY_MARK_PREFIX + (_openid() || 'local')
  let done = {}
  try { done = wx.getStorageSync(markKey) || {} } catch (e) { done = {} }
  const coll = wx.cloud.database().collection(WISH_COLLECTION)
  let ok = true
  for (let i = 0; i < old.length; i++) {
    const w = old[i] || {}
    const text = (w.text || '').trim()
    if (!text) continue
    const lid = w.id || ((w.createdAt || 0) + '|' + text)
    if (done[lid]) continue
    try {
      await coll.add({ data: {
        text,
        note: (w.note || '').trim(),
        done: !!w.done,
        createdAt: w.createdAt || Date.now(),
        by: _openid(),
        byName: _byName(),
        role: _role(),
      } })
      done[lid] = 1
      try { wx.setStorageSync(markKey, done) } catch (e) {}
    } catch (e) { ok = false; break }
  }
  if (ok) {
    try { wx.removeStorageSync(LEGACY_WISHES_KEY); wx.removeStorageSync(markKey) } catch (e) {}
  }
}

function getWishes() {
  // 游客浏览态等不走云的场景：先把旧全局缓存并进来
  if (!_wishCloud()) _migrateLegacyLocal()
  return _readWishCache()
}

function _mapDoc(d) {
  return {
    id: d._id,
    text: d.text,
    note: d.note || '',
    done: !!d.done,
    createdAt: d.createdAt || 0,
    by: d.by || d._openid || '',
    byName: d.byName || d.name || '',
    role: d.role || '',
  }
}

// 启动/进页拉取：管理员取全部，其他人只取自己创建的 -> 覆盖本地缓存
async function syncWishesFromCloud() {
  await migrateLegacyWishes() // 先把旧版本本机心愿迁移上云（仅首次、幂等）
  if (!_wishCloud()) return
  try {
    const coll = wx.cloud.database().collection(WISH_COLLECTION)
    const PAGE = 20 // 客户端 limit 上限 20
    const byId = {}
    let skip = 0
    for (;;) {
      let q = coll
      // 按系统自带的 _openid 过滤：新老记录（老记录没有自定义 by）都能命中
      if (!_isAdmin()) q = q.where({ _openid: _openid() })
      const res = await q.skip(skip).limit(PAGE).get()
      const batch = res.data || []
      batch.forEach(d => { if (d._id) byId[d._id] = d }) // 去重（无 orderBy 分页可能重复）
      if (batch.length < PAGE) break
      skip += PAGE
      if (skip > 5000) break // 安全阀
    }
    const all = Object.keys(byId).map(k => byId[k])
    all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    _writeWishCache(all.map(_mapDoc))
  } catch (e) {
    // 集合不存在 / 无权限 / 离线：保留旧缓存
  }
}

async function addWish(text, note) {
  const t = (text || '').trim()
  if (!t) return null
  const data = {
    text: t, note: (note || '').trim(), done: false, createdAt: Date.now(),
    byName: _byName(), role: _role(),
  }

  if (_wishCloud()) {
    data.by = _openid()
    const res = await wx.cloud.database().collection(WISH_COLLECTION).add({ data })
    const item = Object.assign({ id: res._id }, data)
    _writeWishCache([item].concat(_readWishCache()))
    return item
  }

  const item = Object.assign(
    { id: 'w' + Date.now() + '_' + Math.floor(Math.random() * 1000), by: '' },
    data
  )
  _writeWishCache([item].concat(_readWishCache()))
  return item
}

// 是否可改某条：管理员全可改；其他人仅自己创建的（本机项 by 为空视为自己的）
function _canEdit(item) {
  if (_isAdmin()) return true
  return !item.by || item.by === _openid()
}

async function deleteWish(id) {
  const cur = _readWishCache().find(w => w.id === id)
  if (cur && !_canEdit(cur)) return
  if (_wishCloud() && cur && cur.by) {
    try { await wx.cloud.database().collection(WISH_COLLECTION).doc(id).remove() } catch (e) { /* 忽略 */ }
  }
  _writeWishCache(_readWishCache().filter(w => w.id !== id))
}

async function toggleWishDone(id) {
  const list = _readWishCache()
  const cur = list.find(w => w.id === id)
  if (!cur || !_canEdit(cur)) return
  const next = !cur.done
  if (_wishCloud() && cur.by) {
    try {
      await wx.cloud.database().collection(WISH_COLLECTION).doc(id).update({ data: { done: next } })
    } catch (e) { /* 忽略 */ }
  }
  _writeWishCache(list.map(w => (w.id === id ? Object.assign({}, w, { done: next }) : w)))
}

// 清空：清掉当前可见的全部（管理员=全部；其他人=自己的）
async function clearWishes() {
  const list = _readWishCache()
  if (_wishCloud()) {
    await Promise.all(list.filter(w => w.by).map(w =>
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
