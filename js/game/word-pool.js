/**
 * 截码战词库 - 中文词汇
 * 分类丰富，避免太简单或太难的词
 */
var WORD_POOL = [
  // 动物
  '大猩猩', '企鹅', '蝴蝶', '鲨鱼', '老鹰', '蜗牛', '恐龙', '狐狸', '海豚', '蜜蜂',
  '熊猫', '骆驼', '孔雀', '螃蟹', '变色龙', '猫头鹰', '鹦鹉', '水母', '蚂蚁', '刺猬',
  // 食物
  '火锅', '寿司', '巧克力', '冰淇淋', '汉堡', '饺子', '面包', '火腿', '豆腐', '咖啡',
  '奶酪', '薯条', '蛋糕', '拉面', '烧烤', '芒果', '西瓜', '辣椒', '蜂蜜', '果酱',
  // 地点
  '沙漠', '火山', '冰川', '森林', '灯塔', '城堡', '监狱', '医院', '图书馆', '游乐场',
  '机场', '教堂', '金字塔', '瀑布', '海滩', '洞穴', '摩天轮', '地铁站', '天文台', '码头',
  // 物品
  '钻石', '望远镜', '指南针', '降落伞', '手电筒', '锤子', '钢琴', '魔方', '风筝', '国旗',
  '雨伞', '地图', '口红', '拐杖', '信封', '扑克牌', '放大镜', '沙漏', '弹弓', '面具',
  // 抽象/概念
  '拖延症', '正方形', '时间', '影子', '秘密', '勇气', '噩梦', '记忆', '自由', '孤独',
  '重力', '速度', '平衡', '命运', '灵感', '幽默', '规则', '传说', '谜语', '节奏',
  // 人物/职业
  '海盗', '忍者', '宇航员', '魔术师', '侦探', '厨师', '画家', '消防员', '裁判', '间谍',
  // 自然
  '闪电', '彩虹', '月亮', '流星', '龙卷风', '极光', '潮汐', '露珠', '日食', '雪崩',
  // 科技
  '机器人', '卫星', '激光', '芯片', '黑洞', '克隆', '全息', '密码', '病毒', '引擎',
  // 文化
  '功夫', '太极', '京剧', '旗袍', '围棋', '春联', '灯笼', '龙舟', '麻将', '书法'
]

/**
 * 从词库中随机选取不重复的词
 */
function pickWords(count) {
  var pool = WORD_POOL.slice()
  var result = []
  for (var i = 0; i < count && pool.length > 0; i++) {
    var idx = Math.floor(Math.random() * pool.length)
    result.push(pool[idx])
    pool.splice(idx, 1)
  }
  return result
}

/**
 * 从词库中随机选一个不在 excludeList 中的词
 */
function pickOneExcluding(excludeList) {
  var available = []
  for (var i = 0; i < WORD_POOL.length; i++) {
    if (excludeList.indexOf(WORD_POOL[i]) === -1) {
      available.push(WORD_POOL[i])
    }
  }
  if (available.length === 0) return WORD_POOL[Math.floor(Math.random() * WORD_POOL.length)]
  return available[Math.floor(Math.random() * available.length)]
}

module.exports = {
  WORD_POOL: WORD_POOL,
  pickWords: pickWords,
  pickOneExcluding: pickOneExcluding
}
