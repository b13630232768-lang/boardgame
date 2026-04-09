/**
 * 工业革命：伯明翰 - 游戏场景
 * 参考PC端界面：地图占主体，左侧玩家面板，底部手牌+行动
 */
var layout = require('../common/layout')
var ui = require('../common/ui')
var brassModule = require('../game/brass/brass-engine')
var BrassEngine = brassModule.BrassEngine
var PHASE = brassModule.PHASE
var mapData = require('../game/brass/brass-map')
var tilesData = require('../game/brass/brass-tiles')

var rpx = layout.rpx
var screenWidth = layout.screenWidth
var screenHeight = layout.screenHeight
var safeTop = layout.safeTop
var T = safeTop + 5

var drawRoundRect = ui.drawRoundRect
var drawButton = ui.drawButton
var drawText = ui.drawText
var drawCircle = ui.drawCircle
var hitTest = ui.hitTest

var COLORS = {
  bg: '#1c1810',
  topBar: '#2a2218',
  topBarBorder: '#4a3a28',
  mapBg: '#3a3428',
  cityBg: '#d8c8a0',
  citySelected: '#fff8d0',
  cityBorder: '#6a5a3a',
  slotEmpty: '#b8a878',
  canal: '#5aaae0',
  rail: '#888888',
  gold: '#d4a840',
  white: '#f0e8d0',
  darkText: '#2a2010',
  lightText: '#8a7a5a',
  accent: '#c0392b',
  greenOk: '#5a9a3a',
  panelBg: '#2a2218',
  panelBorder: '#4a3a28',
  handBg: '#1a1608',
  actionBg: '#3a3020'
}

var ERA_NAMES = { canal: '运河时代', rail: '铁路时代' }

var IND_SHORT = {
  coalMine:     { s: '煤', c: '#444444', bg: '#2a2a2a' },
  ironWorks:    { s: '铁', c: '#c87030', bg: '#5a3010' },
  cottonMill:   { s: '棉', c: '#e0c040', bg: '#6a5a10' },
  manufacturer: { s: '造', c: '#c060c0', bg: '#5a2060' },
  pottery:      { s: '瓷', c: '#d0a060', bg: '#6a4a20' },
  brewery:      { s: '酒', c: '#d04040', bg: '#6a1818' }
}

function BrassGameScene(ctx, canvas, sceneManager, params) {
  params = params || {}
  this.ctx = ctx
  this.canvas = canvas
  this.sceneManager = sceneManager
  this.sceneParams = params
  this._SceneClass = BrassGameScene

  this.touchAreas = []
  this.toastMsg = ''
  this.toastTimer = null
  this.myClientId = params.myClientId || (params.players && params.players[0] ? params.players[0].clientId : 'p0')
  this.isHost = params.isHost !== false

  // 地图拖拽与缩放
  this.mapVW = rpx(650)
  this.mapVH = rpx(580)
  this.mapOX = -rpx(80)
  this.mapOY = -rpx(20)
  this.mapScale = 1.0
  this._dragging = false
  this._pinching = false
  this._lastTouchX = 0
  this._lastTouchY = 0
  this._lastPinchDist = 0
  this._dragMoved = false

  // 布局尺寸
  this._topBarH = rpx(28)
  this._topBarY = T
  this._playerPanelW = rpx(100)
  this._playerPanelH = rpx(280)  // 只覆盖上半部分，不到底
  this._bottomH = rpx(90)
  this._mapClipX = 0
  this._mapClipY = T + this._topBarH + rpx(2)
  this._mapClipW = screenWidth
  this._mapClipH = screenHeight - this._mapClipY - this._bottomH - rpx(2)

  // 交互状态
  this.selectedCard = -1
  this.selectedAction = null
  this.selectedCity = null
  this.focusCity = null  // 城市卡聚焦的城市

  // 引擎
  this.engine = new BrassEngine({ players: params.players || [] })
  this._bindEngineEvents()
  this.engine.start()

  this.render()
  this.bindEvents()
}

// ========== 引擎事件 ==========

BrassGameScene.prototype._bindEngineEvents = function () {
  var self = this
  this.engine.on('turnStart', function () {
    self.selectedCard = -1; self.selectedAction = null; self.selectedCity = null; self.render()
  })
  this.engine.on('actionDone', function () { self.render() })
  this.engine.on('build', function (d) { self.showToast(tilesData.INDUSTRY_TYPES[d.industry] + ' 已建造') })
  this.engine.on('network', function () { self.render() })
  this.engine.on('sell', function () { self.render() })
  this.engine.on('loan', function () { self.showToast('贷款 +£30') })
  this.engine.on('eraChange', function (d) { self.showToast('进入' + ERA_NAMES[d.era], 3000); self.render() })
  this.engine.on('scoring', function (d) { self.showToast(ERA_NAMES[d.era] + '计分完成', 3000); self.render() })
  this.engine.on('gameOver', function () { self.render() })
}

// ========== 高亮计算 ==========

BrassGameScene.prototype._computeHighlights = function () {
  this._highlightCities = {}
  this._highlightSlots = {}
  this._highlightConns = {}
  this._dimMap = false

  var curPlayer = this.engine.getCurrentPlayer()
  if (!curPlayer || curPlayer.id !== this.myClientId || curPlayer.isAI) return

  var action = this.selectedAction

  // 行动模式高亮
  if (action === 'build') {
    this._dimMap = true
    var builds = this.engine.getValidBuilds(curPlayer.id)
    var bCities = Object.keys(builds)
    for (var i = 0; i < bCities.length; i++) {
      this._highlightCities[bCities[i]] = true
      this._highlightSlots[bCities[i]] = builds[bCities[i]]
    }
    return
  }
  if (action === 'network') {
    this._dimMap = true
    var nets = this.engine.getValidNetworks(curPlayer.id)
    for (var j = 0; j < nets.length; j++) {
      this._highlightConns[nets[j]] = true
      var conn = mapData.CONNECTIONS[nets[j]]
      if (conn) {
        this._highlightCities[conn.from] = true
        this._highlightCities[conn.to] = true
      }
    }
    return
  }
  if (action === 'sell') {
    this._dimMap = true
    var sells = this.engine.getValidSells(curPlayer.id)
    var sCities = Object.keys(sells)
    for (var k = 0; k < sCities.length; k++) {
      this._highlightCities[sCities[k]] = true
      this._highlightSlots[sCities[k]] = sells[sCities[k]]
    }
    return
  }

  // 选牌模式高亮：选了一张卡后，高亮该卡可用的城市
  if (this.selectedCard >= 0 && !action) {
    var card = curPlayer.hand[this.selectedCard]
    if (!card) return

    this._dimMap = true
    var validBuilds = this.engine.getValidBuilds(curPlayer.id)
    var vCities = Object.keys(validBuilds)

    if (card.type === 'city') {
      // 城市卡：只高亮对应城市
      if (validBuilds[card.cityId]) {
        this._highlightCities[card.cityId] = true
        this._highlightSlots[card.cityId] = validBuilds[card.cityId]
      }
    } else if (card.type === 'industry') {
      // 工业卡：高亮所有可建该工业的城市
      for (var ci = 0; ci < vCities.length; ci++) {
        var cid = vCities[ci]
        var cityBoard = this.engine.board.cities[cid]
        if (!cityBoard) continue
        var matchSlots = []
        var slotsArr = validBuilds[cid]
        for (var si = 0; si < slotsArr.length; si++) {
          if (cityBoard.slots[slotsArr[si]].allowedType === card.industry) {
            matchSlots.push(slotsArr[si])
          }
        }
        if (matchSlots.length > 0) {
          this._highlightCities[cid] = true
          this._highlightSlots[cid] = matchSlots
        }
      }
    } else {
      // 万能卡：高亮所有可建城市
      for (var wi = 0; wi < vCities.length; wi++) {
        this._highlightCities[vCities[wi]] = true
        this._highlightSlots[vCities[wi]] = validBuilds[vCities[wi]]
      }
    }
  }
}

// ========== 主渲染 ==========

BrassGameScene.prototype.render = function () {
  var ctx = this.ctx
  var W = screenWidth
  var H = screenHeight
  ctx.clearRect(0, 0, W, H)
  this.touchAreas = []

  this._computeHighlights()

  ctx.fillStyle = COLORS.bg
  ctx.fillRect(0, 0, W, H)

  this._renderTopBar(ctx, W)
  this._renderMap(ctx)
  this._renderPlayerPanel(ctx)
  this._renderIndustryPanel(ctx, W)
  this._renderMarket(ctx)
  this._renderBottom(ctx, W, H)

  if (this.focusCity) this._renderFocusCityOverlay(ctx, W, H)
  if (this.selectedCity && !this.focusCity) this._renderCityDetail(ctx, W)
  if (this.engine.phase === PHASE.GAME_OVER) this._renderGameOver(ctx, W, H)
  if (this.toastMsg) this._drawToast(ctx, W, H)
}

// ========== 顶部状态栏 ==========

BrassGameScene.prototype._renderTopBar = function (ctx, W) {
  var bY = this._topBarY
  var bH = this._topBarH

  ctx.fillStyle = COLORS.topBar
  ctx.fillRect(0, bY, W, bH)
  ctx.save()
  ctx.strokeStyle = COLORS.topBarBorder
  ctx.lineWidth = rpx(1)
  ctx.beginPath(); ctx.moveTo(0, bY + bH); ctx.lineTo(W, bY + bH); ctx.stroke()
  ctx.restore()

  var eraStr = ERA_NAMES[this.engine.era] || ''
  var roundStr = '回合 ' + this.engine.round
  var curPlayer = this.engine.getCurrentPlayer()
  var deckStr = '牌堆' + this.engine.deck.length
  var handStr = curPlayer ? ('手牌' + curPlayer.hand.length) : ''
  var playerStr = curPlayer ? curPlayer.name : ''

  drawText(ctx, eraStr, rpx(8), bY + bH / 2, {
    fontSize: rpx(11), color: COLORS.gold, fontWeight: 'bold', textBaseline: 'middle'
  })
  drawText(ctx, roundStr, rpx(68), bY + bH / 2, {
    fontSize: rpx(9), color: COLORS.lightText, textBaseline: 'middle'
  })

  // 中间：当前玩家
  drawText(ctx, playerStr, W / 2, bY + bH / 2, {
    fontSize: rpx(10), color: curPlayer ? curPlayer.color : COLORS.white,
    fontWeight: 'bold', textAlign: 'center', textBaseline: 'middle', maxWidth: rpx(60)
  })

  // 右侧：牌堆+手牌
  drawText(ctx, handStr + '  ' + deckStr, W - rpx(36), bY + bH / 2, {
    fontSize: rpx(8), color: COLORS.lightText, textAlign: 'right', textBaseline: 'middle'
  })

  // 返回
  this.touchAreas.push({ x: W - rpx(30), y: bY, width: rpx(24), height: bH, action: 'back' })
  drawText(ctx, '←', W - rpx(18), bY + bH / 2, {
    fontSize: rpx(11), color: '#888', textAlign: 'center', textBaseline: 'middle'
  })
}

// ========== 左侧玩家面板（覆盖在地图上方）==========

BrassGameScene.prototype._renderPlayerPanel = function (ctx) {
  var pw = this._playerPanelW
  var py = this._mapClipY + rpx(2)
  var ph = this._playerPanelH

  drawRoundRect(ctx, rpx(2), py, pw, ph, rpx(6), {
    fill: 'rgba(20,16,8,0.88)', stroke: COLORS.panelBorder, lineWidth: rpx(1)
  })

  var nextOrder = this.engine.getNextTurnOrder()
  var count = this.engine.players.length
  var gap = rpx(3)
  var cardH = Math.min(rpx(66), (ph - rpx(6) - gap * (count - 1)) / count)
  var startY = py + rpx(3)
  var curPIdx = this.engine.getCurrentPlayerIndex()

  for (var ni = 0; ni < nextOrder.length; ni++) {
    var i = nextOrder[ni]
    var p = this.engine.players[i]
    var cy = startY + ni * (cardH + gap)
    var isCurrent = (i === curPIdx)

    drawRoundRect(ctx, rpx(4), cy, pw - rpx(4), cardH, rpx(4), {
      fill: isCurrent ? '#3a3020' : '#1a1608',
      stroke: isCurrent ? p.color : '#3a3020',
      lineWidth: rpx(isCurrent ? 1.5 : 0.5)
    })

    ctx.save()
    ctx.fillStyle = p.color
    ctx.fillRect(rpx(4), cy, rpx(4), cardH)
    ctx.restore()

    var lx = rpx(12)
    var rowH = rpx(14)
    var ty = cy + rpx(2)

    // 行1: 排位 + 名字
    drawText(ctx, (ni + 1) + '.', lx, ty + rowH / 2, {
      fontSize: rpx(13), color: COLORS.gold, fontWeight: 'bold', textBaseline: 'middle'
    })
    drawText(ctx, p.name, lx + rpx(16), ty + rowH / 2, {
      fontSize: rpx(13), color: COLORS.white, fontWeight: 'bold',
      textBaseline: 'middle', maxWidth: pw - rpx(38)
    })
    if (isCurrent) {
      drawText(ctx, '◀', pw - rpx(8), ty + rowH / 2, {
        fontSize: rpx(10), color: COLORS.gold, textAlign: 'right', textBaseline: 'middle'
      })
    }
    ty += rowH

    // 行2: VP + 收入
    drawText(ctx, 'VP', lx, ty + rowH / 2, {
      fontSize: rpx(11), color: '#888', textBaseline: 'middle'
    })
    drawText(ctx, '' + p.totalVp, lx + rpx(18), ty + rowH / 2, {
      fontSize: rpx(14), color: COLORS.greenOk, fontWeight: 'bold', textBaseline: 'middle'
    })
    drawText(ctx, '收入', lx + rpx(42), ty + rowH / 2, {
      fontSize: rpx(11), color: '#888', textBaseline: 'middle'
    })
    drawText(ctx, '' + p.income, lx + rpx(62), ty + rowH / 2, {
      fontSize: rpx(14), color: '#8aba5a', fontWeight: 'bold', textBaseline: 'middle'
    })
    ty += rowH

    // 行3: 金钱 + 消耗
    drawText(ctx, '£' + p.money, lx, ty + rowH / 2, {
      fontSize: rpx(14), color: COLORS.gold, fontWeight: 'bold', textBaseline: 'middle'
    })
    var spentColor = p.spentThisTurn > 0 ? COLORS.accent : '#555'
    drawText(ctx, '消耗£' + p.spentThisTurn, lx + rpx(40), ty + rowH / 2, {
      fontSize: rpx(11), color: spentColor, fontWeight: 'bold', textBaseline: 'middle'
    })
    ty += rowH

    // 行4: 手牌
    if (cardH >= rpx(58)) {
      drawText(ctx, '手牌 ' + p.hand.length, lx, ty + rowH / 2, {
        fontSize: rpx(11), color: COLORS.lightText, textBaseline: 'middle'
      })
    }
  }
}

// ========== 左下角煤铁市场 ==========

BrassGameScene.prototype._renderMarket = function (ctx) {
  var mw = this._playerPanelW
  var bottomY = screenHeight - this._bottomH
  var mh = rpx(62)
  var mx = rpx(2)
  var my = bottomY - mh - rpx(4)

  drawRoundRect(ctx, mx, my, mw, mh, rpx(6), {
    fill: 'rgba(20,16,8,0.88)', stroke: COLORS.panelBorder, lineWidth: rpx(1)
  })

  var coalPrice = tilesData.getMarketPrice(this.engine.coalMarket)
  var ironPrice = tilesData.getMarketPrice(this.engine.ironMarket)

  // 煤
  var cy1 = my + rpx(5)
  drawRoundRect(ctx, mx + rpx(5), cy1, rpx(18), rpx(18), rpx(3), {
    fill: '#333', stroke: '#555', lineWidth: rpx(1)
  })
  drawText(ctx, '煤', mx + rpx(14), cy1 + rpx(9), {
    fontSize: rpx(11), color: '#ccc', textAlign: 'center', textBaseline: 'middle'
  })
  drawText(ctx, this.engine.coalMarket + '/13', mx + rpx(28), cy1 + rpx(4), {
    fontSize: rpx(13), color: COLORS.white, fontWeight: 'bold'
  })
  drawText(ctx, '£' + coalPrice + '/个', mx + rpx(28), cy1 + rpx(16), {
    fontSize: rpx(11), color: COLORS.gold, fontWeight: 'bold'
  })

  // 铁
  var cy2 = my + rpx(30)
  drawRoundRect(ctx, mx + rpx(5), cy2, rpx(18), rpx(18), rpx(3), {
    fill: '#5a3010', stroke: '#8a5020', lineWidth: rpx(1)
  })
  drawText(ctx, '铁', mx + rpx(14), cy2 + rpx(9), {
    fontSize: rpx(11), color: '#dca', textAlign: 'center', textBaseline: 'middle'
  })
  drawText(ctx, this.engine.ironMarket + '/13', mx + rpx(28), cy2 + rpx(4), {
    fontSize: rpx(13), color: COLORS.white, fontWeight: 'bold'
  })
  drawText(ctx, '£' + ironPrice + '/个', mx + rpx(28), cy2 + rpx(16), {
    fontSize: rpx(11), color: COLORS.gold, fontWeight: 'bold'
  })
}

// ========== 右上角工业板块面板 ==========

BrassGameScene.prototype._renderIndustryPanel = function (ctx, W) {
  var curPlayer = this.engine.getCurrentPlayer()
  if (!curPlayer) return

  var pw = rpx(120)
  var py = this._mapClipY + rpx(2)
  var px = W - pw - rpx(2)
  var types = ['coalMine', 'ironWorks', 'cottonMill', 'manufacturer', 'pottery', 'brewery']
  var rowH = rpx(34)
  var gap = rpx(2)
  var ph = types.length * (rowH + gap) + rpx(6)

  drawRoundRect(ctx, px, py, pw, ph, rpx(6), {
    fill: 'rgba(20,16,8,0.90)', stroke: COLORS.panelBorder, lineWidth: rpx(1)
  })

  for (var i = 0; i < types.length; i++) {
    var type = types[i]
    var ind = IND_SHORT[type]
    var ry = py + rpx(3) + i * (rowH + gap)
    var lvl = this.engine._getLowestAvailableLevel(curPlayer, type)

    // 行背景
    drawRoundRect(ctx, px + rpx(3), ry, pw - rpx(6), rowH, rpx(4), {
      fill: '#1a1608', stroke: ind.c + '55', lineWidth: rpx(0.5)
    })

    if (lvl <= 0) {
      // 无可用板块
      drawText(ctx, tilesData.INDUSTRY_TYPES[type], px + pw / 2, ry + rowH / 2, {
        fontSize: rpx(10), color: '#444', textAlign: 'center', textBaseline: 'middle'
      })
      drawText(ctx, '已用完', px + pw - rpx(10), ry + rowH / 2, {
        fontSize: rpx(8), color: '#555', textAlign: 'right', textBaseline: 'middle'
      })
      continue
    }

    var t = tilesData.TILES[type][lvl - 1]
    var tagX = px + rpx(3)

    // ==== 左侧标签 ====
    // 标签1：Level 1 在运河期结束后移除
    if (lvl === 1) {
      drawRoundRect(ctx, tagX, ry, rpx(3), rowH, rpx(1), { fill: '#c04040' })
    }

    // ==== 左区：费用 + 资源 ====
    var leftX = px + rpx(8)

    // 费用
    drawText(ctx, '£' + t.cost, leftX, ry + rpx(8), {
      fontSize: rpx(11), color: COLORS.gold, fontWeight: 'bold'
    })

    // 资源需求
    var resY = ry + rpx(20)
    var resX = leftX
    if (t.coal > 0) {
      drawRoundRect(ctx, resX, resY, rpx(12), rpx(10), rpx(2), { fill: '#333' })
      drawText(ctx, '' + t.coal, resX + rpx(6), resY + rpx(5), {
        fontSize: rpx(7), color: '#ccc', textAlign: 'center', textBaseline: 'middle'
      })
      resX += rpx(14)
    }
    if (t.iron > 0) {
      drawRoundRect(ctx, resX, resY, rpx(12), rpx(10), rpx(2), { fill: '#5a3010' })
      drawText(ctx, '' + t.iron, resX + rpx(6), resY + rpx(5), {
        fontSize: rpx(7), color: '#dca', textAlign: 'center', textBaseline: 'middle'
      })
      resX += rpx(14)
    }
    if (t.beer > 0) {
      drawRoundRect(ctx, resX, resY, rpx(12), rpx(10), rpx(2), { fill: '#6a1818' })
      drawText(ctx, '' + t.beer, resX + rpx(6), resY + rpx(5), {
        fontSize: rpx(7), color: '#faa', textAlign: 'center', textBaseline: 'middle'
      })
    }

    // ==== 中区：名称 + 等级 + 翻转/售出信息 ====
    var centerX = px + rpx(46)
    drawText(ctx, ind.s, centerX, ry + rpx(9), {
      fontSize: rpx(12), color: ind.c, fontWeight: 'bold'
    })
    drawText(ctx, 'Lv' + lvl, centerX + rpx(14), ry + rpx(9), {
      fontSize: rpx(10), color: COLORS.white, fontWeight: 'bold'
    })

    // 翻转方式图标行：售出需要酒 / 自动翻转 / 资源耗尽翻转
    var flipY = ry + rpx(20)
    var flipX = centerX
    var isResource = (type === 'coalMine' || type === 'ironWorks' || type === 'brewery')
    var needsSell = (type === 'cottonMill' || type === 'pottery' || (type === 'manufacturer' && !t.autoFlip))

    if (t.autoFlip) {
      drawText(ctx, '自翻', flipX, flipY, { fontSize: rpx(7), color: '#6aba4a' })
    } else if (isResource) {
      drawText(ctx, '耗尽翻', flipX, flipY, { fontSize: rpx(7), color: '#aaa' })
    } else if (needsSell) {
      // 需要售出（需要酒）
      drawText(ctx, '售出', flipX, flipY, { fontSize: rpx(7), color: '#ca8' })
      if (t.beer > 0) {
        drawRoundRect(ctx, flipX + rpx(18), flipY - rpx(2), rpx(14), rpx(10), rpx(2), { fill: '#6a1818' })
        drawText(ctx, '酒' + t.beer, flipX + rpx(25), flipY + rpx(3), {
          fontSize: rpx(6), color: '#faa', textAlign: 'center', textBaseline: 'middle'
        })
      }
    }

    // 剩余数量
    var remaining = curPlayer.tiles[type][lvl - 1]
    drawText(ctx, 'x' + remaining, centerX + rpx(14), ry + rpx(22), {
      fontSize: rpx(8), color: '#888'
    })

    // ==== 右区：linkVP + 收入 + VP ====
    var rightX = px + pw - rpx(6)

    // VP（大字）
    drawText(ctx, t.vp + 'VP', rightX, ry + rpx(8), {
      fontSize: rpx(10), color: COLORS.greenOk, fontWeight: 'bold',
      textAlign: 'right'
    })

    // 收入 + linkVP
    drawText(ctx, '+' + t.income + '收入', rightX, ry + rpx(19), {
      fontSize: rpx(7), color: '#8aba5a', textAlign: 'right'
    })
    drawText(ctx, t.linkVP + '连接', rightX, ry + rpx(28), {
      fontSize: rpx(7), color: '#aaa', textAlign: 'right'
    })

    // ==== 左侧边缘标签 ====
    if (lvl === 1 && this.engine.era === 'canal') {
      // 运河期结束后移除标签
      ctx.save()
      ctx.fillStyle = '#c04040'
      ctx.fillRect(px + rpx(3), ry + rpx(1), rpx(3), rowH - rpx(2))
      ctx.restore()
    }
    // 自动翻转标记
    if (t.autoFlip) {
      drawCircle(ctx, px + rpx(7), ry + rowH - rpx(5), rpx(3), { fill: '#4a8a4a' })
    }
  }

  // 图例
  var legendY = py + ph + rpx(2)
  drawRoundRect(ctx, px, legendY, pw, rpx(30), rpx(4), {
    fill: 'rgba(20,16,8,0.88)', stroke: COLORS.panelBorder, lineWidth: rpx(0.5)
  })
  // 红条 = 运河后移除
  ctx.save()
  ctx.fillStyle = '#c04040'
  ctx.fillRect(px + rpx(6), legendY + rpx(4), rpx(3), rpx(6))
  ctx.restore()
  drawText(ctx, '运河移除', px + rpx(12), legendY + rpx(7), {
    fontSize: rpx(7), color: '#c08080'
  })
  drawText(ctx, '自翻=自动翻转', px + rpx(6), legendY + rpx(18), {
    fontSize: rpx(7), color: '#6aba4a'
  })
  drawText(ctx, '售出=需卖(酒)', px + rpx(64), legendY + rpx(7), {
    fontSize: rpx(7), color: '#ca8'
  })
  drawText(ctx, '耗尽翻=资源用完翻', px + rpx(64), legendY + rpx(18), {
    fontSize: rpx(7), color: '#aaa'
  })
}

// ========== 地图（可拖拽）==========

BrassGameScene.prototype._renderMap = function (ctx) {
  var clipX = this._mapClipX
  var clipY = this._mapClipY
  var clipW = this._mapClipW
  var clipH = this._mapClipH
  var dimMap = this._dimMap

  ctx.fillStyle = COLORS.mapBg
  ctx.fillRect(clipX, clipY, clipW, clipH)

  // 灰掉遮罩（轻微暗化）
  if (dimMap) {
    ctx.save()
    ctx.fillStyle = 'rgba(0,0,0,0.2)'
    ctx.fillRect(clipX, clipY, clipW, clipH)
    ctx.restore()
  }

  ctx.save()
  ctx.beginPath()
  ctx.rect(clipX, clipY, clipW, clipH)
  ctx.clip()

  var sc = this.mapScale
  var ox = this.mapOX + clipX
  var oy = this.mapOY + clipY
  var vw = this.mapVW * sc
  var vh = this.mapVH * sc

  // ---- 潜在连接 ----
  for (var ci = 0; ci < mapData.CONNECTIONS.length; ci++) {
    var conn = mapData.CONNECTIONS[ci]
    var fc = mapData.CITIES[conn.from]
    var tc = mapData.CITIES[conn.to]
    if (!fc || !tc) continue

    var fx = ox + fc.x / 100 * vw
    var fy = oy + fc.y / 100 * vh
    var tx = ox + tc.x / 100 * vw
    var ty = oy + tc.y / 100 * vh
    var isHighlightConn = this._highlightConns[ci]

    if (isHighlightConn) {
      // 高亮可建连接：画胶囊/药丸形状（参考实体桌游的路线槽）
      var midX = (fx + tx) / 2
      var midY = (fy + ty) / 2
      var dx = tx - fx
      var dy = ty - fy
      var len = Math.sqrt(dx * dx + dy * dy)
      var angle = Math.atan2(dy, dx)

      // 胶囊长度为线段的40%，宽度rpx(12)
      var capsuleLen = len * 0.35
      var capsuleW = rpx(10)

      ctx.save()
      ctx.translate(midX, midY)
      ctx.rotate(angle)

      // 胶囊背景（半透明白色，像参考图中的空白槽位）
      ctx.fillStyle = 'rgba(200,190,160,0.85)'
      ctx.strokeStyle = '#a09070'
      ctx.lineWidth = rpx(1.5)
      ctx.beginPath()
      ctx.moveTo(-capsuleLen / 2 + capsuleW / 2, -capsuleW / 2)
      ctx.lineTo(capsuleLen / 2 - capsuleW / 2, -capsuleW / 2)
      ctx.arc(capsuleLen / 2 - capsuleW / 2, 0, capsuleW / 2, -Math.PI / 2, Math.PI / 2)
      ctx.lineTo(-capsuleLen / 2 + capsuleW / 2, capsuleW / 2)
      ctx.arc(-capsuleLen / 2 + capsuleW / 2, 0, capsuleW / 2, Math.PI / 2, -Math.PI / 2)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      ctx.restore()

      // 点击热区（中心区域）
      this.touchAreas.push({
        x: midX - rpx(16), y: midY - rpx(16), width: rpx(32), height: rpx(32),
        action: 'buildConnection', connectionIndex: ci
      })
    } else {
      // 普通潜在连接：暗色细线
      ctx.save()
      ctx.strokeStyle = dimMap ? '#3a3020' : '#5a5040'
      ctx.lineWidth = rpx(1.5)
      ctx.beginPath()
      ctx.moveTo(fx, fy)
      ctx.lineTo(tx, ty)
      ctx.stroke()
      ctx.restore()
    }
  }

  // ---- 已建连接 ----
  for (var l = 0; l < this.engine.board.links.length; l++) {
    var lk = this.engine.board.links[l]
    var fromC = mapData.CITIES[lk.from]
    var toC = mapData.CITIES[lk.to]
    if (!fromC || !toC) continue
    ctx.save()
    var lc = lk.type === 'canal' ? COLORS.canal : COLORS.rail
    if (lk.owner) { var lo = this.engine._getPlayerById(lk.owner); if (lo) lc = lo.color }
    if (dimMap) lc = this._dimColor(lc)
    ctx.strokeStyle = lc
    ctx.lineWidth = rpx(4)
    ctx.beginPath()
    ctx.moveTo(ox + fromC.x / 100 * vw, oy + fromC.y / 100 * vh)
    ctx.lineTo(ox + toC.x / 100 * vw, oy + toC.y / 100 * vh)
    ctx.stroke()
    ctx.restore()
  }

  // ---- 商人 ----
  for (var mi = 0; mi < mapData.MERCHANTS.length; mi++) {
    var m = mapData.MERCHANTS[mi]
    var mmx = ox + m.x / 100 * vw
    var mmy = oy + m.y / 100 * vh
    drawRoundRect(ctx, mmx - rpx(18), mmy - rpx(10), rpx(36), rpx(20), rpx(3), {
      fill: dimMap ? '#3a2a10' : '#5a3a1a',
      stroke: dimMap ? '#4a3a20' : '#8a6a3a',
      lineWidth: rpx(1)
    })
    drawText(ctx, m.name.substring(0, 3), mmx, mmy, {
      fontSize: rpx(8), color: dimMap ? '#6a5a3a' : '#d0b870',
      textAlign: 'center', textBaseline: 'middle', maxWidth: rpx(32)
    })
  }

  // ---- 城市 ----
  var cityIds = Object.keys(mapData.CITIES)
  for (var c = 0; c < cityIds.length; c++) {
    var id = cityIds[c]
    var cd = mapData.CITIES[id]
    var bc = this.engine.board.cities[id]
    if (!bc) continue

    var isHighlightCity = this._highlightCities[id]
    var highlightSlots = this._highlightSlots[id] || []
    var isSel = this.selectedCity === id
    var isDimCity = dimMap && !isHighlightCity

    var slotCount = bc.slots.length
    var slotSize = rpx(18) * sc
    var slotGap = rpx(2) * sc
    var slotsRowW = slotCount * slotSize + (slotCount - 1) * slotGap
    var cityW = Math.max(slotsRowW + rpx(8) * sc, rpx(50) * sc)
    var cityH = rpx(42) * sc
    var cxPos = ox + cd.x / 100 * vw - cityW / 2
    var cyPos = oy + cd.y / 100 * vh - cityH / 2

    // 高亮城市：亮边框
    if (isHighlightCity && dimMap) {
      drawRoundRect(ctx, cxPos - rpx(1), cyPos - rpx(1), cityW + rpx(2), cityH + rpx(2), rpx(5), {
        fill: 'transparent', stroke: '#d0b870', lineWidth: rpx(2)
      })
    }

    // 城市背景
    var cityBgColor = isDimCity ? '#6a6050' : (isSel ? COLORS.citySelected : COLORS.cityBg)
    var cityBorderColor = isDimCity ? '#4a4030' : (isSel ? '#e0a020' : COLORS.cityBorder)

    drawRoundRect(ctx, cxPos, cyPos, cityW, cityH, rpx(4), {
      fill: cityBgColor, stroke: cityBorderColor,
      lineWidth: rpx(isSel ? 2 : 1)
    })

    // 城市名
    var nameH = rpx(14) * sc
    ctx.save()
    ctx.fillStyle = isDimCity ? '#5a4a30' : (isSel ? '#b08020' : '#8a5a3a')
    ctx.fillRect(cxPos + rpx(1), cyPos + rpx(1), cityW - rpx(2), nameH)
    ctx.restore()

    drawText(ctx, cd.name, cxPos + cityW / 2, cyPos + nameH / 2 + rpx(1), {
      fontSize: Math.max(rpx(6), rpx(8) * sc), color: isDimCity ? '#8a8070' : COLORS.white, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle', maxWidth: cityW - rpx(4)
    })

    // 槽位
    var slotStartX = cxPos + (cityW - slotsRowW) / 2
    var slotY = cyPos + nameH + rpx(3) * sc

    for (var s = 0; s < slotCount; s++) {
      var slot = bc.slots[s]
      var sx = slotStartX + s * (slotSize + slotGap)
      var ind = IND_SHORT[slot.allowedType]
      var isSlotHighlight = false
      for (var hi = 0; hi < highlightSlots.length; hi++) {
        if (highlightSlots[hi] === s) { isSlotHighlight = true; break }
      }

      if (slot.owner) {
        var so = this.engine._getPlayerById(slot.owner)
        var sBg = so ? so.color : '#666'
        if (isDimCity) sBg = this._dimColor(sBg)

        drawRoundRect(ctx, sx, slotY, slotSize, slotSize, rpx(2), {
          fill: sBg,
          stroke: slot.flipped ? (isDimCity ? '#8a7a40' : COLORS.gold) : '#00000044',
          lineWidth: rpx(slot.flipped ? 2 : 0.5)
        })
        drawText(ctx, (ind ? ind.s : '') + slot.level, sx + slotSize / 2, slotY + slotSize / 2, {
          fontSize: rpx(8), color: isDimCity ? '#999' : COLORS.white, fontWeight: 'bold',
          textAlign: 'center', textBaseline: 'middle'
        })
        if (slot.resources > 0 && !slot.flipped) {
          for (var ri = 0; ri < Math.min(slot.resources, 4); ri++) {
            drawCircle(ctx, sx + rpx(4) + ri * rpx(4), slotY + slotSize - rpx(3), rpx(1.5), {
              fill: isDimCity ? '#8a7a40' : COLORS.gold
            })
          }
        }
      } else {
        // 空位
        var slotBg = ind ? ind.bg : '#4a4030'
        var slotBorder = ind ? (ind.c + 'aa') : '#6a5a4a'
        var slotTextColor = ind ? ind.c : '#888'

        if (isSlotHighlight) {
          // 可操作槽位高亮
          slotBg = '#4a5a20'
          slotBorder = '#a0c040'
          slotTextColor = '#e0e0a0'
        } else if (isDimCity) {
          slotBg = '#3a3428'
          slotBorder = '#4a4030'
          slotTextColor = '#5a5040'
        }

        drawRoundRect(ctx, sx, slotY, slotSize, slotSize, rpx(2), {
          fill: slotBg, stroke: slotBorder, lineWidth: rpx(isSlotHighlight ? 1.5 : 1)
        })
        drawText(ctx, ind ? ind.s : '?', sx + slotSize / 2, slotY + slotSize / 2, {
          fontSize: rpx(10), color: slotTextColor,
          fontWeight: 'bold', textAlign: 'center', textBaseline: 'middle'
        })
      }
    }

    // 点击区域（高亮城市优先级更高）
    if (!dimMap || isHighlightCity) {
      this.touchAreas.push({
        x: cxPos, y: cyPos, width: cityW, height: cityH,
        action: 'selectCity', cityId: id
      })
    }
  }

  ctx.restore()

  // ---- 行动提示框（右下角，地图内）----
  if (this.selectedAction && dimMap) {
    var promptW = rpx(90)
    var promptH = rpx(44)
    var promptX = clipX + clipW - promptW - rpx(4)
    var promptY = clipY + clipH - promptH - rpx(4)

    drawRoundRect(ctx, promptX, promptY, promptW, promptH, rpx(6), {
      fill: 'rgba(20,16,8,0.92)', stroke: COLORS.gold, lineWidth: rpx(1)
    })

    var actionLabels = { build: '选择城市', network: '选择路线', sell: '选择产业' }
    var actLabel = actionLabels[this.selectedAction] || ''
    var actRemain = '行动 ' + this.engine.actionsRemaining + '/' + (this.engine.firstRound ? 1 : 2)

    drawText(ctx, actRemain, promptX + promptW / 2, promptY + rpx(12), {
      fontSize: rpx(10), color: COLORS.gold, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })
    drawText(ctx, actLabel, promptX + promptW / 2, promptY + rpx(26), {
      fontSize: rpx(9), color: COLORS.white,
      textAlign: 'center', textBaseline: 'middle'
    })

    // 取消按钮
    drawRoundRect(ctx, promptX + rpx(8), promptY + promptH - rpx(15), promptW - rpx(16), rpx(13), rpx(3), {
      fill: '#5a2020', stroke: '#8a3030', lineWidth: rpx(0.5)
    })
    drawText(ctx, 'CANCEL', promptX + promptW / 2, promptY + promptH - rpx(9), {
      fontSize: rpx(8), color: '#e08080', fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })
    this.touchAreas.push({
      x: promptX, y: promptY + promptH - rpx(16), width: promptW, height: rpx(16),
      action: 'cancelAction'
    })
  }
}
BrassGameScene.prototype._dimColor = function (hex) {
  // 简单方案：返回偏暗版本
  if (!hex || hex.length < 4) return '#444'
  // 在颜色后追加透明度或直接返回灰色近似
  return hex + '88'
}

// ========== 底部（手牌 + 行动按钮）==========

BrassGameScene.prototype._renderBottom = function (ctx, W, H) {
  var bottomY = H - this._bottomH
  var bH = this._bottomH

  // 底栏背景
  ctx.fillStyle = COLORS.handBg
  ctx.fillRect(0, bottomY, W, bH)
  ctx.save()
  ctx.strokeStyle = COLORS.topBarBorder
  ctx.lineWidth = rpx(1)
  ctx.beginPath(); ctx.moveTo(0, bottomY); ctx.lineTo(W, bottomY); ctx.stroke()
  ctx.restore()

  // ---- 手牌 ----
  var curPlayer = this.engine.getCurrentPlayer()
  if (!curPlayer) return

  var hand = curPlayer.hand
  var cardH = rpx(42)
  var cardY = bottomY + rpx(4)
  var gap = rpx(3)
  var totalW = W - rpx(12)
  var maxCardW = rpx(52)
  var cardW = Math.min(maxCardW, (totalW - gap * Math.max(hand.length - 1, 0)) / Math.max(hand.length, 1))

  for (var i = 0; i < hand.length; i++) {
    var card = hand[i]
    var cx = rpx(6) + i * (cardW + gap)
    var isSelected = this.selectedCard === i

    var cardColor = '#c8b888'
    if (card.type === 'industry') {
      var indInfo = IND_SHORT[card.industry]
      cardColor = indInfo ? indInfo.bg : '#444'
    }
    if (card.type === 'wildCity' || card.type === 'wildIndustry') cardColor = '#8a6a20'

    drawRoundRect(ctx, cx, cardY, cardW, cardH, rpx(3), {
      fill: isSelected ? '#d0c060' : cardColor,
      stroke: isSelected ? '#e0a020' : '#5a5040',
      lineWidth: rpx(isSelected ? 2 : 1)
    })

    var label = card.name || ''
    if (label.length > 3) label = label.substring(0, 3)
    drawText(ctx, label, cx + cardW / 2, cardY + rpx(14), {
      fontSize: rpx(9), color: card.type === 'city' ? COLORS.darkText : COLORS.white,
      fontWeight: 'bold', textAlign: 'center', textBaseline: 'middle',
      maxWidth: cardW - rpx(4)
    })

    var typeLabel = card.type === 'city' ? '城市' : (card.type === 'industry' ? '工业' : '万能')
    drawText(ctx, typeLabel, cx + cardW / 2, cardY + rpx(30), {
      fontSize: rpx(7), color: card.type === 'city' ? '#888' : '#aaa',
      textAlign: 'center', textBaseline: 'middle'
    })

    this.touchAreas.push({
      x: cx, y: cardY, width: cardW, height: cardH,
      action: 'selectCard', cardIndex: i
    })
  }

  // ---- 行动按钮 ----
  var actY = cardY + cardH + rpx(4)
  var actions = [
    { id: 'build', label: '建造' },
    { id: 'network', label: '连接' },
    { id: 'develop', label: '发展' },
    { id: 'sell', label: '售出' },
    { id: 'loan', label: '贷款' },
    { id: 'scout', label: '侦查' }
  ]

  var actGap = rpx(3)
  var actW = (W - rpx(12) - actGap * (actions.length - 1)) / actions.length
  var actH = rpx(26)

  var isMyTurn = curPlayer && curPlayer.id === this.myClientId && !curPlayer.isAI

  for (var j = 0; j < actions.length; j++) {
    var a = actions[j]
    var bx = rpx(6) + j * (actW + actGap)
    var isActive = isMyTurn && this.engine.actionsRemaining > 0
    var isSel = this.selectedAction === a.id

    drawRoundRect(ctx, bx, actY, actW, actH, rpx(4), {
      fill: isSel ? '#5a6a3a' : (isActive ? COLORS.actionBg : '#1a1608'),
      stroke: isSel ? COLORS.greenOk : (isActive ? '#5a4a30' : '#2a2018'),
      lineWidth: rpx(1)
    })
    drawText(ctx, a.label, bx + actW / 2, actY + actH / 2, {
      fontSize: rpx(9), color: isActive ? COLORS.white : '#4a4030',
      fontWeight: 'bold', textAlign: 'center', textBaseline: 'middle'
    })

    if (isActive) {
      this.touchAreas.push({
        x: bx, y: actY, width: actW, height: actH,
        action: 'doAction', actionType: a.id
      })
    }
  }

  // 右下角返回按钮
  drawText(ctx, '←退出', W - rpx(36), actY + actH / 2, {
    fontSize: rpx(8), color: '#6a5a4a', textAlign: 'center', textBaseline: 'middle'
  })
  this.touchAreas.push({ x: W - rpx(52), y: actY, width: rpx(36), height: actH, action: 'back' })
}

// ========== 城市详情浮层 ==========

BrassGameScene.prototype._renderCityDetail = function (ctx, W) {
  var cityId = this.selectedCity
  var bc = this.engine.board.cities[cityId]
  var cd = mapData.CITIES[cityId]
  if (!bc || !cd) return

  var panelW = W - rpx(16)
  var panelH = rpx(100)
  var panelX = rpx(8)
  var panelY = this._mapClipY + this._mapClipH - panelH - rpx(4)

  drawRoundRect(ctx, panelX, panelY, panelW, panelH, rpx(8), {
    fill: '#1c1810ee', stroke: COLORS.gold, lineWidth: rpx(1)
  })

  // 城市名
  drawText(ctx, cd.name, panelX + rpx(10), panelY + rpx(14), {
    fontSize: rpx(14), color: COLORS.gold, fontWeight: 'bold'
  })

  // 关闭
  drawText(ctx, '✕', panelX + panelW - rpx(14), panelY + rpx(14), {
    fontSize: rpx(12), color: '#8a7a5a', textAlign: 'center', textBaseline: 'middle'
  })
  this.touchAreas.push({
    x: panelX + panelW - rpx(28), y: panelY, width: rpx(28), height: rpx(24),
    action: 'closeDetail'
  })

  // 槽位
  var slotW = rpx(72)
  var slotH = rpx(56)
  var slotY = panelY + rpx(28)
  var slotGap = rpx(6)
  var slotsStartX = panelX + rpx(8)

  for (var s = 0; s < bc.slots.length; s++) {
    var slot = bc.slots[s]
    var sx = slotsStartX + s * (slotW + slotGap)
    var ind = IND_SHORT[slot.allowedType]
    var indName = tilesData.INDUSTRY_TYPES[slot.allowedType] || '?'

    if (slot.owner) {
      var op = this.engine._getPlayerById(slot.owner)
      drawRoundRect(ctx, sx, slotY, slotW, slotH, rpx(4), {
        fill: op ? op.color : '#666',
        stroke: slot.flipped ? COLORS.gold : '#00000066',
        lineWidth: rpx(slot.flipped ? 2 : 1)
      })
      drawText(ctx, indName + ' Lv' + slot.level, sx + slotW / 2, slotY + rpx(14), {
        fontSize: rpx(9), color: COLORS.white, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle', maxWidth: slotW - rpx(4)
      })
      drawText(ctx, slot.flipped ? '已翻转' : ('资源:' + slot.resources), sx + slotW / 2, slotY + rpx(30), {
        fontSize: rpx(8), color: slot.flipped ? COLORS.gold : '#d0b870',
        textAlign: 'center', textBaseline: 'middle'
      })
      if (op) {
        drawText(ctx, op.name, sx + slotW / 2, slotY + rpx(44), {
          fontSize: rpx(7), color: '#ccc', textAlign: 'center', textBaseline: 'middle',
          maxWidth: slotW - rpx(4)
        })
      }
    } else {
      drawRoundRect(ctx, sx, slotY, slotW, slotH, rpx(4), {
        fill: ind ? ind.bg : '#2a2018',
        stroke: ind ? (ind.c + 'aa') : '#5a4a3a',
        lineWidth: rpx(1)
      })
      drawText(ctx, indName, sx + slotW / 2, slotY + rpx(16), {
        fontSize: rpx(11), color: ind ? ind.c : '#888',
        fontWeight: 'bold', textAlign: 'center', textBaseline: 'middle'
      })
      drawText(ctx, '空位', sx + slotW / 2, slotY + rpx(34), {
        fontSize: rpx(8), color: '#6a5a4a', textAlign: 'center', textBaseline: 'middle'
      })

      if (this.selectedAction === 'build' && this.selectedCard >= 0) {
        drawRoundRect(ctx, sx + rpx(4), slotY + slotH - rpx(16), slotW - rpx(8), rpx(14), rpx(3), {
          fill: COLORS.greenOk
        })
        drawText(ctx, '建造', sx + slotW / 2, slotY + slotH - rpx(9), {
          fontSize: rpx(8), color: COLORS.white, fontWeight: 'bold',
          textAlign: 'center', textBaseline: 'middle'
        })
        this.touchAreas.push({
          x: sx, y: slotY, width: slotW, height: slotH,
          action: 'buildSlot', cityId: cityId, slotIndex: s
        })
      }
    }
  }
}

// ========== 城市聚焦（点击城市卡时）==========

BrassGameScene.prototype._panToCity = function (cityId) {
  var cd = mapData.CITIES[cityId]
  if (!cd) return
  var sc = this.mapScale
  var targetX = -(cd.x / 100 * this.mapVW * sc) + this._mapClipW / 2
  var targetY = -(cd.y / 100 * this.mapVH * sc) + this._mapClipH / 2
  this.mapOX = targetX
  this.mapOY = targetY
  this._clampMapOffset()
}

BrassGameScene.prototype._renderFocusCityOverlay = function (ctx, W, H) {
  var cityId = this.focusCity
  var bc = this.engine.board.cities[cityId]
  var cd = mapData.CITIES[cityId]
  if (!bc || !cd) return

  // 半透明遮罩
  ctx.save()
  ctx.fillStyle = 'rgba(0,0,0,0.6)'
  ctx.fillRect(0, this._mapClipY, W, this._mapClipH)
  ctx.restore()

  // 面板
  var slotCount = bc.slots.length
  var panelW = W - rpx(16)
  var panelH = rpx(200)
  var panelX = rpx(8)
  var panelY = this._mapClipY + (this._mapClipH - panelH) / 2

  drawRoundRect(ctx, panelX, panelY, panelW, panelH, rpx(10), {
    fill: '#1c1810', stroke: COLORS.gold, lineWidth: rpx(2)
  })

  // 城市名称条
  var nameBarH = rpx(26)
  ctx.save()
  ctx.fillStyle = '#8a5a3a'
  ctx.fillRect(panelX + rpx(2), panelY + rpx(2), panelW - rpx(4), nameBarH)
  ctx.restore()
  drawText(ctx, cd.name, panelX + panelW / 2, panelY + nameBarH / 2 + rpx(2), {
    fontSize: rpx(16), color: COLORS.white, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
  // 关闭
  drawText(ctx, '✕', panelX + panelW - rpx(14), panelY + rpx(14), {
    fontSize: rpx(14), color: '#aaa', textAlign: 'center', textBaseline: 'middle'
  })
  this.touchAreas.push({
    x: panelX + panelW - rpx(28), y: panelY, width: rpx(28), height: rpx(26),
    action: 'closeFocus'
  })

  // 槽位卡片
  var slotGap = rpx(6)
  var slotW = (panelW - rpx(16) - slotGap * (slotCount - 1)) / slotCount
  var slotH = rpx(150)
  var slotYStart = panelY + nameBarH + rpx(10)
  var slotStartX = panelX + rpx(8)
  var curPlayer = this.engine.getCurrentPlayer()

  for (var s = 0; s < slotCount; s++) {
    var slot = bc.slots[s]
    var sx = slotStartX + s * (slotW + slotGap)
    var ind = IND_SHORT[slot.allowedType]
    var indName = tilesData.INDUSTRY_TYPES[slot.allowedType] || '?'

    if (slot.owner) {
      this._renderFocusSlotBuilt(ctx, sx, slotYStart, slotW, slotH, slot, ind)
    } else {
      this._renderFocusSlotEmpty(ctx, sx, slotYStart, slotW, slotH, slot, ind, indName, curPlayer, cityId, s)
    }
  }
}

// 已建槽位渲染
BrassGameScene.prototype._renderFocusSlotBuilt = function (ctx, sx, sy, sw, sh, slot, ind) {
  var ownerP = this.engine._getPlayerById(slot.owner)
  var tileD = this.engine._getTileData(slot.industry, slot.level)
  var indI = IND_SHORT[slot.industry]

  drawRoundRect(ctx, sx, sy, sw, sh, rpx(6), {
    fill: ownerP ? ownerP.color : '#666',
    stroke: slot.flipped ? COLORS.gold : '#00000066',
    lineWidth: rpx(slot.flipped ? 2.5 : 1)
  })

  // 工业图标 + 等级
  drawText(ctx, (indI ? indI.s : '?'), sx + sw / 2, sy + rpx(18), {
    fontSize: rpx(20), color: COLORS.white, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
  drawText(ctx, 'Lv' + slot.level, sx + sw / 2, sy + rpx(36), {
    fontSize: rpx(13), color: COLORS.white, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  if (slot.flipped) {
    drawText(ctx, '已翻转', sx + sw / 2, sy + rpx(54), {
      fontSize: rpx(10), color: COLORS.gold, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })
    if (tileD) {
      drawText(ctx, tileD.vp + 'VP', sx + sw / 2, sy + rpx(70), {
        fontSize: rpx(12), color: COLORS.greenOk, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })
      drawText(ctx, '+' + tileD.income + '收入  ' + tileD.linkVP + '连接', sx + sw / 2, sy + rpx(86), {
        fontSize: rpx(8), color: '#aaa', textAlign: 'center', textBaseline: 'middle',
        maxWidth: sw - rpx(6)
      })
    }
  } else {
    drawText(ctx, '资源: ' + slot.resources, sx + sw / 2, sy + rpx(54), {
      fontSize: rpx(10), color: '#d0b870', textAlign: 'center', textBaseline: 'middle'
    })
    if (tileD) {
      drawText(ctx, tileD.vp + 'VP  +' + tileD.income + '收入', sx + sw / 2, sy + rpx(70), {
        fontSize: rpx(9), color: '#888', textAlign: 'center', textBaseline: 'middle',
        maxWidth: sw - rpx(6)
      })
    }
  }

  if (ownerP) {
    drawText(ctx, ownerP.name, sx + sw / 2, sy + sh - rpx(10), {
      fontSize: rpx(9), color: '#ddd', textAlign: 'center', textBaseline: 'middle',
      maxWidth: sw - rpx(6)
    })
  }
}

// 空位槽位渲染（参考右上角板块面板风格）
BrassGameScene.prototype._renderFocusSlotEmpty = function (ctx, sx, sy, sw, sh, slot, ind, indName, curPlayer, cityId, slotIdx) {
  drawRoundRect(ctx, sx, sy, sw, sh, rpx(6), {
    fill: ind ? ind.bg : '#2a2018',
    stroke: ind ? (ind.c + 'cc') : '#5a4a3a',
    lineWidth: rpx(1.5)
  })

  // 工业图标 + 名称
  drawText(ctx, ind ? ind.s : '?', sx + sw / 2, sy + rpx(16), {
    fontSize: rpx(20), color: ind ? ind.c : '#888',
    fontWeight: 'bold', textAlign: 'center', textBaseline: 'middle'
  })
  drawText(ctx, indName, sx + sw / 2, sy + rpx(34), {
    fontSize: rpx(11), color: ind ? ind.c : '#888',
    textAlign: 'center', textBaseline: 'middle'
  })

  if (!curPlayer) return

  var bLvl = this.engine._getLowestAvailableLevel(curPlayer, slot.allowedType)
  if (bLvl <= 0) {
    drawText(ctx, '板块已用完', sx + sw / 2, sy + rpx(60), {
      fontSize: rpx(10), color: '#c04040', textAlign: 'center', textBaseline: 'middle'
    })
    return
  }

  var bTile = tilesData.TILES[slot.allowedType][bLvl - 1]
  if (!bTile) return

  // ---- 板块信息（参考右面板布局）----
  // Lv + 费用
  drawText(ctx, 'Lv' + bLvl, sx + rpx(6), sy + rpx(50), {
    fontSize: rpx(11), color: COLORS.white, fontWeight: 'bold'
  })
  drawText(ctx, '£' + bTile.cost, sx + rpx(6), sy + rpx(63), {
    fontSize: rpx(11), color: COLORS.gold, fontWeight: 'bold'
  })

  // 资源需求
  var resY = sy + rpx(76)
  var resX = sx + rpx(6)
  if (bTile.coal > 0) {
    drawRoundRect(ctx, resX, resY, rpx(18), rpx(11), rpx(2), { fill: '#333' })
    drawText(ctx, '煤' + bTile.coal, resX + rpx(9), resY + rpx(6), {
      fontSize: rpx(7), color: '#ccc', textAlign: 'center', textBaseline: 'middle'
    })
    resX += rpx(20)
  }
  if (bTile.iron > 0) {
    drawRoundRect(ctx, resX, resY, rpx(18), rpx(11), rpx(2), { fill: '#5a3010' })
    drawText(ctx, '铁' + bTile.iron, resX + rpx(9), resY + rpx(6), {
      fontSize: rpx(7), color: '#dca', textAlign: 'center', textBaseline: 'middle'
    })
    resX += rpx(20)
  }

  // VP + 收入 + 连接（右侧）
  drawText(ctx, bTile.vp + 'VP', sx + sw - rpx(6), sy + rpx(50), {
    fontSize: rpx(11), color: COLORS.greenOk, fontWeight: 'bold', textAlign: 'right'
  })
  drawText(ctx, '+' + bTile.income + '收入', sx + sw - rpx(6), sy + rpx(63), {
    fontSize: rpx(9), color: '#8aba5a', textAlign: 'right'
  })
  drawText(ctx, bTile.linkVP + '连接', sx + sw - rpx(6), sy + rpx(76), {
    fontSize: rpx(9), color: '#aaa', textAlign: 'right'
  })

  // 翻转方式
  var flipStr = ''
  var flipColor = '#aaa'
  var isResource = (slot.allowedType === 'coalMine' || slot.allowedType === 'ironWorks' || slot.allowedType === 'brewery')
  if (bTile.autoFlip) { flipStr = '自动翻转'; flipColor = '#6aba4a' }
  else if (isResource) { flipStr = '耗尽翻转'; flipColor = '#aaa' }
  else {
    flipStr = '售出翻转'
    flipColor = '#ca8'
    if (bTile.beer > 0) flipStr += ' 酒' + bTile.beer
  }
  drawText(ctx, flipStr, sx + sw / 2, sy + rpx(92), {
    fontSize: rpx(8), color: flipColor, textAlign: 'center', textBaseline: 'middle'
  })

  // Lv1标记
  if (bLvl === 1 && this.engine.era === 'canal') {
    drawText(ctx, '运河期后移除', sx + sw / 2, sy + rpx(104), {
      fontSize: rpx(7), color: '#c04040', textAlign: 'center', textBaseline: 'middle'
    })
  }

  // ---- 建造按钮或不满足原因 ----
  var btnY = sy + sh - rpx(24)
  var canBuild = this._checkBuildable(curPlayer, cityId, slotIdx, slot.allowedType, bLvl, bTile)

  if (canBuild.ok) {
    drawRoundRect(ctx, sx + rpx(4), btnY, sw - rpx(8), rpx(20), rpx(4), {
      fill: COLORS.greenOk, stroke: '#4a7a2a', lineWidth: rpx(1)
    })
    drawText(ctx, '建造', sx + sw / 2, btnY + rpx(10), {
      fontSize: rpx(11), color: COLORS.white, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })
    this.touchAreas.push({
      x: sx, y: btnY, width: sw, height: rpx(22),
      action: 'buildSlot', cityId: cityId, slotIndex: slotIdx
    })
  } else {
    drawRoundRect(ctx, sx + rpx(4), btnY, sw - rpx(8), rpx(20), rpx(4), {
      fill: '#3a2020', stroke: '#5a3030', lineWidth: rpx(0.5)
    })
    drawText(ctx, canBuild.reason, sx + sw / 2, btnY + rpx(10), {
      fontSize: rpx(8), color: '#c08080',
      textAlign: 'center', textBaseline: 'middle', maxWidth: sw - rpx(12)
    })
  }
}

// 检查是否可建造，返回 {ok, reason}
BrassGameScene.prototype._checkBuildable = function (player, cityId, slotIdx, industry, level, tileInfo) {
  if (!player || player.id !== this.myClientId || player.isAI) {
    return { ok: false, reason: '非你的回合' }
  }
  if (this.engine.actionsRemaining <= 0) {
    return { ok: false, reason: '行动次数用完' }
  }
  if (this.selectedCard < 0) {
    return { ok: false, reason: '请先选牌' }
  }

  // 卡牌匹配
  var card = player.hand[this.selectedCard]
  if (!card) return { ok: false, reason: '无效手牌' }
  var cardOk = false
  if (card.type === 'city' && card.cityId === cityId) cardOk = true
  if (card.type === 'industry' && card.industry === industry) cardOk = true
  if (card.type === 'wildCity' || card.type === 'wildIndustry') cardOk = true
  if (!cardOk) return { ok: false, reason: '手牌不匹配' }

  // 金钱
  if (player.money < tileInfo.cost) {
    return { ok: false, reason: '金钱不足 (需£' + tileInfo.cost + ')' }
  }

  // 连接
  var presence = this.engine.getPlayerPresence(player.id)
  if (presence.length > 0 && presence.indexOf(cityId) < 0) {
    var connected = false
    for (var i = 0; i < presence.length; i++) {
      if (this.engine.isConnected(presence[i], cityId)) { connected = true; break }
    }
    if (!connected) return { ok: false, reason: '未连接到此城市' }
  }

  // 资源
  var coalNeed = tileInfo.coal || 0
  var ironNeed = tileInfo.iron || 0
  if (!this.engine._canAffordResources(player, cityId, coalNeed, ironNeed)) {
    return { ok: false, reason: '资源不足' }
  }

  return { ok: true, reason: '' }
}

// ========== 游戏结束 ==========

BrassGameScene.prototype._renderGameOver = function (ctx, W, H) {
  ctx.save()
  ctx.fillStyle = 'rgba(0,0,0,0.8)'
  ctx.fillRect(0, 0, W, H)
  ctx.restore()

  var panelW = rpx(280)
  var panelH = rpx(220)
  var px = (W - panelW) / 2
  var py = (H - panelH) / 2

  drawRoundRect(ctx, px, py, panelW, panelH, rpx(12), {
    fill: '#2a2218', stroke: COLORS.gold, lineWidth: rpx(2)
  })

  drawText(ctx, '游戏结束', px + panelW / 2, py + rpx(24), {
    fontSize: rpx(20), color: COLORS.gold, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  var sorted = this.engine.players.slice().sort(function (a, b) { return b.totalVp - a.totalVp })
  for (var i = 0; i < sorted.length; i++) {
    var p = sorted[i]
    var ry = py + rpx(50) + i * rpx(28)
    drawText(ctx, (i + 1) + '. ' + p.name + '  VP:' + p.totalVp + '  £' + p.money, px + rpx(20), ry, {
      fontSize: rpx(12), color: i === 0 ? COLORS.gold : COLORS.white,
      fontWeight: i === 0 ? 'bold' : 'normal', maxWidth: panelW - rpx(40)
    })
  }

  var btnW = rpx(100)
  var btnH = rpx(34)
  var btnX = px + (panelW - btnW) / 2
  var btnY = py + panelH - rpx(50)
  drawButton(ctx, btnX, btnY, btnW, btnH, '返回', {
    fill: '#5a6a3a', stroke: '#4a5a2a', lineWidth: rpx(1.5),
    fontSize: rpx(14), fontColor: COLORS.white, fontWeight: 'bold', radius: rpx(8)
  })
  this.touchAreas.push({ x: btnX, y: btnY, width: btnW, height: btnH, action: 'back' })
}

// ========== Toast ==========

BrassGameScene.prototype._drawToast = function (ctx, W, H) {
  var tw = rpx(220)
  var th = rpx(28)
  var tx = (W - tw) / 2
  var ty = H * 0.25
  drawRoundRect(ctx, tx, ty, tw, th, rpx(6), { fill: 'rgba(20,16,8,0.9)' })
  drawText(ctx, this.toastMsg, W / 2, ty + th / 2, {
    fontSize: rpx(10), color: COLORS.gold, textAlign: 'center', textBaseline: 'middle',
    maxWidth: tw - rpx(12)
  })
}

BrassGameScene.prototype.showToast = function (msg, duration) {
  duration = duration || 2000
  var self = this
  this.toastMsg = msg
  if (this.toastTimer) clearTimeout(this.toastTimer)
  this.toastTimer = setTimeout(function () { self.toastMsg = ''; self.render() }, duration)
  this.render()
}

// ========== 触摸（拖拽 + 点击）==========

BrassGameScene.prototype.bindEvents = function () {
  var self = this

  this._onTouchStart = function (e) {
    if (e.touches.length === 2) {
      // 双指：开始缩放
      self._pinching = true
      self._dragging = false
      var dx = e.touches[0].clientX - e.touches[1].clientX
      var dy = e.touches[0].clientY - e.touches[1].clientY
      self._lastPinchDist = Math.sqrt(dx * dx + dy * dy)
    } else if (e.touches.length === 1) {
      var t = e.touches[0]
      if (t.clientX >= self._mapClipX && t.clientX <= self._mapClipX + self._mapClipW &&
          t.clientY >= self._mapClipY && t.clientY <= self._mapClipY + self._mapClipH) {
        self._dragging = true
        self._lastTouchX = t.clientX
        self._lastTouchY = t.clientY
        self._dragMoved = false
      }
    }
  }
  wx.onTouchStart(this._onTouchStart)

  this._onTouchMove = function (e) {
    if (self._pinching && e.touches.length === 2) {
      // 双指缩放
      var dx = e.touches[0].clientX - e.touches[1].clientX
      var dy = e.touches[0].clientY - e.touches[1].clientY
      var dist = Math.sqrt(dx * dx + dy * dy)
      if (self._lastPinchDist > 0) {
        var ratio = dist / self._lastPinchDist
        self.mapScale *= ratio
        if (self.mapScale < 0.5) self.mapScale = 0.5
        if (self.mapScale > 2.5) self.mapScale = 2.5
        self.render()
      }
      self._lastPinchDist = dist
      return
    }
    if (self._dragging && e.touches.length === 1) {
      var t = e.touches[0]
      var ddx = t.clientX - self._lastTouchX
      var ddy = t.clientY - self._lastTouchY
      self._lastTouchX = t.clientX
      self._lastTouchY = t.clientY
      if (Math.abs(ddx) > 2 || Math.abs(ddy) > 2) self._dragMoved = true

      self.mapOX += ddx
      self.mapOY += ddy
      self._clampMapOffset()
      self.render()
    }
  }
  wx.onTouchMove(this._onTouchMove)

  this._onTouchEnd = function (e) {
    if (self._pinching) {
      self._pinching = false
      self._lastPinchDist = 0
      return
    }
    if (self._dragging && !self._dragMoved) {
      var t = e.changedTouches[0]
      if (t) self.handleTouch(t.clientX, t.clientY)
    } else if (!self._dragging && e.changedTouches.length) {
      self.handleTouch(e.changedTouches[0].clientX, e.changedTouches[0].clientY)
    }
    self._dragging = false
    self._dragMoved = false
  }
  wx.onTouchEnd(this._onTouchEnd)
}

BrassGameScene.prototype._clampMapOffset = function () {
  var vw = this.mapVW * this.mapScale
  var vh = this.mapVH * this.mapScale
  var maxOX = rpx(60)
  var minOX = this._mapClipW - vw - rpx(60)
  var maxOY = rpx(60)
  var minOY = this._mapClipH - vh - rpx(60)
  if (this.mapOX > maxOX) this.mapOX = maxOX
  if (this.mapOX < minOX) this.mapOX = minOX
  if (this.mapOY > maxOY) this.mapOY = maxOY
  if (this.mapOY < minOY) this.mapOY = minOY
}

BrassGameScene.prototype.handleTouch = function (x, y) {
  for (var i = 0; i < this.touchAreas.length; i++) {
    if (hitTest(x, y, this.touchAreas[i])) {
      this.onAction(this.touchAreas[i])
      return
    }
  }
  if (this.selectedCity) { this.selectedCity = null; this.render() }
}

BrassGameScene.prototype.onAction = function (area) {
  switch (area.action) {
    case 'back':
      this.engine.destroy()
      if (this.sceneManager && this.sceneManager.canGoBack()) this.sceneManager.popScene()
      break
    case 'selectCard':
      if (this.selectedCard === area.cardIndex) {
        // 再次点击取消
        this.selectedCard = -1
        this.focusCity = null
      } else {
        this.selectedCard = area.cardIndex
        // 如果是城市卡，地图跳转到该城市并聚焦
        var curP = this.engine.getCurrentPlayer()
        if (curP) {
          var card = curP.hand[area.cardIndex]
          if (card && card.type === 'city' && mapData.CITIES[card.cityId]) {
            this._panToCity(card.cityId)
            this.focusCity = card.cityId
          } else {
            this.focusCity = null
          }
        }
      }
      this.render()
      break
    case 'selectCity':
      this.selectedCity = (this.selectedCity === area.cityId) ? null : area.cityId
      // 在action模式下选城市后尝试执行
      if (this.selectedCity && this.selectedAction) {
        if (this.selectedAction === 'build' || this.selectedAction === 'sell') {
          this._tryExecuteAction(this.selectedAction)
          return
        }
      }
      this.render()
      break
    case 'closeDetail':
      this.selectedCity = null
      this.render()
      break
    case 'cancelAction':
      this.selectedAction = null
      this.render()
      break
    case 'closeFocus':
      this.focusCity = null
      this.selectedCard = -1
      this.render()
      break
    case 'doAction':
      // 再次点击同一行动 → 取消
      if (this.selectedAction === area.actionType) {
        this.selectedAction = null
        this.render()
      } else {
        this.selectedAction = area.actionType
        // 非地图行动直接执行，地图行动只高亮等待选择
        if (area.actionType === 'loan' || area.actionType === 'scout' || area.actionType === 'develop') {
          this._tryExecuteAction(area.actionType)
        } else {
          this.render()  // build/network/sell 只刷新高亮
        }
      }
      break
    case 'buildSlot':
      this._executeBuild(area.cityId, area.slotIndex)
      break
    case 'buildConnection':
      this._executeNetwork(area.connectionIndex)
      break
  }
}

BrassGameScene.prototype._tryExecuteAction = function (actionType) {
  var p = this.engine.getCurrentPlayer()
  if (!p) return

  if (actionType === 'loan') {
    this.engine.doAction({ type: 'loan' }); this.selectedAction = null; this.render(); return
  }
  if (actionType === 'scout') {
    if (p.hand.length >= 3) {
      this.engine.doAction({ type: 'scout', cardIndices: [0, 1, 2] })
      this.selectedAction = null; this.selectedCard = -1; this.render()
    } else { this.showToast('手牌不足') }
    return
  }
  if (actionType === 'develop') {
    if (this.selectedCard < 0) { this.showToast('请先选牌'); this.render(); return }
    var types = Object.keys(p.tiles)
    var devT = []
    for (var t = 0; t < types.length && devT.length < 1; t++) {
      var lv = this.engine._getLowestAvailableLevel(p, types[t])
      if (lv > 0) devT.push({ type: types[t], level: lv })
    }
    if (devT.length > 0) {
      this.engine.doAction({ type: 'develop', cardIndex: this.selectedCard, industries: devT })
      this.selectedCard = -1; this.selectedAction = null; this.render()
    } else { this.showToast('无可发展板块') }
    return
  }
  if (actionType === 'sell') {
    if (this.selectedCard < 0) { this.showToast('请先选牌'); this.render(); return }
    if (!this.selectedCity) { this.showToast('请选城市'); this.render(); return }
    var city = this.engine.board.cities[this.selectedCity]
    if (!city) return
    for (var s = 0; s < city.slots.length; s++) {
      var sl = city.slots[s]
      if (sl.owner === p.id && !sl.flipped && ['cottonMill', 'manufacturer', 'pottery'].indexOf(sl.industry) >= 0) {
        if (this.engine.doAction({ type: 'sell', cardIndex: this.selectedCard, cityId: this.selectedCity, slotIndex: s })) {
          this.selectedCard = -1; this.selectedAction = null; this.selectedCity = null; this.render(); return
        }
      }
    }
    this.showToast('无可售产业'); return
  }
  if (actionType === 'network') {
    if (this.selectedCard < 0) { this.showToast('请先选牌'); this.render(); return }
    for (var ci = 0; ci < mapData.CONNECTIONS.length; ci++) {
      if (this.engine.doAction({ type: 'network', cardIndex: this.selectedCard, connectionIndex: ci })) {
        this.selectedCard = -1; this.selectedAction = null; this.render(); return
      }
    }
    this.showToast('无可建连接'); return
  }
  if (actionType === 'build') {
    if (this.selectedCard < 0) this.showToast('请先选牌')
    else if (!this.selectedCity) this.showToast('请选城市')
    this.render()
  }
}

BrassGameScene.prototype._executeBuild = function (cityId, slotIndex) {
  if (this.selectedCard < 0) return
  var bc = this.engine.board.cities[cityId]
  if (!bc) return
  var slot = bc.slots[slotIndex]
  if (this.engine.doAction({ type: 'build', cardIndex: this.selectedCard, cityId: cityId, slotIndex: slotIndex, industry: slot.allowedType })) {
    this.selectedCard = -1; this.selectedAction = null; this.selectedCity = null; this.focusCity = null
  } else { this.showToast('无法建造') }
  this.render()
}

BrassGameScene.prototype._executeNetwork = function (connectionIndex) {
  if (this.selectedCard < 0) { this.showToast('请先选牌'); this.render(); return }
  if (this.engine.doAction({ type: 'network', cardIndex: this.selectedCard, connectionIndex: connectionIndex })) {
    this.selectedCard = -1; this.selectedAction = null; this.selectedCity = null
  } else { this.showToast('无法修路') }
  this.render()
}

// ========== 销毁 ==========

BrassGameScene.prototype.destroy = function () {
  if (this._onTouchStart) wx.offTouchStart(this._onTouchStart)
  if (this._onTouchMove) wx.offTouchMove(this._onTouchMove)
  if (this._onTouchEnd) wx.offTouchEnd(this._onTouchEnd)
  if (this.toastTimer) clearTimeout(this.toastTimer)
  if (this.engine) this.engine.destroy()
}

module.exports = BrassGameScene
