import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, JSX } from 'react'
import type { ClipboardEntry, ClipboardItemType, ClipboardSnapshot } from '@shared/clipboard'
import { t, type Language } from '@shared/i18n'
import { applyTheme } from '../theme'
import './clipboard.css'

type FilterType = ClipboardItemType | 'all'

/**
 * 剪贴板历史面板。
 *
 * 背景：交互以键盘为主，鼠标为辅。打开后直接选中第一条，方向键移动、回车粘贴、Del 删除、Esc 关闭，
 *      搜索框始终可输入；鼠标悬停的行右侧出现置顶 / 复制 / 删除三个图标按钮。
 * 设计意图：与 demos/P17-clipboard-history-demo-v2-win11.html 保持一致（Windows 11 实底皮肤）。
 * 关键约束：所有数据以主进程推送的 snapshot 为准，本地只保存筛选和选中状态，避免两边不同步。
 */

const TYPE_ORDER: FilterType[] = ['all', 'text', 'image', 'link', 'file']

function formatTime(timestamp: number, language: Language): string {
  const diff = Date.now() - timestamp
  if (diff < 60_000) return t(language, '刚刚')
  if (diff < 3_600_000) return t(language, '{n} 分钟前', { n: Math.floor(diff / 60_000) })
  if (diff < 86_400_000) return t(language, '{n} 小时前', { n: Math.floor(diff / 3_600_000) })
  return new Date(timestamp).toLocaleDateString(language === 'en-US' ? 'en-US' : 'zh-CN', {
    month: 'numeric',
    day: 'numeric'
  })
}

function formatBytes(bytes: number | undefined): string {
  if (!bytes) return ''
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

function Icon({ name, size = 16 }: { name: IconName; size?: number }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICONS[name]}
    </svg>
  )
}

type IconName = 'pin' | 'copy' | 'trash' | 'search' | 'filter' | 'chevron' | 'close'

const ICONS: Record<IconName, JSX.Element> = {
  pin: (
    <g>
      <path d="M12 17v5" />
      <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
    </g>
  ),
  copy: (
    <g>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </g>
  ),
  trash: (
    <g>
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </g>
  ),
  search: (
    <g>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </g>
  ),
  filter: <path d="M3 5h18l-7 8v6l-4 2v-8z" />,
  chevron: <path d="m6 9 6 6 6-6" />,
  close: <path d="M18 6 6 18M6 6l12 12" />
}

function entryPreview(entry: ClipboardEntry, language: Language): string {
  if (entry.type === 'image') {
    return t(language, '图片 {w} × {h}', { w: entry.imageWidth ?? 0, h: entry.imageHeight ?? 0 })
  }
  if (entry.type === 'file') {
    return (entry.files ?? []).join(t(language, '，'))
  }
  return entry.text ?? ''
}

export function ClipboardApp(): JSX.Element {
  const [snapshot, setSnapshot] = useState<ClipboardSnapshot | null>(null)
  const [language, setLanguage] = useState<Language>('zh-CN')
  const [type, setType] = useState<FilterType>('all')
  const [pinnedOnly, setPinnedOnly] = useState(false)
  const [query, setQuery] = useState('')
  const [filterOpen, setFilterOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const tr = useCallback((zh: string, vars?: Record<string, string | number>) => t(language, zh, vars), [language])

  useEffect(() => {
    let alive = true
    const api = window.snapglass
    api.settings
      .get()
      .then((settings) => {
        if (!alive) return
        applyTheme(settings.theme)
        setLanguage(settings.language)
      })
      .catch(() => applyTheme('system'))
    const off = api.clipboardHistory.onChanged((next) => {
      if (alive) setSnapshot(next)
    })
    // 面板是复用的：每次显示都回到"全部 + 无搜索"，再同步一次最新剪贴板
    const offRefresh = api.clipboardHistory.onRefresh(() => {
      setType('all')
      setPinnedOnly(false)
      setQuery('')
      setFilterOpen(false)
      setSelectedId(null)
      setNotice('')
      searchRef.current?.focus()
      void api.clipboardHistory.start().then((next) => {
        if (alive) setSnapshot(next)
      })
    })
    api.clipboardHistory
      .get()
      .then((initial) => {
        if (!alive) return
        setSnapshot(initial)
        api.app.contentReady()
        searchRef.current?.focus()
        // 首帧出来后再开始监听并立即同步一次，最近复制的内容不会因为轮询没跑而漏掉
        return api.clipboardHistory.start().then((next) => {
          if (alive) setSnapshot(next)
        })
      })
      .catch(() => api.app.contentReady())
    // 支付成功/授权变化后重新取一次：底部的保留期提示当场从“免费 2 天”变成“会员 30 天”
    const offLicense = api.license.onChanged(() => {
      void api.clipboardHistory.get().then((next) => {
        if (alive) setSnapshot(next)
      })
    })
    return () => {
      alive = false
      off()
      offRefresh()
      offLicense()
    }
  }, [])

  const entries = useMemo(() => {
    if (!snapshot) return []
    const q = query.trim().toLowerCase()
    return snapshot.entries.filter((entry) => {
      if (type !== 'all' && entry.type !== type) return false
      if (pinnedOnly && !entry.pinned) return false
      if (!q) return true
      return `${entry.text ?? ''} ${entry.source} ${(entry.files ?? []).join(' ')}`
        .toLowerCase()
        .includes(q)
    })
  }, [snapshot, type, pinnedOnly, query])

  // 选中态跟随列表：默认选第一条，筛选变化后首条仍有效就保留
  useEffect(() => {
    if (entries.length === 0) {
      setSelectedId(null)
      return
    }
    setSelectedId((current) => (current && entries.some((e) => e.id === current) ? current : entries[0].id))
  }, [entries])

  const selectedIndex = entries.findIndex((entry) => entry.id === selectedId)

  const move = useCallback(
    (delta: number) => {
      if (entries.length === 0) return
      const next = Math.min(Math.max(selectedIndex + delta, 0), entries.length - 1)
      setSelectedId(entries[next].id)
      listRef.current?.querySelector<HTMLElement>(`[data-id="${entries[next].id}"]`)?.scrollIntoView({ block: 'nearest' })
    },
    [entries, selectedIndex]
  )

  const paste = useCallback(
    async (id: string) => {
      const result = await window.snapglass.clipboardHistory.paste(id)
      if (result === 'image-unavailable') {
        setNotice(tr('这张图片的本机副本已被清理，请在原位置重新复制'))
        return
      }
      window.snapglass.clipboardHistory.close()
    },
    [tr]
  )

  const remove = useCallback(async (id: string) => {
    const next = await window.snapglass.clipboardHistory.remove(id)
    setSnapshot(next)
  }, [])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 2000)
    return () => clearTimeout(timer)
  }, [notice])

  const close = useCallback(() => {
    window.snapglass.clipboardHistory.close()
  }, [])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      if (filterOpen) setFilterOpen(false)
      else close()
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      move(1)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      move(-1)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      if (selectedId) void paste(selectedId)
      return
    }
    if (event.key === 'Delete' && selectedId) {
      event.preventDefault()
      void remove(selectedId)
    }
  }

  const counts = snapshot?.counts ?? { all: 0, pinned: 0, text: 0, image: 0, link: 0, file: 0 }
  const filterActive = type !== 'all' || pinnedOnly
  const filterLabel = [
    type === 'all' ? '' : tr(TYPE_LABELS[type]),
    pinnedOnly ? tr('置顶') : ''
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="clip-shell" onKeyDown={onKeyDown}>
      <div className="clip-panel" role="dialog" aria-label={tr('剪贴板历史')}>
        <header className="clip-head">
          <div className="clip-title">
            {tr('剪贴板历史')}
            <small>{tr('共 {n} 条', { n: counts.all })}</small>
          </div>
          <button className="clip-close" title={tr('关闭（Esc）')} aria-label={tr('关闭')} onClick={close}>
            <Icon name="close" size={15} />
          </button>
        </header>

        <div className="clip-tools">
          <div className="clip-search">
            <Icon name="search" size={14} />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tr('搜索剪贴板内容')}
              aria-label={tr('搜索剪贴板内容')}
            />
          </div>
          <button
            className={`clip-filter-btn${filterActive ? ' active' : ''}`}
            aria-haspopup="dialog"
            aria-expanded={filterOpen}
            title={tr('筛选')}
            onClick={() => setFilterOpen((open) => !open)}
          >
            <Icon name="filter" size={15} />
            <span>{filterLabel || tr('全部')}</span>
            <span className="clip-chev">
              <Icon name="chevron" size={12} />
            </span>
          </button>
          {filterOpen && (
            <div className="clip-filter-pop" role="dialog" aria-label={tr('筛选')}>
              <div className="clip-fp-title">{tr('类型')}</div>
              <div className="clip-fp-group">
                {TYPE_ORDER.map((item) => (
                  <button
                    key={item}
                    className={type === item ? 'on' : ''}
                    onClick={() => {
                      setType(item)
                      setFilterOpen(false)
                    }}
                  >
                    {tr(TYPE_LABELS[item])}
                    <b>{counts[item]}</b>
                  </button>
                ))}
              </div>
              <label className="clip-fp-check">
                <input
                  type="checkbox"
                  checked={pinnedOnly}
                  onChange={(event) => setPinnedOnly(event.target.checked)}
                />
                {tr('只看置顶')}
                <b>{counts.pinned}</b>
              </label>
            </div>
          )}
        </div>

        <div className="clip-list" ref={listRef} role="listbox" aria-label={tr('剪贴板历史')}>
          {snapshot && entries.length === 0 ? (
            <div className="clip-empty">
              <strong>{tr('没有匹配的内容')}</strong>
              {tr('换个关键词，或把筛选放宽一点')}
            </div>
          ) : (
            entries.map((entry) => (
              <div
                key={entry.id}
                data-id={entry.id}
                role="option"
                aria-selected={entry.id === selectedId}
                className={`clip-item${entry.id === selectedId ? ' active' : ''}${entry.type === 'image' || entry.type === 'file' ? ' has-thumb' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setSelectedId(entry.id)
                  void paste(entry.id)
                }}
              >
                {(entry.type === 'image' || entry.type === 'file') && (
                  <div className="clip-thumb">
                    {entry.thumbnail ? (
                      <img src={entry.thumbnail} alt="" draggable={false} />
                    ) : (
                      <span className="clip-thumb-empty" />
                    )}
                  </div>
                )}
                <div className="clip-meta">
                  <div className={`clip-preview${entry.text && CODE_HINT.test(entry.text) ? ' mono' : ''}`}>
                    {entryPreview(entry, language)}
                  </div>
                  <div className="clip-sub">
                    {entry.pinned && <Icon name="pin" size={10} />}
                    <span>{entry.source || tr('未知来源')}</span>
                    <span>·</span>
                    <span>{formatTime(entry.createdAt, language)}</span>
                    {formatBytes(entry.sizeBytes) && (
                      <>
                        <span>·</span>
                        <span>{formatBytes(entry.sizeBytes)}</span>
                      </>
                    )}
                    <span>·</span>
                    <span>{tr(TYPE_LABELS[entry.type])}</span>
                  </div>
                </div>
                <div className="clip-actions">
                  <button
                    className={entry.pinned ? 'on' : ''}
                    title={entry.pinned ? tr('取消置顶') : tr('置顶')}
                    aria-label={entry.pinned ? tr('取消置顶') : tr('置顶')}
                    onClick={async (event) => {
                      event.stopPropagation()
                      setSnapshot(await window.snapglass.clipboardHistory.pin(entry.id))
                    }}
                  >
                    <Icon name="pin" size={14} />
                  </button>
                  <button
                    title={tr('仅复制')}
                    aria-label={tr('仅复制')}
                    onClick={async (event) => {
                      event.stopPropagation()
                      await window.snapglass.clipboardHistory.copy(entry.id)
                      setNotice(tr('已复制'))
                    }}
                  >
                    <Icon name="copy" size={14} />
                  </button>
                  <button
                    className="danger"
                    title={tr('删除')}
                    aria-label={tr('删除')}
                    onClick={(event) => {
                      event.stopPropagation()
                      void remove(entry.id)
                    }}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        <footer className="clip-foot">
          <div className="clip-retention">
            {snapshot && !snapshot.pro ? (
              <>
                <span>
                  {/* 文案按用户原样：“仅保存近 2 天的记录，升级延长至一个月”。
                      免费 2 天固定写在文案里；“一个月”是产品说法，不展开成 30 天。 */}
                  {tr('仅保存近 {n} 天的记录，', { n: snapshot.freeWindowDays })}
                  {/* 「升级」是可点按钮：打开购买窗（会员页）。文案把“，升级延长至一个月”拆成三段不变 */}
                  <button
                    type="button"
                    className="clip-upgrade"
                    onClick={() => window.snapglass.purchase.open()}
                  >
                    {tr('升级')}
                  </button>
                  {tr('延长至一个月')}
                </span>
              </>
            ) : (
              <span>{tr('会员：保留最近 {n} 天记录', { n: snapshot?.proWindowDays ?? 30 })}</span>
            )}
          </div>
          <button
            className="clip-link-btn"
            onClick={async () => setSnapshot(await window.snapglass.clipboardHistory.clear())}
          >
            {tr('清空记录')}
          </button>
        </footer>
        {notice && <div className="clip-notice">{notice}</div>}
      </div>
    </div>
  )
}

// 含这些词视为代码，用等宽字体显示；只是排版提示，不影响内容
const CODE_HINT = /\b(SELECT|INSERT|UPDATE|DELETE|npm|pnpm|yarn|git|node|curl|docker)\b|=>|\{.*\}|<\/?[a-z]+>/i

const TYPE_LABELS: Record<FilterType, string> = {
  all: '全部',
  text: '文字',
  image: '图片',
  link: '链接',
  file: '文件'
}
