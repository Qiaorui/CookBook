const app = getApp()
const store = require('../../utils/store.js')
const photo = require('../../utils/photo.js')
const imgcache = require('../../utils/imgcache.js')
const theme = require('../../utils/theme.js')
const guard = require('../../utils/guard.js')

Page({
  data: {
    recipe: null,
    wished: false,
    from: '',
    photos: [],        // [{ fileID, by, createdAt }] 相册
    photoUrls: [],     // swiper 用的 src 列表（fileID，用于设封面/删除比对）
    photoSrcs: [],     // swiper 实际显示 src（本地缓存路径优先，否则 fileID）
    coverFileID: '',   // 当前封面 fileID
    current: 0,        // swiper 当前索引
    coverStyle: '',
    emoji: '',
    canManage: false,  // 家人/管理员：可设封面、删照片
    matCollapsed: false,
    // 材料分组 + 多配方
    matGroups: [],     // [{ group, items:[{name, amount}] }]  组装好的分组
    columns: ['份量'], // 配方列名
    multiCol: false,   // 是否多配方（>1 列）
    colIndex: 0,       // 当前选中的配方
  },

  onLoad(query) {
    this.recipeId = query.id
    this.setData({ from: query.from || '' })
    store.pushRecent(query.id)
  },

  onShow() {
    guard.ensureAuthorized() // 未授权者从分享链接进来也需拦截
    this.refresh()
    // 不用再 cloudReady.then(refresh)：loadPhotos 内部已「本地缓存秒出 + 云端刷新」，
    // 重复 refresh 会多一次无谓的云 DB 查询。
  },

  refresh() {
    // 游客：只允许白名单内的菜（旧分享链接指向其他菜也要挡住）
    if (!app.isFullAccess() && app.GUEST_RECIPES.indexOf(this.recipeId) < 0) {
      this.setData({ recipe: null })
      wx.showToast({ title: '该菜谱需授权后查看', icon: 'none' })
      return
    }
    const recipe = app.getRecipe(this.recipeId)
    if (!recipe) {
      wx.showToast({ title: '未找到该菜谱', icon: 'none' })
      return
    }
    const canManage = app.canUseFamily()
    const columns = (recipe.columns && recipe.columns.length) ? recipe.columns : ['份量']
    this.setData({
      recipe,
      wished: store.isWished(recipe.id),
      coverStyle: theme.coverStyle(recipe.category),
      emoji: theme.emojiFor(recipe.name),
      canManage,
      columns,
      multiCol: columns.length > 1,
      colIndex: 0,
    })
    this.buildMatGroups(0)
    this.loadPhotos()
  },

  // 按分组 + 选定配方列，组装材料显示
  buildMatGroups(colIndex) {
    const recipe = this.data.recipe
    if (!recipe) return
    const groups = []
    const order = []
    const idx = {}
    ;(recipe.materials || []).forEach(m => {
      const g = m.group || ''
      if (idx[g] === undefined) { idx[g] = groups.length; groups.push({ group: g, items: [] }) }
      const amt = (m.amounts && m.amounts[colIndex] !== undefined) ? m.amounts[colIndex] : ''
      groups[idx[g]].items.push({ name: m.name, amount: amt })
    })
    // 是否有任意分组（决定用「分组卡片」还是「平铺」样式）
    const hasGroups = groups.some(g => g.group)
    this.setData({ matGroups: groups, colIndex, hasGroups })
  },

  // 切换配方
  onSwitchCol(e) {
    this.buildMatGroups(e.currentTarget.dataset.idx)
  },

  // 拉取该菜所有照片：先用本地缓存秒渲染，再云端刷新（避免每次进详情都等云 DB）
  loadPhotos() {
    // 游客：不读云端相册（不暴露全家照片），无图可看，退回 emoji 占位
    if (!app.isFullAccess()) {
      this.setData({ photos: [], photoUrls: [], photoSrcs: [], coverFileID: '', current: 0 })
      return
    }
    // ① 本地优先：相册清单缓存（同步）+ 本地图片路径，立即出图
    const cachedPhotos = photo.getPhotosCached(this.recipeId)
    this._applyPhotos(cachedPhotos)
    // ② 云端刷新：拿到最新相册后覆盖，并把未缓存的图下载压缩到本地
    photo.getPhotos(this.recipeId).then((photos) => {
      this._applyPhotos(photos, true)
      const ids = photos.map(p => p.fileID)
      imgcache.resolveMany(ids).then((changed) => {
        if (!changed) return
        this._applyPhotos(photos, true)
      }).catch(() => {})
    }).catch(() => {})
  },

  // 把照片数组应用到 data（计算显示路径/封面/当前索引）
  // keepCurrent: 刷新时不打断用户正在看的图（云端刷新场景传 true）
  _applyPhotos(photos, keepCurrent) {
    const photoUrls = photos.map(p => p.fileID)
    // 显示用 src：命中本地缓存用本地路径，否则先用 fileID 占位（<image> 会自己拉）
    const photoSrcs = photoUrls.map(fid => imgcache.cached(fid) || fid)
    const coverFileID = photo.getCover(this.recipeId) || (photoUrls.length ? photoUrls[photoUrls.length - 1] : '')
    let current
    if (keepCurrent && this.data.photoUrls[this.data.current] &&
        photoUrls.indexOf(this.data.photoUrls[this.data.current]) >= 0) {
      // 保持在看的那张（按 fileID 重新定位，防止列表增删导致错位）
      current = photoUrls.indexOf(this.data.photoUrls[this.data.current])
    } else {
      current = photoUrls.indexOf(coverFileID)
      if (current < 0) current = 0
    }
    // 指纹比对：清单(fileID 序列)、显示路径、封面都没变 → 跳过 setData，避免无谓渲染。
    // 这正是「fileID 一致就不刷新」的落点（云端有变时 fileID 必不同 → 指纹变 → 才刷）。
    const sig = photoUrls.join('|') + '#' + photoSrcs.join('|') + '#' + coverFileID
    if (sig === this._photoSig && current === this.data.current) return
    this._photoSig = sig
    this.setData({ photos, photoUrls, photoSrcs, coverFileID, current })
  },

  onSwiper(e) {
    this.setData({ current: e.detail.current })
  },

  toggleMaterials() {
    this.setData({ matCollapsed: !this.data.matCollapsed })
  },

  // 游客浏览态：仅「写入全家共享云数据」的操作（上传照片）需授权。
  // 本地点菜/采购对游客安全（只写本机桌，不上云），保持可用，以符合
  // 「拒绝登录后仍可使用基础功能」的合规要求。弹窗可取消，取消即继续浏览。
  _needAuth() {
    const a = app.globalData.auth || {}
    if (a.status === 'approved') return false
    wx.showModal({
      title: '需要授权',
      content: '上传照片会存到全家共享相册，需管理员通过后使用。现在去申请？',
      confirmText: '去申请',
      cancelText: '继续浏览',
      success: (res) => {
        if (res.confirm) {
          app.exitGuestBrowse()
          wx.reLaunch({ url: '/pages/auth/auth' })
        }
      },
    })
    return true
  },

  onWish() {
    const added = store.toggleWish(this.data.recipe.id)
    if (added === null) {
      wx.showToast({ title: '这桌已结束，不能点菜', icon: 'none' })
      return
    }
    this.setData({ wished: added })
    wx.showToast({ title: added ? '已加入点菜清单' : '已移除', icon: 'none' })
  },

  goShopping() {
    wx.switchTab({ url: '/pages/shopping/shopping' })
  },

  // 分享这道菜
  onShareAppMessage() {
    const r = this.data.recipe
    if (!r) return { title: '家庭食谱', path: '/pages/index/index' }
    return {
      title: '「' + r.name + '」的做法',
      path: '/pages/recipe/recipe?id=' + r.id + '&from=share',
    }
  },

  copyMaterials() {
    const r = this.data.recipe
    const ci = this.data.colIndex || 0
    const lines = []
    this.data.matGroups.forEach(g => {
      if (g.group) lines.push(`【${g.group}】`)
      g.items.forEach(it => lines.push(`· ${it.name}${it.amount ? '  ' + it.amount : ''}`))
    })
    const head = this.data.multiCol ? `${r.name}（${this.data.columns[ci]}）材料清单` : `${r.name} 材料清单`
    wx.setClipboardData({ data: `${head}\n${lines.join('\n')}` })
  },

  // 点封面区 -> 添加照片菜单
  onAddPhoto() {
    if (this._needAuth()) return
    wx.showActionSheet({
      itemList: ['拍照', '从相册选择'],
      success: (res) => this.pickPhoto(res.tapIndex === 0 ? 'camera' : 'album'),
    })
  },

  async pickPhoto(source) {
    wx.showLoading({ title: '上传中', mask: true })
    try {
      const me = (app.globalData.auth && app.globalData.auth.openid) || ''
      await photo.addPhoto(this.recipeId, source, { by: me })
      wx.hideLoading()
      this.loadPhotos()
      wx.showToast({ title: '已添加照片', icon: 'none' })
    } catch (e) {
      wx.hideLoading()
      if (e && e.errMsg && e.errMsg.indexOf('cancel') >= 0) return
      console.error('[photo] 上传失败:', e)
      const detail = (e && (e.errMsg || e.message)) || '未知错误'
      wx.showToast({ title: '上传失败：' + detail, icon: 'none', duration: 3500 })
    }
  },

  // 长按当前照片（仅家人/管理员）：设为封面 / 删除
  onPhotoLongPress() {
    if (!this.data.canManage) return
    const idx = this.data.current
    const fileID = this.data.photoUrls[idx]
    if (!fileID) return
    const isCover = fileID === this.data.coverFileID
    const items = []
    if (!isCover) items.push('设为封面')
    items.push('删除这张')
    wx.showActionSheet({
      itemList: items,
      success: (res) => {
        const label = items[res.tapIndex]
        if (label === '设为封面') this.doSetCover(fileID)
        else if (label === '删除这张') this.doDeletePhoto(fileID)
      },
    })
  },

  async doSetCover(fileID) {
    wx.showLoading({ title: '设置中', mask: true })
    try {
      await photo.setCover(this.recipeId, fileID)
      wx.hideLoading()
      this.setData({ coverFileID: fileID })
      wx.showToast({ title: '已设为封面', icon: 'none' })
    } catch (e) {
      wx.hideLoading()
      wx.showToast({ title: '设置失败', icon: 'none' })
    }
  },

  doDeletePhoto(fileID) {
    wx.showModal({
      title: '删除这张照片',
      content: '删除后不可恢复，确定吗？',
      success: (res) => {
        if (!res.confirm) return
        wx.showLoading({ title: '删除中', mask: true })
        photo.deletePhoto(this.recipeId, fileID)
          .then(() => {
            imgcache.drop(fileID) // 清掉这张的本地缓存文件
            wx.hideLoading(); this.loadPhotos(); wx.showToast({ title: '已删除', icon: 'none' })
          })
          .catch(() => { wx.hideLoading(); wx.showToast({ title: '删除失败', icon: 'none' }) })
      },
    })
  },
})
