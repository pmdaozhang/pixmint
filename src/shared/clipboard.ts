/** 剪贴板历史：主进程与渲染层共用的类型。 */

export type ClipboardItemType = 'text' | 'image' | 'link' | 'file'

export interface ClipboardEntry {
  id: string
  type: ClipboardItemType
  /** 文字 / 链接的原文，文件条目的路径列表（换行分隔），图片条目固定为「图片」 */
  text?: string
  files?: string[]
  source: string
  createdAt: number
  pinned: boolean
  imageWidth?: number
  imageHeight?: number
  sizeBytes?: number
  /** 缩略图：snapglass-media:origin/thumb/<id>.png，由主进程写到磁盘后提供 */
  thumbnail?: string
}

export interface ClipboardFilter {
  type: ClipboardItemType | 'all'
  pinnedOnly: boolean
  query: string
}

export interface ClipboardCounts {
  all: number
  pinned: number
  text: number
  image: number
  link: number
  file: number
}

export interface ClipboardSnapshot {
  entries: ClipboardEntry[]
  counts: ClipboardCounts
  /** 免费用户只能看最近这么多天的记录；会员不受限 */
  freeWindowDays: number
  /** 会员保留上限（天），用于提示文案 */
  proWindowDays: number
  /** 是否会员 */
  pro: boolean
}

export type ClipboardPasteResult = 'pasted' | 'image-unavailable' | 'empty'

/** 设置里与剪贴板相关的项在 Settings 上追加的字段 */
export interface ClipboardSettingsFields {
  clipboardHistoryEnabled: boolean
  clipboardShortcut: string
  clipboardLimit: number
  /** 免费用户能保留的天数（默认 2）；会员保留天数（默认 30）。会员时不受限，实际以条数上限为准 */
  clipboardFreeDays: number
  clipboardProDays: number
}
