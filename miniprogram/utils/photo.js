// 菜品照片：一菜多图（相册）+ 固定封面
//
// 存储模型（covers 集合，每条 _id = 菜谱id）：
//   {
//     photos: [{ fileID, by, createdAt }],   // 该菜所有照片（人人可加）
//     coverFileID: 'cloud://...' | '',        // 选作封面的那张（家人/管理员可改）
//     updateTime: ts,                          // 兼容旧字段
//     fileID: 'cloud://...'                    // 兼容旧单图数据（读取时并入 photos）
//   }
//
// 权限（界面层）：任何登录用户可「加照片、看照片」；
//             「设封面、删照片」仅家人/管理员（由详情页用 app.canUseFamily() 控制入口）。
//
// 本机模式（未开云）：仅存本地单图（老行为），多图能力只在云模式生效。
const cloud = require('./cloud.js')

const KEY = 'recipe_covers'        // 本地缓存: { 菜谱id: coverFileID }  用于列表缩略图
const ALBUM_KEY = 'recipe_albums'  // 本地缓存: { 菜谱id: [{fileID,by,createdAt}] } 详情页相册秒开
const COLLECTION = 'covers'
const CLOUD_ENV = cloud.CLOUD_ENV

function cloudEnabled() {
  return cloud.enabled()
}

// ---------- 本地封面缓存（列表缩略图快速读取）----------
function _cacheAll() {
  return wx.getStorageSync(KEY) || {}
}
function _cacheSetCover(id, val) {
  const m = _cacheAll()
  if (val) m[id] = val
  else delete m[id]
  wx.setStorageSync(KEY, m)
}
function getCover(id) {
  return _cacheAll()[id] || ''
}
function getAll() {
  return _cacheAll()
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

// ---------- 本机存储（仅本机单图模式用）----------
// 清理旧本机模式遗留的 USER_DATA_PATH/covers/ 目录（云模式不再使用，占配额）。
function _cleanLegacyLocalDir() {
  try {
    const dir = wx.env.USER_DATA_PATH + '/covers'
    const fs = wx.getFileSystemManager()
    try { fs.accessSync(dir) } catch (e) { return } // 不存在
    try { fs.rmdirSync(dir, true) } catch (e) {}
  } catch (e) {}
}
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
      cloudPath: 'covers/' + id + '_' + Date.now() + '_' + Math.floor(Math.random() * 1000) + '.jpg',
      filePath: tempPath,
      success: (r) => resolve(r.fileID),
      fail: (err) => {
        const info = {
          errMsg: err && err.errMsg, errCode: err && err.errCode,
          code: err && err.code, message: err && err.message,
        }
        console.error('[photo] uploadFile fail:', JSON.stringify(info))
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

function _doc(id) {
  return wx.cloud.database().collection(COLLECTION).doc(id)
}

// 读取并归一化文档。区分「文档不存在」与「读取失败」：
//   - 不存在 -> 返回空归档（安全，可新建）
//   - 真实读取错误 -> 抛出（调用方应中止，绝不能用空集覆盖云端，否则清空相册）
async function _readDoc(id) {
  let res
  try {
    res = await _doc(id).get()
  } catch (e) {
    const msg = (e && (e.errMsg || e.message)) || ''
    if (/not exist|does not exist|cannot find|DOCUMENT_NOT_FOUND/i.test(msg)) {
      return { photos: [], coverFileID: '' } // 文档不存在，视为空
    }
    throw e // 网络/权限等真实错误：向上抛，让调用方中止
  }
  return _normalizeDoc(res.data)
}

// 读取某菜的「照片归档」文档，统一成 { photos, coverFileID }
function _normalizeDoc(d) {
  if (!d) return { photos: [], coverFileID: '' }
  let photos = Array.isArray(d.photos) ? d.photos.slice() : []
  // 兼容旧单图数据：{ fileID }
  if (photos.length === 0 && d.fileID) {
    photos = [{ fileID: d.fileID, by: '', createdAt: d.updateTime || 0 }]
  }
  // 封面：优先用 coverFileID（只要它是有效 cloud:// 路径就采用，不强求在 photos 里，
  // 以免手填/导入的记录 photos 缺失或与 coverFileID 不完全一致时被判空）；
  // 没有 coverFileID 时退回最后一张 photo。
  let cover = ''
  if (d.coverFileID && typeof d.coverFileID === 'string') {
    cover = d.coverFileID
  } else if (photos.length) {
    cover = photos[photos.length - 1].fileID
  }
  return { photos, coverFileID: cover }
}

// ---------- 相册清单本地缓存（详情页秒开用）----------
// 把「该菜有几张照片」也缓存本地：重复进同一道菜先读缓存立即出图，
// 再后台问云端刷新。避免每次进详情都等一次云 DB 往返。
function _albumAll() {
  return wx.getStorageSync(ALBUM_KEY) || {}
}
function _albumSet(id, photos) {
  const m = _albumAll()
  if (photos && photos.length) m[id] = photos
  else delete m[id]
  try { wx.setStorageSync(ALBUM_KEY, m) } catch (e) {}
}
// 同步读相册缓存（本机模式 / 游客走这里也能拿到）
function getPhotosCached(id) {
  const c = _albumAll()[id]
  if (c && c.length) return c
  // 兜底：至少给出封面单图（即便相册清单还没缓存过）
  const p = getCover(id)
  return p ? [{ fileID: p, by: '', createdAt: 0 }] : []
}

// 读取某菜全部照片（云模式联网；本机模式返回本地单图构成的单元素数组）
async function getPhotos(id) {
  if (!cloudEnabled()) {
    const p = getCover(id)
    const photos = p ? [{ fileID: p, by: '', createdAt: 0, local: true }] : []
    _albumSet(id, photos)
    return photos
  }
  try {
    const res = await _doc(id).get()
    const photos = _normalizeDoc(res.data).photos
    _albumSet(id, photos) // 回写缓存：下次进详情秒开
    return photos
  } catch (e) {
    return getPhotosCached(id) // 云端失败：退回缓存，别让相册变空
  }
}

// 读取某菜的封面 fileID（列表缩略图用；读缓存，云端为准由 syncFromCloud 刷新）
function getCoverCached(id) {
  return getCover(id)
}

// ---------- 对外：加一张照片（人人可加）----------
// opts: { by } 记录上传者 openid（仅展示用途）
async function addPhoto(id, source, opts) {
  const temp = await _pick(source)
  const by = (opts && opts.by) || ''

  if (cloudEnabled()) {
    const fileID = await _uploadCloudFile(temp, id)
    // 读现有归档 -> 追加 -> 写回。读失败会抛出（中止，不覆盖云端）。
    const cur = await _readDoc(id)
    const photos = cur.photos.concat([{ fileID, by, createdAt: Date.now() }])
    const coverFileID = cur.coverFileID || fileID // 若本来没封面，这张自动成为封面
    await _doc(id).set({ data: { photos, coverFileID, updateTime: Date.now() } })
    _cacheSetCover(id, coverFileID)
    _albumSet(id, photos)
    return { fileID, photos, coverFileID }
  }

  // 本机单图模式
  const saved = _saveLocal(temp, id)
  _cacheSetCover(id, saved)
  const localPhotos = [{ fileID: saved, by, createdAt: Date.now(), local: true }]
  _albumSet(id, localPhotos)
  return { fileID: saved, photos: localPhotos, coverFileID: saved }
}

// ---------- 对外：设为封面（家人/管理员）----------
async function setCover(id, fileID) {
  if (!cloudEnabled()) { _cacheSetCover(id, fileID); return }
  const cur = await _readDoc(id) // 读失败抛出 -> 中止
  if (!cur.photos.some(p => p.fileID === fileID)) return // 不在图集里，忽略
  await _doc(id).set({ data: { photos: cur.photos, coverFileID: fileID, updateTime: Date.now() } })
  _cacheSetCover(id, fileID)
}

// ---------- 对外：删除一张照片（家人/管理员）----------
async function deletePhoto(id, fileID) {
  if (!cloudEnabled()) {
    _unlinkLocal(getCover(id))
    _cacheSetCover(id, '')
    _albumSet(id, [])
    return { photos: [], coverFileID: '' }
  }
  const cur = await _readDoc(id) // 读失败抛出 -> 中止，不误删
  const photos = cur.photos.filter(p => p.fileID !== fileID)
  // 删了封面照片的话，封面退回剩下最后一张
  let coverFileID = cur.coverFileID
  if (coverFileID === fileID) coverFileID = photos.length ? photos[photos.length - 1].fileID : ''
  await _doc(id).set({ data: { photos, coverFileID, updateTime: Date.now() } })
  _cacheSetCover(id, coverFileID)
  _albumSet(id, photos)
  await _deleteCloudFiles([fileID])
  return { photos, coverFileID }
}

// 清空整组（显式移除封面/全部）——保留兼容旧行为
async function remove(id) {
  if (!cloudEnabled()) {
    _unlinkLocal(getCover(id))
    _cacheSetCover(id, '')
    _albumSet(id, [])
    return
  }
  const cur = await _readDoc(id) // 读失败抛出 -> 中止，不误删云文件
  const all = cur.photos.map(p => p.fileID)
  try { await _doc(id).remove() } catch (e) { /* 可能不存在 */ }
  _cacheSetCover(id, '')
  _albumSet(id, [])
  await _deleteCloudFiles(all)
}

// 启动时把云端的「封面指针」拉进本地缓存（列表缩略图用）
async function syncFromCloud() {
  if (!cloudEnabled()) return
  _cleanLegacyLocalDir() // 云模式用不到 USER_DATA_PATH/covers（旧本机模式遗留），清掉省配额
  try {
    const coll = wx.cloud.database().collection(COLLECTION)
    const map = {}
    // 重要：小程序客户端 limit 上限是 20（不是 100），否则会被静默截断成 20 导致漏数据
    const PAGE = 20
    let skip = 0
    for (;;) {
      const res = await coll.skip(skip).limit(PAGE).get()
      const batch = res.data || []
      batch.forEach(d => {
        const norm = _normalizeDoc(d)
        if (d._id && norm.coverFileID) map[d._id] = norm.coverFileID
      })
      if (batch.length < PAGE) break // 最后一页
      skip += PAGE
      if (skip > 5000) break // 安全阀
    }
    wx.setStorageSync(KEY, map) // 整表覆盖 = 云端为准
  } catch (e) {
    // 集合/权限/离线：保留旧缓存
  }
}

module.exports = {
  CLOUD_ENV,
  cloudEnabled,
  syncFromCloud,
  getCover,
  getAll,
  getPhotos,
  getPhotosCached,
  addPhoto,
  setCover,
  deletePhoto,
  remove,
  // 兼容旧调用名
  chooseAndSave: addPhoto,
}
