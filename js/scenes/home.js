/**
 * 主界面场景 - 游戏选择 + 快捷入口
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

var COLORS = {
  bgTop: '#3d5468',
  bgBottom: '#2c3e50',
  cardWhite: '#ffffff',
  darkPanel: '#1a1e2e',
  tabBar: '#141c2e',
  tabBarBorder: '#2a3a5a',
  accent: '#00e5ff',
  textLight: '#8899aa',
  textWhite: '#ffffff',
  gold: '#f5c842'
}

// 游戏列表
var GAMES = [
  {
    id: 'decrypto',
    name: '截码战',
    subtitle: 'Decrypto',
    desc: '两队对抗的密码推理桌游',
    players: '4-8人',
    color1: '#c0392b',
    color2: '#e74c3c',
    icon: '🔐'
  },
  {
    id: 'brass',
    name: '工业革命',
    subtitle: 'Brass: Birmingham',
    desc: '工业时代经济策略桌游',
    players: '2-4人',
    color1: '#8B4513',
    color2: '#CD853F',
    icon: '🏭'
  }
]

function HomeScene(ctx, canvas, sceneManager, params) {
  this.ctx = ctx
  this.canvas = canvas
  this.sceneManager = sceneManager
  this.sceneParams = params || {}
  this._SceneClass = HomeScene
  this.touchAreas = []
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
  this.touchAreas = []

  this._drawBackground(ctx, W, H)
  this._drawHeader(ctx, W)
  this._drawGameList(ctx, W)
  this._drawQuickActions(ctx, W, H)
  this._drawTabBar(ctx, W, H)
}

HomeScene.prototype._drawBackground = function (ctx, W, H) {
  drawGradientRect(ctx, 0, 0, W, H, [
    [0, COLORS.bgTop],
    [1, COLORS.bgBottom]
  ])
}

HomeScene.prototype._drawHeader = function (ctx, W) {
  var y = rpx(50)

  drawText(ctx, '桌游平台', W / 2, y, {
    fontSize: rpx(26), color: COLORS.textWhite, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
  drawText(ctx, 'Board Game Hub', W / 2, y + rpx(24), {
    fontSize: rpx(12), color: COLORS.textLight,
    textAlign: 'center', textBaseline: 'middle'
  })

  // 当前ID
  var gameServerRef = require('../network/game-server')
  var name = gameServerRef.nickName || '未设置'
  drawText(ctx, 'ID: ' + name, W / 2, y + rpx(40), {
    fontSize: rpx(11), color: COLORS.accent,
    textAlign: 'center', textBaseline: 'middle'
  })
}

HomeScene.prototype._drawGameList = function (ctx, W) {
  var startY = rpx(130)
  var cardMargin = rpx(16)
  var cardW = W - cardMargin * 2
  var cardH = rpx(130)
  var gap = rpx(14)

  drawText(ctx, '选择游戏', cardMargin, startY - rpx(16), {
    fontSize: rpx(14), color: COLORS.textLight, fontWeight: 'bold'
  })

  var self = this

  for (var i = 0; i < GAMES.length; i++) {
    var game = GAMES[i]
    var cy = startY + i * (cardH + gap)

    // 卡片背景（渐变色）
    drawRoundRect(ctx, cardMargin, cy, cardW, cardH, rpx(14), {
      fill: game.color1,
      shadow: { color: 'rgba(0,0,0,0.3)', blur: rpx(10), offsetY: rpx(4) }
    })

    // 右侧装饰色块
    ctx.save()
    ctx.fillStyle = game.color2 + '88'
    ctx.fillRect(cardMargin + cardW * 0.7, cy + rpx(2), cardW * 0.3 - rpx(2), cardH - rpx(4))
    ctx.restore()

    // 图标
    ctx.save()
    ctx.font = rpx(40) + 'px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(game.icon, cardMargin + cardW - rpx(50), cy + cardH / 2)
    ctx.restore()

    // 游戏名
    drawText(ctx, game.name, cardMargin + rpx(18), cy + rpx(28), {
      fontSize: rpx(24), color: COLORS.textWhite, fontWeight: 'bold'
    })

    // 英文名
    drawText(ctx, game.subtitle, cardMargin + rpx(18), cy + rpx(52), {
      fontSize: rpx(11), color: '#ffffff99'
    })

    // 描述
    drawText(ctx, game.desc, cardMargin + rpx(18), cy + rpx(74), {
      fontSize: rpx(12), color: '#ffffffcc', maxWidth: cardW * 0.6
    })

    // 人数
    drawRoundRect(ctx, cardMargin + rpx(18), cy + rpx(90), rpx(50), rpx(20), rpx(4), {
      fill: '#ffffff33'
    })
    drawText(ctx, game.players, cardMargin + rpx(43), cy + rpx(100), {
      fontSize: rpx(10), color: COLORS.textWhite, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })

    // 整张卡片点击进入（寻找房间/创建房间）
    this.touchAreas.push({
      x: cardMargin, y: cy, width: cardW, height: cardH,
      action: 'enterGame', gameType: game.id
    })
  }
}

HomeScene.prototype._drawQuickActions = function (ctx, W, H) {
  var y = rpx(110) + GAMES.length * (rpx(130) + rpx(14)) + rpx(10)

  var actions = [
    { label: '寻找房间', icon: '🔍', action: 'findRoomGeneral' },
    { label: '修改ID', icon: '✏️', action: 'editName' }
  ]

  var btnW = (W - rpx(40)) / 2
  var btnH = rpx(48)

  for (var i = 0; i < actions.length; i++) {
    var ax = rpx(16) + i * (btnW + rpx(8))

    drawRoundRect(ctx, ax, y, btnW, btnH, rpx(10), {
      fill: COLORS.darkPanel, stroke: '#2a3a5a', lineWidth: rpx(1)
    })

    ctx.save()
    ctx.font = rpx(18) + 'px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(actions[i].icon, ax + rpx(22), y + btnH / 2)
    ctx.restore()

    drawText(ctx, actions[i].label, ax + rpx(42), y + btnH / 2, {
      fontSize: rpx(14), color: COLORS.textWhite, fontWeight: 'bold',
      textBaseline: 'middle'
    })

    this.touchAreas.push({
      x: ax, y: y, width: btnW, height: btnH,
      action: actions[i].action
    })
  }
}

HomeScene.prototype._drawTabBar = function (ctx, W, H) {
  var tabH = rpx(55)
  var tabY = H - tabH

  drawRoundRect(ctx, 0, tabY, W, tabH, 0, {
    fill: COLORS.tabBar, stroke: COLORS.tabBarBorder, lineWidth: rpx(1)
  })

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

  for (var i = 0; i < tabs.length; i++) {
    var tab = tabs[i]
    var tx = tabW * i + tabW / 2
    var ty = tabY + rpx(18)
    var isActive = i === self.activeTab

    ctx.save()
    ctx.fillStyle = isActive ? COLORS.textWhite : COLORS.textLight
    ctx.font = rpx(22) + 'px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(tab.icon, tx, ty)

    ctx.font = rpx(10) + 'px sans-serif'
    ctx.fillText(tab.label, tx, ty + rpx(16))
    ctx.restore()

    self.tabItems.push({
      x: tabW * i, y: tabY, width: tabW, height: tabH,
      label: tab.label, index: i
    })
  }
}

// ========== 事件 ==========

HomeScene.prototype.bindEvents = function () {
  var self = this
  this._waitingNameEdit = false

  this._onTouchEnd = function (e) {
    if (!e.touches.length && e.changedTouches.length) {
      var touch = e.changedTouches[0]
      self.handleTouch(touch.clientX, touch.clientY)
    }
  }
  wx.onTouchEnd(this._onTouchEnd)

  // 键盘确认回调（用于修改ID）
  this._onKbConfirm = function (res) {
    if (self._waitingNameEdit && res.value) {
      var newName = res.value.trim()
      if (newName) {
        var gs = require('../network/game-server')
        gs.nickName = newName
        try { wx.setStorageSync('wxNickName', newName) } catch (e) {}
        self.render()
        // 简易 toast
        var ctx = self.ctx
        var W = screenWidth
        var H = screenHeight
        var tw = rpx(160)
        var th = rpx(30)
        drawRoundRect(ctx, (W - tw) / 2, H * 0.4, tw, th, rpx(8), { fill: 'rgba(0,0,0,0.8)' })
        drawText(ctx, 'ID已修改为: ' + newName, W / 2, H * 0.4 + th / 2, {
          fontSize: rpx(11), color: '#ffffff', textAlign: 'center', textBaseline: 'middle'
        })
        setTimeout(function () { self.render() }, 1500)
      }
    }
    self._waitingNameEdit = false
  }
  wx.onKeyboardConfirm(this._onKbConfirm)

  this._onKbComplete = function () {
    self._waitingNameEdit = false
  }
  wx.onKeyboardComplete && wx.onKeyboardComplete(this._onKbComplete)
}

HomeScene.prototype.handleTouch = function (x, y) {
  for (var i = 0; i < this.touchAreas.length; i++) {
    if (hitTest(x, y, this.touchAreas[i])) {
      this._onAction(this.touchAreas[i])
      return
    }
  }
  for (var j = 0; j < this.tabItems.length; j++) {
    if (hitTest(x, y, this.tabItems[j])) {
      this.activeTab = this.tabItems[j].index
      this.render()
      return
    }
  }
}

HomeScene.prototype._onAction = function (area) {
  var RoomScene = require('./room')
  var FindRoomScene = require('./find-room')
  var roomRegistry = require('../network/room-registry')
  var self = this

  function getGameScene(gameType) {
    if (gameType === 'brass') return require('./brass-game')
    return require('./game')
  }

  switch (area.action) {
    case 'enterGame':
      if (!this.sceneManager) break
      // 检查是否有活跃的房间/游戏
      var activeRoom = null
      try { activeRoom = wx.getStorageSync('activeRoom_' + area.gameType) } catch (e) {}

      if (activeRoom && activeRoom.roomId) {
        // 云端验证房间是否还存在
        roomRegistry.findRoom(activeRoom.roomId)
          .then(function (room) {
            if (room && !room.closed) {
              if (room.gameStarted && room.gameParams) {
                // 游戏进行中 → 直接跳入游戏（重连模式）
                var GameScene = getGameScene(area.gameType)
                var gameServer = require('../network/game-server')
                var myId = gameServer.clientId || (activeRoom.isHost ? room.gameParams.players[0].clientId : '')
                // 尝试从 gameParams.players 中找到自己
                if (!myId && room.gameParams.players) {
                  for (var pi = 0; pi < room.gameParams.players.length; pi++) {
                    if (!room.gameParams.players[pi].isAI) {
                      myId = room.gameParams.players[pi].clientId
                      break
                    }
                  }
                }
                self.sceneManager.pushScene(GameScene, {
                  players: room.gameParams.players,
                  settings: room.gameParams.settings || room.settings,
                  roomId: activeRoom.roomId,
                  gameType: area.gameType,
                  customPool: room.gameParams.customPool || null,
                  myClientId: myId,
                  isRejoin: true
                })
              } else {
                // 房间存在但游戏未开始 → 跳回房间
                self.sceneManager.pushScene(RoomScene, {
                  isHost: activeRoom.isHost,
                  gameType: area.gameType,
                  joinRoomId: activeRoom.roomId,
                  joinRoomData: room
                })
              }
            } else {
              // 房间已过期/关闭
              try { wx.removeStorageSync('activeRoom_' + area.gameType) } catch (e) {}
              self.sceneManager.pushScene(RoomScene, { isHost: true, gameType: area.gameType })
            }
          })
          .catch(function () {
            try { wx.removeStorageSync('activeRoom_' + area.gameType) } catch (e) {}
            self.sceneManager.pushScene(RoomScene, { isHost: true, gameType: area.gameType })
          })
      } else {
        // 没有活跃房间，正常创建
        this.sceneManager.pushScene(RoomScene, { isHost: true, gameType: area.gameType })
      }
      break
    case 'findRoomGeneral':
      if (this.sceneManager) {
        this.sceneManager.pushScene(FindRoomScene, {})
      }
      break
    case 'editName':
      var gameServerRef = require('../network/game-server')
      var currentName = gameServerRef.nickName || ''
      wx.showKeyboard({
        defaultValue: currentName,
        maxLength: 12,
        multiple: false,
        confirmHold: false,
        confirmType: 'done'
      })
      self._waitingNameEdit = true
      break
    case 'tutorial':
      console.log('=> 新手教学')
      break
  }
}

HomeScene.prototype.destroy = function () {
  if (this._onTouchEnd) {
    wx.offTouchEnd(this._onTouchEnd)
  }
  wx.offKeyboardConfirm()
  wx.offKeyboardComplete && wx.offKeyboardComplete()
}

module.exports = HomeScene
