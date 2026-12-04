import { BrowserWindow } from 'electron'
import { z } from 'zod'
import type { ClipboardSnapshot } from '../../shared/clipboard'
import { logDiagnostic } from '../diagnostics'
import type { IpcContext } from './types'
import { handle, on } from './validate'

const idSchema = z.string().min(1).max(64)

/**
 * 剪贴板历史：读取列表、粘贴、置顶、删除、清空。
 * 所有操作只认 id，不信任渲染层传来的内容，避免渲染层篡改历史。
 */
export function registerClipboardIpc(ctx: IpcContext): void {
  const service = () => ctx.clipboardService

  // 面板拿到初始数据并完成首帧后调用：此时真正开始监听剪贴板并返回最新快照，
  // 避免"打开面板那一刻"最后复制的内容轮询还没跑，列表看起来是空的。
  handle('clipboard-history:get', z.tuple([]), () => {
    const snap = service().snapshot()
    // 诊断：会员状态和保留窗口同时打一行，便于排查"为什么显示成会员文案"
    logDiagnostic('clipboard', `snapshot pro=${snap.pro} free=${snap.freeWindowDays} proDays=${snap.proWindowDays} entries=${snap.entries.length}`)
    return snap
  })

  handle('clipboard-history:start', z.tuple([]), async () => {
    service().watch()
    await service().syncNow()
    return service().snapshot()
  })

  // 窗口关闭时停止轮询，托盘常驻场景下空闲不读剪贴板
  on('clipboard-history:close', z.tuple([]), (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window && !window.isDestroyed()) window.hide()
    service().unwatch()
  })

  handle('clipboard-history:paste', z.tuple([idSchema]), (_event, [id]) =>
    service().paste(id)
  )

  handle('clipboard-history:pin', z.tuple([idSchema]), (_event, [id]) => {
    service().togglePin(id)
    return service().snapshot()
  })

  handle('clipboard-history:remove', z.tuple([idSchema]), (_event, [id]) => {
    service().remove(id)
    return service().snapshot()
  })

  handle('clipboard-history:clear', z.tuple([]), () => {
    service().clear()
    return service().snapshot()
  })

  // 从截图工具条等入口打开：主进程统一创建/显示面板，并开始监听
  on('clipboard-history:open', z.tuple([]), () => {
    ctx.openClipboardWindow()
  })

  handle('clipboard-history:copy', z.tuple([idSchema]), (_event, [id]) => {
    service().copyOnly(id)
  })
}

/** 历史变化后推给剪贴板窗口；窗口不存在时静默丢弃。 */
export function sendClipboardChanged(window: BrowserWindow | null, snapshot: ClipboardSnapshot): void {
  if (!window || window.isDestroyed()) return
  window.webContents.send('clipboard-history:changed', snapshot)
}
