/**
 * 主界面场景 - 复刻截码战2主界面风格
 */
var layout = require('../common/layout')
var ui = require('../common/ui')

var rpx = layout.rpx
var screenWidth = layout.screenWidth
var screenHeight = layout.screenHeight

var drawRoundRect = ui.drawRoundRect
var drawButton = ui.drawButton
var drawText = ui.drawText
var drawCircle = ui.drawCircle
var drawGradientRect = ui.drawGradientRect
var hitTest = ui.hitTest

// 配色方案
var COLORS = {
  bgTop: '#3d5468',
  bgBottom: '#2c3e50',
  cardWhite: '#ffffff',
  buttonFill: '#dce5ee',
  buttonStroke: '#a8bdd0',
  buttonText: '#2c3e50',
  darkPanel: '#1a1e2e',
  tabBar: '#141c2e',
  tabBarBorder: '#2a3a5a',
  accent: '#00e5ff',
  textLight: '#8899aa',
  textWhite: '#ffffff'
}

function HomeScene(ctx, canvas, sceneManager, params) {
  this.ctx = ctx
  this.canvas = canvas
  this.sceneManager = sceneManager
  this.sceneParams = params || {}
  this._SceneClass = HomeScene
  this.buttons = []
  this.tabItems = []
  this.activeTab = 0

  this.render()
  this.bindEvents()
}

HomeScene.prototype.render = function () {
  var ctx = this.ctx
  var W = screenWidth
  var H = screenHeight

  ctx.clearRect(0, 0, W, H)

  this.drawBackground(ctx, W, H)
  this.drawTitleCard(ctx, W)
  this.drawFunctionButtons(ctx, W)
  this.drawUserInfo(ctx, W, H)
  this.drawTabBar(ctx, W, H)
}

HomeScene.prototype.drawBackground = function (ctx, W, H) {
  drawGradientRect(ctx, 0, 0, W, H, [
    [0, COLORS.bgTop],
    [1, COLORS.bgBottom]
  ])
}

HomeScene.prototype.drawTitleCard = function (ctx, W) {
  var cardMargin = rpx(20)
  var cardX = cardMargin
  var cardY = rpx(60)
  var cardW = W - cardMargin * 2
  var cardH = rpx(220)
  var cardR = rpx(16)

  drawRoundRect(ctx, cardX, cardY, cardW, cardH, cardR, {
    fill: COLORS.cardWhite,
    shadow: { color: 'rgba(0,0,0,0.3)', blur: rpx(15), offsetY: rpx(5) }
  })

  drawText(ctx, '截码战2', cardX + rpx(20), cardY + rpx(20), {
    fontSize: rpx(32), color: '#1a1a2e', fontWeight: 'bold'
  })

  drawText(ctx, '机密档案', cardX + rpx(160), cardY + rpx(22), {
    fontSize: rpx(18), color: '#c0392b', fontWeight: 'bold'
  })

  drawText(ctx, 'CODE CUTOFF II  Confidential Files', cardX + rpx(20), cardY + rpx(58), {
    fontSize: rpx(11), color: '#666666', fontWeight: 'normal'
  })

  this.drawCDDisc(ctx, cardX + cardW / 2, cardY + rpx(145), rpx(55))
}

HomeScene.prototype.drawCDDisc = function (ctx, cx, cy, radius) {
  ctx.save()

  var gradient = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius)
  gradient.addColorStop(0, '#ff6b6b')
  gradient.addColorStop(0.2, '#ffd93d')
  gradient.addColorStop(0.4, '#6bff6b')
  gradient.addColorStop(0.6, '#6bdfff')
  gradient.addColorStop(0.8, '#b06bff')
  gradient.addColorStop(1, '#ff6bb0')

  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  ctx.closePath()
  ctx.fillStyle = gradient
  ctx.fill()

  var shineGradient = ctx.createRadialGradient(cx - radius * 0.3, cy - radius * 0.3, 0, cx, cy, radius)
  shineGradient.addColorStop(0, 'rgba(255,255,255,0.5)')
  shineGradient.addColorStop(0.5, 'rgba(255,255,255,0.1)')
  shineGradient.addColorStop(1, 'rgba(255,255,255,0)')

  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  ctx.closePath()
  ctx.fillStyle = shineGradient
  ctx.fill()

  drawCircle(ctx, cx, cy, rpx(10), { fill: '#e0e0e0' })
  drawCircle(ctx, cx, cy, rpx(5), { fill: COLORS.cardWhite })

  ctx.restore()
}

HomeScene.prototype.drawFunctionButtons = function (ctx, W) {
  this.buttons = []

  var btnLabels = ['创建游戏', '寻找房间', '新手教学', '更多游戏']
  var btnW = rpx(150)
  var btnH = rpx(44)
  var btnX = W - rpx(20) - btnW
  var startY = rpx(310)
  var gap = rpx(14)

  this.drawSignalDevice(ctx, rpx(60), startY + rpx(50))

  var self = this
  btnLabels.forEach(function (label, i) {
    var btnY = startY + i * (btnH + gap)

    drawButton(ctx, btnX, btnY, btnW, btnH, label, {
      fill: COLORS.buttonFill, stroke: COLORS.buttonStroke,
      lineWidth: rpx(2), fontSize: rpx(17), fontColor: COLORS.buttonText,
      fontWeight: 'bold', radius: rpx(10),
      shadow: { color: 'rgba(0,0,0,0.15)', blur: rpx(6), offsetY: rpx(3) }
    })

    self.buttons.push({ x: btnX, y: btnY, width: btnW, height: btnH, label: label })
  })
}

HomeScene.prototype.drawSignalDevice = function (ctx, cx, cy) {
  ctx.save()

  var r = rpx(38)
  drawCircle(ctx, cx, cy, r, { fill: '#8b1a1a', stroke: '#5a0f0f', lineWidth: rpx(3) })
  drawCircle(ctx, cx, cy, r * 0.7, { fill: '#b22222' })

  ctx.strokeStyle = '#ff4444'
  ctx.lineWidth = rpx(2)
  for (var i = 0; i < 3; i++) {
    var waveR = rpx(10) + i * rpx(8)
    ctx.beginPath()
    ctx.arc(cx, cy, waveR, -Math.PI * 0.3, Math.PI * 0.3)
    ctx.stroke()
  }

  var dotStartX = cx + rpx(55)
  var dotStartY = cy - rpx(30)
  ctx.fillStyle = '#556677'
  for (var row = 0; row < 8; row++) {
    for (var col = 0; col < 3; col++) {
      ctx.beginPath()
      ctx.arc(dotStartX + col * rpx(7), dotStartY + row * rpx(8), rpx(1.5), 0, Math.PI * 2)
      ctx.fill()
    }
  }

  ctx.strokeStyle = '#cc4444'
  ctx.lineWidth = rpx(2)
  ctx.beginPath()
  ctx.moveTo(cx - rpx(15), cy + r)
  ctx.quadraticCurveTo(cx - rpx(25), cy + r + rpx(30), cx - rpx(10), cy + r + rpx(50))
  ctx.stroke()

  ctx.strokeStyle = '#4488cc'
  ctx.beginPath()
  ctx.moveTo(cx + rpx(5), cy + r)
  ctx.quadraticCurveTo(cx + rpx(20), cy + r + rpx(25), cx + rpx(15), cy + r + rpx(50))
  ctx.stroke()

  ctx.restore()
}

HomeScene.prototype.drawUserInfo = function (ctx, W, H) {
  var barH = rpx(80)
  var barY = H - rpx(60) - barH - rpx(10)
  var barX = rpx(16)
  var barW = W - rpx(32)

  drawRoundRect(ctx, barX, barY, barW, barH, rpx(12), {
    fill: COLORS.darkPanel, stroke: '#2a3050', lineWidth: rpx(1)
  })

  var avatarR = rpx(22)
  var avatarX = barX + rpx(20) + avatarR
  var avatarY = barY + barH / 2

  drawCircle(ctx, avatarX, avatarY, avatarR, { fill: '#3a3a4a', stroke: '#555566', lineWidth: rpx(1) })

  ctx.save()
  ctx.fillStyle = '#888899'
  ctx.beginPath()
  ctx.arc(avatarX, avatarY - rpx(5), rpx(6), 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(avatarX, avatarY + rpx(10), rpx(10), Math.PI, 0)
  ctx.fill()
  ctx.restore()

  var textX = avatarX + avatarR + rpx(15)
  drawText(ctx, 'UID: xxxxxxxxxx', textX, barY + rpx(15), { fontSize: rpx(10), color: '#667788' })
  drawText(ctx, '玩家', textX, barY + rpx(32), { fontSize: rpx(16), color: COLORS.textWhite, fontWeight: 'bold' })
  drawText(ctx, 'Lv.1', textX, barY + rpx(54), { fontSize: rpx(13), color: COLORS.accent, fontWeight: 'bold' })
}

HomeScene.prototype.drawTabBar = function (ctx, W, H) {
  var tabH = rpx(55)
  var tabY = H - tabH

  drawRoundRect(ctx, 0, tabY, W, tabH, 0, {
    fill: COLORS.tabBar, stroke: COLORS.tabBarBorder, lineWidth: rpx(1)
  })

  ctx.save()
  ctx.strokeStyle = '#2a3a5a'
  ctx.lineWidth = rpx(1)
  ctx.beginPath()
  ctx.moveTo(0, tabY)
  ctx.lineTo(W, tabY)
  ctx.stroke()
  ctx.restore()

  var tabs = [
    { icon: '⌂', label: '首页' },
    { icon: '♟', label: '我的' },
    { icon: '◎', label: '排行' },
    { icon: '◈', label: '背包' },
    { icon: '▦', label: '商店' }
  ]

  this.tabItems = []
  var tabW = W / tabs.length
  var self = this

  tabs.forEach(function (tab, i) {
    var tx = tabW * i + tabW / 2
    var ty = tabY + rpx(18)
    var isActive = i === self.activeTab

    ctx.save()
    ctx.fillStyle = isActive ? COLORS.textWhite : COLORS.textLight
    ctx.font = rpx(22) + 'px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(tab.icon, tx, ty)

    ctx.font = rpx(10) + 'px "PingFang SC", sans-serif'
    ctx.fillText(tab.label, tx, ty + rpx(16))
    ctx.restore()

    self.tabItems.push({
      x: tabW * i, y: tabY, width: tabW, height: tabH,
      label: tab.label, index: i
    })
  })
}

HomeScene.prototype.bindEvents = function () {
  var self = this
  this._onTouchEnd = function (e) {
    if (!e.touches.length && e.changedTouches.length) {
      var touch = e.changedTouches[0]
      self.handleTouch(touch.clientX, touch.clientY)
    }
  }
  wx.onTouchEnd(this._onTouchEnd)
}

HomeScene.prototype.handleTouch = function (x, y) {
  var i
  for (i = 0; i < this.buttons.length; i++) {
    if (hitTest(x, y, this.buttons[i])) {
      this.onButtonTap(this.buttons[i].label)
      return
    }
  }
  for (i = 0; i < this.tabItems.length; i++) {
    if (hitTest(x, y, this.tabItems[i])) {
      this.activeTab = this.tabItems[i].index
      this.render()
      return
    }
  }
}

HomeScene.prototype.onButtonTap = function (label) {
  var RoomScene = require('./room')
  var FindRoomScene = require('./find-room')
  switch (label) {
    case '创建游戏':
      console.log('=> 进入创建游戏页面')
      if (this.sceneManager) {
        this.sceneManager.pushScene(RoomScene, { isHost: true })
      }
      break
    case '寻找房间':
      console.log('=> 进入寻找房间')
      if (this.sceneManager) {
        this.sceneManager.pushScene(FindRoomScene, {})
      }
      break
    case '新手教学':
      console.log('=> 进入新手教学')
      break
    case '更多游戏':
      console.log('=> 进入更多游戏')
      break
  }
}

HomeScene.prototype.destroy = function () {
  if (this._onTouchEnd) {
    wx.offTouchEnd(this._onTouchEnd)
  }
}

module.exports = HomeScene
