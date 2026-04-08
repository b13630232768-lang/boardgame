/**
 * UI 组件工具库 - Canvas 2D 绘制
 */

/**
 * 绘制圆角矩形
 */
function drawRoundRect(ctx, x, y, w, h, r, options) {
  options = options || {}
  const fill = options.fill !== undefined ? options.fill : '#ffffff'
  const stroke = options.stroke || null
  const lineWidth = options.lineWidth || 1
  const shadow = options.shadow || null

  ctx.save()

  if (shadow) {
    ctx.shadowColor = shadow.color || 'rgba(0,0,0,0.2)'
    ctx.shadowBlur = shadow.blur || 10
    ctx.shadowOffsetX = shadow.offsetX || 0
    ctx.shadowOffsetY = shadow.offsetY || 4
  }

  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.arcTo(x + w, y, x + w, y + r, r)
  ctx.lineTo(x + w, y + h - r)
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r)
  ctx.lineTo(x + r, y + h)
  ctx.arcTo(x, y + h, x, y + h - r, r)
  ctx.lineTo(x, y + r)
  ctx.arcTo(x, y, x + r, y, r)
  ctx.closePath()

  if (fill) {
    ctx.fillStyle = fill
    ctx.fill()
  }

  ctx.shadowColor = 'transparent'

  if (stroke) {
    ctx.strokeStyle = stroke
    ctx.lineWidth = lineWidth
    ctx.stroke()
  }

  ctx.restore()
}

/**
 * 绘制按钮（圆角矩形 + 居中文字）
 */
function drawButton(ctx, x, y, w, h, text, options) {
  options = options || {}
  const fill = options.fill || '#e8edf2'
  const stroke = options.stroke || '#b0c4d8'
  const lineWidth = options.lineWidth || 2
  const fontSize = options.fontSize || 18
  const fontColor = options.fontColor || '#2c3e50'
  const fontWeight = options.fontWeight || 'bold'
  const radius = options.radius || 10
  const shadow = options.shadow || null

  drawRoundRect(ctx, x, y, w, h, radius, { fill: fill, stroke: stroke, lineWidth: lineWidth, shadow: shadow })

  ctx.save()
  ctx.fillStyle = fontColor
  ctx.font = fontWeight + ' ' + fontSize + 'px "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x + w / 2, y + h / 2)
  ctx.restore()
}

/**
 * 绘制文字
 */
function drawText(ctx, text, x, y, options) {
  options = options || {}
  const fontSize = options.fontSize || 16
  const color = options.color || '#ffffff'
  const fontWeight = options.fontWeight || 'normal'
  const textAlign = options.textAlign || 'left'
  const textBaseline = options.textBaseline || 'top'
  const maxWidth = options.maxWidth

  ctx.save()
  ctx.fillStyle = color
  ctx.font = fontWeight + ' ' + fontSize + 'px "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.textAlign = textAlign
  ctx.textBaseline = textBaseline
  if (maxWidth) {
    ctx.fillText(text, x, y, maxWidth)
  } else {
    ctx.fillText(text, x, y)
  }
  ctx.restore()
}

/**
 * 绘制圆形
 */
function drawCircle(ctx, x, y, radius, options) {
  options = options || {}
  const fill = options.fill || '#ffffff'
  const stroke = options.stroke || null
  const lineWidth = options.lineWidth || 1

  ctx.save()
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.closePath()

  if (fill) {
    ctx.fillStyle = fill
    ctx.fill()
  }
  if (stroke) {
    ctx.strokeStyle = stroke
    ctx.lineWidth = lineWidth
    ctx.stroke()
  }
  ctx.restore()
}

/**
 * 绘制线性渐变背景
 */
function drawGradientRect(ctx, x, y, w, h, colorStops) {
  ctx.save()
  var gradient = ctx.createLinearGradient(x, y, x, y + h)
  colorStops.forEach(function (stop) {
    gradient.addColorStop(stop[0], stop[1])
  })
  ctx.fillStyle = gradient
  ctx.fillRect(x, y, w, h)
  ctx.restore()
}

/**
 * 检测点击是否在矩形区域内
 */
function hitTest(touchX, touchY, rect) {
  return (
    touchX >= rect.x &&
    touchX <= rect.x + rect.width &&
    touchY >= rect.y &&
    touchY <= rect.y + rect.height
  )
}

module.exports = {
  drawRoundRect: drawRoundRect,
  drawButton: drawButton,
  drawText: drawText,
  drawCircle: drawCircle,
  drawGradientRect: drawGradientRect,
  hitTest: hitTest
}
