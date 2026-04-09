/**
 * 截码战游戏场景 - 复刻参考图UI
 *
 * 布局（从上到下）：
 * 1. 阶段状态栏 + 倒计时
 * 2. 队伍列表 & 得分（拦截/失误）
 * 3. 双方阶段进度
 * 4. 密电区（输入线索/猜测）
 * 5. 提交按钮
 * 6. 底部：密电词记录（4个关键词卡片 + 历史线索）
 * 7. 上轮记录
 */
var layout = require('../common/layout')
var ui = require('../common/ui')
var decryptoModule = require('../game/decrypto-engine')
var DecryptoEngine = decryptoModule.DecryptoEngine
var PHASE = decryptoModule.PHASE
var gameServer = require('../network/game-server')

var rpx = layout.rpx
var screenWidth = layout.screenWidth
var screenHeight = layout.screenHeight
var safeTop = layout.safeTop

// 全局顶部偏移（刘海屏安全区）
var T = safeTop + 5

var drawRoundRect = ui.drawRoundRect
var drawButton = ui.drawButton
var drawText = ui.drawText
var drawCircle = ui.drawCircle
var hitTest = ui.hitTest

var COLORS = {
  bg: '#2a2a3a',
  topBar: '#3a4a5a',
  teamABg: '#c0695a',
  teamBBg: '#4a7a8a',
  cardBg: '#e8edf2',
  cardBorder: '#b0bcc8',
  wordCardBg: '#5a9adf',
  wordCardText: '#ffffff',
  inputBg: '#f5f5f5',
  inputBorder: '#cccccc',
  submitBg: '#3a7a5a',
  submitText: '#ffffff',
  white: '#ffffff',
  darkText: '#1a1a2e',
  lightText: '#8899aa',
  accent: '#e74c3c',
  gold: '#f5c842',
  greenOk: '#27ae60',
  redBad: '#e74c3c'
}

var PHASE_NAMES = {}
PHASE_NAMES[PHASE.ENCRYPT] = '加密阶段'
PHASE_NAMES[PHASE.DECRYPT] = '猜测阶段'
PHASE_NAMES[PHASE.REVEAL] = '结算中...'
PHASE_NAMES[PHASE.GAME_OVER] = '游戏结束'

function GameScene(ctx, canvas, sceneManager, params) {
  params = params || {}
  this.ctx = ctx
  this.canvas = canvas
  this.sceneManager = sceneManager
  this.sceneParams = params
  this._SceneClass = GameScene

  this.touchAreas = []
  this.toastMsg = ''
  this.toastTimer = null

  // 当前玩家ID
  this.myClientId = params.myClientId || params.players[0].clientId

  // 是否是房主（房主运行引擎，其他人同步状态）
  this.isHost = false
  for (var p = 0; p < params.players.length; p++) {
    if (params.players[p].clientId === this.myClientId && params.players[p].isHost) {
      this.isHost = true
      break
    }
  }

  // 房间ID（用于云端同步）
  this.roomId = params.roomId || ''

  // 输入状态
  this.inputValues = ['', '', '']
  this.activeInput = -1
  this.showingPage = 0
  this.showingOpponentWords = false  // 底部关键词：false=己方, true=对方(隐藏)
  this._submitted = false  // 当前阶段是否已提交

  // 游戏状态（非房主从云端同步）
  this.gameState = null
  this._isRejoin = params.isRejoin || false

  if (this.isHost) {
    // 房主：创建引擎
    this.engine = new DecryptoEngine({
      players: params.players,
      settings: params.settings,
      customPool: params.customPool || null
    })
    this._bindEngineEvents()

    if (this._isRejoin && this.roomId) {
      // 重连模式：从云端拉取已有游戏状态
      var self_init = this
      var roomRegistry_init = require('../network/room-registry')
      roomRegistry_init.findRoom(this.roomId)
        .then(function (room) {
          if (room && room.gameState) {
            console.log('[游戏] 房主重连，恢复云端状态')
            self_init.engine.importState(room.gameState)
            self_init.engine.startTimer()
            self_init.render()
          } else {
            console.log('[游戏] 房主重连但无云端状态，重新开始')
            self_init.engine.start()
          }
        })
        .catch(function () {
          self_init.engine.start()
        })
    } else {
      this.engine.start()
    }
  } else {
    // 非房主：创建引擎但不 start，等待云端状态
    this.engine = new DecryptoEngine({
      players: params.players,
      settings: params.settings,
      customPool: params.customPool || null
    })
    // 不调用 start，等云端同步
  }

  this._bindNetworkSync()
  this._startGameCloudSync()

  this.render()
  this.bindEvents()
  this._bindKeyboard()
}

// ========== 引擎事件 ==========

GameScene.prototype._bindEngineEvents = function () {
  var self = this

  this.engine.on('phaseChange', function (data) {
    self.inputValues = ['', '', '']
    self.activeInput = -1
    self._submitted = false
    if (data && data.phase === PHASE.ENCRYPT && self.engine.isEncryptor(self.myClientId)) {
      self.activeInput = 0
    }
    self.render()
  })

  this.engine.on('tick', function () {
    // 键盘打开时只刷新顶栏倒计时，避免全量渲染抢走键盘焦点
    if (self._keyboardForInput >= 0) {
      self.renderTopBar()
    } else {
      self.render()
    }
  })

  this.engine.on('roundResult', function (result) {
    var msg = '第' + result.round + '轮结束 | '
    msg += '红队:拦截' + result.scoreA.intercept + ' 失误' + result.scoreA.miss + ' | '
    msg += '蓝队:拦截' + result.scoreB.intercept + ' 失误' + result.scoreB.miss
    self.showToast(msg, 3000)
    self.render()
  })

  this.engine.on('gameOver', function (data) {
    self.render()
  })

  this.engine.on('aiAction', function () {
    // 防抖：AI连续行动时不反复全量渲染导致闪烁
    if (self._aiRenderTimer) clearTimeout(self._aiRenderTimer)
    self._aiRenderTimer = setTimeout(function () {
      self._aiRenderTimer = null
      self.render()
    }, 300)
  })
}

// ========== 主渲染 ==========

GameScene.prototype.render = function () {
  var ctx = this.ctx
  var W = screenWidth
  var H = screenHeight

  ctx.clearRect(0, 0, W, H)
  this.touchAreas = []

  // 背景
  ctx.fillStyle = COLORS.bg
  ctx.fillRect(0, 0, W, H)

  this.renderTopBar()
  this.renderTeamScores(ctx, W)
  this.renderPhaseProgress(ctx, W)

  if (this.showingPage === 0) {
    this.renderActionArea(ctx, W)
    this.renderSubmitBar(ctx, W)
    this.renderWordCards(ctx, W, H)
  } else {
    this.renderHistoryPage(ctx, W, H)
  }

  this.renderPageToggle(ctx, W)

  if (this.engine.phase === PHASE.GAME_OVER && !this._reviewMode) {
    this.renderGameOver(ctx, W, H)
  }

  // 复盘模式下显示退出按钮
  if (this._reviewMode) {
    var exitW = rpx(80)
    var exitH = rpx(28)
    var exitX = W - exitW - rpx(8)
    var exitY = T + rpx(6)
    drawButton(ctx, exitX, exitY, exitW, exitH, '退出游戏', {
      fill: '#555555', stroke: '#444444', lineWidth: rpx(1),
      fontSize: rpx(11), fontColor: '#cccccc', fontWeight: 'bold', radius: rpx(6)
    })
    this.touchAreas.push({ x: exitX, y: exitY, width: exitW, height: exitH, action: 'exitGame' })
  }

  // 鲜花/拖鞋弹窗
  if (this._reactionPopup && this._reactionPopup.visible) {
    this._renderReactionPopup(ctx, W, H)
  }

  if (this.toastMsg) {
    this.drawToast(ctx, W, H)
  }
}

// ========== 顶部状态栏 ==========

GameScene.prototype.renderTopBar = function () {
  var ctx = this.ctx
  var W = screenWidth
  var barH = rpx(38)
  var barY = T + rpx(5)

  // 清除顶部区域重绘
  ctx.fillStyle = COLORS.bg
  ctx.fillRect(0, 0, W, barY + barH + rpx(5))

  // ---- 左侧按钮：← 和 ↻ ----
  var btnR = rpx(14)
  var btnY = barY + barH / 2
  var backX = rpx(18)
  var refreshX = rpx(48)

  drawCircle(ctx, backX, btnY, btnR, {
    fill: '#4a5a6a', stroke: '#5a6a7a', lineWidth: rpx(1)
  })
  ctx.save()
  ctx.fillStyle = '#cccccc'
  ctx.font = 'bold ' + rpx(14) + 'px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('←', backX, btnY)
  ctx.restore()
  this.touchAreas.push({ x: backX - btnR, y: btnY - btnR, width: btnR * 2, height: btnR * 2, action: 'back' })

  drawCircle(ctx, refreshX, btnY, btnR, {
    fill: '#4a5a6a', stroke: '#5a6a7a', lineWidth: rpx(1)
  })
  ctx.save()
  ctx.fillStyle = '#cccccc'
  ctx.font = 'bold ' + rpx(12) + 'px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('↻', refreshX, btnY)
  ctx.restore()
  this.touchAreas.push({ x: refreshX - btnR, y: btnY - btnR, width: btnR * 2, height: btnR * 2, action: 'refresh' })

  // ---- 状态栏 ----
  var barX = rpx(68)
  var barW = W - rpx(76)
  drawRoundRect(ctx, barX, barY, barW, barH, rpx(8), {
    fill: COLORS.topBar, stroke: '#4a5a6a', lineWidth: rpx(1)
  })

  var phaseName = PHASE_NAMES[this.engine.phase] || ''
  var timeStr = this.engine.timeLeft + 's'

  drawText(ctx, phaseName, barX + rpx(15), barY + barH / 2, {
    fontSize: rpx(15), color: COLORS.white, fontWeight: 'bold', textBaseline: 'middle'
  })

  drawText(ctx, timeStr, barX + barW - rpx(15), barY + barH / 2, {
    fontSize: rpx(16), color: COLORS.gold, fontWeight: 'bold',
    textAlign: 'right', textBaseline: 'middle'
  })

  // 第几轮
  drawText(ctx, '第' + this.engine.round + '轮', barX + barW / 2, barY + barH / 2, {
    fontSize: rpx(12), color: COLORS.lightText, textAlign: 'center', textBaseline: 'middle'
  })
}

// ========== 队伍得分 ==========

GameScene.prototype.renderTeamScores = function (ctx, W) {
  var y = T + rpx(48)
  var cardW = (W - rpx(20)) / 2 - rpx(5)
  var cardH = rpx(48)

  // 红队
  var axStart = rpx(10)
  drawRoundRect(ctx, axStart, y, cardW, cardH, rpx(8), {
    fill: COLORS.teamABg, stroke: '#a05540', lineWidth: rpx(1)
  })
  drawText(ctx, this.engine.teamA.name, axStart + rpx(10), y + rpx(12), {
    fontSize: rpx(13), color: COLORS.white, fontWeight: 'bold', maxWidth: rpx(50)
  })
  drawText(ctx, '拦截' + this.engine.teamA.score.intercept + ' 失误' + this.engine.teamA.score.miss, axStart + rpx(10), y + rpx(30), {
    fontSize: rpx(10), color: '#ffdddd', maxWidth: cardW - rpx(50)
  })

  drawText(ctx, '' + this.engine.teamA.score.intercept, axStart + cardW - rpx(18), y + cardH / 2, {
    fontSize: rpx(26), color: COLORS.white, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  // 蓝队
  var bxStart = axStart + cardW + rpx(10)
  drawRoundRect(ctx, bxStart, y, cardW, cardH, rpx(8), {
    fill: COLORS.teamBBg, stroke: '#3a6a7a', lineWidth: rpx(1)
  })
  drawText(ctx, this.engine.teamB.name, bxStart + rpx(10), y + rpx(12), {
    fontSize: rpx(13), color: COLORS.white, fontWeight: 'bold', maxWidth: rpx(50)
  })
  drawText(ctx, '拦截' + this.engine.teamB.score.intercept + ' 失误' + this.engine.teamB.score.miss, bxStart + rpx(10), y + rpx(30), {
    fontSize: rpx(10), color: '#ddeeff', maxWidth: cardW - rpx(50)
  })

  drawText(ctx, '' + this.engine.teamB.score.intercept, bxStart + cardW - rpx(18), y + cardH / 2, {
    fontSize: rpx(26), color: COLORS.white, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
}

// ========== 阶段进度 ==========

GameScene.prototype.renderPhaseProgress = function (ctx, W) {
  var y = T + rpx(102)
  var h = rpx(52)
  var cardW = (W - rpx(20)) / 2 - rpx(5)

  // 红队进度
  var ax = rpx(10)
  drawRoundRect(ctx, ax, y, cardW, h, rpx(6), {
    fill: '#3a3a4a', stroke: '#4a4a5a', lineWidth: rpx(1)
  })
  this._drawTeamProgress(ctx, ax, y, cardW, h, 'teamA')

  // 蓝队进度
  var bx = ax + cardW + rpx(10)
  drawRoundRect(ctx, bx, y, cardW, h, rpx(6), {
    fill: '#3a3a4a', stroke: '#4a4a5a', lineWidth: rpx(1)
  })
  this._drawTeamProgress(ctx, bx, y, cardW, h, 'teamB')
}

GameScene.prototype._drawTeamProgress = function (ctx, x, y, w, h, teamKey) {
  var rd = this.engine.currentRound
  if (!rd) return
  var rdTeam = rd[teamKey]
  var team = teamKey === 'teamA' ? this.engine.teamA : this.engine.teamB

  var encryptor = team.players[rdTeam.encryptorIndex]
  var encName = encryptor ? encryptor.name : '?'

  // 找出猜测者和拦截者
  var guessers = []
  var interceptor = encName  // 加密者负责拦截
  for (var pi = 0; pi < team.players.length; pi++) {
    if (pi !== rdTeam.encryptorIndex) {
      guessers.push(team.players[pi].name)
    }
  }
  var guesserNames = guessers.join(',')

  // 状态文字
  var statusText = ''
  if (this.engine.phase === PHASE.ENCRYPT) {
    statusText = rdTeam.cluesReady ? '已提交' : '编写中...'
  } else if (this.engine.phase === PHASE.DECRYPT) {
    var gDone = rdTeam.teamGuessReady
    var iDone = this.engine.round >= 2 ? rdTeam.interceptReady : true
    statusText = (gDone && iDone) ? '已完成' : '进行中...'
  } else if (this.engine.phase === PHASE.REVEAL) {
    statusText = '结算中'
  }

  var statusColor = (statusText.indexOf('已') >= 0 || statusText === '结算中') ? COLORS.greenOk : COLORS.gold

  // 第一行：线索者 + 状态
  drawText(ctx, '线索:' + encName, x + rpx(6), y + rpx(12), {
    fontSize: rpx(9), color: '#aaccee', textBaseline: 'middle',
    maxWidth: w * 0.6 - rpx(10)
  })
  drawText(ctx, statusText, x + w - rpx(6), y + rpx(12), {
    fontSize: rpx(9), color: statusColor, fontWeight: 'bold',
    textAlign: 'right', textBaseline: 'middle'
  })

  // 第二行：猜测者
  drawText(ctx, '猜测:' + guesserNames, x + rpx(6), y + rpx(26), {
    fontSize: rpx(8), color: COLORS.lightText, textBaseline: 'middle',
    maxWidth: w - rpx(12)
  })

  // 第三行：拦截者（第2轮起）
  if (this.engine.round >= 2) {
    drawText(ctx, '拦截:' + interceptor, x + rpx(6), y + rpx(40), {
      fontSize: rpx(8), color: '#cc8888', textBaseline: 'middle',
      maxWidth: w - rpx(12)
    })
  }
}

// ========== 密电操作区 ==========

GameScene.prototype.renderActionArea = function (ctx, W) {
  var y = T + rpx(160)
  var areaW = W - rpx(20)
  var phase = this.engine.phase
  var isEncryptor = this.engine.isEncryptor(this.myClientId)
  var areaH = rpx(175)
  var ax = rpx(10)

  // 存储底部位置供后续元素定位
  this._actionAreaBottom = y + areaH

  drawRoundRect(ctx, ax, y, areaW, areaH, rpx(10), {
    fill: '#3a3a4a', stroke: '#4a4a5a', lineWidth: rpx(1)
  })

  var myTeamKey = this.engine.getTeamForPlayer(this.myClientId)
  var rd = this.engine.currentRound

  if (!rd || !myTeamKey) {
    drawText(ctx, '请等待...', ax + areaW / 2, y + areaH / 2, {
      fontSize: rpx(18), color: COLORS.lightText, textAlign: 'center', textBaseline: 'middle'
    })
    return
  }

  var rdMyTeam = rd[myTeamKey]

  // 简洁标题（只在必要时显示）
  if (phase === PHASE.ENCRYPT && isEncryptor) {
    drawText(ctx, '密码: ' + rdMyTeam.code.join(' - '), ax + rpx(12), y + rpx(12), {
      fontSize: rpx(13), color: COLORS.gold, fontWeight: 'bold',
      maxWidth: areaW - rpx(24)
    })
  } else if (phase === PHASE.REVEAL) {
    drawText(ctx, '本轮结算', ax + rpx(12), y + rpx(12), {
      fontSize: rpx(13), color: COLORS.gold, fontWeight: 'bold'
    })
  }

  // 显示线索 / 输入框
  if (phase === PHASE.ENCRYPT && isEncryptor) {
    if (this._submitted) {
      drawText(ctx, '线索已提交，等待对方...', ax + areaW / 2, y + areaH / 2, {
        fontSize: rpx(15), color: COLORS.greenOk, textAlign: 'center', textBaseline: 'middle'
      })
    } else {
      this._renderClueInputs(ctx, ax, y, areaW, rdMyTeam)
    }
  } else if (phase === PHASE.ENCRYPT && !isEncryptor) {
    if (rdMyTeam.cluesReady) {
      drawText(ctx, '线索已提交，等待进入猜测阶段', ax + areaW / 2, y + areaH / 2, {
        fontSize: rpx(14), color: COLORS.greenOk, textAlign: 'center', textBaseline: 'middle'
      })
    } else {
      drawText(ctx, '加密者正在编写线索...', ax + areaW / 2, y + areaH / 2, {
        fontSize: rpx(14), color: COLORS.lightText, textAlign: 'center', textBaseline: 'middle'
      })
    }
  } else if (phase === PHASE.DECRYPT) {
    if (isEncryptor) {
      // 加密者：第2轮起拦截对方，第1轮等待
      if (this.engine.round >= 2) {
        if (this._submitted) {
          drawText(ctx, '拦截已提交，等待中...', ax + areaW / 2, y + areaH / 2, {
            fontSize: rpx(15), color: COLORS.greenOk, textAlign: 'center', textBaseline: 'middle'
          })
        } else {
          this._renderInterceptArea(ctx, ax, y, areaW, rd, myTeamKey)
        }
      } else {
        drawText(ctx, '等待队友猜测密码...', ax + areaW / 2, y + areaH / 2, {
          fontSize: rpx(14), color: COLORS.lightText, textAlign: 'center', textBaseline: 'middle'
        })
      }
    } else {
      // 非加密者：猜己方密码
      if (this._submitted) {
        drawText(ctx, '猜测已提交，等待中...', ax + areaW / 2, y + areaH / 2, {
          fontSize: rpx(15), color: COLORS.greenOk, textAlign: 'center', textBaseline: 'middle'
        })
      } else {
        this._renderDecryptArea(ctx, ax, y, areaW, rdMyTeam, myTeamKey)
      }
    }
  } else if (phase === PHASE.REVEAL) {
    this._renderReveal(ctx, ax, y, areaW, areaH, rd, myTeamKey)
  }
}

GameScene.prototype._renderClueInputs = function (ctx, ax, y, areaW, rdMyTeam) {
  var team = this.engine.getMyTeam(this.myClientId)
  var code = rdMyTeam.code

  var rowH = rpx(46)
  var rowGap = rpx(4)
  var startY = y + rpx(26)
  var padX = rpx(6)

  for (var i = 0; i < 3; i++) {
    var ry = startY + i * (rowH + rowGap)
    var wordIdx = code[i] - 1
    var word = team.words[wordIdx]
    var isActive = this.activeInput === i

    // ---- 行背景 ----
    drawRoundRect(ctx, ax + padX, ry, areaW - padX * 2, rowH, rpx(8), {
      fill: isActive ? '#4a5a6a' : '#2e3e4e',
      stroke: isActive ? COLORS.wordCardBg : '#4a5a6a',
      lineWidth: rpx(isActive ? 2 : 1)
    })

    // ---- 左侧：编号圆标 ----
    var numCx = ax + padX + rpx(16)
    var numCy = ry + rowH / 2
    drawCircle(ctx, numCx, numCy, rpx(12), {
      fill: COLORS.wordCardBg, stroke: '#3a7abf', lineWidth: rpx(1)
    })
    drawText(ctx, '' + code[i], numCx, numCy, {
      fontSize: rpx(14), color: '#ffffff', fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })

    // ---- 关键词（两行左侧） ----
    var kwX = numCx + rpx(20)
    drawText(ctx, word, kwX, numCy, {
      fontSize: rpx(14), color: '#aaccee', fontWeight: 'bold',
      textBaseline: 'middle', maxWidth: rpx(70)
    })

    // ---- 输入框（行内右侧）- 直接内联输入 ----
    var inputX = ax + padX + rpx(108)
    var inputY = ry + rpx(6)
    var inputW = areaW - padX * 2 - rpx(114)
    var inputH = rowH - rpx(12)

    drawRoundRect(ctx, inputX, inputY, inputW, inputH, rpx(6), {
      fill: isActive ? '#ffffff' : '#f0f2f5',
      stroke: isActive ? COLORS.wordCardBg : '#aabbcc',
      lineWidth: rpx(isActive ? 2 : 1)
    })

    var val = this.inputValues[i] || ''
    if (val) {
      drawText(ctx, val, inputX + rpx(8), inputY + inputH / 2, {
        fontSize: rpx(13), color: COLORS.darkText,
        textBaseline: 'middle', maxWidth: inputW - rpx(24)
      })
    } else if (isActive) {
      // 激活状态的空框：显示光标闪烁
      drawText(ctx, '输入线索...', inputX + rpx(8), inputY + inputH / 2, {
        fontSize: rpx(12), color: '#bbbbbb',
        textBaseline: 'middle'
      })
    } else {
      drawText(ctx, '输入线索', inputX + rpx(8), inputY + inputH / 2, {
        fontSize: rpx(12), color: '#999999',
        textBaseline: 'middle'
      })
    }

    // 激活时显示光标
    if (isActive) {
      ctx.save()
      ctx.font = rpx(13) + 'px sans-serif'
      var textW = val ? Math.min(ctx.measureText(val).width, inputW - rpx(24)) : 0
      ctx.fillStyle = COLORS.wordCardBg
      ctx.fillRect(inputX + rpx(8) + textW + rpx(2), inputY + rpx(5), rpx(2), inputH - rpx(10))
      ctx.restore()
    }

    // 已填写打勾
    if (val) {
      drawText(ctx, '\u2713', inputX + inputW - rpx(12), inputY + inputH / 2, {
        fontSize: rpx(13), color: COLORS.greenOk, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })
    }

    // ---- 整行可点击 ----
    this.touchAreas.push({
      x: ax + padX, y: ry, width: areaW - padX * 2, height: rowH,
      action: 'inputFocus', inputIndex: i
    })
  }
}

GameScene.prototype._renderDecryptArea = function (ctx, ax, y, areaW, rdMyTeam, myTeamKey) {
  drawText(ctx, '根据线索猜测密码:', ax + rpx(12), y + rpx(28), {
    fontSize: rpx(12), color: COLORS.lightText
  })

  var rowH = rpx(42)
  var rowGap = rpx(4)
  var startY = y + rpx(40)
  var padX = rpx(6)

  for (var i = 0; i < 3; i++) {
    var clue = rdMyTeam.clues[i] || '...'
    var ry = startY + i * (rowH + rowGap)

    // 行背景
    drawRoundRect(ctx, ax + padX, ry, areaW - padX * 2, rowH, rpx(6), {
      fill: '#2e3e4e', stroke: '#4a5a6a', lineWidth: rpx(1)
    })

    // 线索编号
    drawCircle(ctx, ax + padX + rpx(14), ry + rowH / 2, rpx(10), {
      fill: COLORS.wordCardBg, stroke: '#3a7abf', lineWidth: rpx(1)
    })
    drawText(ctx, '' + (i + 1), ax + padX + rpx(14), ry + rowH / 2, {
      fontSize: rpx(12), color: '#ffffff', fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })

    // 线索内容
    drawText(ctx, clue, ax + padX + rpx(30), ry + rowH / 2, {
      fontSize: rpx(14), color: COLORS.white, fontWeight: 'bold',
      textBaseline: 'middle', maxWidth: areaW - rpx(130)
    })

    // 数字选择按钮（1-4）
    var numAreaX = ax + areaW - rpx(90)
    var numR = rpx(12)
    var numGap = rpx(22)
    for (var n = 1; n <= 4; n++) {
      var nx = numAreaX + (n - 1) * numGap
      var selected = this.inputValues[i] === '' + n

      drawCircle(ctx, nx, ry + rowH / 2, numR, {
        fill: selected ? COLORS.wordCardBg : '#4a4a5a',
        stroke: selected ? '#ffffff' : '#666666',
        lineWidth: rpx(selected ? 2 : 1)
      })
      drawText(ctx, '' + n, nx, ry + rowH / 2, {
        fontSize: rpx(13), color: COLORS.white, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })

      this.touchAreas.push({
        x: nx - numR, y: ry + rowH / 2 - numR, width: numR * 2, height: numR * 2,
        action: 'selectNum', inputIndex: i, value: n
      })
    }
  }
}

GameScene.prototype._renderInterceptArea = function (ctx, ax, y, areaW, rd, myTeamKey) {
  var opponentKey = myTeamKey === 'teamA' ? 'teamB' : 'teamA'
  var rdOpponent = rd[opponentKey]

  drawText(ctx, '拦截对方密码:', ax + rpx(12), y + rpx(28), {
    fontSize: rpx(12), color: COLORS.lightText
  })

  var rowH = rpx(42)
  var rowGap = rpx(4)
  var startY = y + rpx(40)
  var padX = rpx(6)

  for (var i = 0; i < 3; i++) {
    var clue = rdOpponent.clues[i] || '...'
    var ry = startY + i * (rowH + rowGap)

    drawRoundRect(ctx, ax + padX, ry, areaW - padX * 2, rowH, rpx(6), {
      fill: '#3e2e2e', stroke: '#5a4a4a', lineWidth: rpx(1)
    })

    // 编号
    drawCircle(ctx, ax + padX + rpx(14), ry + rowH / 2, rpx(10), {
      fill: COLORS.accent, stroke: '#a03030', lineWidth: rpx(1)
    })
    drawText(ctx, '' + (i + 1), ax + padX + rpx(14), ry + rowH / 2, {
      fontSize: rpx(12), color: '#ffffff', fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })

    // 线索
    drawText(ctx, clue, ax + padX + rpx(30), ry + rowH / 2, {
      fontSize: rpx(14), color: COLORS.accent, fontWeight: 'bold',
      textBaseline: 'middle', maxWidth: areaW - rpx(130)
    })

    // 数字按钮
    var numAreaX = ax + areaW - rpx(90)
    var numR = rpx(12)
    var numGap = rpx(22)
    for (var n = 1; n <= 4; n++) {
      var nx = numAreaX + (n - 1) * numGap
      var selected = this.inputValues[i] === '' + n

      drawCircle(ctx, nx, ry + rowH / 2, numR, {
        fill: selected ? COLORS.accent : '#4a4a5a',
        stroke: selected ? '#ffffff' : '#666666',
        lineWidth: rpx(selected ? 2 : 1)
      })
      drawText(ctx, '' + n, nx, ry + rowH / 2, {
        fontSize: rpx(13), color: COLORS.white, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })

      this.touchAreas.push({
        x: nx - numR, y: ry + rowH / 2 - numR, width: numR * 2, height: numR * 2,
        action: 'selectNum', inputIndex: i, value: n
      })
    }
  }
}

GameScene.prototype._renderReveal = function (ctx, ax, y, areaW, areaH, rd, myTeamKey) {
  var rdMy = rd[myTeamKey]
  var opponentKey = myTeamKey === 'teamA' ? 'teamB' : 'teamA'

  // 己方密码
  drawText(ctx, '己方密码: ' + rdMy.code.join('-'), ax + rpx(12), y + rpx(40), {
    fontSize: rpx(14), color: COLORS.gold, fontWeight: 'bold', maxWidth: areaW - rpx(24)
  })

  var guessStr = rdMy.teamGuess ? rdMy.teamGuess.join('-') : '无'
  var guessCorrect = this.engine.arraysEqual(rdMy.teamGuess, rdMy.code)
  drawText(ctx, '己方猜测: ' + guessStr + (guessCorrect ? ' \u2713' : ' \u2717'), ax + rpx(12), y + rpx(60), {
    fontSize: rpx(13), color: guessCorrect ? COLORS.greenOk : COLORS.redBad, fontWeight: 'bold',
    maxWidth: areaW - rpx(24)
  })

  var rdOpp = rd[opponentKey]
  if (this.engine.round >= 2) {
    var intStr = rdOpp.interceptGuess ? rdOpp.interceptGuess.join('-') : '无'
    var intCorrect = this.engine.arraysEqual(rdOpp.interceptGuess, rdMy.code)
    drawText(ctx, '对方拦截: ' + intStr + (intCorrect ? ' 成功!' : ' 失败'), ax + rpx(12), y + rpx(80), {
      fontSize: rpx(13), color: intCorrect ? COLORS.redBad : COLORS.greenOk, fontWeight: 'bold',
      maxWidth: areaW - rpx(24)
    })
  }
}

// ========== 提交按钮 ==========

GameScene.prototype.renderSubmitBar = function (ctx, W) {
  var y = (this._actionAreaBottom || T + rpx(350)) + rpx(4)
  var btnW = rpx(120)
  var btnH = rpx(32)
  var btnX = (W - btnW) / 2

  var canSubmit = this._canSubmit()
  var btnLabel = this._submitted ? '已提交' : '提交'

  drawButton(ctx, btnX, y, btnW, btnH, btnLabel, {
    fill: canSubmit ? COLORS.submitBg : '#555555',
    stroke: canSubmit ? '#2a6a4a' : '#444444',
    lineWidth: rpx(1.5),
    fontSize: rpx(16), fontColor: COLORS.white, fontWeight: 'bold', radius: rpx(8)
  })

  if (canSubmit) {
    this.touchAreas.push({ x: btnX, y: y, width: btnW, height: btnH, action: 'submit' })
  }
}

GameScene.prototype._canSubmit = function () {
  if (this._submitted) return false
  var phase = this.engine.phase
  var isEncryptor = this.engine.isEncryptor(this.myClientId)
  var filled = this.inputValues[0] && this.inputValues[1] && this.inputValues[2]

  if (phase === PHASE.ENCRYPT && isEncryptor) {
    return filled
  }
  if (phase === PHASE.DECRYPT) {
    if (isEncryptor) {
      // 加密者在猜测阶段做拦截（第2轮起）
      return this.engine.round >= 2 && filled
    } else {
      // 非加密者猜己方密码
      return filled
    }
  }
  return false
}

// ========== 翻页按钮 ==========

GameScene.prototype.renderPageToggle = function (ctx, W) {
  var y = (this._actionAreaBottom || T + rpx(350)) + rpx(38)
  var btnR = rpx(16)
  var bx = W - rpx(30)

  drawCircle(ctx, bx, y, btnR, {
    fill: '#4a5a6a', stroke: '#5a6a7a', lineWidth: rpx(1)
  })

  var icon = this.showingPage === 0 ? '📋' : '✏️'
  ctx.save()
  ctx.font = rpx(14) + 'px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(icon, bx, y)
  ctx.restore()

  this.touchAreas.push({
    x: bx - btnR, y: y - btnR, width: btnR * 2, height: btnR * 2,
    action: 'togglePage'
  })
}

// ========== 底部密电词记录 ==========

GameScene.prototype.renderWordCards = function (ctx, W, H) {
  var myTeam = this.engine.getMyTeam(this.myClientId)
  var opponentTeam = this.engine.getOpponentTeam(this.myClientId)
  if (!myTeam) return

  var showingOpponent = this.showingOpponentWords
  var team = showingOpponent ? opponentTeam : myTeam

  var startY = (this._actionAreaBottom || T + rpx(350)) + rpx(58)

  // ---- 左上角切换按钮 ----
  var myTeamKey = this.engine.getTeamForPlayer(this.myClientId)
  var btnLabel = showingOpponent ? '对方' : '己方'
  var btnColor = showingOpponent
    ? (myTeamKey === 'teamA' ? '#4a7a8a' : '#c0695a')
    : (myTeamKey === 'teamA' ? '#c0695a' : '#4a7a8a')
  var btnW = rpx(56)
  var btnH = rpx(22)
  var btnX = rpx(8)
  var btnY = startY - rpx(26)

  drawRoundRect(ctx, btnX, btnY, btnW, btnH, rpx(6), {
    fill: btnColor, stroke: '#ffffff55', lineWidth: rpx(1.5)
  })
  // 切换图标 ⇄
  drawText(ctx, '\u21C4', btnX + rpx(10), btnY + btnH / 2, {
    fontSize: rpx(12), color: '#ffffffcc',
    textAlign: 'center', textBaseline: 'middle'
  })
  drawText(ctx, btnLabel, btnX + rpx(10) + rpx(16), btnY + btnH / 2, {
    fontSize: rpx(12), color: '#ffffff', fontWeight: 'bold',
    textBaseline: 'middle'
  })
  this.touchAreas.push({
    x: btnX, y: btnY, width: btnW, height: btnH,
    action: 'toggleTeamWords', value: !showingOpponent
  })

  // ---- 计算每张关键词卡片需要的动态高度 ----
  var history = team ? team.history : []
  var cardGap = rpx(4)
  var cardW = (W - rpx(16) - cardGap * 3) / 4
  var sx = rpx(8)

  // 计算每张卡需要的线索行数
  var maxClueLines = 0
  for (var ci = 0; ci < 4; ci++) {
    var lines = 0
    for (var hi = 0; hi < history.length; hi++) {
      var rec = history[hi]
      for (var cc = 0; cc < rec.code.length; cc++) {
        if (rec.code[cc] === ci + 1) lines++
      }
    }
    if (lines > maxClueLines) maxClueLines = lines
  }

  // 动态卡片高度：标签区rpx(44) + 每行线索rpx(14) + 底部间距rpx(4)
  var baseCardH = rpx(48)
  var lineH = rpx(14)
  var cardH = baseCardH + Math.max(maxClueLines, 2) * lineH + rpx(4)
  // 限制最大高度
  var maxCardH = rpx(200)
  if (cardH > maxCardH) cardH = maxCardH

  for (var i = 0; i < 4; i++) {
    var cx = sx + i * (cardW + cardGap)

    drawRoundRect(ctx, cx, startY, cardW, cardH, rpx(6), {
      fill: '#e0e8f0', stroke: '#b0bcc8', lineWidth: rpx(1)
    })

    // 编号
    drawText(ctx, 'No.' + (i + 1), cx + rpx(4), startY + rpx(4), {
      fontSize: rpx(10), color: COLORS.lightText
    })

    // 关键词标签
    var tagW = cardW - rpx(6)
    var tagH = rpx(24)
    var tagX = cx + rpx(3)
    var tagY = startY + rpx(16)

    if (showingOpponent) {
      drawRoundRect(ctx, tagX, tagY, tagW, tagH, rpx(4), {
        fill: '#888899'
      })
      drawText(ctx, '???', tagX + tagW / 2, tagY + tagH / 2, {
        fontSize: rpx(13), color: '#cccccc', fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })
    } else {
      drawRoundRect(ctx, tagX, tagY, tagW, tagH, rpx(4), {
        fill: COLORS.wordCardBg
      })
      drawText(ctx, team.words[i], tagX + tagW / 2, tagY + tagH / 2, {
        fontSize: rpx(12), color: COLORS.white, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle',
        maxWidth: tagW - rpx(4)
      })
    }

    // 历史线索（居中显示，动态高度）
    var histY = tagY + tagH + rpx(4)
    for (var h = 0; h < history.length; h++) {
      var hrec = history[h]
      for (var c = 0; c < hrec.code.length; c++) {
        if (hrec.code[c] === i + 1) {
          if (histY + rpx(11) > startY + cardH - rpx(2)) break
          drawText(ctx, hrec.clues[c], cx + cardW / 2, histY, {
            fontSize: rpx(10), color: '#555566',
            textAlign: 'center', textBaseline: 'top',
            maxWidth: cardW - rpx(6)
          })
          histY += lineH
        }
      }
    }
  }

  // 上轮记录区（使用和密电记录相同的表格格式）
  var recY = startY + cardH + rpx(6)
  var teamAHist = this.engine.teamA.history
  var teamBHist = this.engine.teamB.history
  var lastHistoryA = teamAHist.length > 0 ? teamAHist[teamAHist.length - 1] : null
  var lastHistoryB = teamBHist.length > 0 ? teamBHist[teamBHist.length - 1] : null

  if (lastHistoryA || lastHistoryB) {
    var lastRound = lastHistoryA ? lastHistoryA.round : (lastHistoryB ? lastHistoryB.round : 0)
    var lastHasIntercept = lastRound >= 2
    var lastDataRowH = rpx(18)
    var lastTableH = rpx(16) + 3 * lastDataRowH + rpx(2)
    var lastTotalH = rpx(20) + rpx(16) + lastTableH  // 标题 + 队名行 + 表格
    var lastHalfW = (W - rpx(22) - rpx(6)) / 2
    var lastLeftX = rpx(11)
    var lastRightX = lastLeftX + lastHalfW + rpx(6)

    if (recY + lastTotalH < H) {
      // 轮次标题
      drawRoundRect(ctx, rpx(8), recY, W - rpx(16), rpx(18), rpx(4), { fill: '#4a4a5a' })
      drawText(ctx, '上轮 #' + lastRound, W / 2, recY + rpx(9), {
        fontSize: rpx(10), color: COLORS.gold, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })
      recY += rpx(20)

      // 队名
      drawText(ctx, '红队', lastLeftX + lastHalfW / 2, recY + rpx(6), {
        fontSize: rpx(10), color: COLORS.teamABg, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })
      drawText(ctx, '蓝队', lastRightX + lastHalfW / 2, recY + rpx(6), {
        fontSize: rpx(10), color: COLORS.teamBBg, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })
      recY += rpx(16)

      // 双栏表格
      this._drawHistTable(ctx, lastLeftX, recY, lastHalfW, lastTableH, lastHistoryA, lastHasIntercept)
      this._drawHistTable(ctx, lastRightX, recY, lastHalfW, lastTableH, lastHistoryB, lastHasIntercept)

      // 点击跳转到完整密电记录
      this.touchAreas.push({
        x: rpx(8), y: recY - rpx(36), width: W - rpx(16), height: lastTotalH,
        action: 'togglePage'
      })
    }
  } else {
    var noRecH = rpx(30)
    if (recY + noRecH < H) {
      drawRoundRect(ctx, rpx(8), recY, W - rpx(16), noRecH, rpx(8), {
        fill: '#3a3a4a', stroke: '#4a4a5a', lineWidth: rpx(1)
      })
      drawText(ctx, '暂无历史记录', W / 2, recY + noRecH / 2, {
        fontSize: rpx(12), color: COLORS.lightText, textAlign: 'center', textBaseline: 'middle'
      })
      this.touchAreas.push({
        x: rpx(8), y: recY, width: W - rpx(16), height: noRecH,
        action: 'togglePage'
      })
    }
  }
}

// ========== 历史记录页 ==========

GameScene.prototype.renderHistoryPage = function (ctx, W, H) {
  var myTeamKey = this.engine.getTeamForPlayer(this.myClientId)
  var teamA = this.engine.teamA
  var teamB = this.engine.teamB
  if (!teamA || !teamB) return

  var startY = T + rpx(160)
  var panelH = H - startY - rpx(10)
  drawRoundRect(ctx, rpx(6), startY, W - rpx(12), panelH, rpx(10), {
    fill: '#3a3a4a', stroke: '#4a4a5a', lineWidth: rpx(1)
  })

  drawText(ctx, '密电记录', W / 2, startY + rpx(14), {
    fontSize: rpx(15), color: COLORS.gold, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  var rowY = startY + rpx(30)
  var padX = rpx(10)
  var maxRounds = Math.max(teamA.history.length, teamB.history.length)
  // 每个记录框占屏幕一半宽度
  var halfW = (W - rpx(12) - padX * 2 - rpx(6)) / 2
  var leftX = rpx(6) + padX
  var rightX = leftX + halfW + rpx(6)

  for (var r = 0; r < maxRounds; r++) {
    if (rowY > H - rpx(20)) break

    var recA = teamA.history[r]
    var recB = teamB.history[r]
    var roundNum = recA ? recA.round : (recB ? recB.round : r + 1)
    var hasIntercept = roundNum >= 2

    // 轮次标题栏
    drawRoundRect(ctx, leftX, rowY, halfW * 2 + rpx(6), rpx(18), rpx(4), { fill: '#4a4a5a' })
    drawText(ctx, '第' + roundNum + '轮', leftX + halfW + rpx(3), rowY + rpx(9), {
      fontSize: rpx(11), color: COLORS.gold, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })
    rowY += rpx(22)

    // 双栏队名
    drawText(ctx, '红队', leftX + halfW / 2, rowY + rpx(6), {
      fontSize: rpx(11), color: COLORS.teamABg, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })
    drawText(ctx, '蓝队', rightX + halfW / 2, rowY + rpx(6), {
      fontSize: rpx(11), color: COLORS.teamBBg, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })
    rowY += rpx(16)

    // 计算表格高度：表头 + 3行(A/B/C)
    var dataRowH = rpx(18)
    var tableH = rpx(16) + 3 * dataRowH + rpx(2)

    // 红队记录表（touchable=true 允许点击线索）
    this._drawHistTable(ctx, leftX, rowY, halfW, tableH, recA, hasIntercept, true)
    // 蓝队记录表
    this._drawHistTable(ctx, rightX, rowY, halfW, tableH, recB, hasIntercept, true)

    rowY += tableH + rpx(6)
  }
}

/**
 * 绘制单个队伍的历史记录表格
 * 表头：加密者名 | 答案 | 猜测(✓/✗) | 拦截(✓/✗)
 * 行 A/B/C：线索文字 | 答案数字 | 猜测数字 | 拦截数字
 * 线索文字自适应字体（5个字以内rpx(9)，超出缩小）
 */
GameScene.prototype._drawHistTable = function (ctx, x, y, w, h, rec, hasIntercept, touchable) {
  // 框背景
  drawRoundRect(ctx, x, y, w, h, rpx(6), {
    fill: '#2e3e4e', stroke: '#4a5a6a', lineWidth: rpx(1)
  })

  if (!rec) {
    drawText(ctx, '-', x + w / 2, y + h / 2, {
      fontSize: rpx(12), color: '#666677', textAlign: 'center', textBaseline: 'middle'
    })
    return
  }

  var padL = rpx(3)
  var padR = rpx(3)
  var innerW = w - padL - padR

  // 列宽：线索列(较宽) | 答案 | 猜测 | 拦截
  var numDataCols = hasIntercept ? 3 : 2
  var clueColW = innerW * 0.46
  var dataColW = (innerW - clueColW) / numDataCols

  var colXs = [x + padL]  // 线索列
  colXs.push(colXs[0] + clueColW)  // 答案列
  colXs.push(colXs[1] + dataColW)  // 猜测列
  if (hasIntercept) colXs.push(colXs[2] + dataColW)  // 拦截列

  var headerH = rpx(16)
  var dataRowH = rpx(18)

  // ---- 表头行 ----
  var headY = y + rpx(1)

  // 表头背景
  ctx.save()
  ctx.fillStyle = '#3a4a5a'
  ctx.beginPath()
  ctx.moveTo(x + rpx(6), headY)
  ctx.lineTo(x + w - rpx(6), headY)
  ctx.quadraticCurveTo(x + w, headY, x + w, headY + rpx(6))
  ctx.lineTo(x + w, headY + headerH)
  ctx.lineTo(x, headY + headerH)
  ctx.lineTo(x, headY + rpx(6))
  ctx.quadraticCurveTo(x, headY, x + rpx(6), headY)
  ctx.fill()
  ctx.restore()

  // 加密者名字（在线索列位置显示）
  var encName = rec.encryptorName || ''
  if (encName) {
    drawText(ctx, '密:' + encName, colXs[0] + clueColW / 2, headY + headerH / 2, {
      fontSize: rpx(8), color: '#aabbcc',
      textAlign: 'center', textBaseline: 'middle',
      maxWidth: clueColW - rpx(4)
    })
  }

  // 猜测总结果标记
  var guessOkAll = rec.correct
  var guessMark = guessOkAll ? '\u2713' : '\u2717'
  var guessMarkColor = guessOkAll ? COLORS.greenOk : COLORS.redBad

  drawText(ctx, '答案', colXs[1] + dataColW / 2, headY + headerH / 2, {
    fontSize: rpx(8), color: COLORS.gold, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
  drawText(ctx, '猜' + guessMark, colXs[2] + dataColW / 2, headY + headerH / 2, {
    fontSize: rpx(8), color: guessMarkColor, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  if (hasIntercept) {
    var intOkAll = rec.interceptSuccess
    var intMark = intOkAll ? '\u2713' : '\u2717'
    var intMarkColor = intOkAll ? COLORS.greenOk : COLORS.redBad
    if (rec.interceptGuess) {
      drawText(ctx, '截' + intMark, colXs[3] + dataColW / 2, headY + headerH / 2, {
        fontSize: rpx(8), color: intMarkColor, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })
    } else {
      drawText(ctx, '截', colXs[3] + dataColW / 2, headY + headerH / 2, {
        fontSize: rpx(8), color: '#8899aa', fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })
    }
  }

  // ---- 数据行 A/B/C ----
  var rowLabels = ['A', 'B', 'C']
  for (var ri = 0; ri < 3; ri++) {
    var ry = headY + headerH + ri * dataRowH + dataRowH / 2
    var codeNum = rec.code[ri]
    var clue = rec.clues[ri] || '...'

    // 线索列：自适应字体（5个字以内rpx(9)，更多缩小）
    var baseFontSize = rpx(9)
    var clueFontSize = baseFontSize
    if (clue.length > 5) {
      clueFontSize = Math.max(rpx(6), baseFontSize * 5 / clue.length)
    }
    drawText(ctx, clue, colXs[0] + rpx(2), ry, {
      fontSize: clueFontSize, color: '#ccddee',
      textBaseline: 'middle', maxWidth: clueColW - rpx(6)
    })

    // 答案列
    drawText(ctx, '' + codeNum, colXs[1] + dataColW / 2, ry, {
      fontSize: rpx(11), color: COLORS.gold, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })

    // 猜测列
    var gNum = rec.teamGuess ? rec.teamGuess[ri] : '?'
    var gOk = rec.teamGuess && rec.teamGuess[ri] === codeNum
    drawText(ctx, '' + gNum, colXs[2] + dataColW / 2, ry, {
      fontSize: rpx(11), color: gOk ? COLORS.greenOk : COLORS.redBad, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })

    // 拦截列
    if (hasIntercept) {
      if (rec.interceptGuess) {
        var iNum = rec.interceptGuess[ri]
        var iOk = rec.interceptGuess[ri] === codeNum
        drawText(ctx, '' + iNum, colXs[3] + dataColW / 2, ry, {
          fontSize: rpx(11), color: iOk ? COLORS.greenOk : COLORS.redBad, fontWeight: 'bold',
          textAlign: 'center', textBaseline: 'middle'
        })
      } else {
        drawText(ctx, '-', colXs[3] + dataColW / 2, ry, {
          fontSize: rpx(10), color: '#666677',
          textAlign: 'center', textBaseline: 'middle'
        })
      }
    }

    // 可点击的线索区域（弹出鲜花/拖鞋选项）
    if (touchable) {
      this.touchAreas.push({
        x: colXs[0], y: ry - dataRowH / 2, width: clueColW, height: dataRowH,
        action: 'tapClue', clueIndex: ri, rec: rec
      })
    }

    // 行间分隔线
    if (ri < 2) {
      ctx.save()
      ctx.strokeStyle = '#3a4a5a'
      ctx.lineWidth = rpx(0.5)
      ctx.beginPath()
      ctx.moveTo(x + padL, ry + dataRowH / 2)
      ctx.lineTo(x + w - padR, ry + dataRowH / 2)
      ctx.stroke()
      ctx.restore()
    }
  }

  // 竖分隔线
  ctx.save()
  ctx.strokeStyle = '#3a4a5a'
  ctx.lineWidth = rpx(0.5)
  for (var vi = 1; vi <= numDataCols; vi++) {
    ctx.beginPath()
    ctx.moveTo(colXs[vi], headY + headerH)
    ctx.lineTo(colXs[vi], headY + headerH + 3 * dataRowH)
    ctx.stroke()
  }
  ctx.restore()
}

// ========== 游戏结束 ==========

GameScene.prototype.renderGameOver = function (ctx, W, H) {
  // 半透明遮罩
  ctx.save()
  ctx.fillStyle = 'rgba(0,0,0,0.7)'
  ctx.fillRect(0, 0, W, H)
  ctx.restore()

  var panelW = rpx(280)
  var panelH = rpx(200)
  var px = (W - panelW) / 2
  var py = (H - panelH) / 2

  drawRoundRect(ctx, px, py, panelW, panelH, rpx(16), {
    fill: '#2a2a3a', stroke: COLORS.gold, lineWidth: rpx(2)
  })

  drawText(ctx, '游戏结束', px + panelW / 2, py + rpx(30), {
    fontSize: rpx(22), color: COLORS.gold, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  var winText = ''
  if (this.engine.winner === 'teamA') winText = '红队获胜！'
  else if (this.engine.winner === 'teamB') winText = '蓝队获胜！'
  else winText = '平局！'

  var winColor = this.engine.winner === 'teamA' ? COLORS.teamABg :
    (this.engine.winner === 'teamB' ? COLORS.teamBBg : COLORS.lightText)

  drawText(ctx, winText, px + panelW / 2, py + rpx(65), {
    fontSize: rpx(24), color: winColor, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  // 分数
  var sA = this.engine.teamA.score
  var sB = this.engine.teamB.score
  drawText(ctx, '红队: 拦截' + sA.intercept + ' 失误' + sA.miss, px + panelW / 2, py + rpx(100), {
    fontSize: rpx(13), color: '#ffdddd', textAlign: 'center', textBaseline: 'middle'
  })
  drawText(ctx, '蓝队: 拦截' + sB.intercept + ' 失误' + sB.miss, px + panelW / 2, py + rpx(120), {
    fontSize: rpx(13), color: '#ddeeff', textAlign: 'center', textBaseline: 'middle'
  })

  // 返回房间（复盘）
  var btnW = rpx(100)
  var btnH = rpx(36)
  var btnX = px + (panelW - btnW) / 2
  var btnY = py + rpx(150)

  drawButton(ctx, btnX, btnY, btnW, btnH, '查看复盘', {
    fill: COLORS.submitBg, stroke: '#2a6a4a', lineWidth: rpx(1.5),
    fontSize: rpx(14), fontColor: COLORS.white, fontWeight: 'bold', radius: rpx(8)
  })
  this.touchAreas.push({ x: btnX, y: btnY, width: btnW, height: btnH, action: 'review' })

  // 退出游戏
  var exitBtnY = btnY + btnH + rpx(8)
  drawButton(ctx, btnX, exitBtnY, btnW, rpx(28), '退出游戏', {
    fill: '#555555', stroke: '#444444', lineWidth: rpx(1),
    fontSize: rpx(11), fontColor: '#cccccc', fontWeight: 'bold', radius: rpx(6)
  })
  this.touchAreas.push({ x: btnX, y: exitBtnY, width: btnW, height: rpx(28), action: 'exitGame' })
}

// ========== Toast ==========

GameScene.prototype.drawToast = function (ctx, W, H) {
  var toastW = rpx(280)
  var toastH = rpx(36)
  var tx = (W - toastW) / 2
  var ty = H * 0.35

  drawRoundRect(ctx, tx, ty, toastW, toastH, rpx(8), { fill: 'rgba(0,0,0,0.8)' })
  drawText(ctx, this.toastMsg, W / 2, ty + toastH / 2, {
    fontSize: rpx(11), color: COLORS.white, textAlign: 'center', textBaseline: 'middle'
  })
}

GameScene.prototype.showToast = function (msg, duration) {
  duration = duration || 2000
  var self = this
  this.toastMsg = msg
  if (this.toastTimer) clearTimeout(this.toastTimer)
  this.toastTimer = setTimeout(function () {
    self.toastMsg = ''
    self.render()
  }, duration)
}

// ========== 触摸事件 ==========

GameScene.prototype.bindEvents = function () {
  var self = this
  this._onTouchEnd = function (e) {
    if (!e.touches.length && e.changedTouches.length) {
      var touch = e.changedTouches[0]
      self.handleTouch(touch.clientX, touch.clientY)
    }
  }
  wx.onTouchEnd(this._onTouchEnd)
}

GameScene.prototype.handleTouch = function (x, y) {
  for (var i = 0; i < this.touchAreas.length; i++) {
    if (hitTest(x, y, this.touchAreas[i])) {
      this.onAction(this.touchAreas[i])
      return
    }
  }
  // 点击空白区域：关闭键盘
  if (this._keyboardForInput >= 0) {
    this._keyboardForInput = -1
    this.activeInput = -1
    wx.hideKeyboard({ complete: function () {} })
    this.render()
  }
}

GameScene.prototype.onAction = function (area) {
  var self = this

  switch (area.action) {
    case 'back':
      // 软退出：保存活跃房间信息，回主界面，不销毁游戏
      var gt = this.sceneParams.gameType || 'decrypto'
      try {
        wx.setStorageSync('activeRoom_' + gt, {
          roomId: this.roomId || this.sceneParams.roomId || '',
          gameType: gt,
          gameStarted: true
        })
      } catch (e) {}
      this._cleanup()
      var HomeScene = require('./home')
      this.sceneManager.switchTo(HomeScene)
      break

    case 'exitGame':
      // 真正退出：destroy引擎 + 清云端 + 清本地存储
      var exitGt = this.sceneParams.gameType || 'decrypto'
      if (this.engine) this.engine.destroy()
      if (this.roomId || this.sceneParams.roomId) {
        var exitRoomRegistry = require('../network/room-registry')
        exitRoomRegistry.updateRoom(this.roomId || this.sceneParams.roomId, {
          gameStarted: false,
          gameState: null,
          pendingAction: null
        })
      }
      try { wx.removeStorageSync('activeRoom_' + exitGt) } catch (e) {}
      this._cleanup()
      var HomeScene2 = require('./home')
      this.sceneManager.switchTo(HomeScene2)
      break

    case 'refresh':
      // 刷新：重新同步游戏状态
      var refreshRoomId = this.roomId || this.sceneParams.roomId || ''
      if (self.isHost) {
        self._pushStateToCloud()
        self.showToast('已同步')
        self.render()
      } else if (refreshRoomId) {
        self.showToast('刷新中...')
        var refreshRegistry = require('../network/room-registry')
        refreshRegistry.findRoom(refreshRoomId)
          .then(function (room) {
            if (room && room.gameState) {
              self.engine.importState(room.gameState)
              self.render()
              self.showToast('已刷新')
            } else {
              self.showToast('未找到游戏状态')
            }
          })
          .catch(function () { self.showToast('刷新失败') })
      }
      break

    case 'review':
      // 关闭游戏结束遮罩，进入复盘模式
      this._reviewMode = true
      this.showingPage = 1  // 默认打开密电记录页
      this.render()
      break

    case 'inputFocus':
      var focusIdx = area.inputIndex
      // 先关闭旧键盘
      this._keyboardForInput = -1
      this._isJumpingInput = true
      this.activeInput = focusIdx
      this._keyboardForInput = focusIdx
      // 先渲染UI（高亮选中行），再延迟弹键盘
      this.render()
      var self2 = this
      setTimeout(function () {
        self2._isJumpingInput = false
        wx.showKeyboard({
          defaultValue: '',
          maxLength: 20,
          multiple: false,
          confirmHold: true,
          confirmType: 'next'
        })
      }, 150)
      break

    case 'selectNum':
      this.inputValues[area.inputIndex] = '' + area.value
      this.render()
      break

    case 'submit':
      this.doSubmit()
      break

    case 'togglePage':
      this.showingPage = this.showingPage === 0 ? 1 : 0
      this.render()
      break

    case 'toggleTeamWords':
      this.showingOpponentWords = area.value
      this.render()
      break

    case 'tapClue':
      // 点击线索 → 弹出鲜花/拖鞋选项
      this._showReactionPopup(area)
      break

    case 'sendFlower':
      this._hideReactionPopup()
      this._sendReaction('flower', area.clueText)
      break

    case 'sendShoe':
      this._hideReactionPopup()
      this._sendReaction('shoe', area.clueText)
      break

    case 'closeReaction':
      this._hideReactionPopup()
      break
  }
}

// ========== 鲜花/拖鞋互动 ==========

GameScene.prototype._showReactionPopup = function (area) {
  var clue = area.rec ? area.rec.clues[area.clueIndex] : ''
  this._reactionPopup = {
    visible: true,
    x: area.x || screenWidth / 2,
    y: area.y || screenHeight / 2,
    clueText: clue
  }
  this.render()
}

GameScene.prototype._hideReactionPopup = function () {
  this._reactionPopup = null
  this.render()
}

GameScene.prototype._renderReactionPopup = function (ctx, W, H) {
  if (!this._reactionPopup || !this._reactionPopup.visible) return

  // 半透明遮罩
  ctx.save()
  ctx.fillStyle = 'rgba(0,0,0,0.3)'
  ctx.fillRect(0, 0, W, H)
  ctx.restore()

  var popW = rpx(160)
  var popH = rpx(60)
  var px = (W - popW) / 2
  var py = H / 2 - popH / 2

  drawRoundRect(ctx, px, py, popW, popH, rpx(12), {
    fill: '#2a2a3a', stroke: '#5a6a7a', lineWidth: rpx(1.5),
    shadow: { color: 'rgba(0,0,0,0.4)', blur: rpx(12), offsetY: rpx(4) }
  })

  // 线索文字
  drawText(ctx, '"' + (this._reactionPopup.clueText || '') + '"', px + popW / 2, py + rpx(14), {
    fontSize: rpx(10), color: '#aabbcc',
    textAlign: 'center', textBaseline: 'middle',
    maxWidth: popW - rpx(16)
  })

  // 鲜花按钮
  var btnW = rpx(56)
  var btnH = rpx(28)
  var btnY = py + rpx(28)
  var flowerX = px + popW / 2 - btnW - rpx(8)
  var shoeX = px + popW / 2 + rpx(8)

  drawRoundRect(ctx, flowerX, btnY, btnW, btnH, rpx(8), {
    fill: '#3a5a3a', stroke: '#4a7a4a', lineWidth: rpx(1)
  })
  ctx.save()
  ctx.font = rpx(16) + 'px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('\uD83C\uDF39', flowerX + rpx(14), btnY + btnH / 2)
  ctx.restore()
  drawText(ctx, '鲜花', flowerX + rpx(36), btnY + btnH / 2, {
    fontSize: rpx(10), color: '#aaffaa', fontWeight: 'bold',
    textBaseline: 'middle'
  })
  this.touchAreas.push({
    x: flowerX, y: btnY, width: btnW, height: btnH,
    action: 'sendFlower', clueText: this._reactionPopup.clueText
  })

  // 拖鞋按钮
  drawRoundRect(ctx, shoeX, btnY, btnW, btnH, rpx(8), {
    fill: '#5a3a3a', stroke: '#7a4a4a', lineWidth: rpx(1)
  })
  ctx.save()
  ctx.font = rpx(16) + 'px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('\uD83E\uDE74', shoeX + rpx(14), btnY + btnH / 2)
  ctx.restore()
  drawText(ctx, '拖鞋', shoeX + rpx(36), btnY + btnH / 2, {
    fontSize: rpx(10), color: '#ffaaaa', fontWeight: 'bold',
    textBaseline: 'middle'
  })
  this.touchAreas.push({
    x: shoeX, y: btnY, width: btnW, height: btnH,
    action: 'sendShoe', clueText: this._reactionPopup.clueText
  })

  // 点其他地方关闭
  this.touchAreas.push({
    x: 0, y: 0, width: W, height: H,
    action: 'closeReaction'
  })
}

/**
 * 发送鲜花/拖鞋反应（通过云端同步到其他玩家）
 */
GameScene.prototype._sendReaction = function (type, clueText) {
  var emoji = type === 'flower' ? '\uD83C\uDF39' : '\uD83E\uDE74'
  this.showToast('已发送 ' + emoji)

  // 播放本地特效
  this._playReactionEffect(type)

  // 通过云端通知其他玩家
  var roomId = this.roomId || this.sceneParams.roomId || ''
  if (roomId) {
    var roomRegistry = require('../network/room-registry')
    roomRegistry.updateRoom(roomId, {
      reaction: {
        type: type,
        from: this.myClientId,
        clue: clueText,
        ts: Date.now()
      }
    })
  }
}

/**
 * 播放鲜花/拖鞋特效
 */
GameScene.prototype._playReactionEffect = function (type) {
  var self = this
  var emoji = type === 'flower' ? '\uD83C\uDF39' : '\uD83E\uDE74'
  var particles = []
  var W = screenWidth
  var H = screenHeight

  // 生成粒子
  for (var i = 0; i < 8; i++) {
    particles.push({
      x: W / 2 + (Math.random() - 0.5) * rpx(200),
      y: H / 2 + (Math.random() - 0.5) * rpx(100),
      vx: (Math.random() - 0.5) * rpx(3),
      vy: -rpx(2) - Math.random() * rpx(3),
      size: rpx(20) + Math.random() * rpx(16),
      alpha: 1,
      rotation: Math.random() * 360
    })
  }

  var frames = 0
  var maxFrames = 40
  var effectTimer = setInterval(function () {
    frames++
    if (frames > maxFrames) {
      clearInterval(effectTimer)
      self.render()
      return
    }

    // 在当前画面上叠加粒子
    var ctx = self.ctx
    for (var j = 0; j < particles.length; j++) {
      var p = particles[j]
      p.x += p.vx
      p.y += p.vy
      p.vy += rpx(0.15) // gravity
      p.alpha = Math.max(0, 1 - frames / maxFrames)

      ctx.save()
      ctx.globalAlpha = p.alpha
      ctx.font = p.size + 'px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(emoji, p.x, p.y)
      ctx.restore()
    }
  }, 33)
}

GameScene.prototype.doSubmit = function () {
  var phase = this.engine.phase
  var myTeamKey = this.engine.getTeamForPlayer(this.myClientId)
  if (!myTeamKey) return

  var isEncryptor = this.engine.isEncryptor(this.myClientId)
  var roomRegistry = require('../network/room-registry')
  var roomId = this.sceneParams.roomId || ''

  var _submitToEngine = function (engine, type, teamKey, data, isHost, pushFn) {
    if (type === 'submitClues') {
      engine.submitClues(teamKey, data)
    } else if (type === 'submitGuess') {
      engine.submitGuess(teamKey, data)
    } else if (type === 'submitIntercept') {
      engine.submitIntercept(teamKey, data)
    }
    if (isHost && pushFn) pushFn()
    if (!isHost && roomId) {
      var actionData = { type: type, teamKey: teamKey, ts: Date.now() }
      if (type === 'submitClues') actionData.clues = data
      else actionData.guess = data
      roomRegistry.updateRoom(roomId, { pendingAction: actionData })
    }
  }

  var self = this

  if (phase === PHASE.ENCRYPT && isEncryptor) {
    // 加密者提交线索
    var clues = this.inputValues.slice()
    if (clues[0] && clues[1] && clues[2]) {
      _submitToEngine(this.engine, 'submitClues', myTeamKey, clues, this.isHost, function () { self._pushStateToCloud() })
      this._submitted = true
      this.showToast('线索已提交')
      this.render()
    }
  } else if (phase === PHASE.DECRYPT && !isEncryptor) {
    // 非加密者猜己方密码
    var guess = this.inputValues.map(function (v) { return parseInt(v) })
    if (guess[0] && guess[1] && guess[2]) {
      _submitToEngine(this.engine, 'submitGuess', myTeamKey, guess, this.isHost, function () { self._pushStateToCloud() })
      this._submitted = true
      this.showToast('猜测已提交')
      this.render()
    }
  } else if (phase === PHASE.DECRYPT && isEncryptor && this.engine.round >= 2) {
    // 加密者拦截对方密码
    var intGuess = this.inputValues.map(function (v) { return parseInt(v) })
    if (intGuess[0] && intGuess[1] && intGuess[2]) {
      _submitToEngine(this.engine, 'submitIntercept', myTeamKey, intGuess, this.isHost, function () { self._pushStateToCloud() })
      this._submitted = true
      this.showToast('拦截已提交')
      this.render()
    }
  }
}

// ========== 联机同步 ==========

GameScene.prototype._bindNetworkSync = function () {
  // 联机对战引擎的广播（备用，云端同步为主）
  var self = this
  this._onGameBroadcast = function (data) {
    if (!data || !data.type) return
    if (data.clientId === gameServer.clientId) return

    if (self.isHost) {
      // 房主收到其他玩家的操作，应用到引擎
      var type = data.type
      if (type === 'submitClues' && data.data) {
        self.engine.submitClues(data.data.teamKey, data.data.clues)
        self._pushStateToCloud()
      } else if (type === 'submitGuess' && data.data) {
        self.engine.submitGuess(data.data.teamKey, data.data.guess)
        self._pushStateToCloud()
      } else if (type === 'submitIntercept' && data.data) {
        self.engine.submitIntercept(data.data.teamKey, data.data.guess)
        self._pushStateToCloud()
      }
    }
  }
  gameServer.on('broadcast', this._onGameBroadcast)
}

/**
 * 房主：推送游戏状态到云端
 */
GameScene.prototype._pushStateToCloud = function () {
  if (!this.isHost) return
  var roomId = this.roomId || this.sceneParams.roomId || ''
  if (!roomId) {
    // 没有roomId就从sceneParams的players反推
    // 纯本地模式不需要云同步
    return
  }

  var state = this.engine.exportState()
  var roomRegistry = require('../network/room-registry')
  roomRegistry.updateRoom(roomId, { gameState: state })
}

/**
 * 启动游戏状态云端同步
 * 房主：每次状态变化时推送
 * 非房主：每秒轮询拉取
 */
GameScene.prototype._startGameCloudSync = function () {
  var self = this
  var roomRegistry = require('../network/room-registry')
  var roomId = this.sceneParams.roomId || ''

  if (this.isHost) {
    // 房主：引擎事件触发时推送状态
    this._lastPushTs = 0
    this.engine.on('phaseChange', function () {
      self._pushStateToCloud()
    })
    this.engine.on('roundResult', function () {
      self._pushStateToCloud()
    })
    this.engine.on('gameOver', function () {
      self._pushStateToCloud()
    })
    this.engine.on('aiAction', function () {
      self._pushStateToCloud()
    })
    // 初始推送
    setTimeout(function () {
      self._pushStateToCloud()
    }, 500)

    // 房主定期推送timeLeft到云端（每10秒），保持非房主倒计时同步
    this._hostTimeSyncTimer = setInterval(function () {
      if (self.engine.phase !== PHASE.GAME_OVER && self.engine.phase !== PHASE.REVEAL) {
        self._pushStateToCloud()
      }
    }, 10000)

    // 房主也轮询：检查非房主提交的操作（500ms更快响应）
    if (roomId) {
      this._gameCloudTimer = setInterval(function () {
        roomRegistry.findRoom(roomId)
          .then(function (room) {
            if (!room) return

            // 检查是否有待处理的玩家操作
            if (room.pendingAction && room.pendingAction.ts) {
              var action = room.pendingAction
              var lastHandled = self._lastHandledActionTs || 0
              if (action.ts > lastHandled) {
                self._lastHandledActionTs = action.ts
                console.log('[游戏] 房主收到玩家操作:', action.type)
                if (action.type === 'submitClues') {
                  self.engine.submitClues(action.teamKey, action.clues)
                } else if (action.type === 'submitGuess') {
                  self.engine.submitGuess(action.teamKey, action.guess)
                } else if (action.type === 'submitIntercept') {
                  self.engine.submitIntercept(action.teamKey, action.guess)
                }
                self._pushStateToCloud()
                self.render()
              }
            }
          })
          .catch(function () {})
      }, 500)
    }
  } else if (roomId) {
    // 非房主：每500ms轮询云端状态（加快响应）
    this._lastSyncPhase = ''
    this._lastSyncRound = 0

    this._gameCloudTimer = setInterval(function () {
      roomRegistry.findRoom(roomId)
        .then(function (room) {
          if (!room || !room.gameState) return

          var state = room.gameState
          var localTs = self._lastSyncTs || 0

          // 只在云端有更新时同步
          if (state.ts && state.ts > localTs) {
            self._lastSyncTs = state.ts

            // 检测阶段或轮次变化 → 清空输入和提交状态
            if (state.phase !== self._lastSyncPhase || state.round !== self._lastSyncRound) {
              self._lastSyncPhase = state.phase
              self._lastSyncRound = state.round
              self.inputValues = ['', '', '']
              self.activeInput = -1
              self._submitted = false
            }

            self.engine.importState(state)
            self.render()
          }

          // 检测鲜花/拖鞋反应
          if (room.reaction && room.reaction.ts) {
            var lastReactionTs = self._lastReactionTs || 0
            if (room.reaction.ts > lastReactionTs && room.reaction.from !== self.myClientId) {
              self._lastReactionTs = room.reaction.ts
              self._playReactionEffect(room.reaction.type)
            }
          }
        })
        .catch(function () {})
    }, 500)

    // 非房主：本地倒计时器，每秒递减 timeLeft 并刷新UI
    // 避免只在云端同步时才更新倒计时显示
    this._localDisplayTimer = setInterval(function () {
      if (self.engine.timeLeft > 0) {
        self.engine.timeLeft--
        if (self._keyboardForInput >= 0) {
          self.renderTopBar()
        } else {
          self.render()
        }
      }
    }, 1000)
  }
}

/**
 * 广播游戏动作（用于联机对战引擎，云端同步为主要方式）
 */
GameScene.prototype._broadcastAction = function (type, payload) {
  // 云端同步
  if (this.isHost) {
    this._pushStateToCloud()
  }
  // 联机对战引擎广播（备用）
  if (gameServer.inRoom) {
    gameServer.broadcastAction({ type: type, data: payload }).catch(function () {})
  }
}

// ========== 键盘输入 ==========

GameScene.prototype._bindKeyboard = function () {
  var self = this
  this._keyboardForInput = -1
  this._keyboardRendering = false
  this._isJumpingInput = false  // 跳转中标记，防止 onKeyboardComplete 干扰

  // 移动端系统键盘输入
  wx.onKeyboardInput(function (res) {
    // 跳转中忽略旧键盘的残留输入
    if (self._isJumpingInput) return
    var idx = self._keyboardForInput
    if (idx >= 0 && idx < 3) {
      self.inputValues[idx] = res.value || ''
      if (!self._keyboardRendering) {
        self._keyboardRendering = true
        setTimeout(function () {
          self._keyboardRendering = false
          self.render()
        }, 50)
      }
    }
  })

  wx.onKeyboardConfirm(function (res) {
    var idx = self._keyboardForInput
    if (idx >= 0 && idx < 3) {
      self.inputValues[idx] = res.value || ''
    }
    // 标记正在跳转，阻止 onKeyboardComplete 重置状态
    self._isJumpingInput = true
    self._jumpToNextEmptyInput()
  })

  wx.onKeyboardComplete && wx.onKeyboardComplete(function (res) {
    // 如果正在跳转到下一个输入框，忽略这次 complete 事件
    // 因为 confirm → jump → showKeyboard 会触发旧键盘的 complete
    if (self._isJumpingInput) {
      self._isJumpingInput = false
      return
    }
    var idx = self._keyboardForInput
    if (idx >= 0 && idx < 3) {
      self.inputValues[idx] = res.value || self.inputValues[idx]
    }
    self._keyboardForInput = -1
    self.activeInput = -1
    self.render()
  })

  // PC端物理键盘直接输入（不需要点击系统输入栏）
  if (wx.onKeyDown) {
    wx.onKeyDown(function (e) {
      var idx = self._keyboardForInput
      if (idx < 0 || idx >= 3) return
      var key = e.key || ''

      if (key === 'Backspace') {
        // 退格
        var val = self.inputValues[idx] || ''
        if (val.length > 0) {
          self.inputValues[idx] = val.slice(0, -1)
          self.render()
        }
      } else if (key === 'Enter') {
        // 确认，跳到下一个空框
        self._jumpToNextEmptyInput()
      } else if (key === 'Escape') {
        // 取消输入
        self._keyboardForInput = -1
        self.activeInput = -1
        wx.hideKeyboard({ complete: function () {} })
        self.render()
      } else if (key.length === 1) {
        // 普通字符输入
        var current = self.inputValues[idx] || ''
        if (current.length < 20) {
          self.inputValues[idx] = current + key
          self.render()
        }
      }
    })
  }
}

/**
 * 跳到下一个空的输入框，都填完则关闭键盘
 */
GameScene.prototype._jumpToNextEmptyInput = function () {
  var self = this
  var nextIdx = -1
  for (var n = 0; n < 3; n++) {
    if (!this.inputValues[n]) {
      nextIdx = n
      break
    }
  }
  if (nextIdx >= 0) {
    this._isJumpingInput = true
    this._keyboardForInput = nextIdx
    this.activeInput = nextIdx
    this.render()
    setTimeout(function () {
      self._isJumpingInput = false
      wx.showKeyboard({
        defaultValue: '',
        maxLength: 20,
        multiple: false,
        confirmHold: true,
        confirmType: 'next'
      })
    }, 150)
  } else {
    this._keyboardForInput = -1
    this.activeInput = -1
    wx.hideKeyboard({ complete: function () {} })
    this.render()
  }
}

// ========== 清理 ==========

/**
 * 软清理：只清事件监听和定时器，不destroy引擎不清云端
 */
GameScene.prototype._cleanup = function () {
  if (this._onTouchEnd) wx.offTouchEnd(this._onTouchEnd)
  if (this.toastTimer) clearTimeout(this.toastTimer)
  if (this._aiRenderTimer) clearTimeout(this._aiRenderTimer)
  if (this._gameCloudTimer) clearInterval(this._gameCloudTimer)
  if (this._localDisplayTimer) clearInterval(this._localDisplayTimer)
  if (this._hostTimeSyncTimer) clearInterval(this._hostTimeSyncTimer)
  if (this._onGameBroadcast) gameServer.off('broadcast', this._onGameBroadcast)
  wx.offKeyboardInput()
  wx.offKeyboardConfirm()
  wx.offKeyboardComplete && wx.offKeyboardComplete()
  wx.offKeyDown && wx.offKeyDown()
  wx.hideKeyboard({ complete: function () {} })
}

/**
 * 完全销毁：清一切 + destroy引擎
 */
GameScene.prototype.destroy = function () {
  this._cleanup()
  if (this.engine) this.engine.destroy()
}

module.exports = GameScene
