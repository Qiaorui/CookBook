// 云函数 login：白名单校验 + 提交申请
//
// action:
//   （默认/status）只看自己的授权状态，不创建任何记录
//   apply：用户主动申请，带 name(称呼)、note(备注，可选)，upsert 一条 pending
//
// 返回 { status, role, isAdmin, openid, name }
//   status: 'approved'|'pending'|'rejected'|'none'
//   role:   'family'（家人，可用家庭日常）| 'guest'（客人，只能用聚餐局）| 'admin'
//
// users 集合权限应设为「自定义安全规则 {"read":false,"write":false}」——
// 客户端无权限，只有本云函数(管理员权限)能访问，保证谁也改不了自己的状态。
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const USERS = 'users'

// ★★★ 管理员 openid（你自己）★★★
const ADMIN_OPENIDS = [
  'oIEk83SJA98G1AtgKnZ1nvNoCzdk',
]

async function findUser(openid) {
  const res = await db.collection(USERS).where({ _openid: openid }).limit(1).get()
  return res.data && res.data[0]
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  const isAdmin = ADMIN_OPENIDS.indexOf(OPENID) >= 0
  const action = (event && event.action) || 'status'

  try {
    // 管理员：永远放行，等同于家人权限
    if (isAdmin) {
      return { status: 'approved', role: 'admin', isAdmin: true, openid: OPENID, name: '管理员' }
    }

    let user = await findUser(OPENID)

    // 提交申请：带称呼，upsert pending（已在也别重复建）
    if (action === 'apply') {
      const name = ((event && event.name) || '').trim().slice(0, 20)
      const note = ((event && event.note) || '').trim().slice(0, 100)
      if (!name) return { status: 'none', role: '', isAdmin: false, openid: OPENID, error: 'name required' }

      if (!user) {
        await db.collection(USERS).add({
          data: { _openid: OPENID, name, note, status: 'pending', role: '', createdAt: Date.now() },
        })
      } else if (user.status !== 'approved') {
        // 允许被拒后重新申请，更新称呼/备注、回到 pending
        await db.collection(USERS).doc(user._id).update({
          data: { name, note, status: 'pending', updatedAt: Date.now() },
        })
      }
      return { status: 'pending', role: '', isAdmin: false, openid: OPENID, name }
    }

    // 仅查询状态
    if (!user) {
      return { status: 'none', role: '', isAdmin: false, openid: OPENID }
    }
    // 老数据没有 role 字段的，默认按 guest 处理（更安全：不给家庭日常权限）
    const role = user.role || (user.status === 'approved' ? 'guest' : '')
    return { status: user.status, role, isAdmin: false, openid: OPENID, name: user.name || '' }
  } catch (e) {
    console.error('[login] 失败:', e)
    // 安全默认：出错不自动放行
    return { status: 'none', role: '', isAdmin: false, openid: OPENID, error: String(e) }
  }
}
