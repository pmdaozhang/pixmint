import { describe, expect, it } from 'vitest'
import {
  arrowHeadMetrics,
  endTangent,
  fitArrowHeadMetrics,
  pathLength,
  penLookback,
  startTangent,
  straightenTail,
  trimPathEnd,
  trimPathStart
} from '../src/shared/arrow-geometry'
import type { Point } from '../src/shared/types'

describe('hand-drawn arrow geometry', () => {
  it('trims an exact distance across multiple short segments', () => {
    const points: Point[] = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
      { x: 30, y: 0 }
    ]
    const trimmed = trimPathEnd(points, 15)
    expect(trimmed).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 15, y: 0 }
    ])
  })

  it('trims the start of a path for a double arrow', () => {
    const points: Point[] = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
      { x: 30, y: 0 }
    ]
    expect(trimPathStart(points, 15)).toEqual([
      { x: 15, y: 0 },
      { x: 20, y: 0 },
      { x: 30, y: 0 }
    ])
  })

  it('随收笔方向走：末段向下收笔时箭头也朝下，而不是强行拉回水平', () => {
    // 2026-12-04 用户实测"拖拽画箭头错位"：旧算法往回退 40px 取方向，
    // 这里会得到水平方向（x>0.9），结果箭头横着、线身却向下收，两者错开。
    const points: Point[] = [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
      { x: 120, y: 0 },
      { x: 150, y: 10 },
      { x: 152, y: 40 }
    ]
    const tangent = endTangent(points, 40)
    expect(tangent).not.toBeNull()
    expect(tangent!.y).toBeGreaterThan(0.9)
  })

  it('收笔前手停一下、再挪几个像素，不会把方向带偏', () => {
    // 手停在原处、最后 10px 才向右上收笔：方向必须跟这段真实移动一致
    // 停笔的重复点是逐帧上报出来的，相隔 1px 左右；完全同一位置的点会被去重
    const points: Point[] = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 100, y: 0 },
      { x: 100.4, y: 0.2 },
      { x: 100.7, y: 0.3 },
      { x: 106, y: 6 },
      { x: 106.2, y: 6.1 }
    ]
    const tangent = endTangent(points, 20)
    expect(tangent).not.toBeNull()
    expect(tangent!.x).toBeGreaterThan(0.6)
    expect(tangent!.y).toBeGreaterThan(0.6)
    expect(Math.abs(tangent!.x - tangent!.y)).toBeLessThan(0.1)
  })

  it('末段急转时箭头跟着最后的走向', () => {
    const points: Point[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 200, y: 50 },
      { x: 240, y: 80 },
      { x: 236, y: 96 }
    ]
    const tangent = endTangent(points, 40)
    expect(tangent).not.toBeNull()
    // 最后 12px 是向左下，y 必须为正、x 必须为负
    expect(tangent!.y).toBeGreaterThan(0.8)
    expect(tangent!.x).toBeLessThan(0)
  })

  it('computes a stable outward tangent at the start', () => {
    const points: Point[] = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 100, y: 0 }
    ]
    const tangent = startTangent(points, 40)
    expect(tangent).not.toBeNull()
    expect(tangent!.x).toBeLessThan(-0.9)
  })

  it('keeps the arrow tangent aligned with a short upward hook', () => {
    const points: Point[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 10 },
      { x: 92, y: -18 }
    ]
    const tangent = endTangent(points, 12)
    expect(tangent).not.toBeNull()
    expect(tangent!.y).toBeLessThan(-0.8)
  })

  it('scales the hand-drawn arrow head with line width', () => {
    const thin = arrowHeadMetrics('sketch', 2)
    const thick = arrowHeadMetrics('sketch', 8)
    expect(thin.open).toBe(false)
    expect(thick.length).toBeGreaterThan(thin.length)
    expect(thick.halfWidth).toBeGreaterThan(thin.halfWidth)
  })

  it('fits the arrow head inside a very short path', () => {
    const metrics = arrowHeadMetrics('sketch', 2.5)
    const fitted = fitArrowHeadMetrics(metrics, 10, 0.42)
    expect(fitted.length).toBeLessThanOrEqual(4.2001)
    expect(fitted.halfWidth).toBeLessThan(metrics.halfWidth)
  })

  it('straightens the tail onto the arrow axis without moving the tip', () => {
    const points: Point[] = [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
      { x: 120, y: 0 },
      { x: 150, y: 10 },
      { x: 152, y: 40 }
    ]
    const dir = endTangent(points, 50)!
    const originalTip = points[points.length - 1]
    const core = straightenTail(points, dir, 50, 12)
    const lineEnd = core[core.length - 1]
    const beforeTip = core[core.length - 2]
    const dx = lineEnd.x - beforeTip.x
    const dy = lineEnd.y - beforeTip.y
    const length = Math.hypot(dx, dy)
    expect(lineEnd.x).toBeCloseTo(originalTip.x - dir.x * 12, 5)
    expect(lineEnd.y).toBeCloseTo(originalTip.y - dir.y * 12, 5)
    expect((dx / length) * dir.x + (dy / length) * dir.y).toBeGreaterThan(0.98)
  })

  it('keeps the path length calculation stable', () => {
    expect(pathLength([{ x: 0, y: 0 }, { x: 3, y: 4 }])).toBe(5)
  })

  it('derives a usable lookback from line width', () => {
    expect(penLookback(2.5)).toBeGreaterThanOrEqual(15)
    expect(penLookback(10)).toBeLessThanOrEqual(28)
  })
})
