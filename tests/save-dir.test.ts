import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

const { showSaveDialog } = vi.hoisted(() => ({ showSaveDialog: vi.fn() }))

vi.mock('electron', () => ({ dialog: { showSaveDialog } }))

import { rememberSaveDir, resolveSaveDir, showSaveDialogRemembering } from '../src/main/save-dir'
import type { SettingsStore } from '../src/main/settings-store'

function makeStore(initial: string) {
  let data = { lastSaveDir: initial }
  const store = {
    get: () => ({ ...data }),
    update: vi.fn((patch: { lastSaveDir?: string }) => {
      data = { ...data, ...patch }
      return { ...data }
    })
  }
  return { store: store as unknown as SettingsStore, update: store.update, get: () => data }
}

describe('save-dir', () => {
  const existing = mkdtempSync(join(tmpdir(), 'pixmint-save-dir-'))

  it('有可用的上次文件夹时优先使用', () => {
    const { store } = makeStore(existing)
    expect(resolveSaveDir(store, 'D:/fallback')).toBe(existing)
  })

  it('没有记录或文件夹已不存在时回退默认目录', () => {
    expect(resolveSaveDir(makeStore('').store, 'D:/fallback')).toBe('D:/fallback')
    expect(resolveSaveDir(makeStore(join(existing, 'gone')).store, 'D:/fallback')).toBe(
      'D:/fallback'
    )
  })

  it('保存对话框落在上次文件夹，并保留文件名与过滤器', async () => {
    showSaveDialog.mockReset()
    showSaveDialog.mockResolvedValue({ canceled: true })
    const { store } = makeStore(existing)

    await showSaveDialogRemembering(
      store,
      null,
      { defaultPath: 'C:/Users/test/Pictures/Pixmint-x.png', filters: [] },
      'D:/fallback'
    )

    expect(showSaveDialog.mock.calls[0]).toHaveLength(1)
    expect(showSaveDialog.mock.calls[0][0]).toMatchObject({
      defaultPath: join(existing, 'Pixmint-x.png')
    })
  })

  it('保存成功后记录所在文件夹，同一文件夹不重复写设置', () => {
    const { store, update } = makeStore('')
    rememberSaveDir(store, join(existing, 'a.png'))
    expect(update).toHaveBeenCalledWith({ lastSaveDir: existing })
    rememberSaveDir(store, join(existing, 'b.png'))
    expect(update).toHaveBeenCalledTimes(1)
  })
})
