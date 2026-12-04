import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { dialog, type BrowserWindow, type SaveDialogOptions, type SaveDialogReturnValue } from 'electron'
import type { SettingsStore } from './settings-store'

/**
 * 背景：截图、贴图、录制的保存对话框每次都回到系统默认目录，用户反复切换文件夹。
 * 设计意图：记住最近一次成功保存的文件夹，下次打开保存对话框直接落到这里。
 * 关键约束：文件夹可能已被删除或移动，不可用时静默回退到调用方给的默认目录。
 */
export function resolveSaveDir(settingsStore: SettingsStore, fallbackDir: string): string {
  const last = settingsStore.get().lastSaveDir
  if (!last) return fallbackDir
  try {
    if (existsSync(last)) return last
  } catch {
    // 检查失败按不可用处理
  }
  return fallbackDir
}

/** 保存成功后记录所在文件夹；写设置失败不影响文件已经保存成功的事实。 */
export function rememberSaveDir(settingsStore: SettingsStore, filePath: string): void {
  try {
    const dir = dirname(filePath)
    if (settingsStore.get().lastSaveDir !== dir) {
      settingsStore.update({ lastSaveDir: dir })
    }
  } catch (error) {
    console.warn('SAVE_DIR_REMEMBER_FAILED', error)
  }
}

/** 弹保存对话框：目录换成上次保存的文件夹，文件名与过滤器沿用调用方的设置。 */
export function showSaveDialogRemembering(
  settingsStore: SettingsStore,
  parent: BrowserWindow | null,
  options: SaveDialogOptions,
  fallbackDir: string
): Promise<SaveDialogReturnValue> {
  const withDir: SaveDialogOptions = {
    ...options,
    defaultPath: join(
      resolveSaveDir(settingsStore, fallbackDir),
      basename(options.defaultPath ?? 'untitled')
    )
  }
  return parent ? dialog.showSaveDialog(parent, withDir) : dialog.showSaveDialog(withDir)
}
