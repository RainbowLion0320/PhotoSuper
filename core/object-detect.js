// Class order and anchor layout are those of the bundled COCO detector.
// No user data or file name is part of a model request.
const names = (
  '人物 自行车 汽车 摩托车 飞机 巴士 火车 卡车 船 红绿灯 ' +
  '消防栓 停车标志 停车计时器 长椅 鸟 猫 狗 马 羊 牛 ' +
  '大象 熊 斑马 长颈鹿 背包 雨伞 手袋 领带 行李箱 飞盘 ' +
  '滑雪板 单板 球 风筝 棒球棒 棒球手套 滑板 冲浪板 网球拍 瓶子 ' +
  '高脚杯 杯子 叉子 餐刀 汤匙 碗 香蕉 苹果 三明治 橙子 ' +
  '西兰花 胡萝卜 热狗 披萨 甜甜圈 蛋糕 椅子 沙发 盆栽 床 ' +
  '餐桌 马桶 电视 笔记本电脑 鼠标 遥控器 键盘 手机 微波炉 烤箱 ' +
  '烤面包机 水槽 冰箱 书 钟表 花瓶 剪刀 玩偶 吹风机 牙刷'
).split(' ')

function extent(field, start) {
  let peak = -Infinity
  for (let i = 0; i < 8; i++) peak = Math.max(peak, field[start + i])
  let norm = 0,
    sum = 0
  for (let i = 0; i < 8; i++) {
    const p = Math.exp(field[start + i] - peak)
    norm += p
    sum += p * i
  }
  return sum / norm
}

function overlap(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  if (w <= 0 || h <= 0) return 0
  return (w * h) / (a.width * a.height + b.width * b.height - w * h)
}
export function objectProposals(outputs, { left, top, sx, sy }, width, height) {
  const proposals = []
  for (const [step, name, dist] of [
    [8, '792', '795'],
    [16, '814', '817'],
    [32, '836', '839'],
  ]) {
    const scores = outputs[name],
      lens = outputs[dist]
    for (let j = 0; j < scores.size ** 2; j++) {
      let logit = -1.39,
        category = -1
      for (let k = 0, i = j * scores.pitch; k < scores.channels; k++) {
        const value = scores.data[i + k]
        if (value > logit) {
          category = k
          logit = value
        }
      }
      if (category < 0) continue
      const confidence = 1 / (1 + Math.exp(-logit))
      const cx = ((j % scores.size) + 0.5) * step - 0.5 - left,
        cy = (Math.floor(j / scores.size) + 0.5) * step - 0.5 - top
      const distance = (k) => extent(lens.data, j * lens.pitch + k * 8) * step
      const x = Math.max(0, (cx - distance(0)) * sx),
        y = Math.max(0, (cy - distance(1)) * sy)
      const w = Math.min(width, (cx + distance(2)) * sx) - x,
        h = Math.min(height, (cy + distance(3)) * sy) - y
      if (w < 3 || h < 3) continue
      proposals.push({ x, y, width: w, height: h, category, label: names[category], confidence })
    }
  }
  const selected = []
  for (const p of proposals.sort((a, b) => b.confidence - a.confidence)) {
    if (!selected.some((a) => overlap(p, a) > (p.category === a.category ? 0.48 : 0.82))) selected.push(p)
    if (selected.length >= 64) break
  }
  return selected
}
