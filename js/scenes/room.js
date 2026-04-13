/**
 * 房间场景 - 接入微信联机对战引擎
 */
var layout = require('../common/layout')
var ui = require('../common/ui')
var gameServer = require('../network/game-server')
var roomRegistry = require('../network/room-registry')

function getGameScene(gameType) {
  if (gameType === 'brass') return require('./brass-game')
  return require('./game')  // 默认截码战
}

var rpx = layout.rpx
var screenWidth = layout.screenWidth
var screenHeight = layout.screenHeight

var drawRoundRect = ui.drawRoundRect
var drawButton = ui.drawButton
var drawText = ui.drawText
var drawCircle = ui.drawCircle
var hitTest = ui.hitTest

var COLORS = {
  bg: '#dfe6ed',
  bannerBg: '#f5eedd',
  bannerBorder: '#c8b88a',
  bannerText: '#2c2c2c',
  settingLabel: '#2c3e50',
  settingValueBg: '#3d4f5f',
  settingValueText: '#ffffff',
  playerAreaBg: '#e8edf2',
  playerSlotBg: '#2a2a3a',
  playerSlotText: '#aabbcc',
  hostBadge: '#e67e22',
  hostSlotBg: '#c0695a',
  btnWhiteBg: '#ffffff',
  btnWhiteText: '#2c3e50',
  btnRedBg: '#e74c3c',
  btnRedText: '#ffffff',
  accent: '#00e5ff',
  toastBg: 'rgba(0,0,0,0.7)',
  toastText: '#ffffff'
}

function RoomScene(ctx, canvas, sceneManager, params) {
  params = params || {}
  this.ctx = ctx
  this.canvas = canvas
  this.sceneManager = sceneManager
  this.sceneParams = params
  this._SceneClass = RoomScene

  this.isHost = params.isHost !== undefined ? params.isHost : true
  this.gameType = params.gameType || 'decrypto'
  this.roomId = ''
  this.accessInfo = ''
  this.isConnected = false

  // 根据游戏类型设置默认参数
  if (this.gameType === 'brass') {
    this.settings = {
      privacy: { label: '隐私模式', value: '私密游戏', options: ['私密游戏', '公开游戏'] },
      maxPlayers: { label: '玩家人数', value: '2', options: ['2', '3', '4'] }
    }
  } else {
    this.settings = {
      privacy: { label: '隐私模式', value: '私密游戏', options: ['私密游戏', '公开游戏'] },
      teamMode: { label: '组队模式', value: '固定组队', options: ['固定组队', '随机组队'] },
      maxPlayers: { label: '最大人数', value: '4', options: ['4', '6', '8'] },
      roundTime: { label: '回合时间', value: '180s', options: ['60s', '120s', '180s', '300s'] },
      endRound: { label: '结束轮次', value: '8', options: ['4', '6', '8', '10'] },
      missLimit: { label: '失误上限', value: '2', options: ['2', '3', '4', '5', '6', '8'] }
    }
  }

  // 从本地存储恢复设置
  this._loadLocalSettings()

  // 房主默认占第一个座位；加入者先空着等同步
  if (this.isHost) {
    var hostName = gameServer.nickName || '玩家'
    this.players = [{
      clientId: gameServer.clientId || 'host_' + Date.now(),
      name: hostName,
      isHost: true,
      isAI: false,
      avatar: null
    }]
  } else if (params.joinRoomData) {
    // 通过房间号加入 — 从房间注册表拿玩家列表，并把自己加进去
    this.roomId = params.joinRoomId || ''
    this.myClientId = gameServer.clientId || 'guest_' + Date.now()
    var existingPlayers = params.joinRoomData.players ? params.joinRoomData.players.slice() : []
    var maxP = parseInt(this.settings.maxPlayers.value)
    if (existingPlayers.length < maxP) {
      var guestName = gameServer.nickName || ('玩家' + (existingPlayers.length + 1))
      existingPlayers.push({
        clientId: this.myClientId,
        name: guestName,
        isHost: false,
        isAI: false,
        avatar: null
      })
    }
    this.players = existingPlayers
    // 同步设置
    if (params.joinRoomData.settings) {
      this.settings = params.joinRoomData.settings
    }
    // 写入云端，让房主能同步到
    roomRegistry.updateRoom(this.roomId, { players: this.players })
  } else {
    this.players = []
  }
  this.toastMsg = ''
  this.toastTimer = null
  this.touchAreas = []
  this._playerAreaBottom = rpx(440)

  // 自定义词库（截码战用，从本地存储恢复）
  this.customPool = null
  this.selectedCategories = null
  this.showWordPoolEditor = false
  this._wpScrollY = 0

  this._initNetwork(params)
  this._bindNetworkEvents()

  this.render()
  this.bindEvents()
}

// ========== 联机 ==========

/**
 * 生成本地房间号（纯数字）
 */
function generateLocalRoomId() {
  var id = '#'
  for (var i = 0; i < 5; i++) {
    id += Math.floor(Math.random() * 10)
  }
  return id
}

RoomScene.prototype._initNetwork = function (params) {
  var self = this
  if (params.joinRoomId) {
    // 通过房间号加入，已在构造函数中处理
    this.showToast('已加入房间 ' + params.joinRoomId)
    // B玩家也启动云端轮询，同步房主的操作
    this._startCloudSync()
    return
  }
  if (params.roomData) {
    this._onRoomJoined(params.roomData)
  } else if (this.isHost) {
    // 尝试联机创建房间，失败则走本地模式
    if (gameServer.isLoggedIn) {
      this.showToast('正在创建房间...')
      var maxNum = parseInt(this.settings.maxPlayers.value)
      gameServer.createRoom({ maxMemberNum: maxNum, startPercent: 0 })
        .then(function (roomData) {
          self._onRoomJoined(roomData)
          self.showToast('房间创建成功！')
        })
        .catch(function (e) {
          console.warn('[房间] 联机创建失败，使用本地模式', e)
          self._initLocalRoom()
        })
    } else {
      // 联机服务未登录，直接本地模式
      this._initLocalRoom()
    }
  }
}

/**
 * 本地模式初始化房间（无需联机服务）
 */
RoomScene.prototype._initLocalRoom = function () {
  this.roomId = generateLocalRoomId()
  this.isConnected = false
  // 注册到云端房间表
  roomRegistry.registerRoom(this.roomId, {
    host: this.players[0] ? this.players[0].name : '玩家',
    players: this.players,
    settings: this.settings
  })
  // 启动云端轮询同步
  this._startCloudSync()
  this.render()
}

/**
 * 启动云端轮询 — 每2秒从云数据库拉取房间最新状态
 */
RoomScene.prototype._startCloudSync = function () {
  var self = this
  if (this._cloudSyncTimer) clearInterval(this._cloudSyncTimer)

  this._lastPlayerCount = this.players.length

  this._cloudSyncTimer = setInterval(function () {
    if (!self.roomId) return

    roomRegistry.findRoom(self.roomId)
      .then(function (room) {
        if (!room || room.closed) return

        var cloudPlayers = room.players || []

        // 本地刚做了修改（添加AI等），跳过2秒内的云端覆盖
        var localChangeCooldown = self._localChangeTs && (Date.now() - self._localChangeTs < 2000)

        // 同步玩家列表（云端有变化时更新，但本地修改冷却期内不覆盖）
        if (!localChangeCooldown && cloudPlayers.length !== self.players.length) {
          console.log('[房间] 云端同步：玩家变化', self.players.length, '->', cloudPlayers.length)
          self.players = cloudPlayers
          self.render()
        }

        // 非房主同步设置
        if (!self.isHost && room.settings) {
          var changed = false
          var keys = Object.keys(room.settings)
          for (var i = 0; i < keys.length; i++) {
            var k = keys[i]
            if (self.settings[k] && room.settings[k] &&
                self.settings[k].value !== room.settings[k].value) {
              self.settings[k].value = room.settings[k].value
              changed = true
            }
          }
          if (changed) self.render()
        }

        // 检查是否游戏已开始（房主点了开始游戏）
        if (room.gameStarted && room.gameParams && !self.isHost) {
          console.log('[房间] 检测到游戏已开始，准备跳转')
          clearInterval(self._cloudSyncTimer)
          var GameScene = getGameScene(self.gameType)
          var myParams = {
            players: room.gameParams.players,
            settings: room.gameParams.settings,
            roomId: room.gameParams.roomId || room.roomId,
            myClientId: self.myClientId || room.gameParams.players[room.gameParams.players.length - 1].clientId
          }
          console.log('[房间] 游戏参数:', JSON.stringify(myParams).substring(0, 200))
          self.sceneManager.pushScene(GameScene, myParams)
        }
      })
      .catch(function () {})
  }, 500)
}

RoomScene.prototype._onRoomJoined = function (roomData) {
  this.isConnected = true
  this.accessInfo = roomData.accessInfo || ''
  if (this.accessInfo) {
    this.roomId = '#' + this.accessInfo.slice(-5)
  }
  this._syncPlayers(roomData)
  this.render()
}

RoomScene.prototype._syncPlayers = function (roomData) {
  var memberList = (roomData.roomInfo && roomData.roomInfo.memberList) || []
  var ownerId = (roomData.roomInfo && roomData.roomInfo.owner) || ''

  // 保留本地 AI 玩家
  var aiPlayers = this.players.filter(function (p) { return p.isAI })

  // 同步真人玩家
  var realPlayers = memberList.map(function (member) {
    return {
      clientId: member.clientId,
      name: (member.userInfo && member.userInfo.nickName) || '玩家',
      avatar: (member.userInfo && member.userInfo.avatarUrl) || null,
      isHost: member.clientId === ownerId,
      isAI: false
    }
  })

  // 如果联机没返回成员但房主在线，保留房主
  if (realPlayers.length === 0 && this.isHost) {
    var hostNameSync = gameServer.nickName || '玩家'
    realPlayers = [{
      clientId: gameServer.clientId || 'host_' + Date.now(),
      name: hostNameSync,
      isHost: true,
      isAI: false,
      avatar: null
    }]
  }

  // 合并：真人在前，AI在后
  this.players = realPlayers.concat(aiPlayers)
}

RoomScene.prototype._bindNetworkEvents = function () {
  var self = this

  this._onRoomInfoChange = function (data) {
    self._syncPlayers(data)
    self.render()
  }
  gameServer.on('roomInfoChange', this._onRoomInfoChange)

  this._onGameStart = function () {
    // 非房主：等gameInit广播后再跳场景
    if (!self.isHost) {
      self.showToast('游戏即将开始...')
    }
  }
  gameServer.on('gameStart', this._onGameStart)

  this._onBeKickedOut = function () {
    self.showToast('你被踢出了房间')
    setTimeout(function () {
      if (self.sceneManager && self.sceneManager.canGoBack()) {
        self.sceneManager.popScene()
      }
    }, 1500)
  }
  gameServer.on('beKickedOut', this._onBeKickedOut)

  this._onDisconnect = function () {
    self.showToast('网络断开，正在重连...')
    gameServer.reconnect()
      .then(function () { self.showToast('重连成功') })
      .catch(function () { self.showToast('重连失败') })
  }
  gameServer.on('disconnect', this._onDisconnect)

  this._onBroadcast = function (data) {
    if (data.type === 'settingsUpdate' && !self.isHost) {
      self.settings = data.settings
      self.render()
    } else if (data.type === 'gameInit' && !self.isHost) {
      // 非房主收到游戏初始化数据，跳入游戏
      var GameScene = getGameScene(self.gameType)
      self.sceneManager.pushScene(GameScene, {
        players: data.data.players || data.players || self.players,
        settings: data.data.settings || data.settings || self.settings,
        myClientId: gameServer.clientId
      })
    }
  }
  gameServer.on('broadcast', this._onBroadcast)
}

// ========== 渲染 ==========

RoomScene.prototype.render = function () {
  var ctx = this.ctx
  var W = screenWidth
  var H = screenHeight

  ctx.clearRect(0, 0, W, H)
  this.touchAreas = []

  this.drawBackground(ctx, W, H)
  this.drawHeader(ctx, W)
  this.drawRoomBanner(ctx, W)
  this.drawSettings(ctx, W)
  this.drawPlayerArea(ctx, W)
  this.drawBottomButtons(ctx, W, H)
  this.drawChatIcon(ctx, W, H)

  if (this.showWordPoolEditor) {
    this.touchAreas = []  // 编辑器打开时清除底层触摸区域
    this.drawWordPoolEditor(ctx, W, H)
  }

  if (this.toastMsg) {
    this.drawToast(ctx, W, H)
  }
}

RoomScene.prototype.drawBackground = function (ctx, W, H) {
  ctx.save()
  ctx.fillStyle = COLORS.bg
  ctx.fillRect(0, 0, W, H)
  ctx.restore()
}

RoomScene.prototype.drawHeader = function (ctx, W) {
  var y = rpx(35)
  var iconSize = rpx(32)
  var gap = rpx(12)
  var startX = rpx(16)
  var self = this

  var icons = [
    { symbol: '←', action: 'back' },
    { symbol: '↻', action: 'refresh' }
  ]

  icons.forEach(function (icon, i) {
    var ix = startX + i * (iconSize + gap)

    drawCircle(ctx, ix + iconSize / 2, y + iconSize / 2, iconSize / 2, {
      fill: '#c8d0d8', stroke: '#b0b8c0', lineWidth: rpx(1)
    })

    ctx.save()
    ctx.fillStyle = '#555566'
    ctx.font = 'bold ' + rpx(16) + 'px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(icon.symbol, ix + iconSize / 2, y + iconSize / 2)
    ctx.restore()

    self.touchAreas.push({ x: ix, y: y, width: iconSize, height: iconSize, action: icon.action })
  })
}

RoomScene.prototype.drawRoomBanner = function (ctx, W) {
  var bannerH = rpx(48)
  var bannerY = rpx(80)
  var bannerX = rpx(30)
  var bannerW = W - rpx(60)

  drawRoundRect(ctx, bannerX, bannerY, bannerW, bannerH, rpx(8), {
    fill: COLORS.bannerBg, stroke: COLORS.bannerBorder, lineWidth: rpx(1.5)
  })

  var displayId = this.roomId || '连接中...'
  drawText(ctx, '房间 ' + displayId, bannerX + bannerW / 2, bannerY + bannerH / 2, {
    fontSize: rpx(22), color: COLORS.bannerText, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  // 复制提示小图标
  if (this.roomId) {
    drawText(ctx, '点击复制', bannerX + bannerW - rpx(40), bannerY + bannerH / 2, {
      fontSize: rpx(9), color: '#999999',
      textAlign: 'center', textBaseline: 'middle'
    })
    this.touchAreas.push({
      x: bannerX, y: bannerY, width: bannerW, height: bannerH,
      action: 'copyRoomId'
    })
  }
}

RoomScene.prototype.drawSettings = function (ctx, W) {
  var startY = rpx(145)
  var settingKeys = Object.keys(this.settings)
  var count = settingKeys.length
  var totalW = W - rpx(32)
  var itemW = totalW / count
  var startX = rpx(16)
  var self = this

  settingKeys.forEach(function (key, i) {
    var setting = self.settings[key]
    var cx = startX + i * itemW + itemW / 2

    drawText(ctx, setting.label, cx, startY, {
      fontSize: rpx(11), color: COLORS.settingLabel, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'top'
    })

    var valW = rpx(58)
    var valH = rpx(28)
    var valX = cx - valW / 2
    var valY = startY + rpx(20)

    drawRoundRect(ctx, valX, valY, valW, valH, rpx(6), {
      fill: COLORS.settingValueBg, stroke: '#556677', lineWidth: rpx(1)
    })

    drawText(ctx, setting.value, cx, valY + valH / 2, {
      fontSize: rpx(11), color: COLORS.settingValueText, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })

    if (self.isHost) {
      self.touchAreas.push({ x: valX, y: valY, width: valW, height: valH, action: 'setting', settingKey: key })
    }
  })
}

RoomScene.prototype.drawPlayerArea = function (ctx, W) {
  var areaX = rpx(16)
  var areaY = rpx(210)
  var areaW = W - rpx(32)
  var maxPlayers = parseInt(this.settings.maxPlayers.value)
  var cols = 2
  var rows = Math.ceil(maxPlayers / cols)
  var slotMargin = rpx(10)
  var slotH = rpx(55)
  var areaH = slotMargin + rows * (slotH + slotMargin)
  var slotW = (areaW - slotMargin * 3) / 2
  var slotR = rpx(12)
  var self = this

  drawRoundRect(ctx, areaX, areaY, areaW, areaH, rpx(14), {
    fill: COLORS.playerAreaBg, stroke: '#ccd5de', lineWidth: rpx(1)
  })

  for (var i = 0; i < maxPlayers; i++) {
    var col = i % cols
    var row = Math.floor(i / cols)
    var sx = areaX + slotMargin + col * (slotW + slotMargin)
    var sy = areaY + slotMargin + row * (slotH + slotMargin)

    // 固定组队模式下，前半红队，后半蓝队
    var isFixedTeam = self.settings.teamMode && self.settings.teamMode.value === '固定组队'
    var halfCount = Math.ceil(maxPlayers / 2)
    var isTeamA = i < halfCount

    var player = this.players[i]

    if (player) {
      var isHost = player.isHost
      var isAI = player.isAI

      // 确定槽位背景色
      var slotBg, slotStroke
      if (isFixedTeam) {
        // 固定组队：直接用队伍颜色做整个槽位背景
        slotBg = isTeamA ? '#c0695a' : '#4a7a8a'
        slotStroke = isTeamA ? '#a05540' : '#3a6a7a'
      } else {
        // 随机组队/其他：原始配色
        slotBg = isHost ? COLORS.hostSlotBg : (isAI ? '#2a5a3a' : COLORS.playerSlotBg)
        slotStroke = isHost ? '#a05540' : '#3a3a5a'
      }

      drawRoundRect(ctx, sx, sy, slotW, slotH, slotR, {
        fill: slotBg, stroke: slotStroke, lineWidth: rpx(1.5)
      })

      var avatarR = rpx(16)
      var avatarX = sx + rpx(15) + avatarR
      var avatarY = sy + slotH / 2

      drawCircle(ctx, avatarX, avatarY, avatarR, { fill: '#e0e0e0', stroke: '#cccccc', lineWidth: rpx(1) })

      ctx.save()
      ctx.fillStyle = '#999999'
      ctx.beginPath()
      ctx.arc(avatarX, avatarY - rpx(4), rpx(5), 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(avatarX, avatarY + rpx(8), rpx(8), Math.PI, 0)
      ctx.fill()
      ctx.restore()

      drawText(ctx, player.name, avatarX + avatarR + rpx(10), avatarY, {
        fontSize: rpx(15), color: '#ffffff', fontWeight: 'bold', textBaseline: 'middle'
      })

      // AI 标记
      if (isAI) {
        drawText(ctx, 'AI', sx + slotW - rpx(25), sy + rpx(8), {
          fontSize: rpx(10), color: '#aaffaa', fontWeight: 'bold'
        })
      }

      if (isHost) {
        var badgeW = rpx(32)
        var badgeH = rpx(16)
        var badgeX = sx + slotW / 2 - badgeW / 2 + rpx(20)
        var badgeY = sy - rpx(5)
        drawRoundRect(ctx, badgeX, badgeY, badgeW, badgeH, rpx(4), { fill: COLORS.hostBadge })
        drawText(ctx, '房主', badgeX + badgeW / 2, badgeY + badgeH / 2, {
          fontSize: rpx(9), color: '#ffffff', fontWeight: 'bold',
          textAlign: 'center', textBaseline: 'middle'
        })
      }
    } else {
      // 空位：固定组队也用队伍颜色（暗色版）
      var emptyBg, emptyStroke
      if (isFixedTeam) {
        emptyBg = isTeamA ? '#5a3a30' : '#2a4a52'
        emptyStroke = isTeamA ? '#7a4a3a' : '#3a5a6a'
      } else {
        emptyBg = COLORS.playerSlotBg
        emptyStroke = '#3a3a5a'
      }

      drawRoundRect(ctx, sx, sy, slotW, slotH, slotR, {
        fill: emptyBg, stroke: emptyStroke, lineWidth: rpx(1.5)
      })

      var plusR = rpx(16)
      var plusX = sx + rpx(15) + plusR
      var plusY = sy + slotH / 2

      drawCircle(ctx, plusX, plusY, plusR, { fill: '#3a4a5a', stroke: '#5a6a7a', lineWidth: rpx(1.5) })

      ctx.save()
      ctx.strokeStyle = '#8899aa'
      ctx.lineWidth = rpx(2.5)
      ctx.beginPath()
      ctx.moveTo(plusX - rpx(7), plusY)
      ctx.lineTo(plusX + rpx(7), plusY)
      ctx.moveTo(plusX, plusY - rpx(7))
      ctx.lineTo(plusX, plusY + rpx(7))
      ctx.stroke()
      ctx.restore()

      drawText(ctx, '空位  点击邀请', plusX + plusR + rpx(8), plusY, {
        fontSize: rpx(13), color: COLORS.playerSlotText, textBaseline: 'middle'
      })

      self.touchAreas.push({ x: sx, y: sy, width: slotW, height: slotH, action: 'invite', slotIndex: i })
    }
  }

  this._playerAreaBottom = areaY + areaH
}

RoomScene.prototype.drawBottomButtons = function (ctx, W, H) {
  var btnMargin = rpx(16)
  var gap = rpx(12)
  var bottomY = this._playerAreaBottom + rpx(20)

  if (this.isHost) {
    // 房主按钮布局
    var leftBtnW = (W - btnMargin * 2 - gap) * 0.45
    var rightBtnW = (W - btnMargin * 2 - gap) * 0.55
    var leftBtnH = rpx(38)
    var leftX = btnMargin
    var rightX = leftX + leftBtnW + gap

    // 添加AI
    drawButton(ctx, leftX, bottomY, leftBtnW, leftBtnH, '添加AI', {
      fill: '#3a5068', stroke: '#2a4058', lineWidth: rpx(1.5),
      fontSize: rpx(14), fontColor: '#ffffff', fontWeight: 'bold', radius: rpx(10)
    })
    this.touchAreas.push({ x: leftX, y: bottomY, width: leftBtnW, height: leftBtnH, action: 'addAI' })

    // 编辑词库（仅截码战）
    var row2Y = bottomY + leftBtnH + gap
    if (this.gameType === 'decrypto') {
      var poolLabel = this.customPool ? '词库(自定义)' : '编辑词库'
      drawButton(ctx, leftX, row2Y, leftBtnW, leftBtnH, poolLabel, {
        fill: this.customPool ? '#4a6848' : '#5a5068',
        stroke: this.customPool ? '#3a5838' : '#4a4058',
        lineWidth: rpx(1.5),
        fontSize: rpx(13), fontColor: '#ffffff', fontWeight: 'bold', radius: rpx(10)
      })
      this.touchAreas.push({ x: leftX, y: row2Y, width: leftBtnW, height: leftBtnH, action: 'editWordPool' })
    }

    // 退出游戏
    var exitY = row2Y + leftBtnH + gap
    drawButton(ctx, leftX, exitY, leftBtnW, leftBtnH, '退出游戏', {
      fill: COLORS.btnWhiteBg, stroke: '#ccd5de', lineWidth: rpx(1.5),
      fontSize: rpx(14), fontColor: COLORS.btnWhiteText, fontWeight: 'bold', radius: rpx(10)
    })
    this.touchAreas.push({ x: leftX, y: exitY, width: leftBtnW, height: leftBtnH, action: 'exit' })

    // 开始游戏（右侧大按钮）
    var rightBtnH2 = exitY + leftBtnH - bottomY
    drawButton(ctx, rightX, bottomY, rightBtnW, rightBtnH2, '开始游戏', {
      fill: COLORS.btnRedBg, stroke: '#c0392b', lineWidth: rpx(1.5),
      fontSize: rpx(24), fontColor: COLORS.btnRedText, fontWeight: 'bold', radius: rpx(14)
    })
    this.touchAreas.push({ x: rightX, y: bottomY, width: rightBtnW, height: rightBtnH2, action: 'startGame' })
  } else {
    // 非房主：与房主布局镜像，但开始游戏改为等待提示
    var leftBtnW2 = (W - btnMargin * 2 - gap) * 0.45
    var rightBtnW2 = (W - btnMargin * 2 - gap) * 0.55
    var leftBtnH2 = rpx(38)
    var leftX2 = btnMargin
    var rightX2 = leftX2 + leftBtnW2 + gap

    // 玩家数量信息
    var playerInfo = '玩家 ' + this.players.length + '/' + this.settings.maxPlayers.value
    drawButton(ctx, leftX2, bottomY, leftBtnW2, leftBtnH2, playerInfo, {
      fill: '#3a5068', stroke: '#2a4058', lineWidth: rpx(1.5),
      fontSize: rpx(13), fontColor: '#ffffff', fontWeight: 'bold', radius: rpx(10)
    })

    // 退出房间
    var row2Y2 = bottomY + leftBtnH2 + gap
    drawButton(ctx, leftX2, row2Y2, leftBtnW2, leftBtnH2, '退出房间', {
      fill: COLORS.btnWhiteBg, stroke: '#ccd5de', lineWidth: rpx(1.5),
      fontSize: rpx(14), fontColor: COLORS.btnWhiteText, fontWeight: 'bold', radius: rpx(10)
    })
    this.touchAreas.push({ x: leftX2, y: row2Y2, width: leftBtnW2, height: leftBtnH2, action: 'exit' })

    // 右侧大区域：等待房主开始
    var rightBtnH3 = row2Y2 + leftBtnH2 - bottomY
    drawRoundRect(ctx, rightX2, bottomY, rightBtnW2, rightBtnH3, rpx(14), {
      fill: '#aabbcc', stroke: '#99aabb', lineWidth: rpx(1.5)
    })
    drawText(ctx, '等待房主', rightX2 + rightBtnW2 / 2, bottomY + rightBtnH3 / 2 - rpx(10), {
      fontSize: rpx(18), color: '#555566', fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })
    drawText(ctx, '开始游戏...', rightX2 + rightBtnW2 / 2, bottomY + rightBtnH3 / 2 + rpx(12), {
      fontSize: rpx(14), color: '#778899',
      textAlign: 'center', textBaseline: 'middle'
    })
  }
}

RoomScene.prototype.drawChatIcon = function (ctx, W, H) {
  var iconR = rpx(22)
  var ix = W - rpx(40)
  var iy = this._playerAreaBottom + rpx(160)

  drawCircle(ctx, ix, iy, iconR, { fill: '#e8edf2', stroke: '#b0bcc8', lineWidth: rpx(1.5) })

  ctx.save()
  ctx.fillStyle = '#667788'
  ctx.font = rpx(20) + 'px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('💬', ix, iy)
  ctx.restore()

  this.touchAreas.push({ x: ix - iconR, y: iy - iconR, width: iconR * 2, height: iconR * 2, action: 'chat' })
}

// ========== Toast ==========

RoomScene.prototype.drawToast = function (ctx, W, H) {
  var toastW = rpx(200)
  var toastH = rpx(36)
  var tx = (W - toastW) / 2
  var ty = H * 0.4

  drawRoundRect(ctx, tx, ty, toastW, toastH, rpx(8), { fill: COLORS.toastBg })
  drawText(ctx, this.toastMsg, W / 2, ty + toastH / 2, {
    fontSize: rpx(13), color: COLORS.toastText, textAlign: 'center', textBaseline: 'middle'
  })
}

RoomScene.prototype.showToast = function (msg, duration) {
  duration = duration || 2000
  var self = this
  this.toastMsg = msg
  this.render()

  if (this.toastTimer) clearTimeout(this.toastTimer)
  this.toastTimer = setTimeout(function () {
    self.toastMsg = ''
    self.render()
  }, duration)
}

// ========== 触摸事件 ==========

RoomScene.prototype.bindEvents = function () {
  var self = this
  this._wpLastTouchY = 0
  this._wpDragging = false
  this._wpDragMoved = false

  this._onTouchStart = function (e) {
    if (e.touches.length === 1 && self.showWordPoolEditor) {
      self._wpLastTouchY = e.touches[0].clientY
      self._wpDragging = true
      self._wpDragMoved = false
    }
  }
  wx.onTouchStart(this._onTouchStart)

  this._onTouchMove = function (e) {
    if (self._wpDragging && self.showWordPoolEditor && e.touches.length === 1) {
      var dy = e.touches[0].clientY - self._wpLastTouchY
      self._wpLastTouchY = e.touches[0].clientY
      if (Math.abs(dy) > 2) self._wpDragMoved = true
      self._wpScrollY = (self._wpScrollY || 0) + dy
      // 限制范围
      if (self._wpScrollY > 0) self._wpScrollY = 0
      var maxScroll = self._wpMaxScroll || 0
      if (self._wpScrollY < maxScroll) self._wpScrollY = maxScroll
      self.render()
    }
  }
  wx.onTouchMove(this._onTouchMove)

  this._onTouchEnd = function (e) {
    if (self._wpDragging && self._wpDragMoved) {
      self._wpDragging = false
      self._wpDragMoved = false
      return  // 是滚动操作，不触发点击
    }
    self._wpDragging = false
    self._wpDragMoved = false
    if (!e.touches.length && e.changedTouches.length) {
      var touch = e.changedTouches[0]
      self.handleTouch(touch.clientX, touch.clientY)
    }
  }
  wx.onTouchEnd(this._onTouchEnd)
}

RoomScene.prototype.handleTouch = function (x, y) {
  for (var i = 0; i < this.touchAreas.length; i++) {
    if (hitTest(x, y, this.touchAreas[i])) {
      this.onAction(this.touchAreas[i])
      return
    }
  }
}

RoomScene.prototype.onAction = function (area) {
  var self = this

  switch (area.action) {
    case 'back':
    case 'exit':
      // 软退出：保存活跃房间信息，不销毁云端房间
      this._saveActiveRoom()
      if (this.sceneManager && this.sceneManager.canGoBack()) {
        this.sceneManager.popScene()
      }
      break

    case 'help':
      this.showToast('截码战：两队对抗的推理桌游')
      break

    case 'copyRoomId':
      var idNum = this.roomId.replace('#', '')
      wx.setClipboardData({
        data: idNum,
        success: function () {
          self.showToast('已复制房间号: ' + idNum)
        }
      })
      break

    case 'refresh':
      // 从云端拉取最新房间状态
      if (self.roomId) {
        self.showToast('刷新中...')
        roomRegistry.findRoom(self.roomId)
          .then(function (room) {
            if (room) {
              if (room.players) self.players = room.players
              if (room.settings) {
                var keys = Object.keys(room.settings)
                for (var ri = 0; ri < keys.length; ri++) {
                  var rk = keys[ri]
                  if (self.settings[rk] && room.settings[rk]) {
                    self.settings[rk].value = room.settings[rk].value
                  }
                }
              }
              self.render()
              self.showToast('已刷新')
            } else {
              self.showToast('房间不存在')
            }
          })
          .catch(function () { self.showToast('刷新失败') })
      } else {
        // 尝试联机刷新
        gameServer.getRoomInfo()
          .then(function (info) {
            if (info) {
              self._syncPlayers(info)
              self.render()
              self.showToast('已刷新')
            }
          })
          .catch(function () { self.showToast('刷新失败') })
      }
      break

    case 'setting':
      if (this.isHost) this.toggleSetting(area.settingKey)
      break

    case 'invite':
      if (this.isConnected) {
        gameServer.shareInvite()
      } else {
        this.showToast('房间未就绪')
      }
      break

    case 'addAI':
      this.addAIPlayer()
      break

    case 'startGame':
      if (!this.isHost) {
        this.showToast('只有房主可以开始游戏')
        return
      }
      var minPlayers = this.gameType === 'brass' ? 2 : 4
      if (this.players.length < minPlayers) {
        this.showToast('人数不足，至少需要 ' + minPlayers + ' 人')
      } else {
        var hasRealPlayers = this.players.some(function (p) { return !p.isAI && !p.isHost })
        var GameScene = getGameScene(self.gameType)
        var gameParams = {
          players: self.players,
          settings: self.settings,
          roomId: self.roomId,
          gameType: self.gameType,
          customPool: self.customPool || null,
          myClientId: gameServer.clientId || self.players[0].clientId
        }

        // 写入云端通知其他玩家游戏开始
        if (self.roomId) {
          roomRegistry.updateRoom(self.roomId, {
            gameStarted: true,
            gameParams: gameParams
          })
        }

        // 保存活跃房间（游戏中返回主界面后可以重连）
        self._saveActiveRoom()

        if (hasRealPlayers && self.isConnected) {
          self.showToast('正在启动游戏...')
          gameServer.startGame()
            .then(function () {
              gameServer.broadcastAction({
                type: 'gameInit',
                players: self.players,
                settings: self.settings
              })
              self.sceneManager.pushScene(GameScene, gameParams)
            })
            .catch(function () {
              self.sceneManager.pushScene(GameScene, gameParams)
            })
        } else {
          // 纯AI / 云同步模式直接跳，B通过轮询检测 gameStarted
          self.sceneManager.pushScene(GameScene, gameParams)
        }
      }
      break

    case 'chat':
      this.showToast('聊天功能开发中')
      break

    case 'editWordPool':
      this._openWordPoolEditor()
      break

    case 'toggleCategory':
      this._toggleCategory(area.categoryId)
      break

    case 'wpSelectAll':
      var wpAll = require('../game/word-pool')
      this.selectedCategories = []
      for (var ai = 0; ai < wpAll.CATEGORIES.length; ai++) {
        this.selectedCategories.push(wpAll.CATEGORIES[ai].id)
      }
      this.render()
      break

    case 'wpDeselectAll':
      this.selectedCategories = []
      this.render()
      break

    case 'saveWordPool':
      this._saveWordPool()
      break

    case 'resetWordPool':
      this.customPool = null
      this.selectedCategories = null
      this.showWordPoolEditor = false
      this._saveLocalWordCategories()
      this.showToast('已恢复默认词库')
      this.render()
      break

    case 'closeWordPool':
      this.showWordPoolEditor = false
      this.render()
      break
  }
}

RoomScene.prototype.toggleSetting = function (key) {
  var setting = this.settings[key]
  if (!setting) return

  var currentIndex = setting.options.indexOf(setting.value)
  var nextIndex = (currentIndex + 1) % setting.options.length
  setting.value = setting.options[nextIndex]
  this._saveLocalSettings()
  this.render()

  // 同步到云端
  if (this.roomId) {
    roomRegistry.updateRoom(this.roomId, { settings: this.settings })
  }
  if (this.isConnected) {
    gameServer.broadcastAction({ type: 'settingsUpdate', settings: this.settings })
      .catch(function () {})
  }
}

RoomScene.prototype.addAIPlayer = function () {
  var maxPlayers = parseInt(this.settings.maxPlayers.value)
  if (this.players.length >= maxPlayers) {
    this.showToast('房间已满')
    return
  }
  var aiIndex = this.players.filter(function (p) { return p.isAI }).length + 1
  this.players.push({
    clientId: 'ai_' + Date.now() + '_' + aiIndex,
    name: 'AI-' + aiIndex,
    isHost: false,
    isAI: true,
    avatar: null
  })
  // 标记本地刚做了修改，暂时跳过云同步覆盖
  this._localChangeTs = Date.now()
  this.showToast('已添加 AI-' + aiIndex)
  // 同步到房间注册表
  if (this.roomId) {
    roomRegistry.updateRoom(this.roomId, { players: this.players })
  }
  this.render()
}

// ========== 活跃房间保存（软退出时用） ==========

RoomScene.prototype._saveActiveRoom = function () {
  try {
    wx.setStorageSync('activeRoom_' + this.gameType, {
      roomId: this.roomId,
      gameType: this.gameType,
      isHost: this.isHost,
      players: this.players,
      settings: this.settings
    })
  } catch (e) {
    console.warn('[房间] 保存活跃房间失败', e)
  }
}

RoomScene.prototype._clearActiveRoom = function () {
  try {
    wx.removeStorageSync('activeRoom_' + this.gameType)
  } catch (e) {}
}

// ========== 本地存储 ==========

RoomScene.prototype._getStorageKey = function (suffix) {
  return 'room_' + this.gameType + '_' + suffix
}

RoomScene.prototype._loadLocalSettings = function () {
  try {
    // 恢复房间设置
    var savedSettings = wx.getStorageSync(this._getStorageKey('settings'))
    if (savedSettings) {
      var keys = Object.keys(savedSettings)
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i]
        if (this.settings[k] && savedSettings[k]) {
          // 验证值在选项列表中
          if (this.settings[k].options && this.settings[k].options.indexOf(savedSettings[k]) >= 0) {
            this.settings[k].value = savedSettings[k]
          }
        }
      }
    }

    // 恢复词库选择（仅截码战）
    if (this.gameType === 'decrypto') {
      var savedCats = wx.getStorageSync(this._getStorageKey('wordCategories'))
      if (savedCats && savedCats.length > 0) {
        this.selectedCategories = savedCats
        var wordPool = require('../game/word-pool')
        this.customPool = wordPool.buildPoolFromCategories(savedCats)
        // 如果全选了就清除自定义
        if (savedCats.length >= wordPool.CATEGORIES.length) {
          this.customPool = null
        }
      }
    }
  } catch (e) {
    console.warn('[房间] 读取本地设置失败', e)
  }
}

RoomScene.prototype._saveLocalSettings = function () {
  try {
    // 保存房间设置值
    var values = {}
    var keys = Object.keys(this.settings)
    for (var i = 0; i < keys.length; i++) {
      values[keys[i]] = this.settings[keys[i]].value
    }
    wx.setStorageSync(this._getStorageKey('settings'), values)
  } catch (e) {
    console.warn('[房间] 保存设置失败', e)
  }
}

RoomScene.prototype._saveLocalWordCategories = function () {
  try {
    if (this.selectedCategories) {
      wx.setStorageSync(this._getStorageKey('wordCategories'), this.selectedCategories)
    } else {
      wx.removeStorageSync(this._getStorageKey('wordCategories'))
    }
  } catch (e) {
    console.warn('[房间] 保存词库失败', e)
  }
}

// ========== 词库编辑器 ==========

RoomScene.prototype._openWordPoolEditor = function () {
  var wordPool = require('../game/word-pool')
  // 如果还没有选过，默认全选
  if (!this.selectedCategories) {
    this.selectedCategories = []
    for (var i = 0; i < wordPool.CATEGORIES.length; i++) {
      this.selectedCategories.push(wordPool.CATEGORIES[i].id)
    }
  }
  this.showWordPoolEditor = true
  this._wpScrollY = 0
  this.render()
}

RoomScene.prototype._saveWordPool = function () {
  var wordPool = require('../game/word-pool')
  if (!this.selectedCategories || this.selectedCategories.length === 0) {
    this.showToast('请至少选择一个类别')
    return
  }
  var pool = wordPool.buildPoolFromCategories(this.selectedCategories)
  if (pool.length < 8) {
    this.showToast('词库至少需要8个词（当前' + pool.length + '个）')
    return
  }
  // 如果全选了就不传自定义
  if (this.selectedCategories.length === wordPool.CATEGORIES.length) {
    this.customPool = null
  } else {
    this.customPool = pool
  }
  this.showWordPoolEditor = false
  this._saveLocalWordCategories()
  this.showToast('词库已更新（' + pool.length + '个词）')
  this.render()
}

RoomScene.prototype._toggleCategory = function (catId) {
  if (!this.selectedCategories) return
  var idx = this.selectedCategories.indexOf(catId)
  if (idx >= 0) {
    this.selectedCategories.splice(idx, 1)
  } else {
    this.selectedCategories.push(catId)
  }
  this.render()
}

RoomScene.prototype.drawWordPoolEditor = function (ctx, W, H) {
  var wordPool = require('../game/word-pool')
  var categories = wordPool.CATEGORIES

  // 遮罩
  ctx.save()
  ctx.fillStyle = 'rgba(0,0,0,0.7)'
  ctx.fillRect(0, 0, W, H)
  ctx.restore()

  var panelW = W - rpx(20)
  var panelH = H - rpx(60)
  var px = rpx(10)
  var py = rpx(30)

  drawRoundRect(ctx, px, py, panelW, panelH, rpx(14), {
    fill: '#ffffff', stroke: '#cccccc', lineWidth: rpx(1)
  })

  // 标题栏
  drawText(ctx, '选择词库类别', px + panelW / 2, py + rpx(18), {
    fontSize: rpx(16), color: '#1a1a2e', fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  // 统计
  var selected = this.selectedCategories || []
  var totalWords = 0
  for (var ti = 0; ti < categories.length; ti++) {
    if (selected.indexOf(categories[ti].id) >= 0) totalWords += categories[ti].words.length
  }
  drawText(ctx, '已选 ' + selected.length + '/' + categories.length + ' 类  共 ' + totalWords + ' 词', px + panelW / 2, py + rpx(34), {
    fontSize: rpx(10), color: totalWords >= 8 ? '#27ae60' : '#e74c3c',
    textAlign: 'center', textBaseline: 'middle'
  })

  // 类别网格区域（每行3个）
  var listY = py + rpx(48)
  var listH = panelH - rpx(96)
  var cols = 3
  var cellGap = rpx(6)
  var cellW = (panelW - rpx(16) - cellGap * (cols - 1)) / cols
  var cellH = rpx(36)
  var rowGap = rpx(6)

  // 裁剪列表区域
  ctx.save()
  ctx.beginPath()
  ctx.rect(px + rpx(6), listY, panelW - rpx(12), listH)
  ctx.clip()

  var scrollY = this._wpScrollY || 0

  for (var i = 0; i < categories.length; i++) {
    var cat = categories[i]
    var col = i % cols
    var row = Math.floor(i / cols)
    var cx = px + rpx(8) + col * (cellW + cellGap)
    var cy = listY + scrollY + row * (cellH + rowGap)

    // 跳过不可见
    if (cy + cellH < listY || cy > listY + listH) continue

    var isChecked = selected.indexOf(cat.id) >= 0

    // 单元格背景
    drawRoundRect(ctx, cx, cy, cellW, cellH, rpx(6), {
      fill: isChecked ? '#e0f5e0' : '#f5f5f5',
      stroke: isChecked ? '#4a9a4a' : '#ddd',
      lineWidth: rpx(isChecked ? 1.5 : 1)
    })

    // 勾选标记（左侧小圆）
    var cbR = rpx(8)
    var cbX = cx + rpx(12)
    var cbY = cy + cellH / 2
    drawCircle(ctx, cbX, cbY, cbR, {
      fill: isChecked ? '#3a7a5a' : '#ffffff',
      stroke: isChecked ? '#2a6a4a' : '#cccccc',
      lineWidth: rpx(1)
    })
    if (isChecked) {
      drawText(ctx, '\u2713', cbX, cbY, {
        fontSize: rpx(10), color: '#ffffff', fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })
    }

    // 类别名 + 词数
    var nameX = cbX + cbR + rpx(6)
    drawText(ctx, cat.name, nameX, cy + rpx(11), {
      fontSize: rpx(11), color: '#1a1a2e', fontWeight: 'bold',
      maxWidth: cellW - rpx(30)
    })
    drawText(ctx, cat.words.length + '词', nameX, cy + rpx(25), {
      fontSize: rpx(8), color: '#999999',
      maxWidth: cellW - rpx(30)
    })

    // 点击区域
    this.touchAreas.push({
      x: cx, y: cy, width: cellW, height: cellH,
      action: 'toggleCategory', categoryId: cat.id
    })
  }

  ctx.restore()

  // 更新滚动范围
  var totalRows = Math.ceil(categories.length / cols)
  var contentH = totalRows * (cellH + rowGap)
  this._wpMaxScroll = -(contentH - listH + rpx(10))
  if (this._wpMaxScroll > 0) this._wpMaxScroll = 0

  // 底部按钮
  var btnY = py + panelH - rpx(42)
  var btnH = rpx(34)
  var btn3W = (panelW - rpx(32)) / 3

  // 全选/全不选
  var allSelected = selected.length === categories.length
  drawButton(ctx, px + rpx(8), btnY, btn3W, btnH, allSelected ? '全不选' : '全选', {
    fill: '#eeeeee', stroke: '#cccccc', lineWidth: rpx(1),
    fontSize: rpx(12), fontColor: '#555555', fontWeight: 'bold', radius: rpx(8)
  })
  this.touchAreas.push({ x: px + rpx(8), y: btnY, width: btn3W, height: btnH, action: allSelected ? 'wpDeselectAll' : 'wpSelectAll' })

  // 取消
  drawButton(ctx, px + rpx(8) + btn3W + rpx(8), btnY, btn3W, btnH, '取消', {
    fill: '#eeeeee', stroke: '#cccccc', lineWidth: rpx(1),
    fontSize: rpx(12), fontColor: '#555555', fontWeight: 'bold', radius: rpx(8)
  })
  this.touchAreas.push({ x: px + rpx(8) + btn3W + rpx(8), y: btnY, width: btn3W, height: btnH, action: 'closeWordPool' })

  // 确认
  drawButton(ctx, px + rpx(8) + (btn3W + rpx(8)) * 2, btnY, btn3W, btnH, '确认', {
    fill: '#3a7a5a', stroke: '#2a6a4a', lineWidth: rpx(1),
    fontSize: rpx(14), fontColor: '#ffffff', fontWeight: 'bold', radius: rpx(8)
  })
  this.touchAreas.push({ x: px + rpx(8) + (btn3W + rpx(8)) * 2, y: btnY, width: btn3W, height: btnH, action: 'saveWordPool' })
}

// ========== 销毁 ==========

RoomScene.prototype.destroy = function () {
  if (this._onTouchStart) wx.offTouchStart(this._onTouchStart)
  if (this._onTouchMove) wx.offTouchMove(this._onTouchMove)
  if (this._onTouchEnd) wx.offTouchEnd(this._onTouchEnd)
  if (this.toastTimer) clearTimeout(this.toastTimer)
  if (this._cloudSyncTimer) clearInterval(this._cloudSyncTimer)
  if (this._onRoomInfoChange) gameServer.off('roomInfoChange', this._onRoomInfoChange)
  if (this._onGameStart) gameServer.off('gameStart', this._onGameStart)
  if (this._onBeKickedOut) gameServer.off('beKickedOut', this._onBeKickedOut)
  if (this._onDisconnect) gameServer.off('disconnect', this._onDisconnect)
  if (this._onBroadcast) gameServer.off('broadcast', this._onBroadcast)
}

module.exports = RoomScene
