/**
 * 工业革命：伯明翰 - 工业板块数据
 * 6种工业，每种多个等级
 * 字段: cost(£), coal, iron, vp, income, resources(产出数), beer(售出需要), autoFlip(是否自动翻转)
 */

var INDUSTRY_TYPES = {
  coalMine: '煤矿',
  ironWorks: '铁厂',
  cottonMill: '棉纺',
  manufacturer: '制造',
  pottery: '陶瓷',
  brewery: '酿酒'
}

// 每种工业的板块数据，按等级排列
// count: 玩家拥有的该等级板块数
var TILES = {
  coalMine: [
    { level: 1, cost: 5,  coal: 0, iron: 0, vp: 1,  income: 4, resources: 2, count: 1, linkVP: 1 },
    { level: 2, cost: 7,  coal: 0, iron: 0, vp: 2,  income: 7, resources: 3, count: 1, linkVP: 1 },
    { level: 3, cost: 8,  coal: 0, iron: 1, vp: 3,  income: 6, resources: 4, count: 1, linkVP: 2 },
    { level: 4, cost: 10, coal: 0, iron: 1, vp: 4,  income: 5, resources: 5, count: 1, linkVP: 2 }
  ],
  ironWorks: [
    { level: 1, cost: 5,  coal: 1, iron: 0, vp: 3,  income: 3, resources: 4, count: 1, linkVP: 1 },
    { level: 2, cost: 7,  coal: 1, iron: 0, vp: 5,  income: 3, resources: 4, count: 1, linkVP: 1 },
    { level: 3, cost: 9,  coal: 1, iron: 0, vp: 7,  income: 2, resources: 5, count: 1, linkVP: 2 },
    { level: 4, cost: 12, coal: 1, iron: 0, vp: 9,  income: 1, resources: 6, count: 1, linkVP: 2 }
  ],
  cottonMill: [
    { level: 1, cost: 12, coal: 0, iron: 0, vp: 5,  income: 5, beer: 1, count: 3, linkVP: 1 },
    { level: 2, cost: 14, coal: 1, iron: 0, vp: 5,  income: 4, beer: 1, count: 1, linkVP: 1 },
    { level: 3, cost: 16, coal: 1, iron: 1, vp: 9,  income: 3, beer: 1, count: 1, linkVP: 2 },
    { level: 4, cost: 18, coal: 1, iron: 1, vp: 12, income: 2, beer: 1, count: 1, linkVP: 2 }
  ],
  manufacturer: [
    { level: 1, cost: 8,  coal: 0, iron: 0, vp: 3,  income: 5, beer: 1, autoFlip: false, count: 2, linkVP: 1 },
    { level: 2, cost: 10, coal: 1, iron: 0, vp: 5,  income: 1, beer: 1, autoFlip: false, count: 1, linkVP: 1 },
    { level: 3, cost: 12, coal: 1, iron: 1, vp: 4,  income: 4, beer: 0, autoFlip: true,  count: 1, linkVP: 1 },
    { level: 4, cost: 8,  coal: 1, iron: 1, vp: 3,  income: 6, beer: 0, autoFlip: true,  count: 1, linkVP: 1 },
    { level: 5, cost: 16, coal: 1, iron: 1, vp: 8,  income: 2, beer: 1, autoFlip: false, count: 1, linkVP: 2 },
    { level: 6, cost: 20, coal: 0, iron: 0, vp: 7,  income: 6, beer: 1, autoFlip: false, count: 1, linkVP: 2 },
    { level: 7, cost: 16, coal: 1, iron: 1, vp: 9,  income: 4, beer: 0, autoFlip: true,  count: 1, linkVP: 2 },
    { level: 8, cost: 20, coal: 0, iron: 1, vp: 11, income: 1, beer: 0, autoFlip: true,  count: 1, linkVP: 2 }
  ],
  pottery: [
    { level: 1, cost: 17, coal: 0, iron: 1, vp: 10, income: 5, beer: 1, count: 1, linkVP: 1 },
    { level: 2, cost: 0,  coal: 1, iron: 0, vp: 1,  income: 1, beer: 1, count: 1, linkVP: 1 },
    { level: 3, cost: 22, coal: 2, iron: 0, vp: 11, income: 5, beer: 2, count: 1, linkVP: 2 },
    { level: 4, cost: 0,  coal: 1, iron: 0, vp: 1,  income: 1, beer: 1, count: 1, linkVP: 1 },
    { level: 5, cost: 24, coal: 2, iron: 0, vp: 20, income: 5, beer: 2, count: 1, linkVP: 2 }
  ],
  brewery: [
    { level: 1, cost: 5,  coal: 0, iron: 1, vp: 4,  income: 4, resources: 1, count: 2, linkVP: 1 },
    { level: 2, cost: 7,  coal: 0, iron: 1, vp: 5,  income: 5, resources: 1, count: 1, linkVP: 1 },
    { level: 3, cost: 9,  coal: 0, iron: 1, vp: 7,  income: 5, resources: 2, count: 1, linkVP: 2 },
    { level: 4, cost: 9,  coal: 0, iron: 1, vp: 10, income: 5, resources: 2, count: 1, linkVP: 2 }
  ]
}

// 收入轨：位置 → 收入£
// 范围 -10 到 30
var INCOME_TABLE = [
  -10, -9, -8, -7, -6, -5, -4, -3, -2, -1, // index 0-9 → income level -10 to -1
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10,        // index 10-20 → income level 0 to 10
  11, 12, 13, 14, 15, 16, 17, 18, 19, 20,   // index 21-30 → income level 11 to 20
  21, 22, 23, 24, 25, 26, 27, 28, 29, 30    // index 31-40 → income level 21 to 30
]

// 收入等级 → 实际收入£
var INCOME_TO_MONEY = {}
;(function () {
  // -10~0: £-10~0, 1~10: £1~10, 11~30: £11~30
  for (var i = -10; i <= 30; i++) {
    INCOME_TO_MONEY[i] = i
  }
})()

// 煤炭/铁市场价格表：剩余数量 → 价格
// 市场共13格，价格从£1到£5（每级2-3格）
var MARKET_PRICES = [
  8, 7, 6, 5, 5, 4, 4, 3, 3, 2, 2, 1, 1  // index 0=空 → £8, index 12=满 → £1
]

function getMarketPrice(remaining) {
  if (remaining <= 0) return 8
  if (remaining > 13) return 1
  return MARKET_PRICES[remaining - 1]
}

// 工业图标/颜色
var INDUSTRY_COLORS = {
  coalMine: '#333333',
  ironWorks: '#8B4513',
  cottonMill: '#DAA520',
  manufacturer: '#8B008B',
  pottery: '#CD853F',
  brewery: '#B22222'
}

module.exports = {
  INDUSTRY_TYPES: INDUSTRY_TYPES,
  TILES: TILES,
  INCOME_TO_MONEY: INCOME_TO_MONEY,
  MARKET_PRICES: MARKET_PRICES,
  getMarketPrice: getMarketPrice,
  INDUSTRY_COLORS: INDUSTRY_COLORS
}
