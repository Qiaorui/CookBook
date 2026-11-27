// 菜系主题色 + 菜品 emoji 推断 —— 用于没有真实照片时的「手绘感」默认封面
const THEMES = {
  asia:    { from: '#F6C177', to: '#C15A2B' },
  western: { from: '#C97A8E', to: '#6E2440' },
  baking:  { from: '#EBC27B', to: '#B07A3C' },
  drinks:  { from: '#8FD3C1', to: '#2E7D6E' },
  sauce:   { from: '#D9B98C', to: '#9A6A3C' },
  cheese:  { from: '#F0D48A', to: '#B58A3C' },
  tips:    { from: '#B8C9A0', to: '#6E8A4E' },
}

// 顺序敏感: 成品名(蛋糕/面包/饼干等) 必须排在 原料名(蛋/面/奶) 之前, 否则会误判
const EMOJI_RULES = [
  [['蛋糕', '戚风', '慕斯', '提拉米苏', '布丁', '舒芙蕾', '芝士', '巴斯克'], '🍰'],
  [['面包', '吐司', '欧包', '法棍', '贝果', '可颂'], '🍞'],
  [['饼干', '曲奇', '酥', '塔', '派', '千层', '司康', '玛德琳', '费南雪'], '🍪'],
  [['冰淇淋', '雪糕', '冰沙', '布丁', '冻'], '🍨'],
  [['巧克力', '可可', '布朗尼'], '🍫'],
  [['炒饭', '盖饭', '烩饭', '煲仔饭', '饭'], '🍚'],
  [['意面', '拉面', '担担', '凉面', '面条', '粉'], '🍜'],
  [['披萨', 'Pizza', 'pizza'], '🍕'],
  [['沙拉'], '🥗'],
  [['咖喱'], '🍛'],
  [['鸡', '鸭', '鹅', '鸽', '翅', '三黄'], '🍗'],
  [['牛', '牛排', '扒'], '🥩'],
  [['猪', '排骨', '五花', '里脊', '肉'], '🍖'],
  [['羊'], '🍖'],
  [['鱼', '鲈', '三文', '鳕', '鱼片', '带鱼', '黄鱼'], '🐟'],
  [['虾', '蟹', '鱿', '蛏', '贝', '海鲜', '蛤'], '🦐'],
  [['豆腐'], '🍲'],
  [['汤', '炖', '煲', '火锅', '粥'], '🍲'],
  [['蛋'], '🥚'],
  [['红酒', '鸡尾', '酒', 'Mojito', 'Sangria', 'Pimm', '威士忌', '朗姆'], '🍷'],
  [['咖啡', '拿铁', '美式', '茶'], '☕'],
  [['奶', '果汁', '饮', '汽水', '奶昔'], '🥤'],
  [['土豆', '薯'], '🥔'],
  [['茄'], '🍆'],
  [['花菜', '西兰花', '菜', '青菜', '菠菜'], '🥦'],
  [['蘑菇', '香菇', '菌'], '🍄'],
]

function emojiFor(name) {
  if (!name) return '🍽️'
  for (let i = 0; i < EMOJI_RULES.length; i++) {
    const kws = EMOJI_RULES[i][0]
    for (let j = 0; j < kws.length; j++) {
      if (name.indexOf(kws[j]) >= 0) return EMOJI_RULES[i][1]
    }
  }
  return '🍽️'
}

function themeFor(category) {
  return THEMES[category] || { from: '#D9C9B8', to: '#A24B2A' }
}

function coverStyle(category) {
  const t = themeFor(category)
  return 'background: linear-gradient(135deg, ' + t.from + ' 0%, ' + t.to + ' 100%);'
}

module.exports = { emojiFor, themeFor, coverStyle, THEMES }
