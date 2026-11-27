// 云函数 admin：管理员审批白名单
// 仅 ADMIN_OPENIDS 中的 openid 可调用（服务端校验，客户端无法伪造）。
// action: listPending | listAll | approve(family|guest) | setRole | reject | remove
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const USERS = 'users'

// ★★★ 必须和 login 云函数里的 ADMIN_OPENIDS 保持一致 ★★★
const ADMIN_OPENIDS = [
  'oIEk83SJA98G1AtgKnZ1nvNoCzdk',
]

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  if (ADMIN_OPENIDS.indexOf(OPENID) < 0) {
    return { ok: false, error: 'forbidden' }
  }

  const { action, openid, role } = event || {}
  try {
    if (action === 'listPending' || action === 'listAll') {
      let q = db.collection(USERS)
      if (action === 'listPending') q = q.where({ status: 'pending' })
      const res = await q.orderBy('createdAt', 'desc').limit(100).get()
      return { ok: true, users: res.data }
    }

    if (!openid) return { ok: false, error: 'missing openid' }

    // 先查到该用户文档 _id，再用 doc().update/remove（比 where 批量更新更稳）
    const found = await db.collection(USERS).where({ _openid: openid }).limit(1).get()
    const doc = found.data && found.data[0]
    if (!doc) return { ok: false, error: 'user not found' }

    // 通过：同时设定角色 family（家人，可用家庭日常）或 guest（客人，仅聚餐局）
    if (action === 'approve' || action === 'setRole') {
      const r = role === 'family' ? 'family' : 'guest'
      await db.collection(USERS).doc(doc._id).update({
        data: { status: 'approved', role: r, updatedAt: Date.now() },
      })
      return { ok: true, role: r }
    }
    if (action === 'reject') {
      await db.collection(USERS).doc(doc._id).update({ data: { status: 'rejected', updatedAt: Date.now() } })
      return { ok: true }
    }
    if (action === 'remove') {
      await db.collection(USERS).doc(doc._id).remove()
      return { ok: true }
    }
    return { ok: false, error: 'unknown action' }
  } catch (e) {
    console.error('[admin] 失败:', e)
    return { ok: false, error: String(e) }
  }
}
