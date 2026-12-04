import type { LineStyle, Point } from './types'

export interface ArrowHeadMetrics {
  length: number
  halfWidth: number
  open: boolean
}

/**
 * 背景：短线或急弯上，固定尺寸箭头会比线段本身还长，导致箭头乱跳、看起来错位。
 * 设计意图：按可用路径长度等比收缩箭头，同时保留线宽带来的最大尺寸。
 * 关键约束：双箭头各占一段，调用方传入的 share 应小于单箭头。
 */
export function fitArrowHeadMetrics(
  metrics: ArrowHeadMetrics,
  pathLengthValue: number,
  share = 0.45
): ArrowHeadMetrics {
  const maxLength = Math.max(2.5, pathLengthValue * share)
  const scale = Math.min(1, maxLength / Math.max(0.001, metrics.length))
  return {
    length: metrics.length * scale,
    halfWidth: metrics.halfWidth * scale,
    open: metrics.open
  }
}

export function arrowHeadMetrics(style: LineStyle, baseW: number): ArrowHeadMetrics {
  if (style === 'thin') {
    return {
      length: Math.max(9, baseW * 4.2),
      halfWidth: Math.max(2.6, baseW * 1.35),
      open: true
    }
  }
  if (style === 'sketch') {
    return {
      length: Math.max(13, baseW * 5.5),
      halfWidth: Math.max(4.2, baseW * 1.7),
      open: false
    }
  }
  return {
    length: Math.max(11, baseW * 4.8),
    halfWidth: Math.max(3.2, baseW * 1.45),
    open: false
  }
}

export function pathLength(points: Point[]): number {
  let total = 0
  for (let i = 1; i < points.length; i += 1) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
  }
  return total
}

/** 沿路径从末端回缩指定距离，跨多个短采样点也正确裁切。 */
export function trimPathEnd(points: Point[], distance: number): Point[] {
  if (!points || points.length < 2 || distance <= 0) return points ? points.map((p) => ({ ...p })) : points
  const out = points.map((p) => ({ x: p.x, y: p.y }))
  let remain = distance
  while (out.length > 1 && remain > 0) {
    const a = out[out.length - 2]
    const b = out[out.length - 1]
    const segmentLength = Math.hypot(b.x - a.x, b.y - a.y)
    if (segmentLength <= 0.001) {
      out.pop()
      continue
    }
    if (segmentLength <= remain) {
      out.pop()
      remain -= segmentLength
    } else {
      const ratio = (segmentLength - remain) / segmentLength
      out[out.length - 1] = {
        x: a.x + (b.x - a.x) * ratio,
        y: a.y + (b.y - a.y) * ratio
      }
      remain = 0
    }
  }
  return out
}

/** 沿路径从起点回缩指定距离，供双箭头同时裁切两端。 */
export function trimPathStart(points: Point[], distance: number): Point[] {
  if (!points || points.length < 2 || distance <= 0) {
    return points ? points.map((p) => ({ ...p })) : points
  }
  return trimPathEnd(points.slice().reverse(), distance).reverse()
}

/**
 * 箭头方向 = 从"离箭头尖至少 8px 的采样点"连到箭头尖的直线方向。
 *
 * 背景（2026-12-04 用户实测"拖拽画箭头错位"）：旧实现往回退 15–28px 取那一整段的方向。
 * 手在收笔前停一下、最后再挪几像素，回退后那段就是停止前的旧方向；末段拐弯时更糟——
 * 实测小钩偏 15°、急转偏 67°，箭头尖和线身对不上。
 *
 * 做法：先去掉末尾"手停住还在上报"的同位置点，再从箭头尖往回走，取第一个离它 ≥8px 的
 * 采样点作为方向起点。既不会被停笔后一两个像素的抖动带偏，也永远顺着线身末端走；
 * 线身进入箭头的方向也改成用这同一个方向（见 draw.ts），两边不会再错开。
 * 第二个参数保留旧签名，方向不再依赖它。
 */
/**
 * 箭头方向 = 收笔最后约 12px 的真实走向。
 *
 * 背景（2026-12-04 用户实测"拖拽画箭头错位"）：旧实现用"往回退 lookback（15–28px）
 * 之后那条线段的方向"。收笔时手先停一下、再移动几个像素，回退后那一段就是静止前的旧方向；
 * 末段拐弯时更糟——实测小钩偏 15°、急转偏 67°，箭头尖和线身对不上。
 *
 * 做法：先把末端"停笔"的重复点去掉（距离只有一个手抖的量），再从箭头尖往回量
 * 一小段，用这段的直线方向。停笔不再带偏方向，箭头又始终顺着线身末端走，
 * 不会出现"线从一侧进、箭头朝另一侧"的错位。
 */
export function endTangent(points: Point[], _radius?: number): Point | null {
  if (!points || points.length < 2) return null
  const cleaned = dropStalledTail(points)
  if (cleaned.length >= 2) {
    const tip = cleaned[cleaned.length - 1]
    let travelled = 0
    for (let i = cleaned.length - 1; i > 0; i -= 1) {
      travelled += Math.hypot(cleaned[i].x - cleaned[i - 1].x, cleaned[i].y - cleaned[i - 1].y)
      if (travelled >= STOP_TAIL_MIN || i === 1) {
        const anchor = cleaned[i - 1]
        const dx = tip.x - anchor.x
        const dy = tip.y - anchor.y
        const length = Math.hypot(dx, dy)
        if (length < 0.5) return null
        return { x: dx / length, y: dy / length }
      }
    }
  }
  const start = points[0]
  const last = points[points.length - 1]
  const dx = last.x - start.x
  const dy = last.y - start.y
  const length = Math.hypot(dx, dy)
  return length < 0.5 ? null : { x: dx / length, y: dy / length }
}

/** 方向起点至少离箭头尖这么远：避免被停笔后一两个像素的抖动带偏方向 */
const STOP_TAIL_MIN = 8
/** 两个相邻点这么近，视为"手停住了还在上报"，不算真实移动 */
const STALL_EPSILON = 0.5

/**
 * 去掉路径末尾连续的同位置点（手停在屏幕上、或提笔时指针还在上报同一位置）。
 * 只去掉"相邻点几乎重合"的尾巴，不动中间的正常采样。
 */
export function dropStalledTail(points: Point[]): Point[] {
  if (points.length < 2) return points ? points.slice() : points
  let end = points.length - 1
  while (end > 0) {
    const a = points[end]
    const b = points[end - 1]
    if (Math.hypot(a.x - b.x, a.y - b.y) > STALL_EPSILON) break
    end -= 1
  }
  return points.slice(0, end + 1)
}

/**
 * 起点箭头方向。反转路径后复用稳定末端切线，避免手绘起笔抖动带歪箭头。
 */
export function startTangent(points: Point[], radius: number): Point | null {
  if (!points || points.length < 2) return null
  return endTangent(points.slice().reverse(), radius)
}

/**
 * 保留主线段，末端用三次贝塞尔平滑接到箭头内部的目标点。
 * 箭头尖仍是原始收笔点，但可见线段进入箭头时严格沿 dir。
 */
export function straightenTail(
  points: Point[],
  dir: Point,
  lookback: number,
  stopDistance = 0
): Point[] {
  if (!dir || !points || points.length < 2) {
    return points ? points.map((p) => ({ ...p })) : points
  }
  const tip = points[points.length - 1]
  const safeStop = Math.min(Math.max(0, stopDistance), pathLength(points) * 0.8)
  const target = { x: tip.x - dir.x * safeStop, y: tip.y - dir.y * safeStop }
  let i = points.length - 1
  let remain = lookback
  let join: Point | null = null
  while (i > 0) {
    const segment = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
    if (segment >= remain) {
      const t = segment > 0 ? remain / segment : 0
      join = {
        x: points[i].x + (points[i - 1].x - points[i].x) * t,
        y: points[i].y + (points[i - 1].y - points[i].y) * t
      }
      break
    }
    remain -= segment
    i -= 1
  }
  if (!join) join = points[0]
  const head = points.slice(0, i)
  const push = (p: Point): void => {
    const last = head[head.length - 1]
    if (!last || Math.hypot(last.x - p.x, last.y - p.y) > 0.01) head.push(p)
  }
  push(join)
  const span = Math.hypot(target.x - join.x, target.y - join.y)
  if (span < 0.01) {
    push(target)
    return head
  }
  const c1 = { x: join.x + dir.x * (span / 3), y: join.y + dir.y * (span / 3) }
  const c2 = { x: target.x - dir.x * (span / 3), y: target.y - dir.y * (span / 3) }
  const samples = 14
  for (let step = 1; step <= samples; step += 1) {
    const t = step / samples
    const mt = 1 - t
    push({
      x: mt * mt * mt * join.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t * t * t * target.x,
      y: mt * mt * mt * join.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t * t * t * target.y
    })
  }
  return head
}

export function penLookback(baseW: number): number {
  return Math.max(15, Math.min(28, baseW * 6))
}
