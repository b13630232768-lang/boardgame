/**
 * 场景管理器 - 管理场景切换和生命周期
 */
function SceneManager(ctx, canvas) {
  this.ctx = ctx
  this.canvas = canvas
  this.currentScene = null
  this.sceneStack = []
}

/**
 * 切换到新场景（替换当前场景）
 */
SceneManager.prototype.switchTo = function (SceneClass, params) {
  params = params || {}
  if (this.currentScene && this.currentScene.destroy) {
    this.currentScene.destroy()
  }
  this.sceneStack = []
  this.currentScene = new SceneClass(this.ctx, this.canvas, this, params)
  return this.currentScene
}

/**
 * 压入新场景（保留上一场景，支持返回）
 */
SceneManager.prototype.pushScene = function (SceneClass, params) {
  params = params || {}
  if (this.currentScene) {
    if (this.currentScene.destroy) {
      this.currentScene.destroy()
    }
    this.sceneStack.push({
      SceneClass: this.currentScene._SceneClass,
      params: this.currentScene.sceneParams || {}
    })
  }
  this.currentScene = new SceneClass(this.ctx, this.canvas, this, params)
  this.currentScene._SceneClass = SceneClass
  return this.currentScene
}

/**
 * 返回上一场景
 */
SceneManager.prototype.popScene = function () {
  if (this.sceneStack.length === 0) {
    console.warn('[SceneManager] 场景栈为空，无法返回')
    return null
  }

  if (this.currentScene && this.currentScene.destroy) {
    this.currentScene.destroy()
  }

  var prev = this.sceneStack.pop()
  this.currentScene = new prev.SceneClass(this.ctx, this.canvas, this, prev.params)
  this.currentScene._SceneClass = prev.SceneClass
  return this.currentScene
}

/**
 * 是否可以返回
 */
SceneManager.prototype.canGoBack = function () {
  return this.sceneStack.length > 0
}

module.exports = SceneManager
