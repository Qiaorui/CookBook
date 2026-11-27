const app = getApp()
const store = require('../../utils/store.js')
const photo = require('../../utils/photo.js')
const theme = require('../../utils/theme.js')

Page({
  data: {
    recipe: null,
    wished: false,
    from: '', // 'wishlist' 表示从点菜场景进入
    cover: '',
    coverStyle: '',
    emoji: '',
    hasUpload: false,
    matCollapsed: false, // 材料区是否折叠
  },

  onLoad(query) {
    this.recipeId = query.id
    this.setData({ from: query.from || '' })
    store.pushRecent(query.id) // 记一笔「最近浏览」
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
    this.setData({
      recipe,
      wished: store.isWished(recipe.id),
      cover: app.coverOf(recipe.id),
      hasUpload: !!photo.getCover(recipe.id), // 是否 app 内上传过（决定能否移除）
      coverStyle: theme.coverStyle(recipe.category),
      emoji: theme.emojiFor(recipe.name),
    })
  },

  toggleMaterials() {
    this.setData({ matCollapsed: !this.data.matCollapsed })
  },

  onWish() {
    const added = store.toggleWish(this.data.recipe.id)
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

  // 封面管理：点击封面 -> 拍照/相册/移除
  onCoverTap() {
    if (!this.data.cover) {
      this.pickCover('camera')
      return
    }
    const items = ['拍照替换', '从相册选择']
    if (this.data.hasUpload) items.push('移除照片') // 只有上传过才可移除（移除后回退手绘图）
    wx.showActionSheet({
      itemList: items,
      success: (res) => {
        if (res.tapIndex === 0) this.pickCover('camera')
        else if (res.tapIndex === 1) this.pickCover('album')
        else if (res.tapIndex === 2) this.removeCover()
      },
    })
  },

  async pickCover(source) {
    wx.showLoading({ title: '保存中', mask: true })
    try {
      const src = await photo.chooseAndSave(this.data.recipe.id, source)
      wx.hideLoading()
      this.setData({ cover: src })
      wx.showToast({ title: '已更新封面', icon: 'none' })
    } catch (e) {
      wx.hideLoading()
      // 用户取消选图不提示
      if (e && e.errMsg && e.errMsg.indexOf('cancel') >= 0) return
      console.error('[cover] 保存失败, 真实错误:', e)
      const detail = (e && (e.errMsg || e.message)) || JSON.stringify(e) || '未知错误'
      wx.showToast({ title: '保存失败：' + detail, icon: 'none', duration: 3500 })
    }
  },

  async removeCover() {
    await photo.remove(this.data.recipe.id)
    this.setData({ cover: '' })
    wx.showToast({ title: '已移除照片', icon: 'none' })
  },
})
