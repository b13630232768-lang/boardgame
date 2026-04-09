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
        console.log('[房间注册表] 找到房间:', roomId, '玩家数:', res.data[0].players.length)
        return res.data[0]
      }
      console.log('[房间注册表] 未找到房间:', roomId)
      return null
    })
    .catch(function (e) {
      console.error('[房间注册表] 查找失败:', roomId, e)
      return null
    })
}

/**
 * 更新房间 — add 一条新文档（覆盖式，查询取最新）
 */
function updateRoom(roomId, data) {
  var col = _getCollection()
  if (!col) return Promise.resolve()

  return findRoom(roomId)
    .then(function (existing) {
      var base = existing || { roomId: roomId, host: '玩家', players: [], settings: {} }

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
        pendingAction: (data.pendingAction !== undefined) ? data.pendingAction : (base.pendingAction || null),
        reaction: (data.reaction !== undefined) ? data.reaction : (base.reaction || null)
      }

      return col.add({ data: newDoc })
    })
    .then(function () {
      console.log('[房间注册表] 更新成功:', roomId)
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
