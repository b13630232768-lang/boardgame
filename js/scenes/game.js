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
PHASE_NAMES[PHASE.WORD_SELECT] = '选词阶段'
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

  // 游戏状态（非房主从云端同步）
  this.gameState = null

  if (this.isHost) {
    // 房主：创建并运行引擎
    this.engine = new DecryptoEngine({
      players: params.players,
      settings: params.settings
    })
    this._bindEngineEvents()
    this.engine.start()
  } else {
    // 非房主：创建引擎但不 start，等待云端状态
    this.engine = new DecryptoEngine({
      players: params.players,
      settings: params.settings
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
    if (data && data.phase === PHASE.ENCRYPT && self.engine.isEncryptor(self.myClientId)) {
      self.activeInput = 0
    }
    if (data && data.phase === PHASE.WORD_SELECT) {
      self._startWordSelectAnimation()
    }
    self.render()
  })

  this.engine.on('wordRerolled', function () {
    self._pushStateToCloud()
    self.render()
  })

  this.engine.on('wordsConfirmed', function () {
    self._pushStateToCloud()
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
    self.render()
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

  if (this.engine.phase === PHASE.WORD_SELECT) {
    this.renderWordSelectOverlay(ctx, W, H)
  }

  if (this.engine.phase === PHASE.GAME_OVER) {
    this.renderGameOver(ctx, W, H)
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

  var barX = rpx(40)
  var barW = W - rpx(80)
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
  var h = rpx(36)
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

  // 单行：加密者 + 状态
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

  drawText(ctx, '密:' + encName, x + rpx(8), y + h / 2, {
    fontSize: rpx(10), color: COLORS.lightText, textBaseline: 'middle',
    maxWidth: w / 2 - rpx(12)
  })

  var statusColor = (statusText.indexOf('已') >= 0) ? COLORS.greenOk : COLORS.gold
  drawText(ctx, statusText, x + w - rpx(8), y + h / 2, {
    fontSize: rpx(10), color: statusColor, fontWeight: 'bold',
    textAlign: 'right', textBaseline: 'middle'
  })
}

// ========== 密电操作区 ==========

GameScene.prototype.renderActionArea = function (ctx, W) {
  var y = T + rpx(144)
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

  // 标题
  var title = ''
  if (phase === PHASE.ENCRYPT) {
    if (isEncryptor) {
      title = '你是加密者！密码: ' + rdMyTeam.code.join(' - ')
    } else {
      title = '等待加密者给出线索...'
    }
  } else if (phase === PHASE.DECRYPT) {
    if (isEncryptor) {
      // 加密者在猜测阶段负责拦截对方
      title = this.engine.round >= 2 ? '拦截对方密码！' : '等待队友猜测...'
    } else {
      title = '根据线索猜测己方密码'
    }
  } else if (phase === PHASE.REVEAL) {
    title = '本轮结算'
  }

  drawText(ctx, title, ax + rpx(12), y + rpx(12), {
    fontSize: rpx(13), color: COLORS.gold, fontWeight: 'bold',
    maxWidth: areaW - rpx(24)
  })

  // 显示线索 / 输入框
  if (phase === PHASE.ENCRYPT && isEncryptor) {
    this._renderClueInputs(ctx, ax, y, areaW, rdMyTeam)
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
        this._renderInterceptArea(ctx, ax, y, areaW, rd, myTeamKey)
      } else {
        drawText(ctx, '等待队友猜测密码...', ax + areaW / 2, y + areaH / 2, {
          fontSize: rpx(14), color: COLORS.lightText, textAlign: 'center', textBaseline: 'middle'
        })
      }
    } else {
      // 非加密者：猜己方密码
      this._renderDecryptArea(ctx, ax, y, areaW, rdMyTeam, myTeamKey)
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

    // ---- 输入框（行内右侧）----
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
    var displayText = val || '输入线索'
    drawText(ctx, displayText, inputX + rpx(8), inputY + inputH / 2, {
      fontSize: rpx(13), color: val ? COLORS.darkText : '#999999',
      textBaseline: 'middle', maxWidth: inputW - rpx(20)
    })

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
  // 显示线索
  drawText(ctx, '本轮线索:', ax + rpx(12), y + rpx(32), {
    fontSize: rpx(12), color: COLORS.lightText
  })

  for (var i = 0; i < 3; i++) {
    var clue = rdMyTeam.clues[i] || '...'
    var cy = y + rpx(50) + i * rpx(24)

    drawText(ctx, (i + 1) + '. ' + clue, ax + rpx(20), cy, {
      fontSize: rpx(13), color: COLORS.white, fontWeight: 'bold',
      maxWidth: areaW - rpx(110)
    })

    // 猜测输入：数字选择
    var numX = ax + areaW - rpx(80)
    for (var n = 1; n <= 4; n++) {
      var nx = numX + (n - 1) * rpx(20)
      var selected = this.inputValues[i] === '' + n
      var numR = rpx(8)

      drawCircle(ctx, nx, cy + rpx(6), numR, {
        fill: selected ? COLORS.wordCardBg : '#4a4a5a',
        stroke: selected ? '#ffffff' : '#666666',
        lineWidth: rpx(1)
      })
      drawText(ctx, '' + n, nx, cy + rpx(6), {
        fontSize: rpx(10), color: COLORS.white, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })

      this.touchAreas.push({
        x: nx - numR, y: cy + rpx(6) - numR, width: numR * 2, height: numR * 2,
        action: 'selectNum', inputIndex: i, value: n
      })
    }
  }
}

GameScene.prototype._renderInterceptArea = function (ctx, ax, y, areaW, rd, myTeamKey) {
  var opponentKey = myTeamKey === 'teamA' ? 'teamB' : 'teamA'
  var rdOpponent = rd[opponentKey]

  drawText(ctx, '对方线索:', ax + rpx(12), y + rpx(32), {
    fontSize: rpx(12), color: COLORS.lightText
  })

  for (var i = 0; i < 3; i++) {
    var clue = rdOpponent.clues[i] || '...'
    var cy = y + rpx(50) + i * rpx(24)

    drawText(ctx, (i + 1) + '. ' + clue, ax + rpx(20), cy, {
      fontSize: rpx(13), color: COLORS.accent, fontWeight: 'bold',
      maxWidth: areaW - rpx(110)
    })

    var numX = ax + areaW - rpx(80)
    for (var n = 1; n <= 4; n++) {
      var nx = numX + (n - 1) * rpx(20)
      var selected = this.inputValues[i] === '' + n
      var numR = rpx(8)

      drawCircle(ctx, nx, cy + rpx(6), numR, {
        fill: selected ? COLORS.accent : '#4a4a5a',
        stroke: selected ? '#ffffff' : '#666666',
        lineWidth: rpx(1)
      })
      drawText(ctx, '' + n, nx, cy + rpx(6), {
        fontSize: rpx(10), color: COLORS.white, fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })

      this.touchAreas.push({
        x: nx - numR, y: cy + rpx(6) - numR, width: numR * 2, height: numR * 2,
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

  drawButton(ctx, btnX, y, btnW, btnH, '提交', {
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
  var phase = this.engine.phase
  var isEncryptor = this.engine.isEncryptor(this.myClientId)
  var filled = this.inputValues[0] && this.inputValues[1] && this.inputValues[2]

  if (phase === PHASE.ENCRYPT && isEncryptor) {
    return filled
  }
  if (phase === PHASE.DECRYPT) {
    if (isEncryptor) {
      // 加密者在猜测阶段做拦截（第2轮起）
      return this.round >= 2 && filled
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

  // ---- 左上角小切换按钮 ----
  var myTeamKey = this.engine.getTeamForPlayer(this.myClientId)
  var btnLabel = showingOpponent ? '对方' : '己方'
  var btnColor = showingOpponent
    ? (myTeamKey === 'teamA' ? '#4a7a8a' : '#c0695a')
    : (myTeamKey === 'teamA' ? '#c0695a' : '#4a7a8a')
  var btnW = rpx(36)
  var btnH = rpx(16)
  var btnX = rpx(10)
  var btnY = startY - rpx(20)

  drawRoundRect(ctx, btnX, btnY, btnW, btnH, rpx(4), {
    fill: btnColor, stroke: '#ffffff33', lineWidth: rpx(1)
  })
  drawText(ctx, btnLabel, btnX + btnW / 2, btnY + btnH / 2, {
    fontSize: rpx(9), color: '#ffffff', fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })
  this.touchAreas.push({
    x: btnX, y: btnY, width: btnW, height: btnH,
    action: 'toggleTeamWords', value: !showingOpponent
  })

  // ---- 4张关键词卡片 ----
  var cardGap = rpx(4)
  var cardW = (W - rpx(16) - cardGap * 3) / 4
  var cardH = rpx(110)
  var sx = rpx(8)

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

    // 历史线索
    var history = team ? team.history : []
    var histY = tagY + tagH + rpx(4)
    for (var h = 0; h < history.length && h < 3; h++) {
      var rec = history[h]
      for (var c = 0; c < rec.code.length; c++) {
        if (rec.code[c] === i + 1) {
          if (histY + rpx(11) > startY + cardH) break
          drawText(ctx, rec.clues[c], cx + rpx(3), histY, {
            fontSize: rpx(9), color: '#555566', maxWidth: cardW - rpx(6)
          })
          histY += rpx(13)
        }
      }
    }
  }

  // 上轮记录区
  var recY = startY + cardH + rpx(6)
  var recH = rpx(70)
  if (recY + recH < H) {
    drawRoundRect(ctx, rpx(8), recY, W - rpx(16), recH, rpx(8), {
      fill: '#3a3a4a', stroke: '#4a4a5a', lineWidth: rpx(1)
    })

    var lastHistory = myTeam.history.length > 0 ? myTeam.history[myTeam.history.length - 1] : null
    if (lastHistory) {
      drawText(ctx, '#' + lastHistory.round + ' 密码:' + lastHistory.code.join('-'), rpx(18), recY + rpx(10), {
        fontSize: rpx(11), color: COLORS.gold, fontWeight: 'bold',
        maxWidth: W - rpx(40)
      })

      for (var li = 0; li < lastHistory.clues.length; li++) {
        drawText(ctx, lastHistory.clues[li], rpx(18), recY + rpx(24) + li * rpx(13), {
          fontSize: rpx(10), color: COLORS.lightText, maxWidth: W - rpx(80)
        })
        drawText(ctx, '' + lastHistory.code[li], W - rpx(30), recY + rpx(24) + li * rpx(13), {
          fontSize: rpx(10), color: COLORS.white, fontWeight: 'bold', textAlign: 'center'
        })
      }
    } else {
      drawText(ctx, '暂无历史记录', W / 2, recY + recH / 2, {
        fontSize: rpx(12), color: COLORS.lightText, textAlign: 'center', textBaseline: 'middle'
      })
    }

    this.touchAreas.push({
      x: rpx(8), y: recY, width: W - rpx(16), height: recH,
      action: 'togglePage'
    })
  }
}

// ========== 历史记录页 ==========

GameScene.prototype.renderHistoryPage = function (ctx, W, H) {
  var myTeamKey = this.engine.getTeamForPlayer(this.myClientId)
  var teamA = this.engine.teamA
  var teamB = this.engine.teamB
  if (!teamA || !teamB) return

  var startY = T + rpx(144)
  var panelH = H - startY - rpx(10)
  drawRoundRect(ctx, rpx(6), startY, W - rpx(12), panelH, rpx(10), {
    fill: '#3a3a4a', stroke: '#4a4a5a', lineWidth: rpx(1)
  })

  drawText(ctx, '密电记录', W / 2, startY + rpx(14), {
    fontSize: rpx(15), color: COLORS.gold, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  var rowY = startY + rpx(28)
  var leftX = rpx(14)
  var maxRounds = Math.max(teamA.history.length, teamB.history.length)
  var halfW = (W - rpx(24)) / 2

  for (var r = 0; r < maxRounds; r++) {
    if (rowY > H - rpx(20)) break

    var recA = teamA.history[r]
    var recB = teamB.history[r]
    var roundNum = recA ? recA.round : (recB ? recB.round : r + 1)

    // 轮次标题栏
    drawRoundRect(ctx, leftX, rowY, W - rpx(28), rpx(16), rpx(3), { fill: '#4a4a5a' })
    drawText(ctx, '第' + roundNum + '轮', W / 2, rowY + rpx(8), {
      fontSize: rpx(10), color: COLORS.gold, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })
    rowY += rpx(20)

    // 双栏表头
    var colAX = leftX
    var colBX = leftX + halfW + rpx(4)

    drawText(ctx, '红队', colAX + halfW / 2, rowY, {
      fontSize: rpx(10), color: COLORS.teamABg, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })
    drawText(ctx, '蓝队', colBX + halfW / 2, rowY, {
      fontSize: rpx(10), color: COLORS.teamBBg, fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })
    rowY += rpx(14)

    // 密码
    this._drawHistCol(ctx, colAX, rowY, halfW, recA, myTeamKey === 'teamA')
    this._drawHistCol(ctx, colBX, rowY, halfW, recB, myTeamKey === 'teamB')

    // 每条记录占的高度：线索3行 + 猜测1行 + 拦截1行 + 间距
    rowY += rpx(76)
  }
}

GameScene.prototype._drawHistCol = function (ctx, x, y, w, rec, isMy) {
  if (!rec) {
    drawText(ctx, '-', x + w / 2, y + rpx(20), {
      fontSize: rpx(10), color: '#666677', textAlign: 'center', textBaseline: 'middle'
    })
    return
  }

  var ly = y

  // 密码
  drawText(ctx, '密码: ' + rec.code.join('-'), x + rpx(4), ly, {
    fontSize: rpx(9), color: COLORS.gold, fontWeight: 'bold', maxWidth: w - rpx(8)
  })
  ly += rpx(12)

  // 线索
  for (var c = 0; c < rec.clues.length; c++) {
    var clueText = rec.code[c] + '.' + rec.clues[c]
    drawText(ctx, clueText, x + rpx(4), ly, {
      fontSize: rpx(9), color: COLORS.lightText, maxWidth: w - rpx(8)
    })
    ly += rpx(11)
  }

  // 猜测
  var guessStr = rec.teamGuess ? rec.teamGuess.join('-') : '无'
  var guessColor = rec.correct ? COLORS.greenOk : COLORS.redBad
  drawText(ctx, '猜: ' + guessStr + (rec.correct ? ' \u2713' : ' \u2717'), x + rpx(4), ly, {
    fontSize: rpx(9), color: guessColor, fontWeight: 'bold', maxWidth: w - rpx(8)
  })
  ly += rpx(11)

  // 拦截
  if (rec.interceptGuess) {
    var intStr = rec.interceptGuess.join('-')
    var intColor = rec.interceptSuccess ? COLORS.greenOk : COLORS.redBad
    drawText(ctx, '截: ' + intStr + (rec.interceptSuccess ? ' \u2713' : ' \u2717'), x + rpx(4), ly, {
      fontSize: rpx(9), color: intColor, fontWeight: 'bold', maxWidth: w - rpx(8)
    })
  }
}

// ========== 选词阶段遮罩 ==========

GameScene.prototype.renderWordSelectOverlay = function (ctx, W, H) {
  var wordPoolModule = require('../game/word-pool')

  // 遮罩
  ctx.save()
  ctx.fillStyle = 'rgba(0,0,0,0.75)'
  ctx.fillRect(0, 0, W, H)
  ctx.restore()

  var myTeamKey = this.engine.getTeamForPlayer(this.myClientId)
  var myTeam = this.engine.getMyTeam(this.myClientId)
  if (!myTeam || !myTeamKey) return

  var ws = this.engine.wordSelect
  var rerolled = ws.rerolled[myTeamKey]
  var confirmed = ws.confirmed[myTeamKey]

  // 标题
  var titleY = rpx(80)
  var teamColor = myTeamKey === 'teamA' ? COLORS.teamABg : COLORS.teamBBg
  drawText(ctx, myTeam.name + ' — 关键词', W / 2, titleY, {
    fontSize: rpx(20), color: COLORS.gold, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  // 4张词卡 (2×2)
  var cardW = rpx(140)
  var cardH = rpx(90)
  var gapX = rpx(12)
  var gapY = rpx(12)
  var gridW = cardW * 2 + gapX
  var gridStartX = (W - gridW) / 2
  var gridStartY = titleY + rpx(30)

  for (var i = 0; i < 4; i++) {
    var col = i % 2
    var row = Math.floor(i / 2)
    var cx = gridStartX + col * (cardW + gapX)
    var cy = gridStartY + row * (cardH + gapY)

    // 卡片背景
    drawRoundRect(ctx, cx, cy, cardW, cardH, rpx(10), {
      fill: teamColor, stroke: rerolled[i] ? '#ffffff44' : '#ffffff88', lineWidth: rpx(2)
    })

    // 编号
    drawCircle(ctx, cx + rpx(16), cy + rpx(16), rpx(11), { fill: '#ffffff33' })
    drawText(ctx, '' + (i + 1), cx + rpx(16), cy + rpx(16), {
      fontSize: rpx(13), color: '#ffffff', fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle'
    })

    // 关键词（动画中显示随机词）
    var displayWord = myTeam.words[i]
    if (this._wordSelectShuffling) {
      displayWord = wordPoolModule.WORD_POOL[Math.floor(Math.random() * wordPoolModule.WORD_POOL.length)]
    }
    drawText(ctx, displayWord, cx + cardW / 2, cy + rpx(38), {
      fontSize: rpx(18), color: '#ffffff', fontWeight: 'bold',
      textAlign: 'center', textBaseline: 'middle', maxWidth: cardW - rpx(16)
    })

    // 换一个按钮
    var btnW = rpx(56)
    var btnH = rpx(22)
    var btnX = cx + (cardW - btnW) / 2
    var btnY = cy + cardH - rpx(28)

    if (rerolled[i]) {
      drawRoundRect(ctx, btnX, btnY, btnW, btnH, rpx(5), {
        fill: '#555555', stroke: '#44444488', lineWidth: rpx(1)
      })
      drawText(ctx, '已换', btnX + btnW / 2, btnY + btnH / 2, {
        fontSize: rpx(10), color: '#888888',
        textAlign: 'center', textBaseline: 'middle'
      })
    } else if (!confirmed && !this._wordSelectShuffling) {
      drawRoundRect(ctx, btnX, btnY, btnW, btnH, rpx(5), {
        fill: '#e67e22', stroke: '#d35400', lineWidth: rpx(1)
      })
      drawText(ctx, '换一个', btnX + btnW / 2, btnY + btnH / 2, {
        fontSize: rpx(10), color: '#ffffff', fontWeight: 'bold',
        textAlign: 'center', textBaseline: 'middle'
      })
      this.touchAreas.push({
        x: btnX, y: btnY, width: btnW, height: btnH,
        action: 'rerollWord', wordIndex: i
      })
    }
  }

  // 底部区域
  var bottomY = gridStartY + 2 * (cardH + gapY) + rpx(16)

  // 确认按钮 + 倒计时
  var confirmW = rpx(130)
  var confirmH = rpx(40)
  var confirmX = (W - confirmW) / 2 - rpx(24)
  var confirmY = bottomY

  if (confirmed) {
    drawButton(ctx, confirmX, confirmY, confirmW, confirmH, '已确认 \u2713', {
      fill: '#555555', stroke: '#444444', lineWidth: rpx(1.5),
      fontSize: rpx(16), fontColor: '#888888', fontWeight: 'bold', radius: rpx(10)
    })
  } else if (!this._wordSelectShuffling) {
    drawButton(ctx, confirmX, confirmY, confirmW, confirmH, '就他们了', {
      fill: COLORS.submitBg, stroke: '#2a6a4a', lineWidth: rpx(2),
      fontSize: rpx(16), fontColor: COLORS.white, fontWeight: 'bold', radius: rpx(10)
    })
    this.touchAreas.push({
      x: confirmX, y: confirmY, width: confirmW, height: confirmH,
      action: 'confirmWords'
    })
  }

  // 倒计时（按钮右侧）
  var timerX = confirmX + confirmW + rpx(16)
  var timerCy = confirmY + confirmH / 2
  var timerColor = this.engine.timeLeft <= 3 ? COLORS.accent : COLORS.gold
  drawCircle(ctx, timerX + rpx(16), timerCy, rpx(18), {
    fill: '#3a3a4a', stroke: timerColor, lineWidth: rpx(2)
  })
  drawText(ctx, '' + this.engine.timeLeft, timerX + rpx(16), timerCy, {
    fontSize: rpx(16), color: timerColor, fontWeight: 'bold',
    textAlign: 'center', textBaseline: 'middle'
  })

  // 提示
  drawText(ctx, '每个词只能换一次', W / 2, confirmY + confirmH + rpx(16), {
    fontSize: rpx(11), color: COLORS.lightText,
    textAlign: 'center', textBaseline: 'middle'
  })
}

/**
 * 选词阶段开场动画：快速滚动600ms
 */
GameScene.prototype._startWordSelectAnimation = function () {
  var self = this
  self._wordSelectShuffling = true
  var startTime = Date.now()

  function frame() {
    if (self.engine.phase !== PHASE.WORD_SELECT || Date.now() - startTime >= 600) {
      self._wordSelectShuffling = false
      self.render()
      return
    }
    self.render()
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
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

  // 返回按钮
  var btnW = rpx(100)
  var btnH = rpx(36)
  var btnX = px + (panelW - btnW) / 2
  var btnY = py + rpx(150)

  drawButton(ctx, btnX, btnY, btnW, btnH, '返回房间', {
    fill: COLORS.submitBg, stroke: '#2a6a4a', lineWidth: rpx(1.5),
    fontSize: rpx(14), fontColor: COLORS.white, fontWeight: 'bold', radius: rpx(8)
  })
  this.touchAreas.push({ x: btnX, y: btnY, width: btnW, height: btnH, action: 'back' })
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
      this.engine.destroy()
      // 清除云端游戏状态，防止返回房间后又被拉回游戏
      if (this.roomId) {
        var roomRegistry = require('../network/room-registry')
        roomRegistry.updateRoom(this.roomId, {
          gameStarted: false,
          gameState: null,
          pendingAction: null
        })
      }
      if (this.sceneManager && this.sceneManager.canGoBack()) {
        this.sceneManager.popScene()
      }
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
      var currentVal = this.inputValues[focusIdx] || ''
      setTimeout(function () {
        self2._isJumpingInput = false
        wx.showKeyboard({
          defaultValue: currentVal,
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

    case 'rerollWord':
      var rwTeamKey = this.engine.getTeamForPlayer(this.myClientId)
      if (this.isHost) {
        this.engine.rerollWord(rwTeamKey, area.wordIndex)
      } else if (this.roomId) {
        var rwRegistry = require('../network/room-registry')
        rwRegistry.updateRoom(this.roomId, {
          pendingAction: { type: 'rerollWord', teamKey: rwTeamKey, wordIndex: area.wordIndex, ts: Date.now() }
        })
      }
      break

    case 'confirmWords':
      var cwTeamKey = this.engine.getTeamForPlayer(this.myClientId)
      if (this.isHost) {
        this.engine.confirmWords(cwTeamKey)
      } else if (this.roomId) {
        var cwRegistry = require('../network/room-registry')
        cwRegistry.updateRoom(this.roomId, {
          pendingAction: { type: 'confirmWords', teamKey: cwTeamKey, ts: Date.now() }
        })
      }
      break
  }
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
      this.showToast('线索已提交')
    }
  } else if (phase === PHASE.DECRYPT && !isEncryptor) {
    // 非加密者猜己方密码
    var guess = this.inputValues.map(function (v) { return parseInt(v) })
    if (guess[0] && guess[1] && guess[2]) {
      _submitToEngine(this.engine, 'submitGuess', myTeamKey, guess, this.isHost, function () { self._pushStateToCloud() })
      this.showToast('猜测已提交')
    }
  } else if (phase === PHASE.DECRYPT && isEncryptor && this.engine.round >= 2) {
    // 加密者拦截对方密码
    var intGuess = this.inputValues.map(function (v) { return parseInt(v) })
    if (intGuess[0] && intGuess[1] && intGuess[2]) {
      _submitToEngine(this.engine, 'submitIntercept', myTeamKey, intGuess, this.isHost, function () { self._pushStateToCloud() })
      this.showToast('拦截已提交')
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

    // 房主也轮询：检查非房主提交的操作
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
                } else if (action.type === 'rerollWord') {
                  self.engine.rerollWord(action.teamKey, action.wordIndex)
                } else if (action.type === 'confirmWords') {
                  self.engine.confirmWords(action.teamKey)
                }
                self._pushStateToCloud()
                self.render()
              }
            }
          })
          .catch(function () {})
      }, 1000)
    }
  } else if (roomId) {
    // 非房主：每秒轮询云端状态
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

            // 检测阶段或轮次变化 → 清空输入
            if (state.phase !== self._lastSyncPhase || state.round !== self._lastSyncRound) {
              self._lastSyncPhase = state.phase
              self._lastSyncRound = state.round
              self.inputValues = ['', '', '']
              self.activeInput = -1
            }

            self.engine.importState(state)
            self.render()
          }
        })
        .catch(function () {})
    }, 1000)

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
    this._keyboardForInput = nextIdx
    this.activeInput = nextIdx
    // 先渲染再弹键盘
    this.render()
    setTimeout(function () {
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

// ========== 销毁 ==========

GameScene.prototype.destroy = function () {
  if (this._onTouchEnd) wx.offTouchEnd(this._onTouchEnd)
  if (this.toastTimer) clearTimeout(this.toastTimer)
  if (this._gameCloudTimer) clearInterval(this._gameCloudTimer)
  if (this._localDisplayTimer) clearInterval(this._localDisplayTimer)
  if (this._hostTimeSyncTimer) clearInterval(this._hostTimeSyncTimer)
  if (this.engine) this.engine.destroy()
  if (this._onGameBroadcast) gameServer.off('broadcast', this._onGameBroadcast)
  wx.offKeyboardInput()
  wx.offKeyboardConfirm()
  wx.offKeyboardComplete && wx.offKeyboardComplete()
  wx.offKeyDown && wx.offKeyDown()
  wx.hideKeyboard({ complete: function () {} })
}

module.exports = GameScene
