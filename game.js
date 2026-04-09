/**
 * 桌游平台 - 微信小游戏入口
 */
var SceneManager = require('./js/common/scene-manager')
var HomeScene = require('./js/scenes/home')
var RoomScene = require('./js/scenes/room')
var gameServer = require('./js/network/game-server')

// 初始化云开发
if (wx.cloud) {
  wx.cloud.init({
    env: 'cloud1-1g7mkd7mfb3dfd20',
    traceUser: true
  })
  console.log('[BoardGame2] 云开发初始化成功')
} else {
  console.warn('[BoardGame2] 当前环境不支持云开发')
}

// 创建 Canvas（高清适配）
var canvas = wx.createCanvas()
var ctx = canvas.getContext('2d')
var layout = require('./js/common/layout')
var dpr = layout.pixelRatio || 1

// 设置 Canvas 物理像素尺寸，解决手机端模糊问题
canvas.width = layout.screenWidth * dpr
canvas.height = layout.screenHeight * dpr
ctx.scale(dpr, dpr)

console.log('[BoardGame2] canvas:', canvas.width, 'x', canvas.height, 'dpr:', dpr)

// 初始化场景管理器
var sceneManager = new SceneManager(ctx, canvas)

// 先立即显示主界面（不等联机登录）
var launchOptions = wx.getLaunchOptionsSync()
var query = launchOptions.query || {}

if (query.accessInfo) {
  // 从分享链接进入，先显示主界面，再尝试加入房间
  sceneManager.switchTo(HomeScene)
  console.log('[BoardGame2] 从分享链接进入，尝试加入房间')

  gameServer.login()
    .then(function () {
      return gameServer.joinRoom(decodeURIComponent(query.accessInfo))
    })
    .then(function (roomData) {
      sceneManager.pushScene(RoomScene, { isHost: false, roomData: roomData })
    })
    .catch(function (e) {
      console.warn('[BoardGame2] 加入房间失败', e)
    })
} else {
  // 正常启动 → 立刻显示主界面
  sceneManager.switchTo(HomeScene)
  console.log('[BoardGame2] 主界面已加载')

  // 后台静默登录联机服务
  gameServer.login()
    .then(function () {
      console.log('[BoardGame2] 联机服务登录成功')
    })
    .catch(function (e) {
      console.warn('[BoardGame2] 联机服务登录失败，离线模式', e)
    })
}

// 监听从后台切回前台
wx.onShow(function (res) {
  var q = res.query || {}
  if (q.accessInfo && !gameServer.inRoom) {
    gameServer.joinRoom(decodeURIComponent(q.accessInfo))
      .then(function (roomData) {
        sceneManager.pushScene(RoomScene, { isHost: false, roomData: roomData })
      })
      .catch(function (e) {
        console.error('[BoardGame2] 从分享加入房间失败', e)
      })
  }
})

console.log('[BoardGame2] 桌游平台启动完成')
