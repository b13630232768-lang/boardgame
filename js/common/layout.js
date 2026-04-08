/**
 * 布局工具 - 屏幕自适应
 * 基于设计稿宽度 375 进行比例缩放
 */

const systemInfo = wx.getSystemInfoSync()
const screenWidth = systemInfo.screenWidth
const screenHeight = systemInfo.screenHeight
const pixelRatio = systemInfo.pixelRatio

// 刘海屏安全区顶部偏移
const safeTop = (systemInfo.safeArea && systemInfo.safeArea.top) || 0

// 设计稿基准宽度
const DESIGN_WIDTH = 375

// 缩放比例
const scale = screenWidth / DESIGN_WIDTH

/**
 * 将设计稿尺寸转换为实际像素
 * @param {number} value - 设计稿上的数值（基于375宽度）
 * @returns {number} 实际像素值
 */
function rpx(value) {
  return value * scale
}

function getScreenInfo() {
  return { width: screenWidth, height: screenHeight, pixelRatio, scale }
}

module.exports = {
  rpx,
  getScreenInfo,
  screenWidth,
  screenHeight,
  pixelRatio,
  scale,
  safeTop
}
