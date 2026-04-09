/**
 * 工业革命：伯明翰 - 地图数据
 *
 * 城市、连接、商人位置
 * 坐标为 0-100 的归一化坐标（渲染时乘以地图尺寸）
 */

// 城市定义：每个城市有固定的工业槽位
// slots: 该城市可建的工业类型数组
// x,y: 在地图上的归一化坐标(0-100)
var CITIES = {
  // 北部
  leek:          { name: '利克',       x: 62, y: 5,  slots: ['cottonMill', 'manufacturer'] },
  stoke:         { name: '斯托克',     x: 42, y: 8,  slots: ['cottonMill', 'manufacturer', 'pottery'] },
  stone:         { name: '斯通',       x: 38, y: 18, slots: ['cottonMill', 'manufacturer'] },
  uttoxeter:     { name: '厄托克塞特', x: 68, y: 15, slots: ['cottonMill', 'manufacturer', 'brewery'] },

  // 中北部
  stafford:      { name: '斯塔福德',   x: 25, y: 28, slots: ['cottonMill', 'manufacturer'] },
  burtonOnTrent: { name: '伯顿',       x: 72, y: 28, slots: ['cottonMill', 'manufacturer', 'brewery'] },
  cannock:       { name: '坎诺克',     x: 35, y: 38, slots: ['coalMine', 'manufacturer'] },
  tamworth:      { name: '塔姆沃思',   x: 68, y: 40, slots: ['cottonMill', 'coalMine'] },

  // 中部核心
  walsall:       { name: '沃尔索尔',   x: 40, y: 48, slots: ['ironWorks', 'manufacturer', 'brewery'] },
  wolverhampton: { name: '伍尔弗汉普顿', x: 22, y: 50, slots: ['manufacturer', 'manufacturer'] },
  coalbrookdale: { name: '科尔布鲁克', x: 8,  y: 55, slots: ['ironWorks', 'coalMine', 'brewery'] },
  dudley:        { name: '达德利',     x: 25, y: 62, slots: ['coalMine', 'ironWorks'] },
  birmingham:    { name: '伯明翰',     x: 48, y: 58, slots: ['cottonMill', 'manufacturer', 'ironWorks', 'manufacturer'] },
  nuneaton:      { name: '纳尼顿',     x: 75, y: 52, slots: ['cottonMill', 'manufacturer', 'coalMine'] },

  // 南部
  kidderminster: { name: '基德明斯特', x: 15, y: 72, slots: ['cottonMill', 'coalMine'] },
  worcester:     { name: '伍斯特',     x: 12, y: 85, slots: ['cottonMill'] },
  coventry:      { name: '考文垂',     x: 78, y: 65, slots: ['cottonMill', 'manufacturer', 'pottery'] },
  redditch:      { name: '雷迪奇',     x: 38, y: 78, slots: ['manufacturer', 'coalMine'] },

  // 德比郡（东北）
  derby:         { name: '德比',       x: 80, y: 18, slots: ['cottonMill', 'manufacturer', 'brewery'] },
  belper:        { name: '贝尔珀',     x: 85, y: 8,  slots: ['cottonMill', 'manufacturer', 'pottery'] }
}

// 城市间连接
// 每条连接定义两个端点，类型为 'both'(运河+铁路都可), 'canal', 'rail'
var CONNECTIONS = [
  // 北部
  { from: 'belper', to: 'derby', slots: 1 },
  { from: 'leek', to: 'stoke', slots: 1 },
  { from: 'leek', to: 'uttoxeter', slots: 1 },
  { from: 'stoke', to: 'stone', slots: 1 },
  { from: 'stoke', to: 'leek', slots: 1 },
  { from: 'stone', to: 'stafford', slots: 1 },
  { from: 'stone', to: 'uttoxeter', slots: 1 },
  { from: 'uttoxeter', to: 'derby', slots: 1 },

  // 中北部
  { from: 'stafford', to: 'cannock', slots: 1 },
  { from: 'burtonOnTrent', to: 'tamworth', slots: 1 },
  { from: 'burtonOnTrent', to: 'derby', slots: 1 },
  { from: 'cannock', to: 'walsall', slots: 1 },
  { from: 'cannock', to: 'wolverhampton', slots: 1 },
  { from: 'tamworth', to: 'nuneaton', slots: 1 },
  { from: 'tamworth', to: 'birmingham', slots: 1 },

  // 中部
  { from: 'wolverhampton', to: 'coalbrookdale', slots: 1 },
  { from: 'wolverhampton', to: 'dudley', slots: 1 },
  { from: 'wolverhampton', to: 'walsall', slots: 1 },
  { from: 'walsall', to: 'birmingham', slots: 1 },
  { from: 'dudley', to: 'birmingham', slots: 1 },
  { from: 'dudley', to: 'kidderminster', slots: 1 },
  { from: 'birmingham', to: 'coventry', slots: 2 },
  { from: 'birmingham', to: 'redditch', slots: 1 },
  { from: 'birmingham', to: 'nuneaton', slots: 1 },

  // 南部
  { from: 'kidderminster', to: 'worcester', slots: 1 },
  { from: 'kidderminster', to: 'coalbrookdale', slots: 1 },
  { from: 'redditch', to: 'worcester', slots: 1 },
  { from: 'coventry', to: 'nuneaton', slots: 1 }
]

// 外部商人位置
// goods: 该商人可接收的商品类型
// beer: 商人自带的啤酒桶数（某些商人提供免费啤酒）
var MERCHANTS = [
  { id: 'shrewsbury',  name: '什鲁斯伯里', x: 2,  y: 40, connectedTo: 'coalbrookdale', goods: ['cottonMill', 'manufacturer'], beer: 1 },
  { id: 'gloucester',  name: '格洛斯特',   x: 5,  y: 95, connectedTo: 'worcester',      goods: ['cottonMill', 'manufacturer'], beer: 1 },
  { id: 'oxford',      name: '牛津',       x: 65, y: 90, connectedTo: 'redditch',       goods: ['cottonMill', 'manufacturer'], beer: 0 },
  { id: 'warrington',  name: '沃灵顿',     x: 30, y: 0,  connectedTo: 'stoke',          goods: ['cottonMill', 'manufacturer'], beer: 1 },
  { id: 'nottingham',  name: '诺丁汉',     x: 95, y: 20, connectedTo: 'derby',          goods: ['cottonMill', 'manufacturer', 'pottery'], beer: 1 }
]

// 玩家颜色
var PLAYER_COLORS = ['#c0392b', '#2980b9', '#f39c12', '#8e44ad']

module.exports = {
  CITIES: CITIES,
  CONNECTIONS: CONNECTIONS,
  MERCHANTS: MERCHANTS,
  PLAYER_COLORS: PLAYER_COLORS
}
