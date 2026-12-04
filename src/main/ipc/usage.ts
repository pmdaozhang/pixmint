import { app } from 'electron'
import { z } from 'zod'
import type { IpcContext } from './types'
import { handle } from './validate'

/** 免费额度查询，供购买窗和设置页展示。 */
export function registerUsageIpc(ctx: IpcContext): void {
  handle('usage:get', z.tuple([]), () => ctx.usageService.view())
  // 仅开发版发版前回归：真实走一次额度门禁（免费会扣次数、超限弹购买窗），打包版不可用
  handle(
    'usage:test-consume',
    z.tuple([z.enum(['ocr', 'translate', 'gif', 'video', 'spotlight']), z.boolean().optional()]),
    (_event, [feature, onExceeded]) => {
      if (app.isPackaged) return null
      return ctx.usageService.consume(feature, onExceeded !== false)
    }
  )
}
