const { app, BrowserWindow } = require('electron')
const path = require('node:path')

/**
 * 全屏背景窗：只显示本地文档，用于真实截屏时提供干净的桌面内容。
 * 由 capture-features.cjs 以独立 Electron 进程启动。
 */
app.whenReady().then(() => {
  const win = new BrowserWindow({
    fullscreen: true,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: '#eef1f5',
    skipTaskbar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  win.loadFile(path.join(__dirname, 'document.html'))
  win.setAlwaysOnTop(false)
  win.focus()
})

app.on('window-all-closed', () => app.quit())
