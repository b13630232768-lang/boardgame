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
  this.missLimit = parseInt((this.settings.missLimit && this.settings.missLimit.value) || '2')

  // 分队：自动平衡，保证两边人数差不大于1
  var half = Math.ceil(this.players.length / 2)
  this.teamA = { name: '红队', players: this.players.slice(0, half), words: [], score: { intercept: 0, miss: 0 }, history: [] }
  this.teamB = { name: '蓝队', players: this.players.slice(half), words: [], score: { intercept: 0, miss: 0 }, history: [] }

  // 发词：每队4个关键词（支持自定义词库）
  var customPool = params.customPool || null
  var allWords = customPool ? wordPool.pickWordsFromPool(customPool, 8) : wordPool.pickWords(8)
  this.teamA.words = allWords.slice(0, 4)
  this.teamB.words = allWords.slice(4, 8)

  // 游戏状态
  this.round = 0
  this.phase = PHASE.SETUP
  this.winner = null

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

  // 选择拦截者：2人队=加密者兼拦截，3+人队=单独一人负责拦截
  var interceptorIndexA = encryptorIndexA
  var interceptorIndexB = encryptorIndexB
  if (this.teamA.players.length >= 3) {
    interceptorIndexA = (this.round) % this.teamA.players.length
    if (interceptorIndexA === encryptorIndexA) {
      interceptorIndexA = (interceptorIndexA + 1) % this.teamA.players.length
    }
  }
  if (this.teamB.players.length >= 3) {
    interceptorIndexB = (this.round) % this.teamB.players.length
    if (interceptorIndexB === encryptorIndexB) {
      interceptorIndexB = (interceptorIndexB + 1) % this.teamB.players.length
    }
  }

  this.currentRound = {
    round: this.round,
    teamA: {
      code: codeA,
      encryptorIndex: encryptorIndexA,
      interceptorIndex: interceptorIndexA,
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
      interceptorIndex: interceptorIndexB,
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

  var actPhase = this.phase
  var actRound = this.round

  // 短延迟模拟思考
  setTimeout(function () {
    // 阶段或轮次已变化，放弃本次AI行动
    if (self.phase !== actPhase || self.round !== actRound) return
    if (self.phase === PHASE.GAME_OVER) return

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
  // 非加密者且非拦截者猜测 — 检查是否有人类「猜测者」
  var intIdx = rdTeam.interceptorIndex !== undefined ? rdTeam.interceptorIndex : rdTeam.encryptorIndex
  var hasHumanGuesser = false
  for (var i = 0; i < team.players.length; i++) {
    // 跳过加密者和拦截者，只看猜测者
    if (i === rdTeam.encryptorIndex || i === intIdx) continue
    if (!team.players[i].isAI) {
      hasHumanGuesser = true
      break
    }
  }
  // 2人队特殊情况：加密者=拦截者，另一人是猜测者
  if (team.players.length <= 2) {
    hasHumanGuesser = false
    for (var j = 0; j < team.players.length; j++) {
      if (j !== rdTeam.encryptorIndex && !team.players[j].isAI) {
        hasHumanGuesser = true
        break
      }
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
  // 拦截由拦截者负责 — 只检查拦截者是否是AI
  var intIdx = rdTeam.interceptorIndex !== undefined ? rdTeam.interceptorIndex : rdTeam.encryptorIndex
  var interceptor = team.players[intIdx]
  var interceptorIsAI = interceptor && interceptor.isAI
  if (interceptorIsAI && !rdTeam.interceptReady) {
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
    } else {
      // 还有未完成的，立即尝试让AI补位（无延迟）
      this._aiActImmediate()
    }
  }
}

/**
 * 立即执行AI行动（无延迟，用于补位）
 */
DecryptoEngine.prototype._aiActImmediate = function () {
  var rd = this.currentRound
  if (!rd || this.phase === PHASE.GAME_OVER) return

  if (this.phase === PHASE.ENCRYPT) {
    this._aiEncrypt(rd, this.teamA, 'teamA')
    this._aiEncrypt(rd, this.teamB, 'teamB')
  } else if (this.phase === PHASE.DECRYPT) {
    this._aiDecrypt(rd, this.teamA, 'teamA')
    this._aiDecrypt(rd, this.teamB, 'teamB')
    if (this.round >= 2) {
      this._aiIntercept(rd, this.teamA, this.teamB, 'teamA')
      this._aiIntercept(rd, this.teamB, this.teamA, 'teamB')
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

  // 记录历史（含加密者名字）
  var encryptorA = this.teamA.players[rd.teamA.encryptorIndex]
  var encryptorB = this.teamB.players[rd.teamB.encryptorIndex]
  this.teamA.history.push({
    round: this.round,
    code: rd.teamA.code,
    clues: rd.teamA.clues,
    teamGuess: rd.teamA.teamGuess,
    correct: teamACorrect,
    interceptGuess: rd.teamA.interceptGuess,
    interceptSuccess: interceptASuccess,
    opponentCode: rd.teamB.code,
    encryptorName: encryptorA ? encryptorA.name : '?'
  })
  this.teamB.history.push({
    round: this.round,
    code: rd.teamB.code,
    clues: rd.teamB.clues,
    teamGuess: rd.teamB.teamGuess,
    correct: teamBCorrect,
    interceptGuess: rd.teamB.interceptGuess,
    interceptSuccess: interceptBSuccess,
    opponentCode: rd.teamA.code,
    encryptorName: encryptorB ? encryptorB.name : '?'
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

  // 快速进入下一轮（不停留在结算画面）
  var self = this
  setTimeout(function () {
    self.nextRound()
  }, 500)
}

DecryptoEngine.prototype.arraysEqual = function (a, b) {
  if (!a || !b || a.length !== b.length) return false
  for (var i = 0; i < a.length; i++) {
    if (parseInt(a[i]) !== parseInt(b[i])) return false
  }
  return true
}

/**
 * 检查胜负条件
 * 优先级：拦截2次 > 失误2次 > 最后一轮比拦截 > 比失误 > 平局
 */
DecryptoEngine.prototype.checkWin = function () {
  var aIntercept = this.teamA.score.intercept
  var bIntercept = this.teamB.score.intercept
  var aMiss = this.teamA.score.miss
  var bMiss = this.teamB.score.miss
  var ml = this.missLimit || 2

  // 拦截2次胜利
  if (aIntercept >= 2 && bIntercept >= 2) {
    if (aMiss < bMiss) this.winner = 'teamA'
    else if (bMiss < aMiss) this.winner = 'teamB'
    else this.winner = 'draw'
  } else if (aIntercept >= 2) {
    this.winner = 'teamA'
  } else if (bIntercept >= 2) {
    this.winner = 'teamB'
  }
  // 失误达上限失败
  else if (aMiss >= ml && bMiss >= ml) {
    if (aIntercept > bIntercept) this.winner = 'teamA'
    else if (bIntercept > aIntercept) this.winner = 'teamB'
    else this.winner = 'draw'
  } else if (aMiss >= ml) {
    this.winner = 'teamB'
  } else if (bMiss >= ml) {
    this.winner = 'teamA'
  }
  // 最后一轮结束
  else if (this.round >= this.maxRounds) {
    // 比拦截次数
    if (aIntercept > bIntercept) this.winner = 'teamA'
    else if (bIntercept > aIntercept) this.winner = 'teamB'
    // 拦截相同 → 比失误少者胜
    else if (aMiss < bMiss) this.winner = 'teamA'
    else if (bMiss < aMiss) this.winner = 'teamB'
    // 完全相同 → 平局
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

DecryptoEngine.prototype.isInterceptor = function (clientId) {
  var rd = this.currentRound
  if (!rd) return false
  var teamKey = this.getTeamForPlayer(clientId)
  if (!teamKey) return false
  var team = teamKey === 'teamA' ? this.teamA : this.teamB
  var idx = rd[teamKey].interceptorIndex
  if (idx === undefined) idx = rd[teamKey].encryptorIndex  // fallback for old data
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
/**
 * 规范化数组中的数字类型（云端JSON序列化后可能变成字符串）
 */
function _normalizeIntArray(arr) {
  if (!arr || !Array.isArray(arr)) return arr
  return arr.map(function (v) { return (v === null || v === undefined) ? v : parseInt(v) })
}

/**
 * 规范化 currentRound 中所有数字字段
 */
function _normalizeRound(rd) {
  if (!rd) return rd
  var keys = ['teamA', 'teamB']
  for (var k = 0; k < keys.length; k++) {
    var t = rd[keys[k]]
    if (!t) continue
    t.code = _normalizeIntArray(t.code)
    t.teamGuess = _normalizeIntArray(t.teamGuess)
    t.interceptGuess = _normalizeIntArray(t.interceptGuess)
    t.encryptorIndex = parseInt(t.encryptorIndex) || 0
    if (t.interceptorIndex !== undefined) t.interceptorIndex = parseInt(t.interceptorIndex) || 0
  }
  return rd
}

/**
 * 规范化 history 记录中所有数字字段
 */
function _normalizeHistory(history) {
  if (!history || !Array.isArray(history)) return history
  for (var i = 0; i < history.length; i++) {
    var rec = history[i]
    rec.code = _normalizeIntArray(rec.code)
    rec.teamGuess = _normalizeIntArray(rec.teamGuess)
    rec.interceptGuess = _normalizeIntArray(rec.interceptGuess)
    if (rec.opponentCode) rec.opponentCode = _normalizeIntArray(rec.opponentCode)
    rec.round = parseInt(rec.round) || 0
  }
  return history
}

DecryptoEngine.prototype.exportState = function () {
  return {
    round: this.round,
    phase: this.phase,
    timeLeft: this.timeLeft,
    maxRounds: this.maxRounds,
    missLimit: this.missLimit,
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
    ts: Date.now()
  }
}

/**
 * 从状态快照恢复（非房主用）
 * 包含类型规范化，确保云端JSON反序列化后数字类型一致
 */
DecryptoEngine.prototype.importState = function (state) {
  if (!state) return
  this.round = parseInt(state.round) || 0
  this.phase = state.phase
  this.timeLeft = parseInt(state.timeLeft) || 0
  this.maxRounds = parseInt(state.maxRounds) || 8
  this.missLimit = parseInt(state.missLimit) || this.missLimit || 2
  this.winner = state.winner

  if (state.teamA) {
    this.teamA.words = state.teamA.words
    this.teamA.score = {
      intercept: parseInt(state.teamA.score.intercept) || 0,
      miss: parseInt(state.teamA.score.miss) || 0
    }
    this.teamA.history = _normalizeHistory(state.teamA.history)
    if (state.teamA.players) this.teamA.players = state.teamA.players
  }
  if (state.teamB) {
    this.teamB.words = state.teamB.words
    this.teamB.score = {
      intercept: parseInt(state.teamB.score.intercept) || 0,
      miss: parseInt(state.teamB.score.miss) || 0
    }
    this.teamB.history = _normalizeHistory(state.teamB.history)
    if (state.teamB.players) this.teamB.players = state.teamB.players
  }
  if (state.currentRound) {
    this.currentRound = _normalizeRound(state.currentRound)
  }
}

module.exports = {
  DecryptoEngine: DecryptoEngine,
  PHASE: PHASE
}
