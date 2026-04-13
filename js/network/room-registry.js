/**
 * 房间注册表 - 云数据库版本（append-only 策略）
 *
 * 解决权限问题：微信云数据库默认只有创建者能 update/remove 自己的文档
 * 方案：每次更新都 add 新文档，查询时按 createdAt 取最新的一条
 * 旧文档自动过期（查询时忽略30分钟前的数据）
 *
 * 集合名: rooms
 * 权限: 所有用户可读写
 */

var _db = null
var _collection = null

function _getCollection() {
  if (_collection) return _collection
  if (!wx.cloud) {
    console.warn('[房间注册表] 云开发不可用')
    return null
  }
  try {
    _db = wx.cloud.database()
    _collection = _db.collection('rooms')
    return _collection
  } catch (e) {
    console.warn('[房间注册表] 获取数据库失败', e)
    return null
  }
}

function _serializePlayers(players) {
  return (players || []).map(function (p) {
    return {
      clientId: p.clientId || '',
      name: p.name || '玩家',
      isHost: p.isHost || false,
      isAI: p.isAI || false
    }
  })
}

/**
 * 注册/更新房间 — 每次都 add 一条新文档
 */
function registerRoom(roomId, roomData) {
  var col = _getCollection()
  if (!col) return Promise.resolve()

  var doc = {
    roomId: roomId,
    host: roomData.host || '玩家',
    players: _serializePlayers(roomData.players),
    settings: roomData.settings || {},
    createdAt: Date.now(),
    serverTime: _db.serverDate()
  }

  return col.add({ data: doc })
    .then(function (res) {
      console.log('[房间注册表] 写入成功:', roomId, '玩家数:', doc.players.length)
    })
    .catch(function (e) {
      console.error('[房间注册表] 写入失败:', roomId, e)
    })
}

/**
 * 查找房间 — 取最近30分钟内、最新的一条记录
 */
function findRoom(roomId) {
  if (roomId.charAt(0) !== '#') {
    roomId = '#' + roomId
  }

  var col = _getCollection()
  if (!col) return Promise.resolve(null)

  // 30分钟过期
  var expireTime = Date.now() - 30 * 60 * 1000

  return col.where({
      roomId: roomId,
      createdAt: _db.command.gt(expireTime)
    })
    .orderBy('createdAt', 'desc')
    .limit(1)
    .get()
    .then(function (res) {
      if (res.data && res.data.length > 0) {
        return res.data[0]
      }
      return null
    })
    .catch(function (e) {
      console.error('[房间注册表] 查找失败:', roomId, e)
      return null
    })
}

/**
 * 更新房间 — add 一条新文档（覆盖式，查询取最新）
 *
 * 特殊合并逻辑：
 * - pendingActions: 数组队列，新写入的 action 会追加到已有队列（不会覆盖）
 * - chatMessages: 基于 ts 去重合并（防止并发丢失）
 * - reaction: 取 ts 更大的那个（防止旧值覆盖新值）
 */
function updateRoom(roomId, data) {
  var col = _getCollection()
  if (!col) return Promise.resolve()

  return findRoom(roomId)
    .then(function (existing) {
      var base = existing || { roomId: roomId, host: '玩家', players: [], settings: {} }

      // --- pendingActions 合并 ---
      var mergedActions = base.pendingActions || []
      if (data.pendingActions !== undefined) {
        if (data.pendingActions === null) {
          // 显式清空全部
          mergedActions = []
        } else if (Array.isArray(data.pendingActions)) {
          // 追加新action，按actionId去重
          for (var ai = 0; ai < data.pendingActions.length; ai++) {
            var newAct = data.pendingActions[ai]
            var exists = false
            for (var bi = 0; bi < mergedActions.length; bi++) {
              if (mergedActions[bi].actionId && mergedActions[bi].actionId === newAct.actionId) {
                exists = true
                break
              }
            }
            if (!exists) mergedActions.push(newAct)
          }
        }
      }
      // 按actionId移除已处理的action
      if (data.removeActionIds && Array.isArray(data.removeActionIds)) {
        var removeSet = {}
        for (var ri = 0; ri < data.removeActionIds.length; ri++) {
          removeSet[data.removeActionIds[ri]] = true
        }
        var filtered = []
        for (var fi = 0; fi < mergedActions.length; fi++) {
          var id = mergedActions[fi].actionId || ('legacy_' + mergedActions[fi].ts)
          if (!removeSet[id]) filtered.push(mergedActions[fi])
        }
        mergedActions = filtered
      }
      // 兼容旧字段 pendingAction（单个）→ 转为数组
      if (data.pendingAction !== undefined) {
        if (data.pendingAction === null) {
          // 旧接口清空（不影响新队列）
        } else {
          var oldAct = data.pendingAction
          if (!oldAct.actionId) oldAct.actionId = 'legacy_' + (oldAct.ts || Date.now())
          var legacyExists = false
          for (var li = 0; li < mergedActions.length; li++) {
            if (mergedActions[li].actionId === oldAct.actionId) { legacyExists = true; break }
          }
          if (!legacyExists) mergedActions.push(oldAct)
        }
      }

      // --- chatMessages 合并（基于ts去重）---
      var mergedChat = base.chatMessages || []
      if (data.chatMessages !== undefined) {
        if (data.chatMessages === null) {
          mergedChat = []
        } else if (Array.isArray(data.chatMessages)) {
          // 构建已有ts集合
          var existingTs = {}
          for (var ci = 0; ci < mergedChat.length; ci++) {
            if (mergedChat[ci].ts) existingTs[mergedChat[ci].ts] = true
          }
          // 追加新消息
          for (var di = 0; di < data.chatMessages.length; di++) {
            var msg = data.chatMessages[di]
            if (msg.ts && !existingTs[msg.ts]) {
              mergedChat.push(msg)
              existingTs[msg.ts] = true
            }
          }
        }
      }

      // --- reaction 合并（取ts更大的）---
      var mergedReaction = base.reaction || null
      if (data.reaction !== undefined) {
        if (data.reaction === null) {
          mergedReaction = null
        } else if (data.reaction && data.reaction.ts) {
          if (!mergedReaction || !mergedReaction.ts || data.reaction.ts >= mergedReaction.ts) {
            mergedReaction = data.reaction
          }
        }
      }

      // --- opponentGuesses 合并（按位取非空值）---
      var mergedGuesses = base.opponentGuesses || { teamA: ['', '', '', ''], teamB: ['', '', '', ''] }
      if (data.opponentGuesses !== undefined) {
        if (data.opponentGuesses === null) {
          mergedGuesses = { teamA: ['', '', '', ''], teamB: ['', '', '', ''] }
        } else {
          var teams = ['teamA', 'teamB']
          for (var gi = 0; gi < teams.length; gi++) {
            var tk = teams[gi]
            if (data.opponentGuesses[tk]) {
              if (!mergedGuesses[tk]) mergedGuesses[tk] = ['', '', '', '']
              for (var gj = 0; gj < 4; gj++) {
                // 新值非空则覆盖，空值不清除已有猜测
                if (data.opponentGuesses[tk][gj]) {
                  mergedGuesses[tk][gj] = data.opponentGuesses[tk][gj]
                }
              }
            }
          }
        }
      }

      var newDoc = {
        roomId: roomId,
        host: data.host || base.host,
        players: data.players ? _serializePlayers(data.players) : base.players,
        settings: data.settings || base.settings,
        createdAt: Date.now(),
        serverTime: _db.serverDate(),
        // 保留已有字段，新数据可覆盖
        gameStarted: (data.gameStarted !== undefined) ? data.gameStarted : (base.gameStarted || false),
        gameParams: data.gameParams || base.gameParams || null,
        gameState: (data.gameState !== undefined) ? data.gameState : (base.gameState || null),
        pendingActions: mergedActions,
        reaction: mergedReaction,
        chatMessages: mergedChat,
        opponentGuesses: mergedGuesses
      }

      return col.add({ data: newDoc })
    })
    .then(function () {
      // 静默成功
    })
    .catch(function (e) {
      console.error('[房间注册表] 更新失败:', roomId, e)
    })
}

/**
 * 移除房间 — 标记为已关闭（add 一条 closed 文档）
 */
function removeRoom(roomId) {
  var col = _getCollection()
  if (!col) return Promise.resolve()

  return col.add({
    data: {
      roomId: roomId,
      closed: true,
      players: [],
      createdAt: Date.now(),
      serverTime: _db.serverDate()
    }
  }).catch(function () {})
}

/**
 * 获取所有活跃房间
 */
function getAllRooms() {
  var col = _getCollection()
  if (!col) return Promise.resolve([])

  var expireTime = Date.now() - 30 * 60 * 1000

  return col.where({
      createdAt: _db.command.gt(expireTime)
    })
    .orderBy('createdAt', 'desc')
    .limit(50)
    .get()
    .then(function (res) {
      // 按 roomId 去重，取每个房间最新的记录
      var map = {}
      var list = res.data || []
      for (var i = 0; i < list.length; i++) {
        var item = list[i]
        if (item.closed) {
          map[item.roomId] = null // 标记已关闭
        } else if (!map.hasOwnProperty(item.roomId)) {
          map[item.roomId] = item
        }
      }
      var result = []
      for (var key in map) {
        if (map[key]) result.push(map[key])
      }
      return result
    })
    .catch(function (e) {
      console.warn('[房间注册表] 获取列表失败:', e)
      return []
    })
}

module.exports = {
  registerRoom: registerRoom,
  findRoom: findRoom,
  removeRoom: removeRoom,
  updateRoom: updateRoom,
  getAllRooms: getAllRooms
}
