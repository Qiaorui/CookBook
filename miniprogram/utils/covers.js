// 手绘图封面清单（assets/covers/index.js 由脚本生成）
const manifest = require('../assets/covers/index.js')

function assetFor(id) {
  const file = manifest[id]
  return file ? '/assets/covers/' + file : ''
}

module.exports = { assetFor }
