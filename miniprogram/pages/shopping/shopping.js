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
    tableName: '',
  },

  onShow() {
    guard.ensureAuthorized()
    this.build()
    // 切桌后采购也要跟着变：拉当前桌最新菜品再重建
    const cur = tables.getCurrent()
    this.setData({ tableName: cur ? cur.name : '' })
    tables.pullCurrent().then(() => this.build()).catch(() => {})
  },

  onPullDownRefresh() {
    const done = () => { this.build(); wx.stopPullDownRefresh() }
    tables.pullCurrent().then(done).catch(done)
  },

  build() {
    const wish = store.getWishlist().map(id => app.getRecipe(id)).filter(Boolean)
    const raw = store.buildShopping(wish)
    const checked = store.getChecked()
    const collapsed = this.data.collapsed || {}

    const groups = {}
    const order = []
    raw.forEach(it => {
      // 按第一个来源菜的类目分组（用 id 查，避免同名菜误分组）
      const r = app.getRecipe(it.fromIds && it.fromIds[0]) || wish.find(w => w.name === it.from[0])
      const gname = r ? r.categoryName : '其他'
      if (!groups[gname]) {
        groups[gname] = []
        order.push(gname)
      }
      groups[gname].push({
        name: it.name,
        amountText: it.amountText,
        from: it.from,
        checked: !!checked[it.name],
      })
    })

    const groupedArr = order.map(g => {
      const items = groups[g]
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
