const app = getApp()
const store = require('../../utils/store.js')
const tables = require('../../utils/tables.js')
const guard = require('../../utils/guard.js')

Page({
  data: {
    groups: [],      // [{name, items:[{name, amountText, from, checked}], done, total, collapsed}]
    dishCount: 0,
    itemCount: 0,
    doneCount: 0,
    percent: 0,
    collapsed: {},   // { 类目名: true }
    expandedFrom: {}, // { 食材名: true } 展开"用于哪些菜"
    tableName: '',
  },

  onShow() {
    // 等 auth 解析后再 build（否则首帧 isFullAccess 读到默认值，游客会看到全库采购项）
    guard.ensureAuthorized().then((ok) => {
      if (!ok) return // 已 reLaunch 到申请页
      this.build()
      // 切桌后采购也要跟着变：拉当前桌最新菜品再重建
      const cur = tables.getCurrent()
      this.setData({ tableName: cur ? cur.name : '' })
      tables.pullCurrent().then(() => this.build()).catch(() => {})
    })
  },

  onPullDownRefresh() {
    const done = () => { this.build(); wx.stopPullDownRefresh() }
    tables.pullCurrent().then(done).catch(done)
  },

  build() {
    // 游客：只解析白名单内的菜（防本机历史数据残留其他菜 id）
    const allowed = app.isFullAccess() ? null : app.GUEST_RECIPES
    const wish = store.getWishlist()
      .filter(id => !allowed || allowed.indexOf(id) >= 0)
      .map(id => app.getRecipe(id)).filter(Boolean)
    const raw = store.buildShopping(wish)
    const checked = store.getChecked()
    const collapsed = this.data.collapsed || {}
    const expandedFrom = this.data.expandedFrom || {}   // { 食材名: true } 保留展开态
    const cats = app.globalData.materialCategories || {}
    const labels = app.globalData.ingredientCategories || {}
    // 分组顺序（超市动线）：蔬菜→肉禽→海鲜→蛋奶→主食→水果→调料→其他
    const CAT_ORDER = ['veg', 'meat', 'seafood', 'egg_dairy', 'grain', 'fruit', 'seasoning', 'other']

    const groups = {}
    const order = []
    raw.forEach(it => {
      // 按食材类别分组
      const cat = cats[it.name] || 'other'
      const gname = labels[cat] || '其他'
      if (!groups[gname]) {
        groups[gname] = { cat, items: [] }
        order.push(gname)
      }
      const fromText = it.from.join('、')
      groups[gname].items.push({
        name: it.name,
        amountText: it.amountText,
        from: it.from,
        fromText,
        fromCount: it.from.length,
        // 短(能一行放下)就直接全显示；长才折叠可展开。约 22 个字符内视为"能放下"
        collapsible: fromText.length > 22,
        expandedFrom: !!expandedFrom[it.name],
        checked: !!checked[it.name],
      })
    })

    // 按固定类别顺序排序分组
    order.sort((a, b) => {
      const ia = CAT_ORDER.indexOf(groups[a].cat)
      const ib = CAT_ORDER.indexOf(groups[b].cat)
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
    })

    const groupedArr = order.map(g => {
      const items = groups[g].items
      return {
        name: g,
        items,
        total: items.length,
        done: items.filter(i => i.checked).length,
        collapsed: !!collapsed[g],
      }
    })

    const itemCount = raw.length
    const doneCount = raw.filter(it => checked[it.name]).length
    const percent = itemCount ? Math.round((doneCount / itemCount) * 100) : 0

    this.setData({
      groups: groupedArr,
      dishCount: wish.length,
      itemCount,
      doneCount,
      percent,
    })
  },

  // 同步勾选结果到 storage（按食材名）
  persist() {
    const checked = {}
    this.data.groups.forEach(g => g.items.forEach(i => {
      if (i.checked) checked[i.name] = true
    }))
    store.setChecked(checked)
  },

  persistAndRefresh() {
    this.persist()
    const groups = this.data.groups
    let doneCount = 0
    groups.forEach(g => {
      g.done = g.items.filter(i => i.checked).length
      doneCount += g.done
    })
    const percent = this.data.itemCount ? Math.round((doneCount / this.data.itemCount) * 100) : 0
    this.setData({ groups, doneCount, percent })
  },

  // 勾选单个食材
  toggle(e) {
    const { group, index } = e.currentTarget.dataset
    const item = this.data.groups[group].items[index]
    item.checked = !item.checked
    this.persistAndRefresh()
  },

  // 展开/收起「用于哪些菜」
  toggleFrom(e) {
    const { group, index } = e.currentTarget.dataset
    const item = this.data.groups[group].items[index]
    const expandedFrom = Object.assign({}, this.data.expandedFrom)
    expandedFrom[item.name] = !item.expandedFrom
    item.expandedFrom = !item.expandedFrom
    this.setData({ expandedFrom, ['groups[' + group + '].items[' + index + '].expandedFrom']: item.expandedFrom })
  },

  // 整组勾选 / 取消
  toggleGroup(e) {
    const gi = e.currentTarget.dataset.group
    const g = this.data.groups[gi]
    const allDone = g.items.every(i => i.checked)
    g.items.forEach(i => { i.checked = !allDone })
    this.persistAndRefresh()
  },

  // 折叠 / 展开
  toggleCollapse(e) {
    const gi = e.currentTarget.dataset.group
    const name = this.data.groups[gi].name
    const collapsed = Object.assign({}, this.data.collapsed)
    collapsed[name] = !collapsed[name]
    this.setData({ collapsed })
    this.build()
  },

  copyAll() {
    const lines = []
    this.data.groups.forEach(g => {
      lines.push(`【${g.name}】`)
      g.items.forEach(it => {
        const mark = it.checked ? '☑' : '□'
        lines.push(`${mark} ${it.name}${it.amountText ? '  ' + it.amountText : ''}`)
      })
    })
    wx.setClipboardData({ data: '采购清单\n' + lines.join('\n') })
  },

  // 取消所有已购
  reset() {
    if (this.data.doneCount === 0) return
    wx.showModal({
      title: '取消已购',
      content: '把已勾选的食材全部取消勾选？',
      success: (res) => {
        if (!res.confirm) return
        store.setChecked({})
        this.data.groups.forEach(g => g.items.forEach(i => { i.checked = false }))
        this.persistAndRefresh()
      },
    })
  },
})
