// 封面照片：拍照 / 相册 / 替换 / 移除
//
// 存储策略（两种模式，开关在 utils/cloud.js）：
//   1) 云存储模式（cloud.enabled() 为真）——【推荐，家人共享】
//      - 图片文件：微信云存储 (CDN)，<image src="cloud://..."> 直接渲染
//      - 映射(哪道菜->哪张图)：云数据库集合 `covers`，每条 { _id: 菜谱id, fileID, updateTime }
//      - 本地 storage 仅作「缓存」：启动时 syncFromCloud() 拉全量覆盖，页面同步读缓存
//   2) 本机模式——游客 AppID 也能用
//      - 图片文件复制到 USER_DATA_PATH/covers，映射存本地 storage
//
// 一致性：云模式下「读缓存、写双写」。上传 -> 先传文件，再写 DB，再改缓存；
//         移除 -> 删 DB 文档 + 删云文件 + 清缓存。
const cloud = require('./cloud.js')

const KEY = 'recipe_covers' // 本地缓存: { 菜谱id: 路径|cloud://fileID }
const COLLECTION = 'covers'  // 云数据库集合名（需自行创建）
const CLOUD_ENV = cloud.CLOUD_ENV

function cloudEnabled() {
  return cloud.enabled()
}

// ---------- 本地缓存 ----------
function _all() {
  return wx.getStorageSync(KEY) || {}
}

function _cacheSet(id, val) {
  const m = _all()
  if (val) m[id] = val
  else delete m[id]
  wx.setStorageSync(KEY, m)
}

function getCover(id) {
  return _all()[id] || ''
}

function getAll() {
  return _all()
}

// ---------- 选图 ----------
function _pick(source) {
  return new Promise((resolve, reject) => {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: [source], // 'camera' | 'album'
      sizeType: ['compressed'],
      success: (res) => resolve(res.tempFiles[0].tempFilePath),
      fail: reject,
    })
  })
}

// ---------- 本机存储 ----------
function _saveLocal(tempPath, id) {
  const fs = wx.getFileSystemManager()
  const dir = wx.env.USER_DATA_PATH + '/covers'
  try {
    fs.accessSync(dir)
  } catch (e) {
    fs.mkdirSync(dir, true)
  }
  const dest = dir + '/' + id + '_' + Date.now() + '.jpg'
  fs.copyFileSync(tempPath, dest)
  return dest
}

function _unlinkLocal(p) {
  if (!p || p.indexOf('cloud://') === 0) return
  try {
    wx.getFileSystemManager().unlinkSync(p)
  } catch (e) { /* 文件可能已不存在 */ }
}

// ---------- 云存储 ----------
function _uploadCloudFile(tempPath, id) {
  return new Promise((resolve, reject) => {
    wx.cloud.uploadFile({
      cloudPath: 'covers/' + id + '_' + Date.now() + '.jpg',
      filePath: tempPath,
      success: (r) => resolve(r.fileID),
      fail: (err) => {
        // 把微信 fail 对象里所有可用信息都抓出来（errMsg/errCode 常在非标准位置）
        const info = {
          errMsg: err && err.errMsg,
          errCode: err && err.errCode,
          code: err && err.code,
          message: err && err.message,
          stack: err && err.stack,
          keys: err ? Object.keys(err) : [],
        }
        console.error('[cover] uploadFile fail 原始信息:', JSON.stringify(info))
        const e = new Error('uploadFile: ' + (info.errMsg || info.errCode || info.message || 'unknown'))
        e.raw = info
        reject(e)
      },
    })
  })
}

function _deleteCloudFiles(fileList) {
  return new Promise((resolve) => {
    const files = (fileList || []).filter(f => f && f.indexOf('cloud://') === 0)
    if (files.length === 0) return resolve()
    wx.cloud.deleteFile({ fileList: files, complete: resolve })
  })
}

// 写/更新一条映射文档（_id = 菜谱 id，set 可创建）
function _setCloudDoc(id, fileID) {
  return wx.cloud.database().collection(COLLECTION).doc(id).set({
    data: { fileID: fileID, updateTime: Date.now() },
  })
}

function _removeCloudDoc(id) {
  return wx.cloud.database().collection(COLLECTION).doc(id).remove()
}

// 启动时把云数据库里的全量映射拉进本地缓存（以云为准）
async function syncFromCloud() {
  if (!cloudEnabled()) return
  try {
    const coll = wx.cloud.database().collection(COLLECTION)
    const map = {}
    const PAGE = 100
    let skip = 0
    for (;;) {
      const res = await coll.skip(skip).limit(PAGE).get()
      ;(res.data || []).forEach(d => {
        if (d._id && d.fileID) map[d._id] = d.fileID
      })
      if ((res.data || []).length < PAGE) break
      skip += PAGE
      if (skip > 5000) break // 安全阀
    }
    wx.setStorageSync(KEY, map) // 整表覆盖 = 云端为准
  } catch (e) {
    // 集合不存在 / 无权限 / 离线：保留旧缓存，不影响浏览
  }
}

// ---------- 对外：保存 ----------
async function chooseAndSave(id, source) {
  const temp = await _pick(source)
  const old = getCover(id)

  if (cloudEnabled()) {
    let fileID
    try {
      fileID = await _uploadCloudFile(temp, id)
    } catch (e) {
      console.error('[cover] 上传云存储失败:', e)
      throw e
    }
    try {
      await _setCloudDoc(id, fileID)
    } catch (e) {
      console.error('[cover] 写数据库失败(检查 covers 集合是否存在/权限):', e)
      throw e
    }
    _cacheSet(id, fileID)
    if (old && old !== fileID) await _deleteCloudFiles([old])
    return fileID
  }

  // 本机模式
  const saved = _saveLocal(temp, id)
  _cacheSet(id, saved)
  if (old && old !== saved) _unlinkLocal(old)
  return saved
}

// ---------- 对外：移除 ----------
async function remove(id) {
  const cur = getCover(id)
  _cacheSet(id, '')

  if (cloudEnabled()) {
    try { await _removeCloudDoc(id) } catch (e) { /* 文档可能不存在 */ }
    await _deleteCloudFiles([cur])
    return
  }

  _unlinkLocal(cur)
}

module.exports = {
  CLOUD_ENV,
  cloudEnabled,
  syncFromCloud,
  getCover,
  getAll,
  chooseAndSave,
  remove,
}
