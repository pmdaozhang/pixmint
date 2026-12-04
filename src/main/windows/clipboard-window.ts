import { BrowserWindow, screen } from 'electron'
import { appIcon } from '../app-icon'
import { disableWindowTransitions } from '../native-window'
import { showWhenRendererReady } from './show-when-ready'
import { loadRoute } from './load'
import { logDiagnostic } from '../diagnostics'

/** 面板 420×600 + 四周各 28 的阴影留白，与设置窗、反馈窗同一套外壳 */
const PANEL_WIDTH = 420
const PANEL_HEIGHT = 600
const SHADOW_MARGIN = 28

let clipboardWindow: BrowserWindow | null = null

/**
 * 背景：剪贴板历史从托盘或全局快捷键打开，属于"随手用一下"的轻量窗口。
 * 设计意图：无边框、常驻顶部、失焦自动收起、点关闭只隐藏不销毁（下次打开更快）。
 * 关键约束：同一时间只有一个实例；真正隐藏时才通知调用方停止监听剪贴板，避免窗口关着时也一直轮询。
 */
export function createClipboardWindow(preloadPath: string, onHide?: () => void): BrowserWindow {
  if (clipboardWindow && !clipboardWindow.isDestroyed()) {
    if (onHide) clipboardWindow.removeAllListeners('hide')
    if (onHide) clipboardWindow.on('hide', onHide)
    showPanel(clipboardWindow)
    return clipboardWindow
  }

  const window = new BrowserWindow({
    width: PANEL_WIDTH + SHADOW_MARGIN * 2,
    height: PANEL_HEIGHT + SHADOW_MARGIN * 2,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    thickFrame: false,
    transparent: true,
    backgroundColor: '#00000000',
    roundedCorners: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    title: 'Pixmint 剪贴板历史',
    icon: appIcon(),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  clipboardWindow = window
  disableWindowTransitions(window.getNativeWindowHandle())
  window.setAlwaysOnTop(true, 'pop-up-menu')
  window.setMenuBarVisibility(false)

  // 失焦收起与分享弹框一致：给 250ms 宽限，避免刚弹出焦点还没落地就被判为失焦。
  let shownAt = 0
  window.on('show', () => {
    shownAt = Date.now()
  })
  if (onHide) window.on('hide', onHide)
  window.on('blur', () => {
    if (Date.now() - shownAt < 250) return
    if (!window.isDestroyed() && !window.webContents.isDevToolsOpened()) window.hide()
  })
  window.on('closed', () => {
    clipboardWindow = null
  })

  showWhenRendererReady(window, () => showPanel(window))
  loadRoute(window, 'clipboard')
  return window
}

export function isClipboardWindowVisible(): boolean {
  return Boolean(clipboardWindow && !clipboardWindow.isDestroyed() && clipboardWindow.isVisible())
}

export function hideClipboardWindow(): void {
  if (clipboardWindow && !clipboardWindow.isDestroyed()) clipboardWindow.hide()
}

export function destroyClipboardWindow(): void {
  if (clipboardWindow && !clipboardWindow.isDestroyed()) clipboardWindow.destroy()
  clipboardWindow = null
}

/** 在光标所在屏幕居中：面板比光标略高一点，不贴着屏幕底边 */
function showPanel(window: BrowserWindow): void {
  if (window.isDestroyed()) return
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const { x, y, width, height } = display.workArea
  const left = Math.round(x + (width - (PANEL_WIDTH + SHADOW_MARGIN * 2)) / 2)
  const top = Math.round(y + Math.max(0, (height - (PANEL_HEIGHT + SHADOW_MARGIN * 2)) / 2))
  window.setPosition(left, top)
  window.show()
  window.focus()
  logDiagnostic('clipboard', `window shown at ${left},${top}`)
}
