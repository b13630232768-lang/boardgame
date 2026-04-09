/**
 * 寻找房间场景 - 输入房间号加入房间
 */
var layout = require('../common/layout')
var ui = require('../common/ui')
var roomRegistry = require('../network/room-registry')

var rpx = layout.rpx
var screenWidth = layout.screenWidth
var screenHeight = layout.screenHeight
var safeTop = layout.safeTop

var drawRoundRect = ui.drawRoundRect
var drawButton = ui.drawButton
var drawText = ui.drawText
var drawCircle = ui.drawCircle
var hitTest = ui.hitTest

var T = safeTop + 5

var COLORS = {
  bg: '#dfe6ed',
  panelBg: '#ffffff',
  inputBg: '#f5f5f5',
  inputActive: '#ffffff',
  inputBorder: '#cccccc',
  inputActiveBorder: '#5a9adf',
  darkText: '#1a1a2e',
  lightText: '#8899aa',
  accent: '#5a9adf',
  btnJoin: '#3a7a5a',
  btnJoinText: '#ffffff',
  errorText: '#e74c3c',
  successText: '#27ae60'
}

function FindRoomScene(ctx, canvas, sceneManager, params) {
  params = params || {}
  this.ctx = ctx
  this.canvas = canvas
  this.sceneManager = sceneManager
  this.sceneParams = params
  this._SceneClass = FindRoomScene

  this.touchAreas = []
  this.inputValue = ''       // 输入的房间号
  this.inputActive = false
  this.statusMsg = ''        // 查找结果提示
  this.statusColor = COLORS.lightText
  this.foundRoom = null      // 找到的房间数据
  this.gameType = params.gameType || 'decrypto'

  // 数字键盘
  this.numKeys = ['1','2','3','4','5','6','7','8','9','','0','<']

  this.render()
  this.bindEvents()
}

// ========== 渲染 ==========

FindRoomScene.prototype.render = function () {
  var ctx = this.ctx
  var W = screenWidth
  var H = screenHeight

  ctx.clearRect(0, 0, W, H)
  this.touchAreas = []

  // 背景
  ctx.fillStyle = COLORS.bg
  ctx.fillRect(0, 0, W, H)

  this.drawHeader(ctx, W)
  this.drawInputPanel(ctx, W)
  this.drawNumpad(ctx, W)
  this.drawResult(ctx, W)
}

// ========== 顶部 ==========

FindRoomScene.prototype.drawHeader = function (ctx, W) {
  var y = T + rpx(15)

  // 返回按钮
  drawCircle(ctx, rpx(28), y + rpx(16), rpx(16), {
    fill: '#c8d0d8', stroke: '#b0b8c0', lineWidth: rpx(1)
  })
  ctx.save()
  ctx.fillStyle = '#555566'
  ctx.font = 'bold ' + rpx(16) + 'px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('←', rpx(28), y + rpx(16))
  ctx.restore()
  this.touchAreas.push({ x: rpx(12), y: y, width: rpx(32), height: rpx(32), action: 'back' })

  // 标题
  drawText(ctx, '寻找房间', W / 2, y + rpx(16), {
    fontSize: rpx(20), color: COLORS.darkText, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
}

// ========== 输入面板 ==========

FindRoomScene.prototype.drawInputPanel = function (ctx, W) {
  var panelX = rpx(20)
  var panelY = T + rpx(65)
  var panelW = W - rpx(40)
  var panelH = rpx(120)

  drawRoundRect(ctx, panelX, panelY, panelW, panelH, rpx(12), {
    fill: COLORS.panelBg,
    shadow: { color: 'rgba(0,0,0,0.1)', blur: rpx(8), offsetY: rpx(3) }
  })

  // 提示文字
  drawText(ctx, '输入房间号加入游戏', panelX + panelW / 2, panelY + rpx(20), {
    fontSize: rpx(13), color: COLORS.lightText,
    textAlign: 'center', textBaseline: 'middle'
  })

  // 房间号显示区 — 5位数字格子
  var digitCount = 5
  var digitW = rpx(36)
  var digitH = rpx(44)
  var digitGap = rpx(8)
  var totalDigitW = digitCount * digitW + (digitCount - 1) * digitGap
  var startX = panelX + (panelW - totalDigitW) / 2
  var digitY = panelY + rpx(42)

  for (var i = 0; i < digitCount; i++) {
    var dx = startX + i * (digitW + digitGap)
    var ch = this.inputValue.charAt(i) || ''
    var hasCursor = (i === this.inputValue.length && this.inputValue.length < digitCount)

    drawRoundRect(ctx, dx, digitY, digitW, digitH, rpx(6), {
      fill: ch ? '#eef3f8' : COLORS.inputBg,
      stroke: hasCursor ? COLORS.inputActiveBorder : (ch ? COLORS.accent : '#dddddd'),
      lineWidth: rpx(hasCursor ? 2 : 1)
    })

    if (ch) {
      drawText(ctx, ch, dx + digitW / 2, digitY + digitH / 2, {
        fontSize: rpx(22), color: COLORS.darkText, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })
    } else if (hasCursor) {
      // 光标闪烁线
      ctx.save()
      ctx.fillStyle = COLORS.accent
      ctx.fillRect(dx + digitW / 2 - rpx(1), digitY + rpx(10), rpx(2), digitH - rpx(20))
      ctx.restore()
    }
  }

  // # 前缀
  drawText(ctx, '#', startX - rpx(18), digitY + digitH / 2, {
    fontSize: rpx(22), color: COLORS.lightText, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
}

// ========== 数字键盘 ==========

FindRoomScene.prototype.drawNumpad = function (ctx, W) {
  var padY = T + rpx(200)
  var cols = 3
  var rows = 4
  var btnW = rpx(80)
  var btnH = rpx(44)
  var gapX = rpx(12)
  var gapY = rpx(10)
  var totalW = cols * btnW + (cols - 1) * gapX
  var startX = (W - totalW) / 2

  for (var i = 0; i < this.numKeys.length; i++) {
    var key = this.numKeys[i]
    if (!key) continue

    var col = i % cols
    var row = Math.floor(i / cols)
    var bx = startX + col * (btnW + gapX)
    var by = padY + row * (btnH + gapY)

    var isDelete = (key === '<')
    var bgColor = isDelete ? '#e8d0d0' : '#ffffff'
    var textColor = isDelete ? '#c0392b' : COLORS.darkText

    drawRoundRect(ctx, bx, by, btnW, btnH, rpx(8), {
      fill: bgColor, stroke: '#d0d5da', lineWidth: rpx(1)
    })

    var displayKey = isDelete ? '⌫' : key
    drawText(ctx, displayKey, bx + btnW / 2, by + btnH / 2, {
      fontSize: rpx(isDelete ? 18 : 20), color: textColor, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })

    this.touchAreas.push({
      x: bx, y: by, width: btnW, height: btnH,
      action: 'numKey', key: key
    })
  }

  // 查找按钮
  var joinY = padY + rows * (btnH + gapY) + rpx(10)
  var joinW = totalW
  var joinH = rpx(48)

  var canJoin = this.inputValue.length === 5
  drawButton(ctx, startX, joinY, joinW, joinH, '查找并加入', {
    fill: canJoin ? COLORS.btnJoin : '#aabbaa',
    stroke: canJoin ? '#2a6a4a' : '#88aa88',
    lineWidth: rpx(1.5),
    fontSize: rpx(18), fontColor: COLORS.btnJoinText, fontWeight: 'bold', radius: rpx(10)
  })

  if (canJoin) {
    this.touchAreas.push({
      x: startX, y: joinY, width: joinW, height: joinH,
      action: 'findRoom'
    })
  }

  // 创建房间按钮
  var createY = joinY + joinH + rpx(12)
  drawButton(ctx, startX, createY, joinW, rpx(42), '创建房间', {
    fill: '#3a5068', stroke: '#2a4058', lineWidth: rpx(1.5),
    fontSize: rpx(16), fontColor: '#ffffff', fontWeight: 'bold', radius: rpx(10)
  })
  this.touchAreas.push({
    x: startX, y: createY, width: joinW, height: rpx(42),
    action: 'createRoom'
  })
}

// ========== 查找结果 ==========

FindRoomScene.prototype.drawResult = function (ctx, W) {
  if (!this.statusMsg) return

  var y = T + rpx(460)
  drawText(ctx, this.statusMsg, W / 2, y, {
    fontSize: rpx(14), color: this.statusColor, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  // 如果找到房间，显示房间信息和加入按钮
  if (this.foundRoom) {
    var info = this.foundRoom
    var playerCount = info.players ? info.players.length : 0
    drawText(ctx, '房主: ' + info.host + '  |  人数: ' + playerCount, W / 2, y + rpx(22), {
      fontSize: rpx(12), color: COLORS.lightText,
      textAlign: 'center', textBaseline: 'middle'
    })
  }
}

// ========== 触摸事件 ==========

FindRoomScene.prototype.bindEvents = function () {
  var self = this
  this._onTouchEnd = function (e) {
    if (!e.touches.length && e.changedTouches.length) {
      var touch = e.changedTouches[0]
      self.handleTouch(touch.clientX, touch.clientY)
    }
  }
  wx.onTouchEnd(this._onTouchEnd)

  // PC键盘支持（模拟器/PC端小键盘）
  this._onKeyDown = function (e) {
    var key = e.key || ''
    var code = e.code || ''
    // 数字键 0-9（主键盘和小键盘）
    if (key >= '0' && key <= '9') {
      self.onNumKey(key)
    } else if (code.indexOf('Numpad') === 0 && key >= '0' && key <= '9') {
      self.onNumKey(key)
    } else if (key === 'Backspace' || key === 'Delete') {
      self.onNumKey('<')
    } else if (key === 'Enter') {
      if (self.inputValue.length === 5) {
        self.doFindRoom()
      }
    }
  }
  wx.onKeyDown && wx.onKeyDown(this._onKeyDown)
}

FindRoomScene.prototype.handleTouch = function (x, y) {
  for (var i = 0; i < this.touchAreas.length; i++) {
    if (hitTest(x, y, this.touchAreas[i])) {
      this.onAction(this.touchAreas[i])
      return
    }
  }
}

FindRoomScene.prototype.onAction = function (area) {
  switch (area.action) {
    case 'back':
      if (this.sceneManager && this.sceneManager.canGoBack()) {
        this.sceneManager.popScene()
      }
      break

    case 'numKey':
      this.onNumKey(area.key)
      break

    case 'findRoom':
      this.doFindRoom()
      break

    case 'createRoom':
      var RoomScene = require('./room')
      if (this.sceneManager) {
        this.sceneManager.pushScene(RoomScene, { isHost: true, gameType: this.gameType })
      }
      break
  }
}

FindRoomScene.prototype.onNumKey = function (key) {
  if (key === '<') {
    if (this.inputValue.length > 0) {
      this.inputValue = this.inputValue.slice(0, -1)
    }
  } else {
    // 输入数字，最多5位
    if (this.inputValue.length < 5) {
      this.inputValue += key
    }
  }
  this.statusMsg = ''
  this.foundRoom = null
  this.render()
}

FindRoomScene.prototype.doFindRoom = function () {
  var roomId = '#' + this.inputValue
  var self = this

  this.statusMsg = '正在查找...'
  this.statusColor = COLORS.lightText
  this.foundRoom = null
  this.render()

  roomRegistry.findRoom(roomId)
    .then(function (room) {
      if (room) {
        self.statusMsg = '找到房间！正在加入...'
        self.statusColor = COLORS.successText
        self.foundRoom = room
        self.render()

        var RoomScene = require('./room')
        setTimeout(function () {
          self.sceneManager.pushScene(RoomScene, {
            isHost: false,
            joinRoomId: roomId,
            joinRoomData: room
          })
        }, 500)
      } else {
        self.statusMsg = '未找到房间 ' + roomId
        self.statusColor = COLORS.errorText
        self.foundRoom = null
        self.render()
      }
    })
    .catch(function (e) {
      self.statusMsg = '查找失败，请重试'
      self.statusColor = COLORS.errorText
      self.render()
    })
}

// ========== 销毁 ==========

FindRoomScene.prototype.destroy = function () {
  if (this._onTouchEnd) wx.offTouchEnd(this._onTouchEnd)
  if (this._onKeyDown && wx.offKeyDown) wx.offKeyDown(this._onKeyDown)
}

module.exports = FindRoomScene
