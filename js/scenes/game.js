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

// 全局顶部偏移（避开刘海屏安全区 + 微信右上角胶囊按钮）
var T = safeTop + rpx(32)

var drawRoundRect = ui.drawRoundRect
var drawButton = ui.drawButton
var drawText = ui.drawText
var drawCircle = ui.drawCircle
var hitTest = ui.hitTest

var COLORS = {
  bg: '#1a1a2e',
  topBar: '#2a3a4a',
  teamABg: '#b85a4a',
  teamBBg: '#3a6a7a',
  cardBg: '#e8edf2',
  cardBorder: '#b0bcc8',
  wordCardBg: '#4a8acf',
  wordCardText: '#ffffff',
  inputBg: '#f5f5f5',
  inputBorder: '#cccccc',
  submitBg: '#2a8a4a',
  submitText: '#ffffff',
  white: '#ffffff',
  darkText: '#1a1a2e',
  lightText: '#b0c4d8',
  accent: '#e05040',
  gold: '#ffd54f',
  greenOk: '#4caf50',
  redBad: '#ef5350'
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

  // 检测纯本地游戏（除房主外全是AI）
  this._isLocalGame = true
  for (var lp = 0; lp < params.players.length; lp++) {
    if (!params.players[lp].isHost && !params.players[lp].isAI) {
      this._isLocalGame = false
      break
    }
  }

  // 输入状态
  this.inputValues = ['', '', '']
  this.activeInput = -1
  this.showingPage = 0
  this.showingOpponentWords = false
  this._submitted = false
  this._opponentGuesses = ['', '', '', '']  // 对方4个关键词的猜测记录
  this._chatMessages = []   // 队伍聊天消息
  this._showChat = false    // 聊天覆盖层
  this._reviewTeam = 'teamA' // 复盘界面当前查看的队伍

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
            // 只在游戏进行中才启动计时器
            if (self_init.engine.phase !== PHASE.GAME_OVER && self_init.engine.phase !== PHASE.REVEAL) {
              self_init.engine.startTimer()
            }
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

  if (this.engine.phase === PHASE.GAME_OVER && !this._reviewMode) {
    this.renderGameOver(ctx, W, H)
  }

  // 复盘模式：独立的复盘界面
  if (this._reviewMode) {
    this.touchAreas = []
    this._renderReviewPage(ctx, W, H)
  }

  // 聊天覆盖层
  if (this._showChat) {
    this.touchAreas = []  // 清除底层触摸区域
    this._renderChat(ctx, W, H)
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
  var barH = rpx(28)
  var barY = T + rpx(2)

  // 清除顶部区域重绘
  ctx.fillStyle = COLORS.bg
  ctx.fillRect(0, 0, W, barY + barH + rpx(2))

  // ---- 左侧按钮：← 和 ↻ ----
  var btnR = rpx(12)
  var btnY = barY + barH / 2
  var backX = rpx(16)
  var refreshX = rpx(42)

  drawCircle(ctx, backX, btnY, btnR, {
    fill: '#2a3a4a', stroke: '#3a5a6a', lineWidth: rpx(1)
  })
  ctx.save()
  ctx.fillStyle = '#cccccc'
  ctx.font = 'bold ' + rpx(12) + 'px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('←', backX, btnY)
  ctx.restore()
  this.touchAreas.push({ x: backX - btnR, y: btnY - btnR, width: btnR * 2, height: btnR * 2, action: 'back' })

  drawCircle(ctx, refreshX, btnY, btnR, {
    fill: '#2a3a4a', stroke: '#3a5a6a', lineWidth: rpx(1)
  })
  ctx.save()
  ctx.fillStyle = '#cccccc'
  ctx.font = 'bold ' + rpx(10) + 'px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('↻', refreshX, btnY)
  ctx.restore()
  this.touchAreas.push({ x: refreshX - btnR, y: btnY - btnR, width: btnR * 2, height: btnR * 2, action: 'refresh' })

  // ---- 纯本地游戏额外退出按钮 ----
  if (this._isLocalGame) {
    var exitBtnW = rpx(48)
    var exitBtnH = rpx(20)
    var exitBtnX = W - exitBtnW - rpx(8)
    var exitBtnY = barY + (barH - exitBtnH) / 2
    drawRoundRect(ctx, exitBtnX, exitBtnY, exitBtnW, exitBtnH, rpx(6), {
      fill: '#5a3030', stroke: '#7a4040', lineWidth: rpx(1)
    })
    drawText(ctx, '退出', exitBtnX + exitBtnW / 2, exitBtnY + exitBtnH / 2, {
      fontSize: rpx(10), color: '#ffcccc', fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })
    this.touchAreas.push({ x: exitBtnX, y: exitBtnY, width: exitBtnW, height: exitBtnH, action: 'exitGame' })
  }

  // ---- 状态栏 ----
  var barX = rpx(58)
  var barW = W - rpx(66) - (this._isLocalGame ? rpx(56) : 0)
  drawRoundRect(ctx, barX, barY, barW, barH, rpx(8), {
    fill: COLORS.topBar, stroke: '#4a5a6a', lineWidth: rpx(1)
  })

  var phaseName = PHASE_NAMES[this.engine.phase] || ''
  var timeStr = this.engine.timeLeft + 's'

  drawText(ctx, phaseName, barX + rpx(10), barY + barH / 2, {
    fontSize: rpx(12), color: COLORS.white, fontWeight: 'bold', textBaseline: 'middle'
  })

  drawText(ctx, timeStr, barX + barW - rpx(10), barY + barH / 2, {
    fontSize: rpx(13), color: COLORS.gold, fontWeight: 'bold',
    textAlign: 'right', textBaseline: 'middle'
  })

  // 第几轮
  drawText(ctx, '第' + this.engine.round + '轮', barX + barW / 2, barY + barH / 2, {
    fontSize: rpx(10), color: COLORS.lightText, textAlign: 'center', textBaseline: 'middle'
  })
}

// ========== 队伍得分 ==========

GameScene.prototype.renderTeamScores = function (ctx, W) {
  var y = T + rpx(32)
  var cardW = (W - rpx(20)) / 2 - rpx(5)
  var cardH = rpx(50)

  this._drawTeamScoreCard(ctx, rpx(10), y, cardW, cardH, this.engine.teamA, COLORS.teamABg, '#a05540')
  this._drawTeamScoreCard(ctx, rpx(10) + cardW + rpx(10), y, cardW, cardH, this.engine.teamB, COLORS.teamBBg, '#3a6a7a')
}

GameScene.prototype._drawTeamScoreCard = function (ctx, x, y, w, h, team, bgColor, strokeColor) {
  drawRoundRect(ctx, x, y, w, h, rpx(8), {
    fill: bgColor, stroke: strokeColor, lineWidth: rpx(1)
  })

  var score = team.score

  // 左侧：队名
  drawText(ctx, team.name, x + rpx(6), y + rpx(12), {
    fontSize: rpx(15), color: COLORS.white, fontWeight: 'bold',
    textBaseline: 'middle'
  })

  // 右侧：拦截成功 / 失误 数字
  drawText(ctx, '截', x + w - rpx(50), y + rpx(12), {
    fontSize: rpx(12), color: '#ffffffbb', fontWeight: 'bold', textBaseline: 'middle'
  })
  drawText(ctx, '' + score.intercept, x + w - rpx(36), y + rpx(12), {
    fontSize: rpx(16), color: COLORS.greenOk, fontWeight: 'bold',
    textBaseline: 'middle'
  })
  drawText(ctx, '误', x + w - rpx(24), y + rpx(12), {
    fontSize: rpx(12), color: '#ffffffbb', fontWeight: 'bold', textBaseline: 'middle'
  })
  drawText(ctx, '' + score.miss, x + w - rpx(10), y + rpx(12), {
    fontSize: rpx(16), color: COLORS.redBad, fontWeight: 'bold',
    textBaseline: 'middle'
  })

  // 第二行：猜测 ✓✗ + 拦截 ✓✗ 逐轮标记
  var markStartX = x + rpx(6)
  var markY = y + rpx(34)

  // 猜测标记
  drawText(ctx, '猜', markStartX, markY, {
    fontSize: rpx(12), color: '#ffffffbb', fontWeight: 'bold',
    textBaseline: 'middle'
  })
  var gx = markStartX + rpx(16)
  for (var gi = 0; gi < team.history.length; gi++) {
    var gRec = team.history[gi]
    var gMark = gRec.correct ? '\u2713' : '\u2717'
    var gColor = gRec.correct ? COLORS.greenOk : COLORS.redBad
    drawText(ctx, gMark, gx, markY, {
      fontSize: rpx(14), color: gColor, fontWeight: 'bold',
      textBaseline: 'middle'
    })
    gx += rpx(14)
    if (gx > x + w / 2 - rpx(2)) break
  }

  // 拦截标记（同行右半边）
  var intStartX = x + w / 2 + rpx(2)
  var hasAnyInt = false
  var ix = intStartX + rpx(16)
  for (var ii = 0; ii < team.history.length; ii++) {
    var iRec = team.history[ii]
    if (iRec.round < 2 || !iRec.interceptGuess) continue
    if (!hasAnyInt) {
      drawText(ctx, '截', intStartX, markY, {
        fontSize: rpx(12), color: '#ffffffbb', fontWeight: 'bold',
        textBaseline: 'middle'
      })
      hasAnyInt = true
    }
    var iMark = iRec.interceptSuccess ? '\u2713' : '\u2717'
    var iColor = iRec.interceptSuccess ? COLORS.greenOk : COLORS.redBad
    drawText(ctx, iMark, ix, markY, {
      fontSize: rpx(14), color: iColor, fontWeight: 'bold',
      textBaseline: 'middle'
    })
    ix += rpx(14)
    if (ix > x + w - rpx(4)) break
  }
}

// ========== 阶段进度 ==========

GameScene.prototype.renderPhaseProgress = function (ctx, W) {
  var y = T + rpx(86)
  var h = rpx(44)
  var cardW = (W - rpx(20)) / 2 - rpx(5)

  // 红队进度
  var ax = rpx(10)
  drawRoundRect(ctx, ax, y, cardW, h, rpx(6), {
    fill: '#222838', stroke: '#2a3a4a', lineWidth: rpx(1)
  })
  this._drawTeamProgress(ctx, ax, y, cardW, h, 'teamA')

  // 蓝队进度
  var bx = ax + cardW + rpx(10)
  drawRoundRect(ctx, bx, y, cardW, h, rpx(6), {
    fill: '#222838', stroke: '#2a3a4a', lineWidth: rpx(1)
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
  var intIdx = rdTeam.interceptorIndex !== undefined ? rdTeam.interceptorIndex : rdTeam.encryptorIndex
  var interceptorPlayer = team.players[intIdx]
  var interceptor = interceptorPlayer ? interceptorPlayer.name : encName
  var guessers = []
  for (var pi = 0; pi < team.players.length; pi++) {
    if (pi !== rdTeam.encryptorIndex && pi !== intIdx) {
      guessers.push(team.players[pi].name)
    }
  }
  // 2人队：猜测者=非加密者（拦截者和加密者是同一人）
  if (guessers.length === 0) {
    for (var pj = 0; pj < team.players.length; pj++) {
      if (pj !== rdTeam.encryptorIndex) {
        guessers.push(team.players[pj].name)
      }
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
  drawText(ctx, '线索:' + encName, x + rpx(6), y + rpx(10), {
    fontSize: rpx(10), color: '#90c8ff', fontWeight: 'bold', textBaseline: 'middle',
    maxWidth: w * 0.6 - rpx(10)
  })
  drawText(ctx, statusText, x + w - rpx(6), y + rpx(10), {
    fontSize: rpx(10), color: statusColor, fontWeight: 'bold',
    textAlign: 'right', textBaseline: 'middle'
  })

  // 第二行：猜测者
  drawText(ctx, '猜测:' + guesserNames, x + rpx(6), y + rpx(24), {
    fontSize: rpx(9), color: '#a0b8d0', textBaseline: 'middle',
    maxWidth: w - rpx(12)
  })

  // 第三行：拦截者（第2轮起）
  if (this.engine.round >= 2) {
    drawText(ctx, '拦截:' + interceptor, x + rpx(6), y + rpx(36), {
      fontSize: rpx(9), color: '#e0a0a0', textBaseline: 'middle',
      maxWidth: w - rpx(12)
    })
  }
}

// ========== 密电操作区 ==========

GameScene.prototype.renderActionArea = function (ctx, W) {
  var y = T + rpx(134)
  var areaW = W - rpx(20)
  var phase = this.engine.phase
  var isEncryptor = this.engine.isEncryptor(this.myClientId)
  var areaH = rpx(175)
  var ax = rpx(10)

  // 存储底部位置供后续元素定位
  this._actionAreaBottom = y + areaH

  drawRoundRect(ctx, ax, y, areaW, areaH, rpx(10), {
    fill: '#222838', stroke: '#2a3a4a', lineWidth: rpx(1)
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
    var isInterceptor = this.engine.isInterceptor(this.myClientId)
    var isGuesser = !isEncryptor && !isInterceptor

    if (isInterceptor && !isEncryptor) {
      // 专职拦截者（3+人队）：拦截对方密码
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
    } else if (isEncryptor && isInterceptor) {
      // 加密者兼拦截者（2人队）：拦截对方密码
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
    } else if (isEncryptor && !isInterceptor) {
      // 加密者但不拦截（3+人队）：等待
      drawText(ctx, '等待队友猜测和拦截...', ax + areaW / 2, y + areaH / 2, {
        fontSize: rpx(14), color: COLORS.lightText, textAlign: 'center', textBaseline: 'middle'
      })
    } else {
      // 猜测者：猜己方密码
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
      fill: isActive ? '#2a3a4e' : '#1a2838',
      stroke: isActive ? '#4a8acf' : '#2a3a4a',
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
    } else {
      drawText(ctx, '输入线索', inputX + rpx(8), inputY + inputH / 2, {
        fontSize: rpx(12), color: isActive ? '#888888' : '#777777',
        textBaseline: 'middle'
      })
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
  var rowH = rpx(46)
  var rowGap = rpx(4)
  var startY = y + rpx(24)
  var padX = rpx(6)

  for (var i = 0; i < 3; i++) {
    var clue = rdMyTeam.clues[i] || '...'
    var ry = startY + i * (rowH + rowGap)

    // 行背景
    drawRoundRect(ctx, ax + padX, ry, areaW - padX * 2, rowH, rpx(8), {
      fill: '#1e2e3e', stroke: '#3a5a6a', lineWidth: rpx(1)
    })

    // 线索编号
    drawCircle(ctx, ax + padX + rpx(14), ry + rowH / 2, rpx(12), {
      fill: '#3a7abf', stroke: '#5a9adf', lineWidth: rpx(1)
    })
    drawText(ctx, '' + (i + 1), ax + padX + rpx(14), ry + rowH / 2, {
      fontSize: rpx(13), color: '#ffffff', fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })

    // 线索内容
    drawText(ctx, clue, ax + padX + rpx(32), ry + rowH / 2, {
      fontSize: rpx(14), color: '#e0e8f0', fontWeight: 'bold',
      textBaseline: 'middle', maxWidth: areaW * 0.42
    })

    // 数字选择按钮（1-4）— 更大按钮、更大间距
    var numR = rpx(15)
    var numGap = rpx(34)
    var numTotalW = 4 * numR * 2 + 3 * (numGap - numR * 2)
    var numAreaX = ax + areaW - padX - rpx(6) - numR - 3 * numGap
    for (var n = 1; n <= 4; n++) {
      var nx = numAreaX + (n - 1) * numGap
      var selected = this.inputValues[i] === '' + n

      drawCircle(ctx, nx, ry + rowH / 2, numR, {
        fill: selected ? '#3a7abf' : '#2a3a4a',
        stroke: selected ? '#ffffff' : '#556677',
        lineWidth: rpx(selected ? 2 : 1)
      })
      drawText(ctx, '' + n, nx, ry + rowH / 2, {
        fontSize: rpx(16), color: selected ? '#ffffff' : '#c0d0e0', fontWeight: 'bold',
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

  var rowH = rpx(46)
  var rowGap = rpx(4)
  var startY = y + rpx(24)
  var padX = rpx(6)

  for (var i = 0; i < 3; i++) {
    var clue = rdOpponent.clues[i] || '...'
    var ry = startY + i * (rowH + rowGap)

    drawRoundRect(ctx, ax + padX, ry, areaW - padX * 2, rowH, rpx(8), {
      fill: '#2e1e1e', stroke: '#5a3a3a', lineWidth: rpx(1)
    })

    // 编号
    drawCircle(ctx, ax + padX + rpx(14), ry + rowH / 2, rpx(12), {
      fill: '#c0392b', stroke: '#e74c3c', lineWidth: rpx(1)
    })
    drawText(ctx, '' + (i + 1), ax + padX + rpx(14), ry + rowH / 2, {
      fontSize: rpx(13), color: '#ffffff', fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })

    // 线索
    drawText(ctx, clue, ax + padX + rpx(32), ry + rowH / 2, {
      fontSize: rpx(14), color: '#ffcccc', fontWeight: 'bold',
      textBaseline: 'middle', maxWidth: areaW * 0.42
    })

    // 数字按钮 — 更大按钮、更大间距
    var numR = rpx(15)
    var numGap = rpx(34)
    var numAreaX = ax + areaW - padX - rpx(6) - numR - 3 * numGap
    for (var n = 1; n <= 4; n++) {
      var nx = numAreaX + (n - 1) * numGap
      var selected = this.inputValues[i] === '' + n

      drawCircle(ctx, nx, ry + rowH / 2, numR, {
        fill: selected ? '#c0392b' : '#3a2a2a',
        stroke: selected ? '#ffffff' : '#665555',
        lineWidth: rpx(selected ? 2 : 1)
      })
      drawText(ctx, '' + n, nx, ry + rowH / 2, {
        fontSize: rpx(16), color: selected ? '#ffffff' : '#e0c0c0', fontWeight: 'bold',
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
  var gap = rpx(8)
  var submitW = rpx(100)
  var chatW = rpx(36)
  var btnH = rpx(32)
  var totalW = submitW + gap + chatW
  var startX = (W - totalW) / 2

  var canSubmit = this._canSubmit()
  var btnLabel = this._submitted ? '已提交' : '提交'

  // 提交按钮
  drawButton(ctx, startX, y, submitW, btnH, btnLabel, {
    fill: canSubmit ? COLORS.submitBg : '#555555',
    stroke: canSubmit ? '#2a6a4a' : '#444444',
    lineWidth: rpx(1.5),
    fontSize: rpx(16), fontColor: COLORS.white, fontWeight: 'bold', radius: rpx(8)
  })
  if (canSubmit) {
    this.touchAreas.push({ x: startX, y: y, width: submitW, height: btnH, action: 'submit' })
  }

  // 聊天按钮
  var chatX = startX + submitW + gap
  drawRoundRect(ctx, chatX, y, chatW, btnH, rpx(8), {
    fill: '#3a4a5a', stroke: '#4a6a7a', lineWidth: rpx(1)
  })
  ctx.save()
  ctx.font = rpx(18) + 'px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('💬', chatX + chatW / 2, y + btnH / 2)
  ctx.restore()
  this.touchAreas.push({ x: chatX, y: y, width: chatW, height: btnH, action: 'openChat' })
}

GameScene.prototype._canSubmit = function () {
  if (this._submitted) return false
  var phase = this.engine.phase
  var isEncryptor = this.engine.isEncryptor(this.myClientId)
  var isInterceptor = this.engine.isInterceptor(this.myClientId)
  var filled = this.inputValues[0] && this.inputValues[1] && this.inputValues[2]

  if (phase === PHASE.ENCRYPT && isEncryptor) {
    return filled
  }
  if (phase === PHASE.DECRYPT) {
    if (isInterceptor) {
      // 拦截者（不管是否兼任加密者）：第2轮起可拦截
      return this.engine.round >= 2 && filled
    }
    if (!isEncryptor && !isInterceptor) {
      // 纯猜测者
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
  var cardGap = rpx(6)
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

  // 动态卡片高度：标签区rpx(34) + 每行线索rpx(16) + 底部间距rpx(4)
  var baseCardH = rpx(38)
  var lineH = rpx(16)
  var cardH = baseCardH + Math.max(maxClueLines, 2) * lineH + rpx(4)
  // 限制最大高度
  var maxCardH = rpx(240)
  if (cardH > maxCardH) cardH = maxCardH

  for (var i = 0; i < 4; i++) {
    var cx = sx + i * (cardW + cardGap)

    drawRoundRect(ctx, cx, startY, cardW, cardH, rpx(6), {
      fill: '#d0d8e2', stroke: '#9aaaba', lineWidth: rpx(1)
    })

    // 关键词标签（编号+关键词在同一行）
    var tagW = cardW - rpx(4)
    var tagH = rpx(26)
    var tagX = cx + rpx(2)
    var tagY = startY + rpx(4)

    if (showingOpponent && !this._reviewMode) {
      // 对方关键词（非复盘）— 显示猜测或???
      var guess = this._opponentGuesses[i] || ''
      drawRoundRect(ctx, tagX, tagY, tagW, tagH, rpx(4), {
        fill: guess ? '#5a5a7a' : '#888899'
      })
      var oppLabel = (i + 1) + '.' + (guess || '???')
      drawText(ctx, oppLabel, tagX + tagW / 2, tagY + tagH / 2, {
        fontSize: guess ? rpx(10) : rpx(12),
        color: guess ? '#eeddff' : '#cccccc', fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle',
        maxWidth: tagW - rpx(4)
      })
      // 可点击输入猜测
      this.touchAreas.push({
        x: tagX, y: tagY, width: tagW, height: tagH,
        action: 'guessOpponentWord', wordIndex: i
      })
    } else if (showingOpponent && this._reviewMode) {
      // 复盘模式 — 显示真实关键词
      drawRoundRect(ctx, tagX, tagY, tagW, tagH, rpx(4), {
        fill: '#7a6a8a'
      })
      drawText(ctx, (i + 1) + '.' + team.words[i], tagX + tagW / 2, tagY + tagH / 2, {
        fontSize: rpx(11), color: COLORS.white, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle',
        maxWidth: tagW - rpx(4)
      })
    } else {
      drawRoundRect(ctx, tagX, tagY, tagW, tagH, rpx(4), {
        fill: COLORS.wordCardBg
      })
      drawText(ctx, (i + 1) + '.' + team.words[i], tagX + tagW / 2, tagY + tagH / 2, {
        fontSize: rpx(11), color: COLORS.white, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle',
        maxWidth: tagW - rpx(4)
      })
    }

    // 历史线索（按轮次对齐，每轮占一行，没用到的留空）
    var histY = tagY + tagH + rpx(4)
    for (var h = 0; h < history.length; h++) {
      if (histY + rpx(12) > startY + cardH - rpx(2)) break
      var hrec = history[h]
      var foundClue = ''
      for (var c = 0; c < hrec.code.length; c++) {
        if (hrec.code[c] === i + 1) {
          foundClue = hrec.clues[c] || '...'
          break
        }
      }
      if (foundClue) {
        drawText(ctx, foundClue, cx + cardW / 2, histY, {
          fontSize: rpx(10), color: '#3a4a5a',
          textAlign: 'center', textBaseline: 'top',
          maxWidth: cardW - rpx(4)
        })
      } else {
        // 该轮没用到此关键词，显示空占位（保持对齐）
        drawText(ctx, '-', cx + cardW / 2, histY, {
          fontSize: rpx(10), color: '#c0c8d0',
          textAlign: 'center', textBaseline: 'top'
        })
      }
      histY += lineH
    }
  }

  // 「密电记录」按钮（右侧中间位置）
  var recBtnW = rpx(28)
  var recBtnH = rpx(28)
  var recBtnX = W - recBtnW - rpx(8)
  var recBtnCenterY = startY + cardH / 2
  var recBtnY = recBtnCenterY - recBtnH / 2
  // 存储按钮中心Y，供历史页返回按钮对齐
  this._recBtnCenterY = recBtnCenterY
  drawCircle(ctx, recBtnX + recBtnW / 2, recBtnY + recBtnH / 2, rpx(14), {
    fill: '#2a3a4a', stroke: '#4a6a7a', lineWidth: rpx(1)
  })
  ctx.save()
  ctx.font = rpx(14) + 'px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('📋', recBtnX + recBtnW / 2, recBtnY + recBtnH / 2)
  ctx.restore()
  this.touchAreas.push({
    x: recBtnX, y: recBtnY, width: recBtnW, height: recBtnH,
    action: 'togglePage'
  })

  // 上轮记录区（使用和密电记录相同的表格格式）
  var recY = startY + cardH + rpx(4)
  var teamAHist = this.engine.teamA.history
  var teamBHist = this.engine.teamB.history
  var lastHistoryA = teamAHist.length > 0 ? teamAHist[teamAHist.length - 1] : null
  var lastHistoryB = teamBHist.length > 0 ? teamBHist[teamBHist.length - 1] : null

  if (lastHistoryA || lastHistoryB) {
    var lastRound = lastHistoryA ? lastHistoryA.round : (lastHistoryB ? lastHistoryB.round : 0)
    var lastHasIntercept = lastRound >= 2
    var lastDataRowH = rpx(20)
    var lastTableH = rpx(18) + 3 * lastDataRowH + rpx(2)
    var lastTotalH = rpx(20) + rpx(16) + lastTableH  // 标题 + 队名行 + 表格
    var lastHalfW = (W - rpx(22) - rpx(6)) / 2
    var lastLeftX = rpx(11)
    var lastRightX = lastLeftX + lastHalfW + rpx(6)

    if (recY + lastTotalH < H) {
      // 轮次标题
      drawRoundRect(ctx, rpx(8), recY, W - rpx(16), rpx(18), rpx(4), { fill: '#2a3a4a' })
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
        fill: '#222838', stroke: '#2a3a4a', lineWidth: rpx(1)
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

  var startY = T + rpx(134)
  var panelH = H - startY - rpx(10)
  drawRoundRect(ctx, rpx(6), startY, W - rpx(12), panelH, rpx(10), {
    fill: '#222838', stroke: '#2a3a4a', lineWidth: rpx(1)
  })

  drawText(ctx, '密电记录', W / 2, startY + rpx(14), {
    fontSize: rpx(15), color: COLORS.gold, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  // 返回按钮（右侧，与密电记录📋按钮同位）
  var backBtnW = rpx(28)
  var backBtnH = rpx(28)
  var backBtnX = W - backBtnW - rpx(8)
  var backBtnCenterY = this._recBtnCenterY || (startY + panelH / 2)
  var backBtnY = backBtnCenterY - backBtnH / 2
  drawCircle(ctx, backBtnX + backBtnW / 2, backBtnY + backBtnH / 2, rpx(14), {
    fill: '#2a3a4a', stroke: '#4a6a7a', lineWidth: rpx(1)
  })
  drawText(ctx, '←', backBtnX + backBtnW / 2, backBtnY + backBtnH / 2, {
    fontSize: rpx(14), color: '#cccccc', fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
  this.touchAreas.push({
    x: backBtnX, y: backBtnY, width: backBtnW, height: backBtnH,
    action: 'togglePage'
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
    drawRoundRect(ctx, leftX, rowY, halfW * 2 + rpx(6), rpx(18), rpx(4), { fill: '#2a3a4a' })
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
    var dataRowH = rpx(20)
    var tableH = rpx(18) + 3 * dataRowH + rpx(2)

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
  // 框背景（更亮的深色）
  drawRoundRect(ctx, x, y, w, h, rpx(6), {
    fill: '#1e2e3e', stroke: '#3a5a6a', lineWidth: rpx(1)
  })

  if (!rec) {
    drawText(ctx, '-', x + w / 2, y + h / 2, {
      fontSize: rpx(13), color: '#778899', textAlign: 'center', textBaseline: 'middle'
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

  var headerH = rpx(18)
  var dataRowH = rpx(20)

  // ---- 表头行 ----
  var headY = y + rpx(1)

  // 表头背景
  ctx.save()
  ctx.fillStyle = '#2a4a5a'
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
      fontSize: rpx(10), color: '#bbccdd',
      textAlign: 'center', textBaseline: 'middle',
      maxWidth: clueColW - rpx(4)
    })
  }

  // 猜测总结果标记
  var guessOkAll = rec.correct
  var guessMark = guessOkAll ? '\u2713' : '\u2717'
  var guessMarkColor = guessOkAll ? COLORS.greenOk : COLORS.redBad

  drawText(ctx, '答案', colXs[1] + dataColW / 2, headY + headerH / 2, {
    fontSize: rpx(10), color: COLORS.gold, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
  drawText(ctx, '猜' + guessMark, colXs[2] + dataColW / 2, headY + headerH / 2, {
    fontSize: rpx(10), color: guessMarkColor, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  if (hasIntercept) {
    var intOkAll = rec.interceptSuccess
    var intMark = intOkAll ? '\u2713' : '\u2717'
    var intMarkColor = intOkAll ? COLORS.greenOk : COLORS.redBad
    if (rec.interceptGuess) {
      drawText(ctx, '截' + intMark, colXs[3] + dataColW / 2, headY + headerH / 2, {
        fontSize: rpx(10), color: intMarkColor, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })
    } else {
      drawText(ctx, '截', colXs[3] + dataColW / 2, headY + headerH / 2, {
        fontSize: rpx(10), color: '#8899aa', fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })
    }
  }

  // ---- 数据行 A/B/C ----
  var rowLabels = ['A', 'B', 'C']
  var oppCode = rec.opponentCode || rec.code  // 拦截用对方密码，兼容旧数据
  for (var ri = 0; ri < 3; ri++) {
    var ry = headY + headerH + ri * dataRowH + dataRowH / 2
    var codeNum = parseInt(rec.code[ri])
    var clue = rec.clues[ri] || '...'

    // 线索列：居中显示，自适应字体（5个字以内rpx(11)，更多缩小）
    var baseFontSize = rpx(11)
    var clueFontSize = baseFontSize
    if (clue.length > 5) {
      clueFontSize = Math.max(rpx(7), baseFontSize * 5 / clue.length)
    }
    drawText(ctx, clue, colXs[0] + clueColW / 2, ry, {
      fontSize: clueFontSize, color: '#ddeeff',
      textAlign: 'center', textBaseline: 'middle', maxWidth: clueColW - rpx(6)
    })

    // 答案列
    drawText(ctx, '' + codeNum, colXs[1] + dataColW / 2, ry, {
      fontSize: rpx(12), color: COLORS.gold, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })

    // 猜测列（对比己方密码，统一转数字避免类型不一致）
    var gNum = rec.teamGuess ? rec.teamGuess[ri] : '?'
    var gOk = rec.teamGuess && parseInt(rec.teamGuess[ri]) === codeNum
    drawText(ctx, '' + gNum, colXs[2] + dataColW / 2, ry, {
      fontSize: rpx(12), color: gOk ? COLORS.greenOk : COLORS.redBad, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })

    // 拦截列（对比对方密码，统一转数字避免类型不一致）
    if (hasIntercept) {
      if (rec.interceptGuess) {
        var iNum = rec.interceptGuess[ri]
        var iOk = parseInt(rec.interceptGuess[ri]) === parseInt(oppCode[ri])
        drawText(ctx, '' + iNum, colXs[3] + dataColW / 2, ry, {
          fontSize: rpx(12), color: iOk ? COLORS.greenOk : COLORS.redBad, fontWeight: 'bold',
          textAlign: 'center', textBaseline: 'middle'
        })
      } else {
        drawText(ctx, '-', colXs[3] + dataColW / 2, ry, {
          fontSize: rpx(11), color: '#778899',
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
      ctx.strokeStyle = '#3a5a6a'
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
  ctx.strokeStyle = '#3a5a6a'
  ctx.lineWidth = rpx(0.5)
  for (var vi = 1; vi <= numDataCols; vi++) {
    ctx.beginPath()
    ctx.moveTo(colXs[vi], headY + headerH)
    ctx.lineTo(colXs[vi], headY + headerH + 3 * dataRowH)
    ctx.stroke()
  }
  ctx.restore()
}

// ========== 复盘界面 ==========

GameScene.prototype._renderReviewPage = function (ctx, W, H) {
  // 全屏覆盖
  ctx.fillStyle = COLORS.bg
  ctx.fillRect(0, 0, W, H)

  var topY = T + rpx(4)

  // ---- 右上角 × 关闭按钮 ----
  var closeR = rpx(14)
  var closeX = W - rpx(24)
  var closeY = topY + rpx(14)
  drawCircle(ctx, closeX, closeY, closeR, {
    fill: '#3a2a2a', stroke: '#6a4a4a', lineWidth: rpx(1)
  })
  drawText(ctx, '✕', closeX, closeY, {
    fontSize: rpx(14), color: '#ff8888', fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
  this.touchAreas.push({
    x: closeX - closeR, y: closeY - closeR, width: closeR * 2, height: closeR * 2,
    action: 'exitGame'
  })

  // ---- 标题 ----
  drawText(ctx, '赛后复盘', rpx(16), topY + rpx(14), {
    fontSize: rpx(16), color: COLORS.gold, fontWeight: 'bold',
    textBaseline: 'middle'
  })

  // ---- 队伍切换按钮 ----
  var tabY = topY + rpx(32)
  var tabW = (W - rpx(30)) / 2
  var tabH = rpx(30)
  var tabAX = rpx(10)
  var tabBX = tabAX + tabW + rpx(10)
  var isA = this._reviewTeam === 'teamA'

  drawRoundRect(ctx, tabAX, tabY, tabW, tabH, rpx(8), {
    fill: isA ? COLORS.teamABg : '#222838',
    stroke: isA ? '#a05540' : '#2a3a4a', lineWidth: rpx(isA ? 2 : 1)
  })
  drawText(ctx, '红队', tabAX + tabW / 2, tabY + tabH / 2, {
    fontSize: rpx(13), color: isA ? '#ffffff' : '#8899aa', fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
  this.touchAreas.push({ x: tabAX, y: tabY, width: tabW, height: tabH, action: 'reviewSwitchTeam', team: 'teamA' })

  drawRoundRect(ctx, tabBX, tabY, tabW, tabH, rpx(8), {
    fill: !isA ? COLORS.teamBBg : '#222838',
    stroke: !isA ? '#3a6a7a' : '#2a3a4a', lineWidth: rpx(!isA ? 2 : 1)
  })
  drawText(ctx, '蓝队', tabBX + tabW / 2, tabY + tabH / 2, {
    fontSize: rpx(13), color: !isA ? '#ffffff' : '#8899aa', fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
  this.touchAreas.push({ x: tabBX, y: tabY, width: tabW, height: tabH, action: 'reviewSwitchTeam', team: 'teamB' })

  // ---- 关键词区域 ----
  var team = isA ? this.engine.teamA : this.engine.teamB
  var kwY = tabY + tabH + rpx(8)
  var cardGap = rpx(4)
  var cardW = (W - rpx(16) - cardGap * 3) / 4
  var cardH = rpx(46)
  var sx = rpx(8)

  for (var i = 0; i < 4; i++) {
    var cx = sx + i * (cardW + cardGap)

    drawRoundRect(ctx, cx, kwY, cardW, cardH, rpx(6), {
      fill: '#e0e8f0', stroke: '#b0bcc8', lineWidth: rpx(1)
    })

    drawText(ctx, 'No.' + (i + 1), cx + rpx(4), kwY + rpx(4), {
      fontSize: rpx(8), color: '#8899aa'
    })

    // 关键词（复盘模式全部显示）
    var tagW = cardW - rpx(6)
    var tagH = rpx(24)
    var tagX = cx + rpx(3)
    var tagY = kwY + rpx(14)

    drawRoundRect(ctx, tagX, tagY, tagW, tagH, rpx(4), {
      fill: isA ? COLORS.teamABg : COLORS.teamBBg
    })
    drawText(ctx, team.words[i], tagX + tagW / 2, tagY + tagH / 2, {
      fontSize: rpx(11), color: COLORS.white, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle',
      maxWidth: tagW - rpx(4)
    })
  }

  // ---- 该队伍的历史记录（全宽单栏） ----
  var histStartY = kwY + cardH + rpx(8)
  var history = team.history
  var rowY = histStartY

  drawText(ctx, team.name + '记录', W / 2, rowY + rpx(6), {
    fontSize: rpx(12), color: COLORS.lightText, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
  rowY += rpx(16)

  var tableW = W - rpx(20)
  var dataRowH = rpx(20)
  var tableH = rpx(18) + 3 * dataRowH + rpx(2)

  for (var r = 0; r < history.length; r++) {
    if (rowY + tableH + rpx(22) > H) break

    var rec = history[r]
    var hasIntercept = rec.round >= 2

    // 轮次标题
    drawRoundRect(ctx, rpx(10), rowY, tableW, rpx(16), rpx(4), { fill: '#2a3a4a' })
    drawText(ctx, '第' + rec.round + '轮', rpx(10) + tableW / 2, rowY + rpx(8), {
      fontSize: rpx(10), color: COLORS.gold, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })
    rowY += rpx(20)

    // 全宽表格（复用 _drawHistTable）
    this._drawHistTable(ctx, rpx(10), rowY, tableW, tableH, rec, hasIntercept, true)
    rowY += tableH + rpx(6)
  }

  if (history.length === 0) {
    drawText(ctx, '暂无记录', W / 2, histStartY + rpx(40), {
      fontSize: rpx(14), color: '#556677',
      textAlign: 'center', textBaseline: 'middle'
    })
  }
}

// ========== 游戏结束 ==========

GameScene.prototype.renderGameOver = function (ctx, W, H) {
  // 半透明遮罩
  ctx.save()
  ctx.fillStyle = 'rgba(0,0,0,0.7)'
  ctx.fillRect(0, 0, W, H)
  ctx.restore()

  var isDraw = this.engine.winner === 'draw'
  var panelW = rpx(280)
  var panelH = isDraw ? rpx(260) : rpx(220)
  var px = (W - panelW) / 2
  var py = (H - panelH) / 2

  drawRoundRect(ctx, px, py, panelW, panelH, rpx(16), {
    fill: '#2a2a3a', stroke: isDraw ? '#aaaaaa' : COLORS.gold, lineWidth: rpx(2)
  })

  drawText(ctx, '游戏结束', px + panelW / 2, py + rpx(26), {
    fontSize: rpx(20), color: COLORS.gold, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  var winText = ''
  if (this.engine.winner === 'teamA') winText = '红队获胜！'
  else if (this.engine.winner === 'teamB') winText = '蓝队获胜！'
  else winText = '平局！'

  var winColor = this.engine.winner === 'teamA' ? COLORS.teamABg :
    (this.engine.winner === 'teamB' ? COLORS.teamBBg : '#aaaaaa')

  drawText(ctx, winText, px + panelW / 2, py + rpx(56), {
    fontSize: rpx(24), color: winColor, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  // 分数
  var sA = this.engine.teamA.score
  var sB = this.engine.teamB.score
  drawText(ctx, '红队: 截' + sA.intercept + ' 误' + sA.miss, px + panelW / 2, py + rpx(84), {
    fontSize: rpx(13), color: '#ffdddd', textAlign: 'center', textBaseline: 'middle'
  })
  drawText(ctx, '蓝队: 截' + sB.intercept + ' 误' + sB.miss, px + panelW / 2, py + rpx(100), {
    fontSize: rpx(13), color: '#ddeeff', textAlign: 'center', textBaseline: 'middle'
  })

  // 平局说明
  if (isDraw) {
    drawText(ctx, '双方战绩相同', px + panelW / 2, py + rpx(120), {
      fontSize: rpx(11), color: '#999999',
      textAlign: 'center', textBaseline: 'middle'
    })
  }

  // 按钮区域
  var btnW = rpx(100)
  var btnH = rpx(32)
  var btnGap = rpx(8)

  if (isDraw) {
    // 平局：加赛 + 复盘 + 退出 三个按钮
    var btn3W = rpx(80)
    var totalBtnW = btn3W * 3 + btnGap * 2
    var btnStartX = px + (panelW - totalBtnW) / 2
    var btnY = py + rpx(140)

    // 加赛按钮
    drawButton(ctx, btnStartX, btnY, btn3W, btnH, '加赛一轮', {
      fill: '#c0892a', stroke: '#a07020', lineWidth: rpx(1.5),
      fontSize: rpx(12), fontColor: '#ffffff', fontWeight: 'bold', radius: rpx(8)
    })
    this.touchAreas.push({ x: btnStartX, y: btnY, width: btn3W, height: btnH, action: 'overtime' })

    // 查看复盘
    var reviewX = btnStartX + btn3W + btnGap
    drawButton(ctx, reviewX, btnY, btn3W, btnH, '查看复盘', {
      fill: COLORS.submitBg, stroke: '#2a6a4a', lineWidth: rpx(1.5),
      fontSize: rpx(12), fontColor: COLORS.white, fontWeight: 'bold', radius: rpx(8)
    })
    this.touchAreas.push({ x: reviewX, y: btnY, width: btn3W, height: btnH, action: 'review' })

    // 退出游戏
    var exitX = reviewX + btn3W + btnGap
    drawButton(ctx, exitX, btnY, btn3W, btnH, '退出', {
      fill: '#555555', stroke: '#444444', lineWidth: rpx(1),
      fontSize: rpx(12), fontColor: '#cccccc', fontWeight: 'bold', radius: rpx(8)
    })
    this.touchAreas.push({ x: exitX, y: btnY, width: btn3W, height: btnH, action: 'exitGame' })

    // 加赛说明
    drawText(ctx, '加赛：增加一轮决出胜负', px + panelW / 2, btnY + btnH + rpx(14), {
      fontSize: rpx(10), color: '#888888',
      textAlign: 'center', textBaseline: 'middle'
    })
  } else {
    // 非平局：复盘 + 退出
    var btnX = px + (panelW - btnW) / 2
    var btnY2 = py + rpx(130)

    drawButton(ctx, btnX, btnY2, btnW, btnH, '查看复盘', {
      fill: COLORS.submitBg, stroke: '#2a6a4a', lineWidth: rpx(1.5),
      fontSize: rpx(14), fontColor: COLORS.white, fontWeight: 'bold', radius: rpx(8)
    })
    this.touchAreas.push({ x: btnX, y: btnY2, width: btnW, height: btnH, action: 'review' })

    var exitBtnY = btnY2 + btnH + rpx(8)
    drawButton(ctx, btnX, exitBtnY, btnW, rpx(26), '退出游戏', {
      fill: '#555555', stroke: '#444444', lineWidth: rpx(1),
      fontSize: rpx(11), fontColor: '#cccccc', fontWeight: 'bold', radius: rpx(6)
    })
    this.touchAreas.push({ x: btnX, y: exitBtnY, width: btnW, height: rpx(26), action: 'exitGame' })
  }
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
          pendingActions: null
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
      // 进入复盘模式
      this._reviewMode = true
      this._reviewTeam = this.engine.getTeamForPlayer(this.myClientId) || 'teamA'
      this.render()
      break

    case 'reviewSwitchTeam':
      this._reviewTeam = area.team
      this.render()
      break

    case 'overtime':
      // 加赛一轮：增加最大轮数，重置winner，继续游戏（最多加赛到20轮）
      if (this.engine.round >= 20) {
        this.showToast('已达最大轮数上限')
        break
      }
      this.engine.maxRounds = this.engine.round + 1
      this.engine.winner = null
      this._submitted = false
      this.inputValues = ['', '', '']
      this.engine.nextRound()
      if (this.isHost) this._pushStateToCloud()
      this.showToast('加赛第' + this.engine.round + '轮！')
      this.render()
      break

    case 'inputFocus':
      var focusIdx = area.inputIndex
      var prevIdx = this.activeInput
      // 如果点的是同一个框，不做操作（键盘已在）
      if (prevIdx === focusIdx && this._keyboardForInput === focusIdx) break
      // 关闭旧键盘，标记跳转
      this._keyboardForInput = -1
      this._isJumpingInput = true
      this._kbSession++
      var mySession = this._kbSession
      this.activeInput = focusIdx
      this._keyboardForInput = focusIdx
      // 清空目标框，重新开始输入
      this.inputValues[focusIdx] = ''
      // 先渲染UI（高亮选中行），再延迟弹键盘
      this.render()
      var self2 = this
      setTimeout(function () {
        if (self2._kbSession !== mySession) return
        self2._isJumpingInput = false
        self2._kbActiveSession = mySession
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

    case 'guessOpponentWord':
      // 点击对方关键词???，输入猜测
      var guessIdx = area.wordIndex
      var self3 = this
      this._guessWordIdx = guessIdx
      wx.showKeyboard({
        defaultValue: this._opponentGuesses[guessIdx] || '',
        maxLength: 10,
        multiple: false,
        confirmHold: false,
        confirmType: 'done'
      })
      // 临时监听（用一次性标记）
      this._waitingGuessInput = true
      break

    case 'openChat':
      this._showChat = true
      this.render()
      break

    case 'closeChat':
      this._showChat = false
      this.render()
      break

    case 'sendChat':
      this._sendChatMessage()
      break

    case 'chatInputFocus':
      var selfChat = this
      this._waitingChatInput = true
      wx.showKeyboard({
        defaultValue: this._chatInput || '',
        maxLength: 50,
        multiple: false,
        confirmHold: false,
        confirmType: 'send'
      })
      break
  }
}

// ========== 鲜花/拖鞋互动 ==========

GameScene.prototype._showReactionPopup = function (area) {
  var clue = area.rec ? area.rec.clues[area.clueIndex] : ''
  var encName = area.rec ? (area.rec.encryptorName || '') : ''
  this._reactionPopup = {
    visible: true,
    x: area.x || screenWidth / 2,
    y: area.y || screenHeight / 2,
    clueText: clue,
    encryptorName: encName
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

  var popW = rpx(180)
  var popH = rpx(78)
  var px = (W - popW) / 2
  var py = H / 2 - popH / 2

  drawRoundRect(ctx, px, py, popW, popH, rpx(12), {
    fill: '#2a2a3a', stroke: '#5a6a7a', lineWidth: rpx(1.5),
    shadow: { color: 'rgba(0,0,0,0.4)', blur: rpx(12), offsetY: rpx(4) }
  })

  // 发布者名字
  var encName = this._reactionPopup.encryptorName || ''
  if (encName) {
    drawText(ctx, '发布: ' + encName, px + popW / 2, py + rpx(12), {
      fontSize: rpx(9), color: '#8899aa',
      textAlign: 'center', textBaseline: 'middle'
    })
  }

  // 线索文字
  drawText(ctx, '"' + (this._reactionPopup.clueText || '') + '"', px + popW / 2, py + rpx(26), {
    fontSize: rpx(12), color: '#ccddee', fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle',
    maxWidth: popW - rpx(16)
  })

  // 鲜花按钮
  var btnW = rpx(56)
  var btnH = rpx(28)
  var btnY = py + rpx(44)
  var flowerX = px + popW / 2 - btnW - rpx(8)
  var shoeX = px + popW / 2 + rpx(8)

  drawRoundRect(ctx, flowerX, btnY, btnW, btnH, rpx(8), {
    fill: '#3a5a3a', stroke: '#4a7a4a', lineWidth: rpx(1)
  })
  ctx.save()
  ctx.font = rpx(14) + 'px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('\uD83C\uDF39', flowerX + rpx(16), btnY + btnH / 2)
  ctx.restore()
  drawText(ctx, '鲜花', flowerX + rpx(38), btnY + btnH / 2, {
    fontSize: rpx(11), color: '#aaffaa', fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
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
  ctx.font = rpx(14) + 'px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('\uD83E\uDE74', shoeX + rpx(16), btnY + btnH / 2)
  ctx.restore()
  drawText(ctx, '拖鞋', shoeX + rpx(38), btnY + btnH / 2, {
    fontSize: rpx(11), color: '#ffaaaa', fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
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
    var reactionData = {
      type: type,
      from: this.myClientId,
      clue: clueText,
      ts: Date.now()
    }
    roomRegistry.updateRoom(roomId, { reaction: reactionData })
    // 存储待重试数据（防止被其他云端写入覆盖）
    this._reactionRetry = reactionData
    this._reactionRetryCount = 0
    var self = this
    // 1.5秒后重试一次确保送达
    this._reactionRetryTimer = setTimeout(function () {
      if (self._reactionRetry && self._reactionRetry.ts === reactionData.ts) {
        console.log('[游戏] 重试发送reaction')
        roomRegistry.updateRoom(roomId, { reaction: reactionData })
        self._reactionRetry = null
      }
    }, 1500)
  }
}

/**
 * 播放鲜花/拖鞋特效
 * 鲜花：从底部往上飘一小段后消散
 * 拖鞋：从屏幕边缘砸向中心
 */
GameScene.prototype._playReactionEffect = function (type) {
  var self = this
  var emoji = type === 'flower' ? '\uD83C\uDF39' : '\uD83E\uDE74'
  var W = screenWidth
  var H = screenHeight
  var particles = []

  if (type === 'flower') {
    // 鲜花：从底部中央区域往上飘
    for (var i = 0; i < 6; i++) {
      particles.push({
        x: W * 0.3 + Math.random() * W * 0.4,
        y: H * 0.7 + Math.random() * rpx(40),
        vx: (Math.random() - 0.5) * rpx(1.5),
        vy: -rpx(2.5) - Math.random() * rpx(1.5),
        size: rpx(24) + Math.random() * rpx(10),
        alpha: 1
      })
    }
  } else {
    // 拖鞋：从四周飞向屏幕中心
    var angles = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5, Math.PI * 0.25, Math.PI * 1.25]
    for (var j = 0; j < 6; j++) {
      var a = angles[j] + (Math.random() - 0.5) * 0.3
      var dist = rpx(200) + Math.random() * rpx(60)
      var sx = W / 2 + Math.cos(a) * dist
      var sy = H / 2 + Math.sin(a) * dist
      particles.push({
        x: sx,
        y: sy,
        // 目标方向：朝中心
        tx: W / 2 + (Math.random() - 0.5) * rpx(40),
        ty: H / 2 + (Math.random() - 0.5) * rpx(40),
        size: rpx(26) + Math.random() * rpx(10),
        alpha: 1,
        progress: 0
      })
    }
  }

  // 清除上一个特效定时器
  if (self._effectTimer) clearInterval(self._effectTimer)

  // 存储粒子数据供渲染
  self._effectParticles = particles
  self._effectType = type

  var frames = 0
  var maxFrames = type === 'flower' ? 30 : 20
  self._effectTimer = setInterval(function () {
    frames++
    if (frames > maxFrames) {
      clearInterval(self._effectTimer)
      self._effectTimer = null
      self._effectParticles = null
      self.render()
      return
    }

    var t = frames / maxFrames  // 0→1
    var ctx = self.ctx

    // 重绘整个画面（保持UI最新），然后叠加粒子
    self.render()

    for (var k = 0; k < particles.length; k++) {
      var p = particles[k]

      if (type === 'flower') {
        // 鲜花：匀速上飘 + 轻微左右摆动
        p.x += p.vx + Math.sin(frames * 0.3 + k) * rpx(0.5)
        p.y += p.vy
        p.vy += rpx(0.05)  // 轻微减速
        p.alpha = Math.max(0, 1 - t * t)  // 平滑淡出
      } else {
        // 拖鞋：从外围冲向中心，最后减速
        p.progress = Math.min(1, t * 1.8)  // 提前到达
        var ease = 1 - Math.pow(1 - p.progress, 3)  // easeOutCubic
        p.x = p.x + (p.tx - p.x) * ease * 0.15
        p.y = p.y + (p.ty - p.y) * ease * 0.15
        p.alpha = t > 0.7 ? Math.max(0, 1 - (t - 0.7) / 0.3) : 1
      }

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

// ========== 队伍聊天 ==========

GameScene.prototype._renderChat = function (ctx, W, H) {
  if (!this._showChat) return

  // 半透明遮罩
  ctx.save()
  ctx.fillStyle = 'rgba(0,0,0,0.6)'
  ctx.fillRect(0, 0, W, H)
  ctx.restore()

  var panelW = W - rpx(30)
  var panelH = H * 0.6
  var px = rpx(15)
  var py = (H - panelH) / 2

  drawRoundRect(ctx, px, py, panelW, panelH, rpx(12), {
    fill: '#1a2838', stroke: '#3a5a6a', lineWidth: rpx(1.5)
  })

  // 标题 + 关闭
  drawText(ctx, '队伍聊天', px + panelW / 2, py + rpx(16), {
    fontSize: rpx(14), color: COLORS.white, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
  drawText(ctx, '✕', px + panelW - rpx(16), py + rpx(16), {
    fontSize: rpx(14), color: '#aaaaaa', fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
  this.touchAreas.push({
    x: px + panelW - rpx(28), y: py, width: rpx(28), height: rpx(32),
    action: 'closeChat'
  })

  // 消息列表
  var listY = py + rpx(32)
  var listH = panelH - rpx(72)
  var myTeamKey = this.engine.getTeamForPlayer(this.myClientId)
  var isEncryptor = this.engine.isEncryptor(this.myClientId)
  var currentRound = this.engine.round

  // 过滤可见消息
  var visible = []
  for (var mi = 0; mi < this._chatMessages.length; mi++) {
    var msg = this._chatMessages[mi]
    // 只看己方队伍消息
    if (msg.teamKey !== myTeamKey) continue
    // 加密者看不到本轮队友消息
    if (isEncryptor && msg.round === currentRound && !msg.senderIsEncryptor) continue
    visible.push(msg)
  }

  // 绘制消息（从底部往上）
  var msgY = listY + listH - rpx(4)
  for (var vi = visible.length - 1; vi >= 0; vi--) {
    if (msgY < listY) break
    var vm = visible[vi]
    var msgText = vm.sender + ': ' + vm.text
    drawText(ctx, msgText, px + rpx(12), msgY, {
      fontSize: rpx(11), color: '#c0d0e0',
      textBaseline: 'bottom', maxWidth: panelW - rpx(24)
    })
    msgY -= rpx(18)
  }

  if (visible.length === 0) {
    drawText(ctx, '暂无消息', px + panelW / 2, listY + listH / 2, {
      fontSize: rpx(12), color: '#556677',
      textAlign: 'center', textBaseline: 'middle'
    })
  }

  // 输入框 + 发送按钮
  var inputY = py + panelH - rpx(36)
  var sendW = rpx(50)
  var inputW = panelW - rpx(20) - sendW - rpx(8)
  var inputX = px + rpx(10)

  drawRoundRect(ctx, inputX, inputY, inputW, rpx(28), rpx(6), {
    fill: '#2a3a4a', stroke: '#4a6a7a', lineWidth: rpx(1)
  })
  var chatInput = this._chatInput || ''
  drawText(ctx, chatInput || '输入消息...', inputX + rpx(8), inputY + rpx(14), {
    fontSize: rpx(11), color: chatInput ? '#e0e8f0' : '#667788',
    textBaseline: 'middle', maxWidth: inputW - rpx(16)
  })
  this.touchAreas.push({
    x: inputX, y: inputY, width: inputW, height: rpx(28),
    action: 'chatInputFocus'
  })

  // 发送按钮
  var sendX = inputX + inputW + rpx(8)
  drawButton(ctx, sendX, inputY, sendW, rpx(28), '发送', {
    fill: '#2a8a4a', stroke: '#1a6a3a', lineWidth: rpx(1),
    fontSize: rpx(11), fontColor: '#ffffff', fontWeight: 'bold', radius: rpx(6)
  })
  this.touchAreas.push({
    x: sendX, y: inputY, width: sendW, height: rpx(28),
    action: 'sendChat'
  })
}

GameScene.prototype._sendChatMessage = function () {
  var text = this._chatInput || ''
  if (!text.trim()) return

  var myTeamKey = this.engine.getTeamForPlayer(this.myClientId)
  var isEncryptor = this.engine.isEncryptor(this.myClientId)
  var player = null
  var players = this.sceneParams.players || []
  for (var pi = 0; pi < players.length; pi++) {
    if (players[pi].clientId === this.myClientId) {
      player = players[pi]
      break
    }
  }

  var msg = {
    text: text.trim(),
    sender: player ? player.name : '玩家',
    teamKey: myTeamKey,
    round: this.engine.round,
    senderIsEncryptor: isEncryptor,
    ts: Date.now()
  }

  // 本地追加（立即显示）
  this._chatMessages.push(msg)
  this._chatInput = ''

  // 同步到云端（整个数组上传，registry会按ts去重合并）
  var roomId = this.roomId || this.sceneParams.roomId || ''
  if (roomId) {
    var roomRegistry = require('../network/room-registry')
    roomRegistry.updateRoom(roomId, { chatMessages: this._chatMessages.slice() })
  }

  this.render()
}

/**
 * 同步对方关键词猜测到云端（己方队伍共享）
 */
GameScene.prototype._syncOpponentGuessToCloud = function () {
  var roomId = this.roomId || this.sceneParams.roomId || ''
  if (!roomId) return
  var myTeamKey = this.engine.getTeamForPlayer(this.myClientId)
  if (!myTeamKey) return

  var roomRegistry = require('../network/room-registry')
  var guessData = {}
  guessData[myTeamKey] = this._opponentGuesses.slice()
  roomRegistry.updateRoom(roomId, { opponentGuesses: guessData })
}

/**
 * 从云端合并己方队伍的对方关键词猜测
 * 只接收同队的猜测，按位合并（非空值覆盖空值）
 */
GameScene.prototype._mergeOpponentGuessesFromCloud = function (cloudGuesses) {
  if (!cloudGuesses) return
  var myTeamKey = this.engine.getTeamForPlayer(this.myClientId)
  if (!myTeamKey) return

  var teamGuesses = cloudGuesses[myTeamKey]
  if (!teamGuesses || !Array.isArray(teamGuesses)) return

  var changed = false
  for (var i = 0; i < 4; i++) {
    var cloudVal = teamGuesses[i] || ''
    var localVal = this._opponentGuesses[i] || ''
    // 云端有值而本地没有 → 接收队友的猜测
    if (cloudVal && !localVal) {
      this._opponentGuesses[i] = cloudVal
      changed = true
    }
    // 云端值和本地不同且云端非空 → 取云端（队友可能更新了）
    if (cloudVal && cloudVal !== localVal) {
      this._opponentGuesses[i] = cloudVal
      changed = true
    }
  }
  if (changed && this.showingOpponentWords) {
    this.render()
  }
}

// ========== 线索校验 ==========

/**
 * 检查线索是否和本轮关键词有相同的字
 * 返回 null 表示通过，否则返回冲突的字
 */
GameScene.prototype._validateClue = function (clueText, inputIndex) {
  if (!clueText) return null
  var phase = this.engine.phase
  if (phase !== PHASE.ENCRYPT) return null
  var isEncryptor = this.engine.isEncryptor(this.myClientId)
  if (!isEncryptor) return null

  var myTeam = this.engine.getMyTeam(this.myClientId)
  var rd = this.engine.currentRound
  var myTeamKey = this.engine.getTeamForPlayer(this.myClientId)
  if (!myTeam || !rd || !myTeamKey) return null

  var code = rd[myTeamKey].code
  // 收集本轮3个关键词的所有字
  for (var ci = 0; ci < code.length; ci++) {
    var word = myTeam.words[code[ci] - 1]
    if (!word) continue
    for (var wi = 0; wi < word.length; wi++) {
      var ch = word.charAt(wi)
      if (clueText.indexOf(ch) >= 0) {
        return ch
      }
    }
  }
  return null
}

GameScene.prototype.doSubmit = function () {
  var phase = this.engine.phase
  var myTeamKey = this.engine.getTeamForPlayer(this.myClientId)
  if (!myTeamKey) return

  var isEncryptor = this.engine.isEncryptor(this.myClientId)
  var isInterceptor = this.engine.isInterceptor(this.myClientId)
  var roomRegistry = require('../network/room-registry')
  var roomId = this.sceneParams.roomId || ''

  var _submitToEngine = function (engine, type, teamKey, data, isHost, pushFn) {
    if (isHost) {
      // 房主：直接操作本地引擎
      if (type === 'submitClues') {
        engine.submitClues(teamKey, data)
      } else if (type === 'submitGuess') {
        engine.submitGuess(teamKey, data)
      } else if (type === 'submitIntercept') {
        engine.submitIntercept(teamKey, data)
      }
      if (pushFn) pushFn()
    }
    if (!isHost && roomId) {
      // 非房主：只写云端 pendingActions 队列，不修改本地引擎
      var actionId = self.myClientId + '_' + type + '_' + Date.now()
      var actionData = { type: type, teamKey: teamKey, ts: Date.now(), actionId: actionId }
      if (type === 'submitClues') actionData.clues = data
      else actionData.guess = data
      roomRegistry.updateRoom(roomId, { pendingActions: [actionData] })
      // 存储待重试数据
      self._pendingActionRetry = actionData
      self._pendingActionRetryTs = Date.now()
      self._pendingActionPhase = engine.phase
      self._pendingActionRound = engine.round
    }
  }

  var self = this

  if (phase === PHASE.ENCRYPT && isEncryptor) {
    // 加密者提交线索 — 先校验
    var clues = this.inputValues.slice()
    if (clues[0] && clues[1] && clues[2]) {
      for (var vi = 0; vi < 3; vi++) {
        var badChar = this._validateClue(clues[vi], vi)
        if (badChar) {
          this.showToast('线索"' + clues[vi] + '"包含关键词中的字"' + badChar + '"，请修改')
          this.inputValues[vi] = ''
          this.render()
          return
        }
      }
      _submitToEngine(this.engine, 'submitClues', myTeamKey, clues, this.isHost, function () { self._pushStateToCloud() })
      this._submitted = true
      this.showToast('线索已提交')
      this.render()
    }
  } else if (phase === PHASE.DECRYPT && isInterceptor && !isEncryptor && this.engine.round >= 2) {
    // 专职拦截者拦截对方密码（3+人队，第2轮起）
    var intGuess1 = this.inputValues.map(function (v) { return parseInt(v) })
    if (intGuess1[0] && intGuess1[1] && intGuess1[2]) {
      _submitToEngine(this.engine, 'submitIntercept', myTeamKey, intGuess1, this.isHost, function () { self._pushStateToCloud() })
      this._submitted = true
      this.showToast('拦截已提交')
      this.render()
    }
  } else if (phase === PHASE.DECRYPT && isEncryptor && isInterceptor && this.engine.round >= 2) {
    // 加密者兼拦截者拦截对方密码（2人队）
    var intGuess2 = this.inputValues.map(function (v) { return parseInt(v) })
    if (intGuess2[0] && intGuess2[1] && intGuess2[2]) {
      _submitToEngine(this.engine, 'submitIntercept', myTeamKey, intGuess2, this.isHost, function () { self._pushStateToCloud() })
      this._submitted = true
      this.showToast('拦截已提交')
      this.render()
    }
  } else if (phase === PHASE.DECRYPT && !isEncryptor && !isInterceptor) {
    // 猜测者猜己方密码
    var guess = this.inputValues.map(function (v) { return parseInt(v) })
    if (guess[0] && guess[1] && guess[2]) {
      _submitToEngine(this.engine, 'submitGuess', myTeamKey, guess, this.isHost, function () { self._pushStateToCloud() })
      this._submitted = true
      this.showToast('猜测已提交')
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
 * 房主：推送游戏状态到云端（带节流，最少间隔300ms）
 */
GameScene.prototype._pushStateToCloud = function () {
  if (!this.isHost) return
  var roomId = this.roomId || this.sceneParams.roomId || ''
  if (!roomId) return

  var now = Date.now()
  var self = this
  // 节流：距上次推送不足300ms，延迟合并
  if (this._lastPushTs && now - this._lastPushTs < 300) {
    if (!this._pushPending) {
      this._pushPending = true
      setTimeout(function () {
        self._pushPending = false
        self._pushStateToCloud()
      }, 300)
    }
    return
  }
  this._lastPushTs = now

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
      this._handledActionIds = {}  // 已处理的actionId集合
      this._gameCloudTimer = setInterval(function () {
        roomRegistry.findRoom(roomId)
          .then(function (room) {
            if (!room) return

            // 检查待处理的玩家操作队列
            var actions = room.pendingActions || []
            var processed = false
            var processedIds = []
            for (var ai = 0; ai < actions.length; ai++) {
              var action = actions[ai]
              if (!action || !action.type) continue
              // 用actionId去重（防止重试导致重复执行）
              var actId = action.actionId || ('legacy_' + action.ts)
              if (self._handledActionIds[actId]) continue
              self._handledActionIds[actId] = true
              processedIds.push(actId)
              processed = true
              console.log('[游戏] 房主处理玩家操作:', action.type, actId)
              if (action.type === 'submitClues') {
                self.engine.submitClues(action.teamKey, action.clues)
              } else if (action.type === 'submitGuess') {
                self.engine.submitGuess(action.teamKey, action.guess)
              } else if (action.type === 'submitIntercept') {
                self.engine.submitIntercept(action.teamKey, action.guess)
              }
            }
            if (processed) {
              // 只移除已处理的action（不影响其他玩家同时写入的新action）
              var newState = self.engine.exportState()
              roomRegistry.updateRoom(roomId, { removeActionIds: processedIds, gameState: newState })
              self.render()
            }

            // 房主也同步聊天消息（接收其他玩家发的）
            if (room.chatMessages && room.chatMessages.length > self._chatMessages.length) {
              self._chatMessages = room.chatMessages
              if (self._showChat) self.render()
            }

            // 房主也接收鲜花/拖鞋反应
            if (room.reaction && room.reaction.ts) {
              var lastRTs = self._lastReactionTs || 0
              if (room.reaction.ts > lastRTs && room.reaction.from !== self.myClientId) {
                self._lastReactionTs = room.reaction.ts
                self._playReactionEffect(room.reaction.type)
              }
            }

            // 同步对方关键词猜测（己方队伍共享）
            self._mergeOpponentGuessesFromCloud(room.opponentGuesses)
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
              // 阶段/轮次变化说明操作已被处理，清除重试
              self._pendingActionRetry = null
            }

            self.engine.importState(state)
            self.render()
          }

          // 非房主：如果有待重试的操作且超过2秒未被处理，重新写入
          if (self._pendingActionRetry && self._pendingActionRetryTs) {
            var elapsed = Date.now() - self._pendingActionRetryTs
            // 操作仍在同一阶段/轮次 → host可能没收到，每2秒重试一次
            if (elapsed > 2000 && self.engine.phase === self._pendingActionPhase && self.engine.round === self._pendingActionRound) {
              console.log('[游戏] 非房主重试pendingAction:', self._pendingActionRetry.type)
              self._pendingActionRetryTs = Date.now()
              roomRegistry.updateRoom(roomId, { pendingActions: [self._pendingActionRetry] })
            }
            // 超过15秒还没处理，放弃重试并允许重新提交
            if (elapsed > 15000) {
              self._pendingActionRetry = null
              self._submitted = false
              self.render()
            }
          }

          // 检测鲜花/拖鞋反应
          if (room.reaction && room.reaction.ts) {
            var lastReactionTs = self._lastReactionTs || 0
            if (room.reaction.ts > lastReactionTs && room.reaction.from !== self.myClientId) {
              self._lastReactionTs = room.reaction.ts
              self._playReactionEffect(room.reaction.type)
            }
          }

          // 同步聊天消息
          if (room.chatMessages && room.chatMessages.length > self._chatMessages.length) {
            self._chatMessages = room.chatMessages
            if (self._showChat) self.render()
          }

          // 同步对方关键词猜测（己方队伍共享）
          self._mergeOpponentGuessesFromCloud(room.opponentGuesses)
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
  this._isJumpingInput = false
  this._kbSession = 0       // 每次打开新键盘递增
  this._kbActiveSession = 0 // 当前活跃的键盘会话

  // 移动端系统键盘输入
  wx.onKeyboardInput(function (res) {
    if (self._isJumpingInput) return
    if (self._waitingGuessInput) return
    // 聊天输入模式
    if (self._waitingChatInput) {
      self._chatInput = res.value || ''
      self.render()
      return
    }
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
    // 猜测对方关键词模式
    if (self._waitingGuessInput) {
      self._waitingGuessInput = false
      var gi = self._guessWordIdx
      if (gi >= 0 && gi < 4) {
        self._opponentGuesses[gi] = res.value || ''
        // 同步到云端（己方队伍共享）
        self._syncOpponentGuessToCloud()
      }
      self.render()
      return
    }
    // 聊天输入模式
    if (self._waitingChatInput) {
      self._waitingChatInput = false
      self._chatInput = res.value || ''
      self._sendChatMessage()
      return
    }
    var idx = self._keyboardForInput
    if (idx >= 0 && idx < 3) {
      self.inputValues[idx] = res.value || ''
      // 实时校验：线索不能和关键词有相同的字
      var badCh = self._validateClue(self.inputValues[idx], idx)
      if (badCh) {
        self.showToast('线索包含关键词中的"' + badCh + '"，已清空')
        self.inputValues[idx] = ''
      }
    }
    // 让旧键盘的所有后续事件失效
    self._isJumpingInput = true
    self._kbSession++
    self._jumpToNextEmptyInput()
  })

  wx.onKeyboardComplete && wx.onKeyboardComplete(function () {
    // 猜测对方关键词模式
    if (self._waitingGuessInput) {
      self._waitingGuessInput = false
      self.render()
      return
    }
    // 聊天输入模式
    if (self._waitingChatInput) {
      self._waitingChatInput = false
      self.render()
      return
    }
    // 跳转中 → 说明是旧键盘关闭触发的，忽略
    if (self._isJumpingInput) {
      self._isJumpingInput = false
      return
    }
    // 会话不匹配 → 旧键盘的延迟事件，忽略
    if (self._kbActiveSession !== self._kbSession) return
    // 正常关闭键盘（用户点了空白区域等）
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
    this._kbSession++
    var mySession = this._kbSession
    this._keyboardForInput = nextIdx
    this.activeInput = nextIdx
    this.render()
    setTimeout(function () {
      if (self._kbSession !== mySession) return
      self._isJumpingInput = false
      self._kbActiveSession = mySession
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
  if (this._effectTimer) clearInterval(this._effectTimer)
  if (this._gameCloudTimer) clearInterval(this._gameCloudTimer)
  if (this._localDisplayTimer) clearInterval(this._localDisplayTimer)
  if (this._hostTimeSyncTimer) clearInterval(this._hostTimeSyncTimer)
  if (this._reactionRetryTimer) clearTimeout(this._reactionRetryTimer)
  if (this._onGameBroadcast) gameServer.off('broadcast', this._onGameBroadcast)
  this._pendingActionRetry = null
  this._reactionRetry = null
  this._handledActionIds = null
  this._pushPending = false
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
