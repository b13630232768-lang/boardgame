/**
 * 截码战（Decrypto）游戏引擎
 *
 * 规则概要：
 * - 两队对抗，每队有4个关键词（仅本队可见）
 * - 每轮：加密者收到3位数密码(1-4的排列)，为对应关键词给线索
 * - 己方队友根据线索猜密码，对方也尝试拦截
 * - 拦截成功2次 → 拦截方胜；己方猜错2次 → 己方败
 * - 最多8轮，都没达成则比拦截次数
 *
 * 阶段流程：
 * 1. ENCRYPT - 双方加密者给线索
 * 2. DECRYPT - 双方队友猜己方密码
 * 3. INTERCEPT - 双方猜对方密码（第2轮起）
 * 4. REVEAL - 公布结果，检查胜负
 */
var wordPool = require('./word-pool')
var ai = require('./ai')

// 游戏阶段
var PHASE = {
  SETUP: 'setup',
  WORD_SELECT: 'wordSelect',
  ENCRYPT: 'encrypt',
  DECRYPT: 'decrypt',
  INTERCEPT: 'intercept',
  REVEAL: 'reveal',
  GAME_OVER: 'gameOver'
}

/**
 * 生成3位密码（从1-4中不重复选3个）
 */
function generateCode() {
  var nums = [1, 2, 3, 4]
  var code = []
  for (var i = 0; i < 3; i++) {
    var idx = Math.floor(Math.random() * nums.length)
    code.push(nums[idx])
    nums.splice(idx, 1)
  }
  return code
}

/**
 * 截码战游戏引擎
 */
function DecryptoEngine(params) {
  params = params || {}
  this.players = params.players || []
  this.settings = params.settings || {}
  this.maxRounds = parseInt((this.settings.endRound && this.settings.endRound.value) || '8')
  this.roundTime = parseInt((this.settings.roundTime && this.settings.roundTime.value) || '180')

  // 分队：前半红队，后半蓝队
  var half = Math.floor(this.players.length / 2)
  this.teamA = { name: '红队', players: this.players.slice(0, half), words: [], score: { intercept: 0, miss: 0 }, history: [] }
  this.teamB = { name: '蓝队', players: this.players.slice(half), words: [], score: { intercept: 0, miss: 0 }, history: [] }

  // 发词：每队4个关键词
  var allWords = wordPool.pickWords(8)
  this.teamA.words = allWords.slice(0, 4)
  this.teamB.words = allWords.slice(4, 8)

  // 游戏状态
  this.round = 0
  this.phase = PHASE.SETUP
  this.winner = null

  // 选词阶段状态
  this.wordSelect = {
    rerolled: { teamA: [false, false, false, false], teamB: [false, false, false, false] },
    confirmed: { teamA: false, teamB: false }
  }

  // 当前轮数据
  this.currentRound = null

  // 倒计时
  this.timer = null
  this.timeLeft = 0

  // 事件回调
  this._listeners = {}
}

/**
 * 开始游戏
 */
DecryptoEngine.prototype.start = function () {
  this.round = 0
  this.phase = PHASE.WORD_SELECT
  this.timeLeft = 10
  this._emit('phaseChange', { phase: PHASE.WORD_SELECT, round: 0, timeLeft: 10 })
  this.startTimer()
}

/**
 * 选词阶段：重新随机某个词
 */
DecryptoEngine.prototype.rerollWord = function (teamKey, wordIndex) {
  if (this.phase !== PHASE.WORD_SELECT) return false
  if (wordIndex < 0 || wordIndex > 3) return false
  if (this.wordSelect.rerolled[teamKey][wordIndex]) return false

  var allWords = this.teamA.words.concat(this.teamB.words)
  var team = teamKey === 'teamA' ? this.teamA : this.teamB
  team.words[wordIndex] = wordPool.pickOneExcluding(allWords)
  this.wordSelect.rerolled[teamKey][wordIndex] = true

  this._emit('wordRerolled', { team: teamKey, index: wordIndex, word: team.words[wordIndex] })
  return true
}

/**
 * 选词阶段：确认词汇
 */
DecryptoEngine.prototype.confirmWords = function (teamKey) {
  if (this.phase !== PHASE.WORD_SELECT) return false
  this.wordSelect.confirmed[teamKey] = true
  this._emit('wordsConfirmed', { team: teamKey })

  if (this.wordSelect.confirmed.teamA && this.wordSelect.confirmed.teamB) {
    this.stopTimer()
    this._endWordSelect()
  }
  return true
}

/**
 * 结束选词阶段，进入第一轮
 */
DecryptoEngine.prototype._endWordSelect = function () {
  this.nextRound()
}

/**
 * 进入下一轮
 */
DecryptoEngine.prototype.nextRound = function () {
  this.round++
  if (this.round > this.maxRounds) {
    this.endGame()
    return
  }

  // 生成密码
  var codeA = generateCode()
  var codeB = generateCode()

  // 选择加密者（轮流）
  var encryptorIndexA = (this.round - 1) % this.teamA.players.length
  var encryptorIndexB = (this.round - 1) % this.teamB.players.length

  this.currentRound = {
    round: this.round,
    teamA: {
      code: codeA,
      encryptorIndex: encryptorIndexA,
      clues: [null, null, null],
      teamGuess: [null, null, null],
      interceptGuess: [null, null, null],
      cluesReady: false,
      teamGuessReady: false,
      interceptReady: false
    },
    teamB: {
      code: codeB,
      encryptorIndex: encryptorIndexB,
      clues: [null, null, null],
      teamGuess: [null, null, null],
      interceptGuess: [null, null, null],
      cluesReady: false,
      teamGuessReady: false,
      interceptReady: false
    }
  }

  this.setPhase(PHASE.ENCRYPT)
}

/**
 * 设置阶段
 */
DecryptoEngine.prototype.setPhase = function (phase) {
  this.phase = phase
  this.timeLeft = this.roundTime
  this._emit('phaseChange', { phase: phase, round: this.round, timeLeft: this.timeLeft })

  // 启动倒计时
  this.startTimer()

  // AI自动行动
  this.aiAct()
}

/**
 * 启动倒计时
 */
DecryptoEngine.prototype.startTimer = function () {
  var self = this
  this.stopTimer()
  this.timer = setInterval(function () {
    self.timeLeft--
    self._emit('tick', { timeLeft: self.timeLeft })
    if (self.timeLeft <= 0) {
      self.stopTimer()
      self.onTimeUp()
    }
  }, 1000)
}

DecryptoEngine.prototype.stopTimer = function () {
  if (this.timer) {
    clearInterval(this.timer)
    this.timer = null
  }
}

/**
 * 时间到，自动提交/跳过
 */
DecryptoEngine.prototype.onTimeUp = function () {
  var rd = this.currentRound
  if (this.phase === PHASE.WORD_SELECT) {
    this._endWordSelect()
    return
  }
  if (this.phase === PHASE.ENCRYPT) {
    if (!rd.teamA.cluesReady) {
      for (var i = 0; i < 3; i++) { if (!rd.teamA.clues[i]) rd.teamA.clues[i] = '...' }
      rd.teamA.cluesReady = true
    }
    if (!rd.teamB.cluesReady) {
      for (var j = 0; j < 3; j++) { if (!rd.teamB.clues[j]) rd.teamB.clues[j] = '...' }
      rd.teamB.cluesReady = true
    }
    this.setPhase(PHASE.DECRYPT)
  } else if (this.phase === PHASE.DECRYPT) {
    // 解密和拦截同时进行，时间到自动填充所有未提交的
    if (!rd.teamA.teamGuessReady) { rd.teamA.teamGuess = generateCode(); rd.teamA.teamGuessReady = true }
    if (!rd.teamB.teamGuessReady) { rd.teamB.teamGuess = generateCode(); rd.teamB.teamGuessReady = true }
    if (this.round >= 2) {
      if (!rd.teamA.interceptReady) { rd.teamA.interceptGuess = generateCode(); rd.teamA.interceptReady = true }
      if (!rd.teamB.interceptReady) { rd.teamB.interceptGuess = generateCode(); rd.teamB.interceptReady = true }
    }
    this.resolveRound()
  }
}

/**
 * AI 自动行动
 */
DecryptoEngine.prototype.aiAct = function () {
  var self = this
  var rd = this.currentRound
  if (!rd) return

  // 短延迟模拟思考
  setTimeout(function () {
    if (self.phase === PHASE.ENCRYPT) {
      self._aiEncrypt(rd, self.teamA, 'teamA')
      self._aiEncrypt(rd, self.teamB, 'teamB')
    } else if (self.phase === PHASE.DECRYPT) {
      // 解密和拦截同时进行
      self._aiDecrypt(rd, self.teamA, 'teamA')
      self._aiDecrypt(rd, self.teamB, 'teamB')
      if (self.round >= 2) {
        self._aiIntercept(rd, self.teamA, self.teamB, 'teamA')
        self._aiIntercept(rd, self.teamB, self.teamA, 'teamB')
      }
    }
  }, 800)
}

DecryptoEngine.prototype._aiEncrypt = function (rd, team, teamKey) {
  var rdTeam = rd[teamKey]
  var encryptor = team.players[rdTeam.encryptorIndex]
  if (encryptor && encryptor.isAI && !rdTeam.cluesReady) {
    rdTeam.clues = ai.aiGiveClues(team.words, rdTeam.code)
    rdTeam.cluesReady = true
    this._emit('aiAction', { team: teamKey, action: 'encrypt' })
    this.checkPhaseComplete()
  }
}

DecryptoEngine.prototype._aiDecrypt = function (rd, team, teamKey) {
  var rdTeam = rd[teamKey]
  // 非加密者猜测 — 检查是否有人类「非加密者」
  var hasHumanGuesser = false
  for (var i = 0; i < team.players.length; i++) {
    if (i !== rdTeam.encryptorIndex && !team.players[i].isAI) {
      hasHumanGuesser = true
      break
    }
  }
  if (!hasHumanGuesser && !rdTeam.teamGuessReady) {
    rdTeam.teamGuess = ai.aiGuessCode(team.words, rdTeam.clues, team.history)
    rdTeam.teamGuessReady = true
    this._emit('aiAction', { team: teamKey, action: 'decrypt' })
    this.checkPhaseComplete()
  }
}

DecryptoEngine.prototype._aiIntercept = function (rd, team, opponent, teamKey) {
  var rdTeam = rd[teamKey]
  var opponentKey = teamKey === 'teamA' ? 'teamB' : 'teamA'
  var rdOpponent = rd[opponentKey]
  // 拦截由加密者负责 — 只检查加密者是否是AI
  var encryptor = team.players[rdTeam.encryptorIndex]
  var encryptorIsAI = encryptor && encryptor.isAI
  if (encryptorIsAI && !rdTeam.interceptReady) {
    rdTeam.interceptGuess = ai.aiIntercept(opponent.words, rdOpponent.clues, opponent.history)
    rdTeam.interceptReady = true
    this._emit('aiAction', { team: teamKey, action: 'intercept' })
    this.checkPhaseComplete()
  }
}

/**
 * 检查当前阶段是否全部完成
 */
DecryptoEngine.prototype.checkPhaseComplete = function () {
  var rd = this.currentRound
  if (!rd) return

  if (this.phase === PHASE.ENCRYPT) {
    if (rd.teamA.cluesReady && rd.teamB.cluesReady) {
      this.stopTimer()
      this.setPhase(PHASE.DECRYPT)
    }
  } else if (this.phase === PHASE.DECRYPT) {
    // 解密和拦截同时进行，全部完成才结算
    var guessReady = rd.teamA.teamGuessReady && rd.teamB.teamGuessReady
    var interceptReady = true
    if (this.round >= 2) {
      interceptReady = rd.teamA.interceptReady && rd.teamB.interceptReady
    }
    if (guessReady && interceptReady) {
      this.stopTimer()
      this.resolveRound()
    }
  }
}

// ========== 玩家操作接口 ==========

/**
 * 提交线索（加密阶段）
 */
DecryptoEngine.prototype.submitClues = function (teamKey, clues) {
  var rd = this.currentRound
  if (!rd || this.phase !== PHASE.ENCRYPT) return false
  rd[teamKey].clues = clues
  rd[teamKey].cluesReady = true
  this._emit('cluesSubmitted', { team: teamKey, clues: clues })
  this.checkPhaseComplete()
  return true
}

/**
 * 提交猜测（解密阶段）
 */
DecryptoEngine.prototype.submitGuess = function (teamKey, guess) {
  var rd = this.currentRound
  if (!rd || this.phase !== PHASE.DECRYPT) return false
  rd[teamKey].teamGuess = guess
  rd[teamKey].teamGuessReady = true
  this._emit('guessSubmitted', { team: teamKey, guess: guess })
  this.checkPhaseComplete()
  return true
}

/**
 * 提交拦截（在猜测阶段中进行）
 */
DecryptoEngine.prototype.submitIntercept = function (teamKey, guess) {
  var rd = this.currentRound
  if (!rd || this.phase !== PHASE.DECRYPT) return false
  rd[teamKey].interceptGuess = guess
  rd[teamKey].interceptReady = true
  this._emit('interceptSubmitted', { team: teamKey, guess: guess })
  this.checkPhaseComplete()
  return true
}

// ========== 结算 ==========

/**
 * 结算本轮
 */
DecryptoEngine.prototype.resolveRound = function () {
  this.stopTimer()
  var rd = this.currentRound
  this.phase = PHASE.REVEAL

  // 检查己方猜测
  var teamACorrect = this.arraysEqual(rd.teamA.teamGuess, rd.teamA.code)
  var teamBCorrect = this.arraysEqual(rd.teamB.teamGuess, rd.teamB.code)

  // 己方猜错 → 失误+1
  if (!teamACorrect) this.teamA.score.miss++
  if (!teamBCorrect) this.teamB.score.miss++

  // 检查拦截（第2轮起）
  var interceptASuccess = false
  var interceptBSuccess = false
  if (this.round >= 2) {
    // A队拦截B队的密码
    interceptASuccess = this.arraysEqual(rd.teamA.interceptGuess, rd.teamB.code)
    // B队拦截A队的密码
    interceptBSuccess = this.arraysEqual(rd.teamB.interceptGuess, rd.teamA.code)

    if (interceptASuccess) this.teamA.score.intercept++
    if (interceptBSuccess) this.teamB.score.intercept++
  }

  // 记录历史
  this.teamA.history.push({
    round: this.round,
    code: rd.teamA.code,
    clues: rd.teamA.clues,
    teamGuess: rd.teamA.teamGuess,
    correct: teamACorrect,
    interceptGuess: rd.teamA.interceptGuess,
    interceptSuccess: interceptASuccess
  })
  this.teamB.history.push({
    round: this.round,
    code: rd.teamB.code,
    clues: rd.teamB.clues,
    teamGuess: rd.teamB.teamGuess,
    correct: teamBCorrect,
    interceptGuess: rd.teamB.interceptGuess,
    interceptSuccess: interceptBSuccess
  })

  var result = {
    round: this.round,
    teamACorrect: teamACorrect,
    teamBCorrect: teamBCorrect,
    interceptASuccess: interceptASuccess,
    interceptBSuccess: interceptBSuccess,
    scoreA: this.teamA.score,
    scoreB: this.teamB.score
  }

  this._emit('roundResult', result)

  // 检查胜负
  if (this.checkWin()) return

  // 3秒后下一轮
  var self = this
  setTimeout(function () {
    self.nextRound()
  }, 3000)
}

DecryptoEngine.prototype.arraysEqual = function (a, b) {
  if (!a || !b || a.length !== b.length) return false
  for (var i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

/**
 * 检查胜负条件
 */
DecryptoEngine.prototype.checkWin = function () {
  var aIntercept = this.teamA.score.intercept
  var bIntercept = this.teamB.score.intercept
  var aMiss = this.teamA.score.miss
  var bMiss = this.teamB.score.miss

  // 拦截2次胜利
  if (aIntercept >= 2 && bIntercept >= 2) {
    // 双方同时达成 → 平局由失误少者胜
    this.winner = aMiss < bMiss ? 'teamA' : (bMiss < aMiss ? 'teamB' : 'draw')
  } else if (aIntercept >= 2) {
    this.winner = 'teamA'
  } else if (bIntercept >= 2) {
    this.winner = 'teamB'
  }
  // 失误2次失败
  else if (aMiss >= 2 && bMiss >= 2) {
    this.winner = 'draw'
  } else if (aMiss >= 2) {
    this.winner = 'teamB'
  } else if (bMiss >= 2) {
    this.winner = 'teamA'
  }
  // 最后一轮结束
  else if (this.round >= this.maxRounds) {
    if (aIntercept > bIntercept) this.winner = 'teamA'
    else if (bIntercept > aIntercept) this.winner = 'teamB'
    else this.winner = 'draw'
  }

  if (this.winner) {
    this.endGame()
    return true
  }
  return false
}

/**
 * 结束游戏
 */
DecryptoEngine.prototype.endGame = function () {
  this.stopTimer()
  this.phase = PHASE.GAME_OVER
  this._emit('gameOver', {
    winner: this.winner,
    scoreA: this.teamA.score,
    scoreB: this.teamB.score,
    rounds: this.round
  })
}

// ========== 查询接口 ==========

DecryptoEngine.prototype.getTeamForPlayer = function (clientId) {
  for (var i = 0; i < this.teamA.players.length; i++) {
    if (this.teamA.players[i].clientId === clientId) return 'teamA'
  }
  for (var j = 0; j < this.teamB.players.length; j++) {
    if (this.teamB.players[j].clientId === clientId) return 'teamB'
  }
  return null
}

DecryptoEngine.prototype.isEncryptor = function (clientId) {
  var rd = this.currentRound
  if (!rd) return false
  var teamKey = this.getTeamForPlayer(clientId)
  if (!teamKey) return false
  var team = teamKey === 'teamA' ? this.teamA : this.teamB
  var idx = rd[teamKey].encryptorIndex
  return team.players[idx] && team.players[idx].clientId === clientId
}

DecryptoEngine.prototype.getMyTeam = function (clientId) {
  var key = this.getTeamForPlayer(clientId)
  return key === 'teamA' ? this.teamA : (key === 'teamB' ? this.teamB : null)
}

DecryptoEngine.prototype.getOpponentTeam = function (clientId) {
  var key = this.getTeamForPlayer(clientId)
  return key === 'teamA' ? this.teamB : (key === 'teamB' ? this.teamA : null)
}

// ========== 事件系统 ==========

DecryptoEngine.prototype.on = function (event, callback) {
  if (!this._listeners[event]) this._listeners[event] = []
  this._listeners[event].push(callback)
}

DecryptoEngine.prototype.off = function (event, callback) {
  if (!this._listeners[event]) return
  this._listeners[event] = this._listeners[event].filter(function (cb) { return cb !== callback })
}

DecryptoEngine.prototype._emit = function (event, data) {
  var cbs = this._listeners[event]
  if (!cbs) return
  for (var i = 0; i < cbs.length; i++) {
    try { cbs[i](data) } catch (e) { console.error('[DecryptoEngine] event error', event, e) }
  }
}

DecryptoEngine.prototype.destroy = function () {
  this.stopTimer()
  this._listeners = {}
}

/**
 * 导出完整游戏状态（用于云端同步）
 */
DecryptoEngine.prototype.exportState = function () {
  return {
    round: this.round,
    phase: this.phase,
    timeLeft: this.timeLeft,
    maxRounds: this.maxRounds,
    winner: this.winner,
    teamA: {
      words: this.teamA.words,
      score: this.teamA.score,
      history: this.teamA.history,
      players: this.teamA.players.map(function (p) {
        return { clientId: p.clientId, name: p.name, isHost: p.isHost, isAI: p.isAI }
      })
    },
    teamB: {
      words: this.teamB.words,
      score: this.teamB.score,
      history: this.teamB.history,
      players: this.teamB.players.map(function (p) {
        return { clientId: p.clientId, name: p.name, isHost: p.isHost, isAI: p.isAI }
      })
    },
    currentRound: this.currentRound,
    wordSelect: this.wordSelect,
    ts: Date.now()
  }
}

/**
 * 从状态快照恢复（非房主用）
 */
DecryptoEngine.prototype.importState = function (state) {
  if (!state) return
  this.round = state.round
  this.phase = state.phase
  this.timeLeft = state.timeLeft
  this.maxRounds = state.maxRounds
  this.winner = state.winner

  if (state.teamA) {
    this.teamA.words = state.teamA.words
    this.teamA.score = state.teamA.score
    this.teamA.history = state.teamA.history
  }
  if (state.teamB) {
    this.teamB.words = state.teamB.words
    this.teamB.score = state.teamB.score
    this.teamB.history = state.teamB.history
  }
  if (state.currentRound) {
    this.currentRound = state.currentRound
  }
  if (state.wordSelect) {
    this.wordSelect = state.wordSelect
  }
}

module.exports = {
  DecryptoEngine: DecryptoEngine,
  PHASE: PHASE
}
