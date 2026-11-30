// 桌子（局）领域逻辑：日常（常设）+ 聚餐局（临时、可分享）
//
// 数据模型（云模式）：
//   tables      集合：每张桌一条 { name, type:'family'|'party', status:'open'|'archived', createdAt }
//   table_items 集合：每点一道一条 { tableId, recipeId, createdAt }
// 本机模式 / 宾客的本机日常：current_table 指向本地桌，items 只存本地缓存，行为一致但不上云。
//
// 桌子指针上的 local:true 表示「本机桌」——其菜品只进本地缓存、绝不写云。
//   - 家人/管理员：日常 = 云桌(type:'family')，全家共享
//   - 宾客：日常 = 本机桌(type:'family', local:true)，自己玩
//   - 聚餐：所有人都是云桌(type:'party')，共享
const cloud = require('./cloud.js')

const TABLES_COL = 'tables'
const ITEMS_COL = 'table_items'
const KEY_CURRENT = 'current_table'
const CACHE_PREFIX = 'tbl_items_'

const DAILY_NAME = '日常'
// 宾客的本机日常桌（永不上云）
const LOCAL_DAILY = { id: 'local-daily', name: DAILY_NAME, type: 'family', local: true }

function _db() {
  return wx.cloud.database()
}
// 数据库命令（where 里做 in 查询等）
function _cmd() {
  return wx.cloud.database().command
}
function _col(name) {
  return _db().collection(name)
}

// ---------- 当前桌指针 ----------
// 返回已选定的桌；未初始化/客人无桌时返回 null。
// （本机模式在 onLaunch 会 ensureCurrent(true) 落本地家庭桌，所以本地用户不会为 null。）
function getCurrent() {
  return wx.getStorageSync(KEY_CURRENT) || null
}
function setCurrent(t) {
  wx.setStorageSync(KEY_CURRENT, t)
}

// ---------- 菜品缓存 ----------
function getItems(tableId) {
  if (!tableId) return []
  return wx.getStorageSync(CACHE_PREFIX + tableId) || []
}
function _setItems(tableId, ids) {
  if (!tableId) return
  wx.setStorageSync(CACHE_PREFIX + tableId, ids)
}
function _addCache(tableId, recipeId) {
  const ids = getItems(tableId).filter(x => x !== recipeId)
  ids.unshift(recipeId)
  _setItems(tableId, ids)
}
function _removeCache(tableId, recipeId) {
  _setItems(tableId, getItems(tableId).filter(x => x !== recipeId))
}

// ---------- 日常 ----------
// allowFamily=false（宾客）：用本机日常（永不上云），自己玩。
// allowFamily=true（家人/管理员）：用云端共享的日常桌；云不可用时回退本机。
async function ensureDaily(allowFamily) {
  // 宾客：本机日常
  if (allowFamily === false) {
    setCurrent(LOCAL_DAILY)
    return LOCAL_DAILY
  }
  if (!cloud.enabled()) {
    const ptr = { id: 'local-family', name: DAILY_NAME, type: 'family', local: true }
    setCurrent(ptr)
    return ptr
  }
  try {
    // 取家庭桌。不用 orderBy（避免依赖复合索引），取回后在本地选最早创建的，
    // 确保多人落到同一张（避免各看各的）。
    const res = await _col(TABLES_COL).where({ type: 'family' }).limit(20).get()
    let list = res.data || []
    let t = null
    if (list.length) {
      list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
      t = list[0]
    }
    if (!t) {
      const add = await _col(TABLES_COL).add({
        data: { name: DAILY_NAME, type: 'family', status: 'open', createdAt: Date.now() },
      })
      t = { _id: add._id, name: DAILY_NAME, type: 'family', status: 'open' }
    }
    const ptr = { id: t._id, name: t.name, type: 'family' }
    setCurrent(ptr)
    return ptr
  } catch (e) {
    console.error('[tables] 取日常桌失败，回退本机:', e)
    const ptr = { id: 'local-family', name: DAILY_NAME, type: 'family', local: true }
    setCurrent(ptr)
    return ptr
  }
}

// 当前用户 openid（来自 login），用于记录发起人/参与者
function myOpenid() {
  try {
    const app = getApp()
    return (app && app.globalData && app.globalData.auth && app.globalData.auth.openid) || ''
  } catch (e) { return '' }
}

// 校验一局是否仍然有效（存在且 status==='open'）。
// 注意区分：文档不存在 -> 视为已结束(false)；网络/其它异常 -> 不误杀(true)。
async function isPartyOpen(tableId) {
  if (!cloud.enabled()) return true
  try {
    const res = await _col(TABLES_COL).doc(tableId).get()
    // 查不到文档（res.data 为空）也要视为结束
    return !!(res.data && res.data.status === 'open')
  } catch (e) {
    const msg = (e && (e.errMsg || e.message)) || ''
    // 文档不存在（被删）-> 结束；其余（离线/超时）-> 保持 true 不误杀
    if (/not exist|does not exist|cannot find|DOCUMENT_NOT_FOUND/i.test(msg)) return false
    return true
  }
}

// 确保有当前桌。
// 若当前停在「已结束(archived)」的聚餐局：不清空，保留并标记 closed:true（页面据此只读）。
// 若无当前桌：家人落云端日常，宾客落本机日常。
async function ensureCurrent(allowFamily) {
  const cur = getCurrent()
  // 游客（allowFamily===false）：永远只认本机日常桌。
  // 若残留了之前授权时的云桌指针（家庭桌或聚餐局），一律丢弃，
  // 避免游客经 pullCurrent 读到云端数据。
  if (allowFamily === false) {
    return ensureDaily(false)
  }
  if (cur && cur.id) {
    // 聚餐局：校验状态，回写 closed 标记（保留当前桌，不踢人）
    if (cur.type === 'party') {
      const open = await isPartyOpen(cur.id)
      const updated = { id: cur.id, name: cur.name, type: 'party', closed: !open }
      setCurrent(updated)
      return updated
    }
    // 日常桌：
    if (cur.type === 'family') {
      // 宾客：只认本机日常
      if (allowFamily === false) return ensureDaily(false)
      // 家人/管理员：总是重新解析到「同一张」云端日常桌（最早的），
      // 避免旧缓存里的本机占位桌 / 错误家庭桌导致各看各的
      return ensureDaily(true)
    }
    return cur
  }
  // 没有任何当前桌：家人 -> 云端日常；宾客 -> 本机日常
  return ensureDaily(allowFamily)
}

// ---------- 聚餐局 ----------
function _uid() {
  return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

// 开一局；返回桌指针。云失败时降级为「本机局」（仍可用，只是不共享）。
async function createParty(name) {
  const nm = (name || '').trim() || '聚餐'
  if (!cloud.enabled()) {
    const ptr = { id: 'local-party-' + _uid(), name: nm, type: 'party' }
    setCurrent(ptr)
    return ptr
  }
  try {
    const add = await _col(TABLES_COL).add({
      data: {
        name: nm, type: 'party', status: 'open', createdAt: Date.now(),
        creator: myOpenid(),                       // 发起人
        participants: [myOpenid()].filter(Boolean), // 参与者（发起人先计入）
      },
    })
    const ptr = { id: add._id, name: nm, type: 'party' }
    setCurrent(ptr)
    return ptr
  } catch (e) {
    // 多半是 tables 集合未创建 / 无权限。降级为本机局，并抛出标记让页面提示。
    console.error('[tables] 开聚餐局上云失败，降级本机局:', e)
    const ptr = { id: 'local-party-' + _uid(), name: nm, type: 'party', localOnly: true, local: true }
    setCurrent(ptr)
    return ptr
  }
}

// 加入一局（经分享链接进入）；返回桌指针或 null。同时把本人记入 participants。
async function joinParty(tableId) {
  if (!tableId) return null
  if (!cloud.enabled()) {
    // 本机模式无真正的"分享加入"，忽略
    return null
  }
  // 未授权（游客）不得加入聚餐：既不写云，也不读取家庭数据。
  // 调用方（wishlist）会据 null 提示"需授权"。
  try {
    const app = getApp()
    if (app && app.isFullAccess && !app.isFullAccess()) return null
  } catch (e) { /* 取不到 app 时按正常流程 */ }
  try {
    const res = await _col(TABLES_COL).doc(tableId).get()
    const t = res.data
    // 只允许加入"进行中的聚餐局"：必须是 party 类型且未结束
    // （防止伪造 joinTable=<家庭桌id> 把宾客塞进家庭桌）
    if (!t || t.type !== 'party' || t.status === 'archived') return null
    // 记录参与者（用于历史可见性）
    const me = myOpenid()
    if (me) {
      const parts = Array.isArray(t.participants) ? t.participants : []
      if (parts.indexOf(me) < 0) {
        await _col(TABLES_COL).doc(tableId).update({
          data: { participants: _cmd().push(me) },
        }).catch(() => {})
      }
    }
    const ptr = { id: t._id, name: t.name, type: 'party' }
    setCurrent(ptr)
    return ptr
  } catch (e) {
    console.error('[tables] 加入聚餐失败:', e)
    return null
  }
}

// 回到「日常」。家人回云端日常，宾客回本机日常（都可用）。
async function backToDaily(allowFamily) {
  return ensureDaily(allowFamily)
}

// 归档当前聚餐局（吃完）。
// 权限：只有「发起人」或「家人/管理员」能结束。宾客（非发起人）调用返回 { ok:false }。
// 归档后：家人回家庭桌，客人则清空当前桌（回到"未加入"状态）。
async function archiveCurrent(allowFamily) {
  const cur = getCurrent()
  if (cur && cur.type === 'party' && cloud.enabled()) {
    // 校验权限：发起人 或 家人/管理员
    try {
      const res = await _col(TABLES_COL).doc(cur.id).get()
      const t = res.data || {}
      const me = myOpenid()
      const isCreator = t.creator && t.creator === me
      if (!isCreator && !allowFamily) {
        return { ok: false, error: 'forbidden' } // 宾客且非发起人：不能结束
      }
    } catch (e) {
      if (!allowFamily) return { ok: false, error: 'forbidden' }
    }
    // 归档写入：失败要如实返回，不能假装成功
    try {
      await _col(TABLES_COL).doc(cur.id).update({ data: { status: 'archived', archivedAt: Date.now() } })
    } catch (e) {
      console.error('[tables] 归档写入失败:', e)
      return { ok: false, error: 'archive failed' }
    }
  }
  if (allowFamily === false) {
    // 宾客：回本机日常
    return ensureDaily(false).then(() => ({ ok: true }))
  }
  await ensureDaily(true)
  return { ok: true }
}

// 进行中的聚餐局列表（不含家庭桌）。带各自菜品数，便于选择弹层展示。
async function listOpenParties() {
  if (!cloud.enabled()) return []
  try {
    const res = await _col(TABLES_COL)
      .where({ type: 'party', status: 'open' })
      .orderBy('createdAt', 'desc')
      .limit(20)
      .get()
    const tables = (res.data || []).map(t => ({ id: t._id, name: t.name, type: 'party', createdAt: t.createdAt }))
    // 取每桌菜品数（分页统计，客户端 limit 上限 20）
    const counts = {}
    try {
      const ids = tables.map(t => t.id)
      if (ids.length) {
        let skip = 0
        for (;;) {
          const r = await _col(ITEMS_COL).where({ tableId: _cmd().in(ids) }).skip(skip).limit(20).get()
          const batch = r.data || []
          batch.forEach(d => { counts[d.tableId] = (counts[d.tableId] || 0) + 1 })
          if (batch.length < 20) break
          skip += 20
          if (skip > 2000) break
        }
      }
    } catch (e) { /* 计数失败不影响列表 */ }
    tables.forEach(t => { t.count = counts[t.id] || 0 })
    return tables
  } catch (e) {
    return []
  }
}

// 切换到指定的已有局（不新建），并重绑当前桌
// 切换到指定的已有局。进入前校验状态：已结束的局标记 closed（只读），不再当可编辑。
async function switchTo(ptr) {
  if (!ptr || !ptr.id) return null
  let closed = false
  if (ptr.type === 'party' && cloud.enabled()) {
    closed = !(await isPartyOpen(ptr.id))
  }
  const next = { id: ptr.id, name: ptr.name, type: ptr.type || 'party', closed }
  setCurrent(next)
  await pullCurrent()
  return next
}
// 已归档（历史）聚餐局列表。
// scope='all'（家人/管理员）看全部；scope='mine'（宾客）只看自己参与过的。
async function listArchivedParties(scope) {
  if (!cloud.enabled()) return []
  try {
    const me = myOpenid()
    if (scope === 'mine' && !me) return []
    const all = []
    let skip = 0
    const PAGE = 20 // 客户端 limit 上限 20
    for (;;) {
      let q = _col(TABLES_COL).where({ type: 'party', status: 'archived' })
      if (scope === 'mine') {
        q = _col(TABLES_COL).where({ type: 'party', status: 'archived', participants: _cmd().elemMatch(_cmd().eq(me)) })
      }
      const res = await q.orderBy('createdAt', 'desc').skip(skip).limit(PAGE).get()
      const batch = res.data || []
      all.push.apply(all, batch)
      if (batch.length < PAGE) break
      skip += PAGE
      if (skip > 2000) break
    }
    return all.map(t => ({ id: t._id, name: t.name, createdAt: t.createdAt, archivedAt: t.archivedAt }))
  } catch (e) {
    console.error('[tables] 拉历史失败:', e)
    return []
  }
}

// 读取某一桌的菜品 id（不切当前桌，用于历史回看）
async function getTableItems(tableId) {
  if (!tableId) return []
  if (!cloud.enabled()) return getItems(tableId)
  try {
    const ids = []
    let skip = 0
    const PAGE = 20 // 客户端 limit 上限 20
    for (;;) {
      const res = await _col(ITEMS_COL)
        .where({ tableId })
        .orderBy('createdAt', 'desc')
        .skip(skip).limit(PAGE).get()
      ;(res.data || []).forEach(d => { if (d.recipeId && ids.indexOf(d.recipeId) < 0) ids.push(d.recipeId) })
      if ((res.data || []).length < PAGE) break
      skip += PAGE
      if (skip > 2000) break
    }
    return ids
  } catch (e) {
    console.error('[tables] 读历史菜品失败:', e)
    return []
  }
}

// ---------- 菜品增删 ----------
async function addItem(recipeId) {
  const cur = getCurrent()
  if (!cur || cur.closed) return
  // 本地缓存优先更新（UI 立即响应）
  _addCache(cur.id, recipeId)
  // 本机桌（宾客日常 / 本地局）：只进本地，不上云
  if (!cloud.enabled() || cur.local) return
  try {
    // 防御：确认该局仍未结束（防止往已归档的桌写数据）
    if (cur.type === 'party') {
      const open = await isPartyOpen(cur.id)
      if (!open) { _removeCache(cur.id, recipeId); return }
    }
    // 去重：同一道菜同一桌只留一条
    const dup = await _col(ITEMS_COL).where({ tableId: cur.id, recipeId }).limit(1).get()
    if (dup.data && dup.data.length) return
    await _col(ITEMS_COL).add({ data: { tableId: cur.id, recipeId, createdAt: Date.now() } })
  } catch (e) {
    console.error('[tables] 加菜上云失败（保留本地）:', e)
  }
}

async function removeItem(recipeId) {
  const cur = getCurrent()
  if (!cur) return
  _removeCache(cur.id, recipeId)
  if (!cloud.enabled() || cur.local) return
  try {
    // 正常每道菜只 1 条，但为稳妥循环删（客户端 limit 上限 20）
    for (;;) {
      const res = await _col(ITEMS_COL).where({ tableId: cur.id, recipeId }).limit(20).get()
      const batch = res.data || []
      if (batch.length === 0) break
      await Promise.all(batch.map(d => _col(ITEMS_COL).doc(d._id).remove().catch(() => {})))
      if (batch.length < 20) break
    }
  } catch (e) {
    console.error('[tables] 删菜上云失败:', e)
  }
}

async function clearTable() {
  const cur = getCurrent()
  if (!cur) return
  _setItems(cur.id, [])
  if (!cloud.enabled() || cur.local) return
  try {
    // 客户端 limit 上限 20：循环删到空（每次取 20 删除）
    for (;;) {
      const res = await _col(ITEMS_COL).where({ tableId: cur.id }).limit(20).get()
      const batch = res.data || []
      if (batch.length === 0) break
      await Promise.all(batch.map(d => _col(ITEMS_COL).doc(d._id).remove().catch(() => {})))
      if (batch.length < 20) break
    }
  } catch (e) {
    console.error('[tables] 清空上云失败:', e)
  }
}

// 拉取当前桌的菜品到本地缓存（云模式；以云端为准）
// 本机桌直接返回本地缓存，不联网。
async function pullCurrent() {
  const cur = getCurrent()
  if (!cur) return []
  if (!cloud.enabled() || cur.local) return getItems(cur.id)
  try {
    const ids = []
    let skip = 0
    const PAGE = 20 // 客户端 limit 上限 20
    for (;;) {
      const res = await _col(ITEMS_COL)
        .where({ tableId: cur.id })
        .orderBy('createdAt', 'desc')
        .skip(skip).limit(PAGE).get()
      ;(res.data || []).forEach(d => { if (d.recipeId && ids.indexOf(d.recipeId) < 0) ids.push(d.recipeId) })
      if ((res.data || []).length < PAGE) break
      skip += PAGE
      if (skip > 2000) break
    }
    _setItems(cur.id, ids)
  } catch (e) {
    console.error('[tables] 拉取菜品失败（保留缓存）:', e)
  }
  return getItems(cur.id)
}

// ---------- 实时监听当前桌 ----------
// onChange(ids) 在桌面菜品变化时回调（携带最新 id 列表，已写入缓存）。
// 返回一个 unwatch 函数；页面 onHide/onUnload 时调用以释放连接。
let _watcher = null
let _watchTableId = null

function watchCurrent(onChange) {
  if (!cloud.enabled()) return function noop() {}
  const cur = getCurrent()
  if (!cur || !cur.id || cur.local) return function noop() {} // 本机桌无需实时监听

  // 先解绑旧的
  unwatch()

  try {
    _watchTableId = cur.id
    _watcher = _col(ITEMS_COL).where({ tableId: cur.id }).watch({
      onChange: (snapshot) => {
        try {
          const docs = snapshot.docs || []
          const ids = []
          docs.forEach(d => { if (d.recipeId && ids.indexOf(d.recipeId) < 0) ids.push(d.recipeId) })
          // watch 返回的排序不保证与 createdAt 一致，这里按 createdAt 倒序兜底
          docs.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
          const ordered = []
          docs.forEach(d => { if (d.recipeId && ordered.indexOf(d.recipeId) < 0) ordered.push(d.recipeId) })
          _setItems(cur.id, ordered)
          if (typeof onChange === 'function') onChange(ordered)
        } catch (e) {
          console.error('[tables] watch 回调异常:', e)
        }
      },
      onError: (err) => {
        console.error('[tables] watch 出错（将回退到手拉）:', err)
      },
    })
  } catch (e) {
    console.error('[tables] watch 建立失败（回退手拉）:', e)
  }

  return function unwatchFn() {
    unwatch()
  }
}

function unwatch() {
  if (_watcher) {
    try { _watcher.close() } catch (e) { /* 忽略 */ }
    _watcher = null
  }
  _watchTableId = null
}

module.exports = {
  getCurrent,
  setCurrent,
  ensureCurrent,
  ensureDaily,
  backToDaily,
  createParty,
  joinParty,
  archiveCurrent,
  listOpenParties,
  switchTo,
  listArchivedParties,
  getTableItems,
  getItems,
  addItem,
  removeItem,
  clearTable,
  pullCurrent,
  watchCurrent,
  unwatch,
}
