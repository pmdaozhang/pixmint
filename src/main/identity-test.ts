import { existsSync, readFileSync } from 'node:fs'
import { writeJsonAtomic } from './settings-utils'
import { logDiagnostic } from './diagnostics'
import type { TestIdentity } from '../shared/types'

/**
 * 背景：开发时要反复验证「真实用户」的免费额度与会员体验，原来只能改环境变量重启。
 * 设计意图：开发版专用二档身份——免费 / 会员，设置页切换即时生效，不用重启。
 * 关键约束：
 *  - 只在开发版存在：打包发布版 enabled=false，设置页不显示，任何身份文件都不生效。
 *  - 开关优先级最高：选「免费」后，本机授权（包括之后付费拿到的）一律不按会员显示。
 *  - 但开关打开之前就有的授权照常生效：否则开发版自己的历史授权会被一刀切屏蔽，
 *    表现为“明明有会员却显示免费”。
 */
export const TEST_IDENTITIES: TestIdentity[] = ['free', 'pro']

export const DEFAULT_TEST_IDENTITY: TestIdentity = 'free'

export interface IdentityTestOptions {
  /** 仅开发版传 true；打包版传 false，读取恒返回 free，set 不生效。 */
  enabled: boolean
  filePath: string
  /** 启动时的环境变量兜底（PIXMINT_DEV_LICENSE=pro）。 */
  initial?: TestIdentity
  /** 时钟，便于测试；默认 Date.now。 */
  now?: () => number
  onChange?: (next: TestIdentity) => void
}

interface IdentityFile {
  version: number
  identity: TestIdentity
  /** 最近一次手动切换（免费或会员）的时间；没有则为 null（从未切换过）。 */
  switchedAt: number | null
  /** 免费开关生效时间：切换为免费 / 启动时处于免费 的时间。 */
  freeSince: number | null
}

export class IdentityTest {
  private current: TestIdentity
  private switchedAt: number | null = null
  private freeSince: number | null = null

  constructor(private readonly options: IdentityTestOptions) {
    const loaded = this.load()
    this.current = loaded.identity
    this.switchedAt = loaded.switchedAt
    this.freeSince = loaded.freeSince
  }

  get enabled(): boolean {
    return this.options.enabled
  }

  get(): TestIdentity {
    return this.current
  }

  isPro(): boolean {
    return this.enabled && this.current === 'pro'
  }

  /** 是否为「免费」开关。 */
  get forcesFree(): boolean {
    return this.enabled && this.current === 'free'
  }

  /**
   * 开发版「免费」开关是否屏蔽这份授权。
   * 开关优先级最高：切到「免费」之后拿到的授权（包括付费后）一律按免费显示；
   * 切到免费之前就有的授权照常生效。从未手动切过开关时 freeSince 为 null，不屏蔽。
   */
  affectsLicenseAcquiredAt(acquiredAt: number): boolean {
    if (!this.forcesFree || this.freeSince === null) return false
    return acquiredAt > this.freeSince
  }

  /** 打包版 / 未启用：永远不屏蔽。 */
  get active(): boolean {
    return this.enabled
  }

  set(next: TestIdentity): TestIdentity {
    if (!this.options.enabled) return this.current
    if (!TEST_IDENTITIES.includes(next)) return this.current
    if (next === this.current) return this.current
    const now = this.now()
    this.current = next
    this.switchedAt = now
    if (next === 'free') this.freeSince = now
    try {
      writeJsonAtomic(this.options.filePath, this.serialize())
    } catch (error) {
      logDiagnostic('identity-test', `save failed: ${String(error)}`, 'warn')
    }
    logDiagnostic('identity-test', `identity -> ${next}`)
    this.options.onChange?.(next)
    return this.current
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  private serialize(): IdentityFile {
    return {
      version: 2,
      identity: this.current,
      switchedAt: this.switchedAt,
      freeSince: this.freeSince
    }
  }

  private load(): IdentityFile {
    const empty: IdentityFile = {
      version: 2,
      identity: DEFAULT_TEST_IDENTITY,
      switchedAt: null,
      freeSince: null
    }
    if (!this.options.enabled) return empty
    if (this.options.initial) {
      // 环境变量强制身份：等同刚刚手动切换过，屏蔽此前的授权
      const now = this.now()
      return {
        version: 2,
        identity: this.options.initial,
        switchedAt: now,
        freeSince: this.options.initial === 'free' ? now : null
      }
    }
    try {
      if (!existsSync(this.options.filePath)) return empty
      const parsed = JSON.parse(
        readFileSync(this.options.filePath, 'utf8').replace(/^﻿/, '')
      ) as Partial<IdentityFile> | null
      // 旧格式（没有 switchedAt / freeSince）：视为“选过免费”的旧开关，启动即记录生效时间
      const identity = parsed?.identity === 'pro' ? 'pro' : DEFAULT_TEST_IDENTITY
      const switchedAt =
        typeof parsed?.switchedAt === 'number' && Number.isFinite(parsed.switchedAt)
          ? parsed.switchedAt
          : this.now()
      const freeSince =
        typeof parsed?.freeSince === 'number' && Number.isFinite(parsed.freeSince)
          ? parsed.freeSince
          : identity === 'free'
            ? switchedAt
            : null
      const loaded: IdentityFile = { version: 2, identity, switchedAt, freeSince }
      // 首次读到旧格式：落盘成新格式，之后启动不再重置生效时间
      if (parsed?.switchedAt !== switchedAt) {
        try {
          writeJsonAtomic(this.options.filePath, loaded)
        } catch {
          // 写入失败不影响本次启动
        }
      }
      return loaded
    } catch {
      // 文件损坏时回落到免费档，不影响启动
      return empty
    }
  }
}

/** 开发版旧环境变量只影响启动时的初始档位；自动化测试仍可沿用。 */
export function identityFromEnv(env: NodeJS.ProcessEnv): TestIdentity | undefined {
  return env.PIXMINT_DEV_LICENSE?.trim() === 'pro' ? 'pro' : undefined
}
