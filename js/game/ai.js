/**
 * 截码战 AI 逻辑
 * AI 能力：给线索、猜己方密码、拦截对方密码
 */

/**
 * AI 加密阶段：根据关键词和密码序列给出线索
 * @param {Array} words - 本队4个关键词
 * @param {Array} code - 3个数字的密码序列 如 [3,1,4]
 * @returns {Array} 3个线索字符串
 */
function aiGiveClues(words, code) {
  // 简单策略：为每个密码对应的词给出关联词
  var clueMap = {
    // 通用策略：取词的某个属性或联想
  }
  var clues = []
  for (var i = 0; i < code.length; i++) {
    var word = words[code[i] - 1]
    clues.push(generateClue(word))
  }
  return clues
}

/**
 * 为单个词生成线索
 */
function generateClue(word) {
  // 策略池：字数、类别、联想、反义等
  var strategies = [
    function () { return word.length + '个字的东西' },
    function () { return '和' + word.charAt(0) + '有关' },
    function () { return describeCategory(word) },
    function () { return simpleAssociation(word) }
  ]
  var idx = Math.floor(Math.random() * strategies.length)
  return strategies[idx]()
}

function describeCategory(word) {
  var categories = {
    animal: ['大猩猩','企鹅','蝴蝶','鲨鱼','老鹰','蜗牛','恐龙','狐狸','海豚','蜜蜂','熊猫','骆驼','孔雀','螃蟹','变色龙','猫头鹰','鹦鹉','水母','蚂蚁','刺猬'],
    food: ['火锅','寿司','巧克力','冰淇淋','汉堡','饺子','面包','火腿','豆腐','咖啡','奶酪','薯条','蛋糕','拉面','烧烤','芒果','西瓜','辣椒','蜂蜜','果酱'],
    place: ['沙漠','火山','冰川','森林','灯塔','城堡','监狱','医院','图书馆','游乐场','机场','教堂','金字塔','瀑布','海滩','洞穴','摩天轮','地铁站','天文台','码头'],
    nature: ['闪电','彩虹','月亮','流星','龙卷风','极光','潮汐','露珠','日食','雪崩']
  }
  if (categories.animal.indexOf(word) >= 0) return '一种生物'
  if (categories.food.indexOf(word) >= 0) return '能吃的'
  if (categories.place.indexOf(word) >= 0) return '一个地方'
  if (categories.nature.indexOf(word) >= 0) return '自然现象'
  return '一种概念'
}

function simpleAssociation(word) {
  // 简单联想表
  var assoc = {
    '大猩猩': '丛林之王', '企鹅': '南极居民', '蝴蝶': '会飞的花', '鲨鱼': '海洋杀手',
    '火锅': '冬天最爱', '寿司': '日本料理', '巧克力': '甜蜜礼物', '冰淇淋': '夏日冰凉',
    '沙漠': '干旱之地', '火山': '会喷发的山', '城堡': '王子住所', '钻石': '最硬的石头',
    '拖延症': '明天再说', '正方形': '四条边', '闪电': '天空裂缝', '机器人': '人造智能',
    '海盗': '大海冒险', '忍者': '日本武士', '功夫': '中国武术', '围棋': '黑白棋子',
    '恐龙': '远古巨兽', '月亮': '夜晚明灯', '钢琴': '黑白键', '降落伞': '空中减速',
    '金字塔': '法老之墓', '彩虹': '雨后美景', '望远镜': '看远方', '指南针': '找方向'
  }
  return assoc[word] || ('像' + word.charAt(0) + '开头的')
}

/**
 * AI 解密阶段：根据线索猜测密码序列
 * @param {Array} words - 本队4个关键词
 * @param {Array} clues - 3个线索
 * @param {Array} history - 历史线索记录
 * @returns {Array} 3个数字的猜测序列
 */
function aiGuessCode(words, clues, history) {
  var guess = []
  for (var i = 0; i < clues.length; i++) {
    var clue = clues[i]
    var bestMatch = 1
    var bestScore = 0

    for (var w = 0; w < words.length; w++) {
      var score = matchScore(clue, words[w], history, w + 1)
      if (score > bestScore) {
        bestScore = score
        bestMatch = w + 1
      }
    }
    // 避免重复
    while (guess.indexOf(bestMatch) >= 0) {
      bestMatch = bestMatch % 4 + 1
    }
    guess.push(bestMatch)
  }
  return guess
}

/**
 * 计算线索和词的匹配分数
 */
function matchScore(clue, word, history, wordNum) {
  var score = 0
  // 字符重叠
  for (var i = 0; i < word.length; i++) {
    if (clue.indexOf(word.charAt(i)) >= 0) score += 3
  }
  // 历史线索中该词被关联的频率
  if (history) {
    for (var h = 0; h < history.length; h++) {
      var rec = history[h]
      if (rec.code && rec.clues) {
        for (var c = 0; c < rec.code.length; c++) {
          if (rec.code[c] === wordNum) {
            // 查看该位置历史线索和当前线索是否相似
            var histClue = rec.clues[c]
            for (var j = 0; j < histClue.length; j++) {
              if (clue.indexOf(histClue.charAt(j)) >= 0) score += 1
            }
          }
        }
      }
    }
  }
  // 随机扰动
  score += Math.random() * 2
  return score
}

/**
 * AI 拦截阶段：根据对方线索猜测对方密码
 * @param {Array} opponentWords - 对方4个关键词
 * @param {Array} clues - 对方本轮线索
 * @param {Array} history - 对方历史线索记录
 * @returns {Array} 3个数字的拦截猜测
 */
function aiIntercept(opponentWords, clues, history) {
  // 拦截逻辑和猜测类似，但基于对方的词
  return aiGuessCode(opponentWords, clues, history)
}

module.exports = {
  aiGiveClues: aiGiveClues,
  aiGuessCode: aiGuessCode,
  aiIntercept: aiIntercept
}
