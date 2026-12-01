// 云图片本地持久化缓存：把 cloud:// fileID 下载 → 压缩 → 存入 USER_DATA_PATH，
// 之后同机再次打开直接读本地小图，无需重新下载（解决"隔天又慢慢刷图"）。
//
// ⚠️ 云端存的是未压缩原图（约 2MB/张）。131 张 ≈ 300MB，远超本地 200MB 配额，
//    所以必须先压缩再存：960px、quality 55 ≈ 100KB/张，全套约 15MB。
//
// 存储：
//   storage  img_cache_map = { fileID: { p: 本地路径, t: 写入时间戳 } }
//     （兼容旧格式 fileID: '本地路径' 字符串，读取时自动升级）
//   文件     USER_DATA_PATH/imgcache/<hash>.jpg
//
// 容量：MAX_BYTES 上限，写满时按修改时间清最旧的（目标降到 70%）。
// 失败：下载/压缩失败退回原 fileID，交给 <image> 兜底，不阻塞、不报错刷屏。
const cloud = require('./cloud.js')

const KEY = 'img_cache_map'
const MAX_BYTES = 100 * 1024 * 1024 // 100MB 上限（压缩后全套远低于此）
const COMPRESS_WIDTH = 960          // 列表+详情共用，手机视网膜足够
const COMPRESS_QUALITY = 55

// 懒初始化目录（模块顶层读 wx.env 在个别基础库下可能过早）
let _dir = ''
function _dirPath() {
  if (!_dir) _dir = wx.env.USER_DATA_PATH + '/imgcache'
  return _dir
}
function _fs() { return wx.getFileSystemManager() }
function _ensureDir() {
  const fs = _fs()
  try { fs.accessSync(_dirPath()) } catch (e) { try { fs.mkdirSync(_dirPath(), true) } catch (e2) {} }
}
function _exists(p) {
  if (!p) return false
  try { _fs().accessSync(p); return true } catch (e) { return false }
}
// fileID -> 稳定短哈希
function _hash(s) {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

// 内存镜像：避免每次 coverOf 都同步读 storage（131 项 × 每次渲染）。
// storage 为准，写入时同步更新；冷启动首次懒加载时顺带 prune 掉失效项。
let _mem = null
function _map() {
  if (_mem) return _mem
  try { _mem = wx.getStorageSync(KEY) || {} } catch (e) { _mem = {} }
  _prune()
  return _mem
}
function _setMap(m) {
  _mem = m
  try { wx.setStorageSync(KEY, m) } catch (e) {}
}
// 清掉指向已不存在文件的映射（下载中断/目录被清后的残留）
function _prune() {
  const m = _mem || {}
  let changed = false
  Object.keys(m).forEach((k) => {
    if (!_exists(_entry(m[k]).p)) { delete m[k]; changed = true }
  })
  if (changed) { _mem = m; try { wx.setStorageSync(KEY, m) } catch (e) {} }
}
// 统一取值：兼容旧的字符串格式
function _entry(v) {
  if (!v) return { p: '', t: 0 }
  return typeof v === 'string' ? { p: v, t: 0 } : { p: v.p || '', t: v.t || 0 }
}

// 已缓存的本地路径（命中且文件仍在）；否则 ''
// _verified：本次会话已确认存在的 fileID，避免每次 coverOf/预热都 stat 131 次文件（~300ms）。
// storage 只在写/删/清时变，进程内文件不会无故消失，故会话内可安全跳过重复 stat。
const _verified = {}
function _resetVerified() {
  Object.keys(_verified).forEach((k) => delete _verified[k])
}
function cached(fileID) {
  if (!fileID || fileID.indexOf('cloud://') !== 0) return ''
  if (_verified[fileID]) return _verified[fileID]
  const p = _entry(_map()[fileID]).p
  if (p && _exists(p)) { _verified[fileID] = p; return p }
  return ''
}

function _download(fileID) {
  return new Promise((resolve, reject) => {
    wx.cloud.downloadFile({ fileID, success: (r) => resolve(r.tempFilePath), fail: reject })
  })
}
function _compressOnce(opt) {
  return new Promise((resolve, reject) => {
    if (!wx.compressImage) return reject(new Error('no compressImage'))
    wx.compressImage({
      src: opt.src, quality: opt.quality, compressedWidth: opt.width,
      success: (r) => {
        const out = r.tempFilePath || r.tempFile
        out ? resolve(out) : reject(new Error('no output path'))
      },
      fail: reject,
    })
  })
}
// 压缩：优先带宽度；不支持宽度参数时退回仅质量；再不行用原图
async function _compress(temp) {
  try { return await _compressOnce({ src: temp, quality: COMPRESS_QUALITY, width: COMPRESS_WIDTH }) } catch (e) {}
  try { return await _compressOnce({ src: temp, quality: COMPRESS_QUALITY }) } catch (e) {}
  return temp
}
function _copy(srcPath, destPath) {
  return new Promise((resolve, reject) => {
    _fs().copyFile({ srcPath, destPath, success: resolve, fail: reject })
  })
}
function _isQuotaErr(e) {
  const msg = (e && (e.errMsg || e.message)) || ''
  return /maximum size|limit is exceeded|exceed|storage/i.test(msg)
}

// 清理：把目录内文件按修改时间从旧到新删，直到总大小 <= targetBytes。
// 同步删除对应 map 项。
function _evictTo(targetBytes) {
  const fs = _fs(); const dir = _dirPath()
  let names = []
  try { names = fs.readdirSync(dir) } catch (e) { return }
  const items = []
  let total = 0
  names.forEach((n) => {
    const fp = dir + '/' + n
    try {
      const st = fs.statSync(fp)
      const sz = (st && st.size) || 0
      total += sz
      items.push({ fp, sz, mt: (st && st.lastModifiedTime) || 0 })
    } catch (e) { /* 忽略 */ }
  })
  if (total <= targetBytes) return
  items.sort((a, b) => a.mt - b.mt)
  const deleted = {}
  for (let i = 0; i < items.length && total > targetBytes; i++) {
    try { fs.unlinkSync(items[i].fp); deleted[items[i].fp] = 1; total -= items[i].sz } catch (e) {}
  }
  const m = _map()
  let changed = false
  Object.keys(m).forEach((k) => {
    if (deleted[_entry(m[k]).p]) { delete m[k]; changed = true }
  })
  if (changed) {
    _setMap(m)
    _resetVerified() // 删了文件，会话内"已确认存在"缓存作废
  }
}

// 撞配额时清理：先删旧本机模式遗留的 covers/ 目录（云模式用不到），再把自身降到 70%
function _freeQuota() {
  try {
    const legacy = wx.env.USER_DATA_PATH + '/covers'
    const fs = _fs()
    try { fs.accessSync(legacy); fs.rmdirSync(legacy, true) } catch (e) {}
  } catch (e) {}
  _evictTo(MAX_BYTES * 0.7)
}

// 保存到本地；撞配额先清旧再重试一次
async function _save(srcPath, destPath) {
  try {
    await _copy(srcPath, destPath)
    return true
  } catch (e) {
    if (_isQuotaErr(e)) {
      _freeQuota()
      try { await _copy(srcPath, destPath); return true } catch (e2) { return false }
    }
    return false
  }
}

// 解析一个：命中返回本地；否则下载→压缩→保存；失败退回 fileID。
async function resolve(fileID) {
  if (!fileID) return ''
  if (fileID.indexOf('cloud://') !== 0) return fileID // 已是本地/网络路径
  const hit = cached(fileID)
  if (hit) return hit
  if (!cloud.enabled()) return fileID
  try {
    _ensureDir()
    const temp = await _download(fileID)      // 原图（临时）
    const small = await _compress(temp)        // 压缩→新的临时文件
    const dest = _dirPath() + '/' + _hash(fileID) + '.jpg'
    const ok = await _save(small, dest)
    // 清理临时文件（原图 + 压缩产物），避免大批下载堆积占空间
    _tryUnlink(temp)
    if (small !== temp) _tryUnlink(small)
    if (!ok) return fileID // 存不下：这次先不缓存，<image> 兜底
    // 每存一张立即落盘：中途被杀也不丢进度（否则批量只末尾写一次，孤儿文件 + 白下载）
    const m = _map()
    m[fileID] = { p: dest, t: Date.now() }
    _setMap(m)
    _verified[fileID] = dest
    return dest
  } catch (e) {
    return fileID // 下载/压缩失败：不阻塞
  }
}

// 删除临时文件（不存在的忽略）
function _tryUnlink(p) {
  if (!p) return
  try { _fs().unlinkSync(p) } catch (e) {}
}

// 批量解析（限并发）；返回「是否有新缓存」。
// opts.onEach(fileID, localPath): 每成功缓存一张就回调一次——调用方可据此「边下边刷」，
//   避免等全部下完才显示（131 张原图在手机上要几十秒，等全下完用户会看到长时间空白）。
async function resolveMany(fileIDs, concurrency, opts) {
  const list = (fileIDs || []).filter((f) => f && f.indexOf('cloud://') === 0)
  const uniq = list.filter((v, i) => list.indexOf(v) === i)
  const todo = uniq.filter((f) => !cached(f))
  if (!todo.length) return false
  const LIMIT = concurrency || 4
  const onEach = opts && opts.onEach
  let changed = false
  let i = 0
  async function worker() {
    while (i < todo.length) {
      const fid = todo[i++]
      const p = await resolve(fid) // 内部已逐张落盘
      if (p && p !== fid) {
        changed = true
        if (onEach) { try { onEach(fid, p) } catch (e) {} }
      }
    }
  }
  const workers = []
  for (let k = 0; k < LIMIT; k++) workers.push(worker())
  await Promise.all(workers)
  return changed
}

// 删除某个 fileID 的本地缓存
function drop(fileID) {
  const m = _map()
  const e = _entry(m[fileID])
  if (e.p) {
    try { _fs().unlinkSync(e.p) } catch (err) {}
    delete m[fileID]
    _setMap(m)
  }
  delete _verified[fileID]
}

// 统计（调试用）：{ count, bytes }
function stats() {
  const fs = _fs(); const dir = _dirPath()
  let names = [], bytes = 0
  try { names = fs.readdirSync(dir) } catch (e) { return { count: 0, bytes: 0 } }
  names.forEach((n) => {
    try { bytes += (fs.statSync(dir + '/' + n).size || 0) } catch (e) {}
  })
  return { count: names.length, bytes }
}

// 清空全部缓存（调试/存储紧张时用）
function clearAll() {
  const fs = _fs(); const dir = _dirPath()
  try { fs.rmdirSync(dir, true) } catch (e) {}
  _setMap({})
  _resetVerified()
}

module.exports = { cached, resolve, resolveMany, drop, stats, clearAll }
