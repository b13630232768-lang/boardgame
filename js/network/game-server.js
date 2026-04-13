/**
 * 网络管理器 - 封装微信联机对战引擎 GameServerManager
 * 单例模式，全局共享
 */

function GameServer() {
  this.manager = null
  this.isLoggedIn = false
  this.clientId = null
  this.nickName = ''
  this.roomInfo = null
  this.inRoom = false

  // 尝试获取微信昵称
  this._fetchNickName()

  this._listeners = {
    login: [],
    roomInfoChange: [],
    gameStart: [],
    gameEnd: [],
    broadcast: [],
    syncFrame: [],
    disconnect: [],
    beKickedOut: [],
    error: []
  }
}

/**
 * 获取微信昵称（多种方式尝试）
 */
GameServer.prototype._fetchNickName = function () {
  var self = this

  // 1. 先从本地缓存读
  try {
    var cached = wx.getStorageSync('wxNickName')
    if (cached) {
      self.nickName = cached
      return
    }
  } catch (e) {}

  // 2. 尝试 wx.getUserInfo（部分环境可用）
  try {
    wx.getUserInfo({
      success: function (res) {
        if (res.userInfo && res.userInfo.nickName) {
          self.nickName = res.userInfo.nickName
          try { wx.setStorageSync('wxNickName', self.nickName) } catch (e) {}
          console.log('[GameServer] 获取昵称:', self.nickName)
        }
      },
      fail: function () {
        // 3. 获取失败，使用设备型号作为备用名
        try {
          var sysInfo = wx.getSystemInfoSync()
          self.nickName = sysInfo.model || ''
        } catch (e) {}
      }
    })
  } catch (e) {}
}

GameServer.prototype.login = function () {
  var self = this
  return new Promise(function (resolve, reject) {
    try {
      self.manager = wx.getGameServerManager()
      self._bindManagerEvents()

      self.manager.login({
        success: function (res) {
          self.isLoggedIn = true
          console.log('[GameServer] 登录成功')
          self._emit('login', { success: true })
          resolve(res)
        },
        fail: function (err) {
          console.error('[GameServer] 登录失败', err)
          self._emit('error', { type: 'login', error: err })
          reject(err)
        }
      })
    } catch (e) {
      console.error('[GameServer] 初始化失败', e)
      reject(e)
    }
  })
}

GameServer.prototype._bindManagerEvents = function () {
  var self = this
  var mgr = this.manager
  if (!mgr) return

  mgr.onRoomInfoChange(function (res) {
    console.log('[GameServer] 房间信息变化', res)
    self.roomInfo = res
    self._emit('roomInfoChange', res)
  })

  mgr.onGameStart(function (res) {
    console.log('[GameServer] 游戏开始', res)
    self._emit('gameStart', res)
  })

  if (mgr.onGameEnd) {
    mgr.onGameEnd(function (res) {
      console.log('[GameServer] 游戏结束', res)
      self._emit('gameEnd', res)
    })
  }

  mgr.onBroadcast(function (res) {
    console.log('[GameServer] 收到广播', res)
    try {
      var data = JSON.parse(res.data)
      self._emit('broadcast', data)
    } catch (e) {
      self._emit('broadcast', { raw: res.data })
    }
  })

  if (mgr.onSyncFrame) {
    mgr.onSyncFrame(function (res) {
      self._emit('syncFrame', res)
    })
  }

  mgr.onDisconnect(function (res) {
    console.warn('[GameServer] 断线', res)
    self._emit('disconnect', res)
  })

  if (mgr.onBeKickedOut) {
    mgr.onBeKickedOut(function (res) {
      console.log('[GameServer] 被踢出房间', res)
      self.inRoom = false
      self.roomInfo = null
      self._emit('beKickedOut', res)
    })
  }

  if (mgr.onLogout) {
    mgr.onLogout(function () {
      console.log('[GameServer] 已登出')
      self.isLoggedIn = false
    })
  }
}

// ========== 房间管理 ==========

GameServer.prototype.createRoom = function (options) {
  var self = this
  options = options || {}

  if (!this.isLoggedIn) {
    return Promise.reject(new Error('请先登录联机服务'))
  }

  return new Promise(function (resolve, reject) {
    self.manager.createRoom({
      maxMemberNum: options.maxMemberNum || 4,
      startPercent: options.startPercent || 0,
      needUserInfo: true,
      gameLastTime: options.gameLastTime || 1800,
      success: function (res) {
        console.log('[GameServer] 创建房间成功', res.data)
        self.roomInfo = res.data
        self.inRoom = true
        self.clientId = res.data.clientId
        resolve(res.data)
      },
      fail: function (err) {
        console.error('[GameServer] 创建房间失败', err)
        self._emit('error', { type: 'createRoom', error: err })
        reject(err)
      }
    })
  })
}

GameServer.prototype.joinRoom = function (accessInfo) {
  var self = this

  if (!this.isLoggedIn) {
    return Promise.reject(new Error('请先登录联机服务'))
  }

  return new Promise(function (resolve, reject) {
    self.manager.joinRoom({
      accessInfo: accessInfo,
      success: function (res) {
        console.log('[GameServer] 加入房间成功', res.data)
        self.roomInfo = res.data
        self.inRoom = true
        self.clientId = res.data.clientId
        resolve(res.data)
      },
      fail: function (err) {
        console.error('[GameServer] 加入房间失败', err)
        self._emit('error', { type: 'joinRoom', error: err })
        reject(err)
      }
    })
  })
}

GameServer.prototype.leaveRoom = function () {
  var self = this
  if (!this.inRoom || !this.manager) return Promise.resolve()

  var isOwner = this.roomInfo &&
    this.roomInfo.roomInfo &&
    this.roomInfo.roomInfo.owner === this.clientId

  return new Promise(function (resolve, reject) {
    var params = {
      success: function (res) {
        console.log('[GameServer] 离开房间成功')
        self.inRoom = false
        self.roomInfo = null
        resolve(res)
      },
      fail: function (err) {
        console.error('[GameServer] 离开房间失败', err)
        reject(err)
      }
    }

    if (isOwner) {
      params.assignOwnerWhenLeave = false
      self.manager.ownerLeaveRoom(params)
    } else {
      self.manager.memberLeaveRoom(params)
    }
  })
}

GameServer.prototype.getRoomInfo = function () {
  var self = this
  if (!this.manager) return Promise.resolve(null)

  return new Promise(function (resolve, reject) {
    self.manager.getRoomInfo({
      success: function (res) {
        self.roomInfo = res.data
        resolve(res.data)
      },
      fail: reject
    })
  })
}

// ========== 游戏控制 ==========

GameServer.prototype.startGame = function () {
  var self = this
  if (!this.inRoom || !this.manager) {
    return Promise.reject(new Error('不在房间中'))
  }

  return new Promise(function (resolve, reject) {
    self.manager.startGame({
      success: function (res) {
        console.log('[GameServer] 游戏已启动')
        resolve(res)
      },
      fail: function (err) {
        console.error('[GameServer] 启动游戏失败', err)
        reject(err)
      }
    })
  })
}

GameServer.prototype.endGame = function () {
  var self = this
  if (!this.manager) return Promise.resolve()

  return new Promise(function (resolve, reject) {
    self.manager.endGame({
      success: resolve,
      fail: reject
    })
  })
}

// ========== 消息通信 ==========

GameServer.prototype.broadcastAction = function (action) {
  var self = this
  if (!this.inRoom || !this.manager) {
    return Promise.reject(new Error('不在房间中'))
  }

  var data = JSON.stringify({
    type: action.type,
    data: action.data || action,
    clientId: this.clientId,
    timestamp: Date.now()
  })

  return new Promise(function (resolve, reject) {
    self.manager.broadcastInRoom({
      msg: data,
      toPosNumList: [],
      success: resolve,
      fail: function (err) {
        console.error('[GameServer] 广播失败', err)
        reject(err)
      }
    })
  })
}

// ========== 邀请与分享 ==========

GameServer.prototype.getShareInfo = function () {
  if (!this.roomInfo) return null
  var accessInfo = this.roomInfo.accessInfo || ''
  return {
    title: '来玩截码战！快来加入房间',
    query: 'accessInfo=' + encodeURIComponent(accessInfo)
  }
}

GameServer.prototype.shareInvite = function () {
  var shareInfo = this.getShareInfo()
  if (!shareInfo) {
    console.warn('[GameServer] 无房间信息，无法分享')
    return
  }
  wx.shareAppMessage({
    title: shareInfo.title,
    query: shareInfo.query
  })
}

// ========== 重连 ==========

GameServer.prototype.reconnect = function () {
  var self = this
  if (!this.manager) {
    return Promise.reject(new Error('未初始化'))
  }

  return new Promise(function (resolve, reject) {
    self.manager.reconnect({
      success: function (res) {
        console.log('[GameServer] 重连成功', res)
        self.inRoom = true
        resolve(res)
      },
      fail: function (err) {
        console.error('[GameServer] 重连失败', err)
        reject(err)
      }
    })
  })
}

// ========== 事件系统 ==========

GameServer.prototype.on = function (event, callback) {
  if (this._listeners[event]) {
    this._listeners[event].push(callback)
  }
}

GameServer.prototype.off = function (event, callback) {
  if (this._listeners[event]) {
    this._listeners[event] = this._listeners[event].filter(function (cb) {
      return cb !== callback
    })
  }
}

GameServer.prototype._emit = function (event, data) {
  if (this._listeners[event]) {
    this._listeners[event].forEach(function (cb) {
      try {
        cb(data)
      } catch (e) {
        console.error('[GameServer] 事件回调错误 [' + event + ']', e)
      }
    })
  }
}

// ========== 工具方法 ==========

GameServer.prototype.getMemberList = function () {
  if (!this.roomInfo || !this.roomInfo.roomInfo) return []
  return this.roomInfo.roomInfo.memberList || []
}

GameServer.prototype.isRoomOwner = function () {
  if (!this.roomInfo || !this.roomInfo.roomInfo) return false
  return this.roomInfo.roomInfo.owner === this.clientId
}

GameServer.prototype.destroy = function () {
  if (this.manager) {
    if (this.manager.offRoomInfoChange) this.manager.offRoomInfoChange()
    if (this.manager.offGameStart) this.manager.offGameStart()
    if (this.manager.offBroadcast) this.manager.offBroadcast()
    if (this.manager.offSyncFrame) this.manager.offSyncFrame()
    if (this.manager.offDisconnect) this.manager.offDisconnect()
  }
  this._listeners = {}
}

// 单例
var gameServer = new GameServer()
module.exports = gameServer
