const app = getApp()
const store = require('../../utils/store.js')
const photo = require('../../utils/photo.js')
const theme = require('../../utils/theme.js')

Page({
  data: {
    recipe: null,
    wished: false,
    from: '',
    photos: [],        // [{ fileID, by, createdAt }] 相册
    photoUrls: [],     // swiper 用的 src 列表
    coverFileID: '',   // 当前封面 fileID
    current: 0,        // swiper 当前索引
    coverStyle: '',
    emoji: '',
    canManage: false,  // 家人/管理员：可设封面、删照片
    matCollapsed: false,
  },

  onLoad(query) {
    this.recipeId = query.id
    this.setData({ from: query.from || '' })
    store.pushRecent(query.id)
  },

  onShow() {
    this.refresh()
    if (app.cloudReady) app.cloudReady.then(() => this.refresh())
  },

  refresh() {
    const recipe = app.getRecipe(this.recipeId)
    if (!recipe) {
      wx.showToast({ title: '未找到该菜谱', icon: 'none' })
      return
    }
    const canManage = app.canUseFamily()
    this.setData({
      recipe,
      wished: store.isWished(recipe.id),
      coverStyle: theme.coverStyle(recipe.category),
      emoji: theme.emojiFor(recipe.name),
      canManage,
    })
    this.loadPhotos()
  },

  // 拉取该菜所有照片
  loadPhotos() {
    photo.getPhotos(this.recipeId).then((photos) => {
      const photoUrls = photos.map(p => p.fileID)
      // 封面 fileID（可能来自缓存或第一张）
      const coverFileID = photo.getCover(this.recipeId) || (photos.length ? photos[photos.length - 1].fileID : '')
      // swiper 定位到封面那张
      let current = photoUrls.indexOf(coverFileID)
      if (current < 0) current = 0
      this.setData({ photos, photoUrls, coverFileID, current })
    }).catch(() => {})
  },

  onSwiper(e) {
    this.setData({ current: e.detail.current })
  },

  toggleMaterials() {
    this.setData({ matCollapsed: !this.data.matCollapsed })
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

  copyMaterials() {
    const r = this.data.recipe
    const lines = r.materials.map(m => `· ${m.name}${m.amount ? '  ' + m.amount : ''}`)
    wx.setClipboardData({ data: `${r.name} 材料清单\n${lines.join('\n')}` })
  },

  // 点封面区 -> 添加照片菜单
  onAddPhoto() {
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
          .then(() => { wx.hideLoading(); this.loadPhotos(); wx.showToast({ title: '已删除', icon: 'none' }) })
          .catch(() => { wx.hideLoading(); wx.showToast({ title: '删除失败', icon: 'none' }) })
      },
    })
  },
})
