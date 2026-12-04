import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  Menu: {
    buildFromTemplate: (template: unknown[]) => ({ items: template })
  },
  nativeImage: {
    createFromDataURL: () => ({
      resize: () => ({ isEmpty: () => false, proIcon: true })
    })
  },
  Tray: class {},
  app: { getVersion: () => '0.0.0' },
  nativeTheme: { shouldUseDarkColors: true, on: () => undefined }
}))

import { buildTrayMenu, setTrayDownloading, type TrayActions } from '../src/main/tray'

interface MenuItemShape {
  label?: string
  sublabel?: string
  type?: string
  icon?: unknown
  click?: () => void
}

function actions(pro: boolean): TrayActions {
  return {
    onCapture: vi.fn(),
    onClipboard: vi.fn(),
    onSettings: vi.fn(),
    onUpgrade: vi.fn(),
    onFeedback: vi.fn(),
    onShare: vi.fn(),
    onQuit: vi.fn(),
    isPro: () => pro
  }
}

function items(menu: ReturnType<typeof buildTrayMenu>): MenuItemShape[] {
  return (menu as unknown as { items: MenuItemShape[] }).items
}

describe('托盘剪贴板入口', () => {
  it('开启时出现在截图与设置之间，点击打开面板', () => {
    const handlers = actions(false)
    const template = items(buildTrayMenu(handlers, 'zh-CN'))
    const item = template.find((entry) => entry.label === '剪贴板历史')
    expect(item).toBeTruthy()
    item?.click?.()
    expect(handlers.onClipboard).toHaveBeenCalledTimes(1)
  })

  it('关闭时不出现', () => {
    const handlers = { ...actions(false), isClipboardEnabled: () => false }
    expect(items(buildTrayMenu(handlers, 'zh-CN')).some((i) => i.label === '剪贴板历史')).toBe(false)
  })
})

describe('托盘会员入口', () => {
  it('未购买时单独成组显示「升级会员」，不带图标', () => {
    const template = items(buildTrayMenu(actions(false), 'zh-CN'))
    expect(template.map((item) => item.label ?? `[${item.type}]`)).toEqual([
      '截图  F1',
      '剪贴板历史',
      '设置',
      '[separator]',
      '升级会员',
      '[separator]',
      '意见反馈…',
      '[separator]',
      '退出'
    ])
    expect(template[4].icon).toBeUndefined()
  })

  it('已购买时显示「终身会员」并带金色皇冠图标', () => {
    const template = items(buildTrayMenu(actions(true), 'zh-CN'))
    expect(template[4].label).toBe('终身会员')
    expect(template[4].icon).toBeDefined()
  })

  it('点击会员入口打开购买窗', () => {
    const handlers = actions(false)
    items(buildTrayMenu(handlers, 'zh-CN'))[4].click?.()
    expect(handlers.onUpgrade).toHaveBeenCalledTimes(1)
  })

  it('英文语言下文案正确', () => {
    const template = items(buildTrayMenu(actions(true), 'en-US'))
    expect(template[4].label).toBe('Lifetime member')
    expect(template[8].label).toBe('Quit')
  })
})

describe('托盘分享入口', () => {
  function withShare(count: number): TrayActions {
    return { ...actions(false), getShare: () => ({ count }) }
  }

  it('免费用户看到分享项，菜单只有一行，点开分享弹框', () => {
    const handlers = withShare(7)
    const template = items(buildTrayMenu(handlers, 'zh-CN'))
    const share = template.find((item) => item.label === '分享得会员')
    expect(share).toBeTruthy()
    expect(share?.sublabel).toBeUndefined()
    share?.click?.()
    expect(handlers.onShare).toHaveBeenCalledTimes(1)
  })

  it('分享次数不影响菜单文案', () => {
    const share = items(buildTrayMenu(withShare(12), 'zh-CN')).find(
      (item) => item.label === '分享得会员'
    )
    expect(share?.label).toBe('分享得会员')
    expect(share?.sublabel).toBeUndefined()
  })

  it('已购用户或活动结束时菜单里不出现分享', () => {
    expect(items(buildTrayMenu(actions(true), 'zh-CN')).some((i) => i.label === '分享得会员')).toBe(false)
    const ended: TrayActions = { ...actions(false), getShare: () => null }
    expect(items(buildTrayMenu(ended, 'zh-CN')).some((i) => i.label === '分享得会员')).toBe(false)
  })
})

describe('托盘下载动画', () => {
  it('状态切换时启动换帧，重复状态不重置，结束后停止', () => {
    vi.useFakeTimers()
    const setImage = vi.fn()
    const tray = { setImage } as unknown as Parameters<typeof setTrayDownloading>[0]

    setTrayDownloading(tray, true)
    const started = setImage.mock.calls.length
    expect(started).toBeGreaterThan(0)

    vi.advanceTimersByTime(600)
    expect(setImage.mock.calls.length).toBe(started + 1)

    // 进度更新会反复调用；相同状态不能把定时器重置回第一帧
    setTrayDownloading(tray, true)
    vi.advanceTimersByTime(600)
    expect(setImage.mock.calls.length).toBe(started + 2)

    setTrayDownloading(tray, false)
    const stopped = setImage.mock.calls.length
    vi.advanceTimersByTime(1800)
    expect(setImage.mock.calls.length).toBe(stopped)
    vi.useRealTimers()
  })
})
