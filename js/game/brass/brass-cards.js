/**
 * 工业革命：伯明翰 - 卡牌管理
 */
var mapData = require('./brass-map')

// 生成完整牌组
function createDeck(playerCount) {
  var cards = []

  // 城市牌：每个城市1张
  var cityIds = Object.keys(mapData.CITIES)
  for (var i = 0; i < cityIds.length; i++) {
    cards.push({ type: 'city', cityId: cityIds[i], name: mapData.CITIES[cityIds[i]].name })
  }

  // 工业牌
  var industries = [
    { industry: 'cottonMill', name: '棉纺', count: 8 },
    { industry: 'manufacturer', name: '制造', count: 8 },
    { industry: 'pottery', name: '陶瓷', count: 2 },
    { industry: 'ironWorks', name: '铁厂', count: 4 },
    { industry: 'coalMine', name: '煤矿', count: 4 },
    { industry: 'brewery', name: '酿酒', count: 5 }
  ]

  for (var j = 0; j < industries.length; j++) {
    for (var k = 0; k < industries[j].count; k++) {
      cards.push({ type: 'industry', industry: industries[j].industry, name: industries[j].name })
    }
  }

  // 根据玩家数调整牌组大小
  // 2人: 移除一些牌使每人8张×2时代刚好
  shuffle(cards)

  return cards
}

function shuffle(arr) {
  for (var i = arr.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1))
    var tmp = arr[i]
    arr[i] = arr[j]
    arr[j] = tmp
  }
  return arr
}

// 发牌：每人8张
function dealHands(deck, players) {
  var hands = {}
  for (var i = 0; i < players.length; i++) {
    hands[players[i].id] = []
  }
  for (var c = 0; c < 8; c++) {
    for (var p = 0; p < players.length; p++) {
      if (deck.length > 0) {
        hands[players[p].id].push(deck.pop())
      }
    }
  }
  return hands
}

// 创建万能牌
function createWildLocationCard() {
  return { type: 'wildCity', name: '万能地点' }
}

function createWildIndustryCard() {
  return { type: 'wildIndustry', name: '万能工业' }
}

module.exports = {
  createDeck: createDeck,
  shuffle: shuffle,
  dealHands: dealHands,
  createWildLocationCard: createWildLocationCard,
  createWildIndustryCard: createWildIndustryCard
}
