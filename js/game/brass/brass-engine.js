/**
 * 工业革命：伯明翰 - 核心游戏引擎
 */
var mapData = require('./brass-map')
var tilesData = require('./brass-tiles')
var cardsModule = require('./brass-cards')

var PHASE = {
  SETUP: 'setup',
  WORD_SELECT: 'wordSelect',  // 未使用，保持兼容
  PLAYER_TURN: 'playerTurn',
  CANAL_SCORING: 'canalScoring',
  RAIL_SCORING: 'railScoring',
  GAME_OVER: 'gameOver'
}

function BrassEngine(params) {
  params = params || {}
  this.playerCount = (params.players || []).length || 2
  this._listeners = {}

  // 玩家
  this.players = []
  for (var i = 0; i < (params.players || []).length; i++) {
    var p = params.players[i]
    this.players.push({
      id: p.clientId || ('p' + i),
      name: p.name || ('玩家' + (i + 1)),
      isAI: p.isAI || false,
      isHost: p.isHost || false,
      color: mapData.PLAYER_COLORS[i],
      money: 30,
      income: 10,
      vp: 0,
      totalVp: 0,
      hand: [],
      spentThisTurn: 0,
      // 个人板块库存：每类每级剩余count
      tiles: this._initPlayerTiles()
    })
  }

  // 棋盘
  this.board = { cities: {}, links: [] }
  this._initBoard()

  // 商人
  this.merchants = this._initMerchants()

  // 市场
  this.coalMarket = 13
  this.ironMarket = 13

  // 游戏状态
  this.era = 'canal'       // 'canal' or 'rail'
  this.round = 0
  this.phase = PHASE.SETUP
  this.turnOrder = []
  this.currentPlayerIdx = 0
  this.actionsRemaining = 0
  this.firstRound = true
  this.winner = null

  // 牌组
  this.deck = []
  this.discard = []

  // 交互状态
  this.pendingAction = null  // 当前待执行的行动类型
  this.actionStep = 0        // 行动的步骤（选牌→选位置→确认）
  this.actionData = {}       // 临时行动数据
}

// ========== 初始化 ==========

BrassEngine.prototype._initPlayerTiles = function () {
  var tiles = {}
  var types = Object.keys(tilesData.TILES)
  for (var t = 0; t < types.length; t++) {
    var type = types[t]
    tiles[type] = []
    var levels = tilesData.TILES[type]
    for (var l = 0; l < levels.length; l++) {
      tiles[type].push(levels[l].count)  // 每级剩余数量
    }
  }
  return tiles
}

BrassEngine.prototype._initBoard = function () {
  var cityIds = Object.keys(mapData.CITIES)
  for (var i = 0; i < cityIds.length; i++) {
    var id = cityIds[i]
    var city = mapData.CITIES[id]
    this.board.cities[id] = {
      name: city.name,
      x: city.x,
      y: city.y,
      slots: []
    }
    for (var s = 0; s < city.slots.length; s++) {
      this.board.cities[id].slots.push({
        allowedType: city.slots[s],
        industry: null,    // 已建的工业类型
        owner: null,       // 所有者玩家id
        level: 0,          // 板块等级
        flipped: false,    // 是否已翻转
        resources: 0       // 剩余资源（煤/铁/啤酒）
      })
    }
  }
}

BrassEngine.prototype._initMerchants = function () {
  var merchants = []
  for (var i = 0; i < mapData.MERCHANTS.length; i++) {
    var m = mapData.MERCHANTS[i]
    merchants.push({
      id: m.id,
      name: m.name,
      x: m.x,
      y: m.y,
      connectedTo: m.connectedTo,
      goods: m.goods.slice(),
      beer: m.beer,
      used: []    // 已使用的商品类型记录
    })
  }
  return merchants
}

// ========== 游戏流程 ==========

BrassEngine.prototype.start = function () {
  this.era = 'canal'
  this.deck = cardsModule.createDeck(this.playerCount)
  this._dealCards()
  this.turnOrder = this._getInitialOrder()
  this.round = 1
  this.firstRound = true
  this._startTurn()
}

BrassEngine.prototype._dealCards = function () {
  var hands = cardsModule.dealHands(this.deck, this.players)
  for (var i = 0; i < this.players.length; i++) {
    this.players[i].hand = hands[this.players[i].id] || []
  }
}

BrassEngine.prototype._getInitialOrder = function () {
  var order = []
  for (var i = 0; i < this.players.length; i++) {
    order.push(i)
  }
  return order
}

BrassEngine.prototype._startTurn = function () {
  this.currentPlayerIdx = 0
  this._beginPlayerTurn()
}

BrassEngine.prototype._beginPlayerTurn = function () {
  if (this.currentPlayerIdx >= this.turnOrder.length) {
    // 所有玩家行动完毕
    this._endRound()
    return
  }

  var pIdx = this.turnOrder[this.currentPlayerIdx]
  var player = this.players[pIdx]

  // 第一轮每人只有1个行动
  this.actionsRemaining = this.firstRound ? 1 : 2
  player.spentThisTurn = 0

  this.phase = PHASE.PLAYER_TURN
  this.pendingAction = null
  this.actionStep = 0
  this.actionData = {}

  this._emit('turnStart', {
    playerIndex: pIdx,
    playerName: player.name,
    era: this.era,
    round: this.round,
    actions: this.actionsRemaining
  })

  // AI 自动行动
  if (player.isAI) {
    var self = this
    setTimeout(function () { self._aiTurn(pIdx) }, 500)
  }
}

BrassEngine.prototype._endRound = function () {
  // 收入阶段
  for (var i = 0; i < this.players.length; i++) {
    var p = this.players[i]
    var inc = tilesData.INCOME_TO_MONEY[p.income] || 0
    p.money += inc
    if (p.money < 0) p.money = 0
  }

  // 确定下轮顺序（花费少的先行动）
  this._updateTurnOrder()

  // 检查是否时代结束（所有手牌打完且牌堆空）
  var allEmpty = true
  for (var j = 0; j < this.players.length; j++) {
    if (this.players[j].hand.length > 0) { allEmpty = false; break }
  }

  if (allEmpty && this.deck.length === 0) {
    this._endEra()
    return
  }

  // 补牌
  for (var k = 0; k < this.players.length; k++) {
    while (this.players[k].hand.length < 8 && this.deck.length > 0) {
      this.players[k].hand.push(this.deck.pop())
    }
  }

  this.round++
  this.firstRound = false
  this._startTurn()
}

BrassEngine.prototype._updateTurnOrder = function () {
  var order = []
  for (var i = 0; i < this.players.length; i++) order.push(i)
  var players = this.players
  order.sort(function (a, b) {
    if (players[a].spentThisTurn !== players[b].spentThisTurn) {
      return players[a].spentThisTurn - players[b].spentThisTurn
    }
    return players[a].income - players[b].income
  })
  this.turnOrder = order
}

/**
 * 预测下轮顺序（基于当前花费）
 */
BrassEngine.prototype.getNextTurnOrder = function () {
  var order = []
  for (var i = 0; i < this.players.length; i++) order.push(i)
  var players = this.players
  order.sort(function (a, b) {
    if (players[a].spentThisTurn !== players[b].spentThisTurn) {
      return players[a].spentThisTurn - players[b].spentThisTurn
    }
    return players[a].income - players[b].income
  })
  return order
}

BrassEngine.prototype._endEra = function () {
  if (this.era === 'canal') {
    this._scoreCanalEra()
    this._cleanupCanalEra()
    this.era = 'rail'
    this.deck = cardsModule.createDeck(this.playerCount)
    this._dealCards()
    this.turnOrder = this._getInitialOrder()
    this.round = 1
    this.firstRound = true
    this._emit('eraChange', { era: 'rail' })
    this._startTurn()
  } else {
    this._scoreRailEra()
    this._endGame()
  }
}

// ========== 计分 ==========

BrassEngine.prototype._scoreCanalEra = function () {
  this.phase = PHASE.CANAL_SCORING
  this._calculateScores()
  for (var i = 0; i < this.players.length; i++) {
    this.players[i].totalVp += this.players[i].vp
  }
  this._emit('scoring', { era: 'canal', players: this._getPlayerSummaries() })
}

BrassEngine.prototype._scoreRailEra = function () {
  this.phase = PHASE.RAIL_SCORING
  this._calculateScores()
  for (var i = 0; i < this.players.length; i++) {
    this.players[i].totalVp += this.players[i].vp
  }
  this._emit('scoring', { era: 'rail', players: this._getPlayerSummaries() })
}

BrassEngine.prototype._calculateScores = function () {
  // 重置当前时代VP
  for (var i = 0; i < this.players.length; i++) {
    this.players[i].vp = 0
  }

  // 工业得分：已翻转板块的VP
  var cityIds = Object.keys(this.board.cities)
  for (var c = 0; c < cityIds.length; c++) {
    var city = this.board.cities[cityIds[c]]
    for (var s = 0; s < city.slots.length; s++) {
      var slot = city.slots[s]
      if (slot.owner && slot.flipped) {
        var tileData = this._getTileData(slot.industry, slot.level)
        if (tileData) {
          var owner = this._getPlayerById(slot.owner)
          if (owner) owner.vp += tileData.vp
        }
      }
    }
  }

  // 连接得分
  for (var l = 0; l < this.board.links.length; l++) {
    var link = this.board.links[l]
    if (!link.owner) continue
    var linkVP = this._calculateLinkVP(link)
    var linkOwner = this._getPlayerById(link.owner)
    if (linkOwner) linkOwner.vp += linkVP
  }
}

BrassEngine.prototype._calculateLinkVP = function (link) {
  var totalLP = 0
  var ends = [link.from, link.to]
  for (var e = 0; e < ends.length; e++) {
    var city = this.board.cities[ends[e]]
    if (!city) continue
    for (var s = 0; s < city.slots.length; s++) {
      var slot = city.slots[s]
      if (slot.flipped && slot.industry) {
        var tileData = this._getTileData(slot.industry, slot.level)
        if (tileData) totalLP += (tileData.linkVP || 1)
      }
    }
    // 也检查商人
    for (var m = 0; m < this.merchants.length; m++) {
      if (this.merchants[m].connectedTo === ends[e]) {
        totalLP += 1 // 商人位提供1个连接VP
      }
    }
  }
  return totalLP
}

BrassEngine.prototype._cleanupCanalEra = function () {
  var cityIds = Object.keys(this.board.cities)
  for (var c = 0; c < cityIds.length; c++) {
    var city = this.board.cities[cityIds[c]]
    for (var s = 0; s < city.slots.length; s++) {
      var slot = city.slots[s]
      if (slot.level === 1) {
        // 移除所有1级板块
        slot.industry = null
        slot.owner = null
        slot.level = 0
        slot.flipped = false
        slot.resources = 0
      }
    }
  }
  // 移除所有运河
  this.board.links = []
  // 重置商人
  this.merchants = this._initMerchants()
}

BrassEngine.prototype._endGame = function () {
  this.phase = PHASE.GAME_OVER
  // 决定赢家
  var best = -1
  var winnerId = null
  for (var i = 0; i < this.players.length; i++) {
    if (this.players[i].totalVp > best) {
      best = this.players[i].totalVp
      winnerId = this.players[i].id
    }
  }
  this.winner = winnerId
  this._emit('gameOver', { winner: winnerId, players: this._getPlayerSummaries() })
}

// ========== 玩家行动 ==========

BrassEngine.prototype.getCurrentPlayer = function () {
  return this.players[this.turnOrder[this.currentPlayerIdx]]
}

BrassEngine.prototype.getCurrentPlayerIndex = function () {
  return this.turnOrder[this.currentPlayerIdx]
}

/**
 * 执行行动
 */
BrassEngine.prototype.doAction = function (action) {
  var player = this.getCurrentPlayer()
  if (!player) return false

  var success = false
  switch (action.type) {
    case 'build':   success = this._doBuild(player, action); break
    case 'network': success = this._doNetwork(player, action); break
    case 'develop': success = this._doDevelop(player, action); break
    case 'sell':    success = this._doSell(player, action); break
    case 'loan':    success = this._doLoan(player, action); break
    case 'scout':   success = this._doScout(player, action); break
    case 'pass':    success = this._doPass(player, action); break
  }

  if (success) {
    this.actionsRemaining--
    this._emit('actionDone', { player: player.id, action: action.type })

    if (this.actionsRemaining <= 0) {
      this.currentPlayerIdx++
      this._beginPlayerTurn()
    } else if (player.isAI) {
      var self = this
      var pIdx = this.getCurrentPlayerIndex()
      setTimeout(function () { self._aiTurn(pIdx) }, 300)
    }
  }

  return success
}

// ---- BUILD ----
BrassEngine.prototype._doBuild = function (player, action) {
  var cardIndex = action.cardIndex
  var cityId = action.cityId
  var slotIndex = action.slotIndex
  var industry = action.industry

  if (cardIndex < 0 || cardIndex >= player.hand.length) return false

  var card = player.hand[cardIndex]
  var city = this.board.cities[cityId]
  if (!city) return false
  var slot = city.slots[slotIndex]
  if (!slot) return false
  if (slot.owner) return false  // 已有板块

  // 卡牌验证：城市卡必须匹配城市，工业卡必须匹配工业类型，万能卡通用
  var cardMatch = false
  if (card.type === 'city' && card.cityId === cityId) cardMatch = true
  if (card.type === 'industry' && card.industry === industry) cardMatch = true
  if (card.type === 'wildCity' || card.type === 'wildIndustry') cardMatch = true
  if (!cardMatch) return false

  // 连接检查：非首次建造需要有连接到该城市的存在感
  var presence = this.getPlayerPresence(player.id)
  if (presence.length > 0 && presence.indexOf(cityId) < 0) {
    // 用工业卡时可以建在任何通过网络连接到的城市
    var connected = false
    for (var pi = 0; pi < presence.length; pi++) {
      if (this.isConnected(presence[pi], cityId)) { connected = true; break }
    }
    if (!connected) return false
  }

  // 获取要建造的板块
  var lowestLevel = this._getLowestAvailableLevel(player, industry)
  if (lowestLevel < 0) return false

  // 铁路期不能建1级
  if (this.era === 'rail' && lowestLevel === 1) return false

  var tileInfo = tilesData.TILES[industry][lowestLevel - 1]
  if (!tileInfo) return false

  // 检查费用
  var totalCost = tileInfo.cost
  if (player.money < totalCost) return false

  // 检查资源 (煤/铁)
  var coalNeeded = tileInfo.coal || 0
  var ironNeeded = tileInfo.iron || 0
  if (!this._canAffordResources(player, cityId, coalNeeded, ironNeeded)) return false

  // 执行
  player.money -= totalCost
  player.spentThisTurn += totalCost
  this._consumeResources(player, cityId, coalNeeded, ironNeeded)

  // 放置板块
  slot.industry = industry
  slot.owner = player.id
  slot.level = lowestLevel
  slot.flipped = false
  slot.resources = 0

  // 减少玩家库存
  player.tiles[industry][lowestLevel - 1]--

  // 煤矿/铁厂/酿酒厂建成立即产出资源
  if (industry === 'coalMine' || industry === 'ironWorks' || industry === 'brewery') {
    slot.resources = tileInfo.resources || 0
  }

  // 自动翻转的制造商
  if (industry === 'manufacturer' && tileInfo.autoFlip) {
    slot.flipped = true
    slot.resources = 0
    player.income += tileInfo.income
  }

  // 弃牌
  player.hand.splice(cardIndex, 1)

  this._emit('build', { player: player.id, cityId: cityId, industry: industry, level: lowestLevel })
  return true
}

// ---- NETWORK ----
BrassEngine.prototype._doNetwork = function (player, action) {
  var cardIndex = action.cardIndex
  var connIndex = action.connectionIndex

  if (cardIndex < 0 || cardIndex >= player.hand.length) return false

  var conn = mapData.CONNECTIONS[connIndex]
  if (!conn) return false

  // 检查是否已建
  for (var i = 0; i < this.board.links.length; i++) {
    var lk = this.board.links[i]
    if ((lk.from === conn.from && lk.to === conn.to) ||
        (lk.from === conn.to && lk.to === conn.from)) {
      return false
    }
  }

  // 连接检查：必须从已有存在感的城市延伸（首次可任意）
  var presence = this.getPlayerPresence(player.id)
  if (presence.length > 0) {
    if (presence.indexOf(conn.from) < 0 && presence.indexOf(conn.to) < 0) {
      // 两端都没有存在感，检查是否通过网络相连
      var reachable = false
      for (var pi = 0; pi < presence.length; pi++) {
        if (this.isConnected(presence[pi], conn.from) || this.isConnected(presence[pi], conn.to)) {
          reachable = true; break
        }
      }
      if (!reachable) return false
    }
  }

  var cost = this.era === 'canal' ? 3 : 5
  var coalNeeded = this.era === 'rail' ? 1 : 0

  if (player.money < cost) return false
  if (coalNeeded > 0 && !this._canAffordResources(player, conn.from, coalNeeded, 0)) return false

  player.money -= cost
  player.spentThisTurn += cost
  if (coalNeeded > 0) this._consumeResources(player, conn.from, coalNeeded, 0)

  this.board.links.push({
    from: conn.from,
    to: conn.to,
    owner: player.id,
    type: this.era === 'canal' ? 'canal' : 'rail'
  })

  player.hand.splice(cardIndex, 1)
  this._emit('network', { player: player.id, from: conn.from, to: conn.to })
  return true
}

// ---- DEVELOP ----
BrassEngine.prototype._doDevelop = function (player, action) {
  var cardIndex = action.cardIndex
  var industries = action.industries || []  // 要移除的 [{type, levelIndex}]

  if (cardIndex < 0 || cardIndex >= player.hand.length) return false
  if (industries.length < 1 || industries.length > 2) return false

  // 每个板块需要1铁
  var ironNeeded = industries.length
  if (!this._canAffordResources(player, null, 0, ironNeeded)) return false

  // 验证每个板块是最低可用级
  for (var i = 0; i < industries.length; i++) {
    var ind = industries[i]
    var lowest = this._getLowestAvailableLevel(player, ind.type)
    if (lowest < 0) return false
    if (player.tiles[ind.type][lowest - 1] <= 0) return false
  }

  // 执行
  this._consumeResources(player, null, 0, ironNeeded)
  for (var j = 0; j < industries.length; j++) {
    var ind2 = industries[j]
    var lvl = this._getLowestAvailableLevel(player, ind2.type)
    player.tiles[ind2.type][lvl - 1]--
  }

  player.hand.splice(cardIndex, 1)
  this._emit('develop', { player: player.id, industries: industries })
  return true
}

// ---- SELL ----
BrassEngine.prototype._doSell = function (player, action) {
  var cardIndex = action.cardIndex
  var cityId = action.cityId
  var slotIndex = action.slotIndex
  var merchantId = action.merchantId

  if (cardIndex < 0 || cardIndex >= player.hand.length) return false

  var city = this.board.cities[cityId]
  if (!city) return false
  var slot = city.slots[slotIndex]
  if (!slot || slot.owner !== player.id || slot.flipped) return false

  // 只有棉纺/制造/陶瓷可售
  if (['cottonMill', 'manufacturer', 'pottery'].indexOf(slot.industry) < 0) return false

  var tileInfo = this._getTileData(slot.industry, slot.level)
  if (!tileInfo) return false

  var beerNeeded = tileInfo.beer || 0

  // 检查啤酒
  if (beerNeeded > 0 && !this._canAffordBeer(player, cityId, beerNeeded)) return false

  // 翻转
  if (beerNeeded > 0) this._consumeBeer(player, cityId, beerNeeded)
  slot.flipped = true
  player.income += tileInfo.income

  player.hand.splice(cardIndex, 1)
  this._emit('sell', { player: player.id, cityId: cityId, industry: slot.industry })
  return true
}

// ---- LOAN ----
BrassEngine.prototype._doLoan = function (player, action) {
  // 贷款不需要弃牌
  player.money += 30
  player.income = Math.max(-10, player.income - 3)
  this._emit('loan', { player: player.id })
  return true
}

// ---- SCOUT ----
BrassEngine.prototype._doScout = function (player, action) {
  var cardIndices = action.cardIndices || []
  if (cardIndices.length !== 3) return false
  if (player.hand.length < 3) return false

  // 移除3张牌（从后往前）
  cardIndices.sort(function (a, b) { return b - a })
  for (var i = 0; i < cardIndices.length; i++) {
    player.hand.splice(cardIndices[i], 1)
  }

  // 获得万能牌
  player.hand.push(cardsModule.createWildLocationCard())
  player.hand.push(cardsModule.createWildIndustryCard())

  this._emit('scout', { player: player.id })
  return true
}

// ---- PASS ----
BrassEngine.prototype._doPass = function (player, action) {
  var cardIndex = action.cardIndex
  if (cardIndex >= 0 && cardIndex < player.hand.length) {
    player.hand.splice(cardIndex, 1)
  }
  return true
}

// ========== 资源管理 ==========

BrassEngine.prototype._canAffordResources = function (player, cityId, coal, iron) {
  // 铁可以从任意铁厂获取，无需连接
  if (iron > 0) {
    var totalIron = this._countAvailableIron()
    totalIron += this.ironMarket // 市场无限但价格递增
    if (totalIron < iron) return false
  }
  // 煤需要连接
  if (coal > 0) {
    var totalCoal = cityId ? this._countConnectedCoal(cityId, player.id) : 0
    totalCoal += this.coalMarket
    if (totalCoal < coal) return false
  }
  return true
}

BrassEngine.prototype._consumeResources = function (player, cityId, coal, iron) {
  // 消耗铁
  while (iron > 0) {
    var ironSource = this._findIronSource()
    if (ironSource) {
      ironSource.slot.resources--
      if (ironSource.slot.resources <= 0) {
        this._flipTile(ironSource.slot)
      }
    } else {
      // 从市场购买
      var price = tilesData.getMarketPrice(this.ironMarket)
      player.money -= price
      player.spentThisTurn += price
      this.ironMarket--
    }
    iron--
  }

  // 消耗煤
  while (coal > 0) {
    var coalSource = cityId ? this._findConnectedCoalSource(cityId, player.id) : null
    if (coalSource) {
      coalSource.slot.resources--
      if (coalSource.slot.resources <= 0) {
        this._flipTile(coalSource.slot)
      }
    } else {
      var cPrice = tilesData.getMarketPrice(this.coalMarket)
      player.money -= cPrice
      player.spentThisTurn += cPrice
      this.coalMarket--
    }
    coal--
  }
}

BrassEngine.prototype._flipTile = function (slot) {
  if (slot.flipped) return
  slot.flipped = true
  var owner = this._getPlayerById(slot.owner)
  if (owner) {
    var tileInfo = this._getTileData(slot.industry, slot.level)
    if (tileInfo) owner.income += tileInfo.income
  }
}

BrassEngine.prototype._canAffordBeer = function (player, cityId, amount) {
  return this._countAvailableBeer(player, cityId) >= amount
}

BrassEngine.prototype._consumeBeer = function (player, cityId, amount) {
  while (amount > 0) {
    var source = this._findBeerSource(player, cityId)
    if (source) {
      source.slot.resources--
      if (source.slot.resources <= 0) {
        this._flipTile(source.slot)
      }
      amount--
    } else {
      break
    }
  }
}

// ========== 资源查找 ==========

BrassEngine.prototype._countAvailableIron = function () {
  var total = 0
  var cityIds = Object.keys(this.board.cities)
  for (var c = 0; c < cityIds.length; c++) {
    var city = this.board.cities[cityIds[c]]
    for (var s = 0; s < city.slots.length; s++) {
      if (city.slots[s].industry === 'ironWorks' && city.slots[s].resources > 0) {
        total += city.slots[s].resources
      }
    }
  }
  return total
}

BrassEngine.prototype._findIronSource = function () {
  var cityIds = Object.keys(this.board.cities)
  for (var c = 0; c < cityIds.length; c++) {
    var city = this.board.cities[cityIds[c]]
    for (var s = 0; s < city.slots.length; s++) {
      if (city.slots[s].industry === 'ironWorks' && city.slots[s].resources > 0) {
        return { cityId: cityIds[c], slot: city.slots[s] }
      }
    }
  }
  return null
}

BrassEngine.prototype._countConnectedCoal = function (cityId, playerId) {
  var visited = {}
  return this._dfsCoal(cityId, visited)
}

BrassEngine.prototype._dfsCoal = function (cityId, visited) {
  if (visited[cityId]) return 0
  visited[cityId] = true
  var total = 0
  var city = this.board.cities[cityId]
  if (city) {
    for (var s = 0; s < city.slots.length; s++) {
      if (city.slots[s].industry === 'coalMine' && city.slots[s].resources > 0) {
        total += city.slots[s].resources
      }
    }
  }
  // 遍历连接
  for (var l = 0; l < this.board.links.length; l++) {
    var lk = this.board.links[l]
    if (lk.from === cityId && !visited[lk.to]) total += this._dfsCoal(lk.to, visited)
    if (lk.to === cityId && !visited[lk.from]) total += this._dfsCoal(lk.from, visited)
  }
  return total
}

BrassEngine.prototype._findConnectedCoalSource = function (cityId, playerId) {
  var visited = {}
  return this._dfsFindCoal(cityId, visited)
}

BrassEngine.prototype._dfsFindCoal = function (cityId, visited) {
  if (visited[cityId]) return null
  visited[cityId] = true
  var city = this.board.cities[cityId]
  if (city) {
    for (var s = 0; s < city.slots.length; s++) {
      if (city.slots[s].industry === 'coalMine' && city.slots[s].resources > 0) {
        return { cityId: cityId, slot: city.slots[s] }
      }
    }
  }
  for (var l = 0; l < this.board.links.length; l++) {
    var lk = this.board.links[l]
    var next = null
    if (lk.from === cityId) next = lk.to
    if (lk.to === cityId) next = lk.from
    if (next) {
      var result = this._dfsFindCoal(next, visited)
      if (result) return result
    }
  }
  return null
}

BrassEngine.prototype._countAvailableBeer = function (player, cityId) {
  var total = 0
  var visited = {}
  // 自己的酿酒厂不需要连接
  var cityIds = Object.keys(this.board.cities)
  for (var c = 0; c < cityIds.length; c++) {
    var city = this.board.cities[cityIds[c]]
    for (var s = 0; s < city.slots.length; s++) {
      var sl = city.slots[s]
      if (sl.industry === 'brewery' && sl.resources > 0) {
        if (sl.owner === player.id) {
          total += sl.resources  // 自己的不需要连接
        }
      }
    }
  }
  // 他人的酿酒厂需要连接
  total += this._dfsCountBeerConnected(cityId, player.id, {})
  return total
}

BrassEngine.prototype._dfsCountBeerConnected = function (cityId, playerId, visited) {
  if (visited[cityId]) return 0
  visited[cityId] = true
  var total = 0
  var city = this.board.cities[cityId]
  if (city) {
    for (var s = 0; s < city.slots.length; s++) {
      var sl = city.slots[s]
      if (sl.industry === 'brewery' && sl.resources > 0 && sl.owner !== playerId) {
        total += sl.resources
      }
    }
  }
  for (var l = 0; l < this.board.links.length; l++) {
    var lk = this.board.links[l]
    if (lk.from === cityId && !visited[lk.to]) total += this._dfsCountBeerConnected(lk.to, playerId, visited)
    if (lk.to === cityId && !visited[lk.from]) total += this._dfsCountBeerConnected(lk.from, playerId, visited)
  }
  return total
}

BrassEngine.prototype._findBeerSource = function (player, cityId) {
  // 优先自己的酿酒厂
  var cityIds = Object.keys(this.board.cities)
  for (var c = 0; c < cityIds.length; c++) {
    var city = this.board.cities[cityIds[c]]
    for (var s = 0; s < city.slots.length; s++) {
      if (city.slots[s].industry === 'brewery' && city.slots[s].resources > 0 && city.slots[s].owner === player.id) {
        return { cityId: cityIds[c], slot: city.slots[s] }
      }
    }
  }
  // 然后连接的他人酿酒厂
  return this._dfsFindBeer(cityId, player.id, {})
}

BrassEngine.prototype._dfsFindBeer = function (cityId, playerId, visited) {
  if (visited[cityId]) return null
  visited[cityId] = true
  var city = this.board.cities[cityId]
  if (city) {
    for (var s = 0; s < city.slots.length; s++) {
      if (city.slots[s].industry === 'brewery' && city.slots[s].resources > 0) {
        return { cityId: cityId, slot: city.slots[s] }
      }
    }
  }
  for (var l = 0; l < this.board.links.length; l++) {
    var lk = this.board.links[l]
    var next = null
    if (lk.from === cityId) next = lk.to
    if (lk.to === cityId) next = lk.from
    if (next) {
      var r = this._dfsFindBeer(next, playerId, visited)
      if (r) return r
    }
  }
  return null
}

// ========== 工具函数 ==========

BrassEngine.prototype._getLowestAvailableLevel = function (player, industry) {
  var tiles = player.tiles[industry]
  if (!tiles) return -1
  var minLevel = this.era === 'rail' ? 2 : 1
  for (var i = 0; i < tiles.length; i++) {
    if (tiles[i] > 0 && (i + 1) >= minLevel) return i + 1
  }
  return -1
}

BrassEngine.prototype._getTileData = function (industry, level) {
  var tiles = tilesData.TILES[industry]
  if (!tiles) return null
  for (var i = 0; i < tiles.length; i++) {
    if (tiles[i].level === level) return tiles[i]
  }
  return null
}

BrassEngine.prototype._getPlayerById = function (id) {
  for (var i = 0; i < this.players.length; i++) {
    if (this.players[i].id === id) return this.players[i]
  }
  return null
}

BrassEngine.prototype._getPlayerSummaries = function () {
  return this.players.map(function (p) {
    return { id: p.id, name: p.name, money: p.money, income: p.income, vp: p.vp, totalVp: p.totalVp }
  })
}

BrassEngine.prototype.isConnected = function (cityA, cityB) {
  var visited = {}
  return this._dfsConnected(cityA, cityB, visited)
}

BrassEngine.prototype._dfsConnected = function (current, target, visited) {
  if (current === target) return true
  if (visited[current]) return false
  visited[current] = true
  for (var l = 0; l < this.board.links.length; l++) {
    var lk = this.board.links[l]
    if (lk.from === current && this._dfsConnected(lk.to, target, visited)) return true
    if (lk.to === current && this._dfsConnected(lk.from, target, visited)) return true
  }
  return false
}

// 获取玩家有存在感的城市（有板块或有连接）
BrassEngine.prototype.getPlayerPresence = function (playerId) {
  var cities = {}
  var cityIds = Object.keys(this.board.cities)
  for (var c = 0; c < cityIds.length; c++) {
    var city = this.board.cities[cityIds[c]]
    for (var s = 0; s < city.slots.length; s++) {
      if (city.slots[s].owner === playerId) cities[cityIds[c]] = true
    }
  }
  for (var l = 0; l < this.board.links.length; l++) {
    var lk = this.board.links[l]
    if (lk.owner === playerId) {
      cities[lk.from] = true
      cities[lk.to] = true
    }
  }
  return Object.keys(cities)
}

/**
 * 获取可建造的城市+槽位列表
 * 返回 { cityId: [slotIndex, ...], ... }
 */
BrassEngine.prototype.getValidBuilds = function (playerId) {
  var player = this._getPlayerById(playerId)
  if (!player) return {}

  var result = {}
  var cityIds = Object.keys(this.board.cities)
  var presence = this.getPlayerPresence(playerId)

  for (var c = 0; c < cityIds.length; c++) {
    var cid = cityIds[c]
    var city = this.board.cities[cid]

    // 连接检查：需要有到该城市的存在感或连接（首次建造除外）
    if (presence.length > 0 && presence.indexOf(cid) < 0) {
      var connected = false
      for (var pi = 0; pi < presence.length; pi++) {
        if (this.isConnected(presence[pi], cid)) { connected = true; break }
      }
      if (!connected) continue
    }

    var validSlots = []
    for (var s = 0; s < city.slots.length; s++) {
      var slot = city.slots[s]
      if (slot.owner) continue

      var industry = slot.allowedType
      var lvl = this._getLowestAvailableLevel(player, industry)
      if (lvl < 0) continue

      var tileInfo = tilesData.TILES[industry][lvl - 1]
      if (!tileInfo) continue
      if (player.money < tileInfo.cost) continue

      validSlots.push(s)
    }

    if (validSlots.length > 0) result[cid] = validSlots
  }
  return result
}

/**
 * 获取可建连接的列表
 * 返回 [connectionIndex, ...]
 */
BrassEngine.prototype.getValidNetworks = function (playerId) {
  var player = this._getPlayerById(playerId)
  if (!player) return []

  var cost = this.era === 'canal' ? 3 : 5
  if (player.money < cost) return []

  var presence = this.getPlayerPresence(playerId)
  var result = []

  for (var i = 0; i < mapData.CONNECTIONS.length; i++) {
    var conn = mapData.CONNECTIONS[i]
    // 检查是否已建
    var exists = false
    for (var l = 0; l < this.board.links.length; l++) {
      var lk = this.board.links[l]
      if ((lk.from === conn.from && lk.to === conn.to) ||
          (lk.from === conn.to && lk.to === conn.from)) {
        exists = true; break
      }
    }
    if (exists) continue

    // 连接检查：必须从已有存在感延伸（首次可任意）
    if (presence.length > 0) {
      var reachable = (presence.indexOf(conn.from) >= 0 || presence.indexOf(conn.to) >= 0)
      if (!reachable) {
        for (var pi = 0; pi < presence.length; pi++) {
          if (this.isConnected(presence[pi], conn.from) || this.isConnected(presence[pi], conn.to)) {
            reachable = true; break
          }
        }
      }
      if (!reachable) continue
    }

    // 铁路期需要煤
    if (this.era === 'rail') {
      if (!this._canAffordResources(player, conn.from, 1, 0)) continue
    }

    result.push(i)
  }
  return result
}

/**
 * 获取可售出的城市+槽位
 * 返回 { cityId: [slotIndex, ...], ... }
 */
BrassEngine.prototype.getValidSells = function (playerId) {
  var player = this._getPlayerById(playerId)
  if (!player) return {}

  var result = {}
  var cityIds = Object.keys(this.board.cities)

  for (var c = 0; c < cityIds.length; c++) {
    var cid = cityIds[c]
    var city = this.board.cities[cid]
    var validSlots = []

    for (var s = 0; s < city.slots.length; s++) {
      var slot = city.slots[s]
      if (slot.owner !== playerId || slot.flipped) continue
      if (['cottonMill', 'manufacturer', 'pottery'].indexOf(slot.industry) < 0) continue

      var tileInfo = this._getTileData(slot.industry, slot.level)
      if (!tileInfo) continue
      var beerNeeded = tileInfo.beer || 0
      if (beerNeeded > 0 && !this._canAffordBeer(player, cid, beerNeeded)) continue

      validSlots.push(s)
    }
    if (validSlots.length > 0) result[cid] = validSlots
  }
  return result
}

// ========== AI ==========

BrassEngine.prototype._aiTurn = function (playerIndex) {
  var player = this.players[playerIndex]
  if (!player || !player.isAI) return
  if (this.phase !== PHASE.PLAYER_TURN) return

  // 简单AI：优先建造，其次贷款
  var built = false

  // 尝试建造
  if (player.hand.length > 0) {
    var cityIds = Object.keys(this.board.cities)
    for (var h = 0; h < player.hand.length && !built; h++) {
      var card = player.hand[h]
      for (var c = 0; c < cityIds.length && !built; c++) {
        var city = this.board.cities[cityIds[c]]
        for (var s = 0; s < city.slots.length && !built; s++) {
          var slot = city.slots[s]
          if (slot.owner) continue
          var industry = slot.allowedType
          var lowestLvl = this._getLowestAvailableLevel(player, industry)
          if (lowestLvl < 0) continue
          var tileInfo = tilesData.TILES[industry][lowestLvl - 1]
          if (!tileInfo || player.money < tileInfo.cost) continue

          // 检查卡牌是否匹配
          var cardMatch = false
          if (card.type === 'city' && card.cityId === cityIds[c]) cardMatch = true
          if (card.type === 'industry' && card.industry === industry) cardMatch = true
          if (card.type === 'wildCity' || card.type === 'wildIndustry') cardMatch = true
          if (!cardMatch) continue

          var ok = this.doAction({
            type: 'build',
            cardIndex: h,
            cityId: cityIds[c],
            slotIndex: s,
            industry: industry
          })
          if (ok) built = true
        }
      }
    }
  }

  if (!built) {
    // 贷款或跳过
    if (player.money < 15) {
      this.doAction({ type: 'loan' })
    } else if (player.hand.length > 0) {
      this.doAction({ type: 'pass', cardIndex: 0 })
    } else {
      this.doAction({ type: 'pass', cardIndex: -1 })
    }
  }
}

// ========== 事件系统 ==========

BrassEngine.prototype.on = function (event, callback) {
  if (!this._listeners[event]) this._listeners[event] = []
  this._listeners[event].push(callback)
}

BrassEngine.prototype.off = function (event, callback) {
  if (!this._listeners[event]) return
  this._listeners[event] = this._listeners[event].filter(function (cb) { return cb !== callback })
}

BrassEngine.prototype._emit = function (event, data) {
  var cbs = this._listeners[event]
  if (!cbs) return
  for (var i = 0; i < cbs.length; i++) {
    try { cbs[i](data) } catch (e) { console.error('[BrassEngine]', event, e) }
  }
}

BrassEngine.prototype.destroy = function () {
  this._listeners = {}
}

// ========== 状态导出/导入 ==========

BrassEngine.prototype.exportState = function () {
  return {
    era: this.era,
    round: this.round,
    phase: this.phase,
    turnOrder: this.turnOrder,
    currentPlayerIdx: this.currentPlayerIdx,
    actionsRemaining: this.actionsRemaining,
    firstRound: this.firstRound,
    winner: this.winner,
    coalMarket: this.coalMarket,
    ironMarket: this.ironMarket,
    players: this.players.map(function (p) {
      return {
        id: p.id, name: p.name, isAI: p.isAI, isHost: p.isHost, color: p.color,
        money: p.money, income: p.income, vp: p.vp, totalVp: p.totalVp,
        hand: p.hand, spentThisTurn: p.spentThisTurn, tiles: p.tiles
      }
    }),
    board: this.board,
    merchants: this.merchants,
    deck: this.deck.length,
    ts: Date.now()
  }
}

BrassEngine.prototype.importState = function (state) {
  if (!state) return
  this.era = state.era
  this.round = state.round
  this.phase = state.phase
  this.turnOrder = state.turnOrder
  this.currentPlayerIdx = state.currentPlayerIdx
  this.actionsRemaining = state.actionsRemaining
  this.firstRound = state.firstRound
  this.winner = state.winner
  this.coalMarket = state.coalMarket
  this.ironMarket = state.ironMarket
  if (state.players) {
    for (var i = 0; i < state.players.length && i < this.players.length; i++) {
      var sp = state.players[i]
      var p = this.players[i]
      p.money = sp.money; p.income = sp.income; p.vp = sp.vp; p.totalVp = sp.totalVp
      p.hand = sp.hand; p.spentThisTurn = sp.spentThisTurn; p.tiles = sp.tiles
    }
  }
  if (state.board) this.board = state.board
  if (state.merchants) this.merchants = state.merchants
}

module.exports = {
  BrassEngine: BrassEngine,
  PHASE: PHASE
}
