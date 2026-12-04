import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { IdentityTest, identityFromEnv } from '../src/main/identity-test'

function tmpFilePath(): string {
  return join(mkdtempSync(join(tmpdir(), 'pixmint-identity-')), 'identity-test.json')
}

describe('identityFromEnv', () => {
  it('only upgrades the initial identity to pro', () => {
    expect(identityFromEnv({})).toBeUndefined()
    expect(identityFromEnv({ PIXMINT_DEV_LICENSE: 'pro' })).toBe('pro')
    expect(identityFromEnv({ PIXMINT_DEV_LICENSE: 'free' })).toBeUndefined()
  })
})

describe('IdentityTest', () => {
  it('defaults to free and only pro simulates a license', () => {
    const test = new IdentityTest({ enabled: true, filePath: tmpFilePath() })
    expect(test.get()).toBe('free')
    expect(test.isPro()).toBe(false)
    test.set('pro')
    expect(test.isPro()).toBe(true)
    test.set('free')
    expect(test.isPro()).toBe(false)
  })

  it('persists across instances and notifies on change', () => {
    const filePath = tmpFilePath()
    const onChange = vi.fn()
    const first = new IdentityTest({ enabled: true, filePath, onChange })
    expect(first.set('pro')).toBe('pro')
    expect(onChange).toHaveBeenCalledWith('pro')
    expect(JSON.parse(readFileSync(filePath, 'utf8')).identity).toBe('pro')
    expect(new IdentityTest({ enabled: true, filePath }).get()).toBe('pro')
  })

  it('is locked to free when disabled (packaged build)', () => {
    const test = new IdentityTest({
      enabled: false,
      filePath: tmpFilePath(),
      initial: 'pro',
      onChange: vi.fn()
    })
    expect(test.get()).toBe('free')
    expect(test.isPro()).toBe(false)
    expect(test.set('pro')).toBe('free')
  })

  it('falls back to free for legacy or corrupt saved values', () => {
    const filePath = tmpFilePath()
    writeFileSync(filePath, JSON.stringify({ identity: 'default' }))
    expect(new IdentityTest({ enabled: true, filePath }).get()).toBe('free')
    writeFileSync(filePath, '{not json')
    expect(new IdentityTest({ enabled: true, filePath }).get()).toBe('free')
  })

  it('免费开关只屏蔽开关之后拿到的授权；从未切换过不屏蔽', async () => {
    const file = tmpFilePath()
    const fresh = new IdentityTest({ enabled: true, filePath: file })
    expect(fresh.affectsLicenseAcquiredAt(Date.now())).toBe(false)
    expect(fresh.affectsLicenseAcquiredAt(Date.now() + 1000)).toBe(false)
    let clock = 1_000_000
    const timed = new IdentityTest({ enabled: true, filePath: tmpFilePath(), now: () => clock })
    timed.set('pro')
    clock = 2_000_000
    timed.set('free')
    // 切到免费之前拿到的授权照常生效；之后才拿到（含付费）的按免费显示
    expect(timed.affectsLicenseAcquiredAt(1_500_000)).toBe(false)
    expect(timed.affectsLicenseAcquiredAt(2_500_000)).toBe(true)
    // 切回会员：一律不屏蔽
    fresh.set('pro')
    expect(fresh.affectsLicenseAcquiredAt(Date.now())).toBe(false)
    // 打包版（enabled=false）永不生效
    const packaged = new IdentityTest({ enabled: false, filePath: file, initial: 'free' })
    expect(packaged.affectsLicenseAcquiredAt(0)).toBe(false)
    expect(packaged.isPro()).toBe(false)
  })
})
