import { describe, expect, it } from 'vitest'
import {
  clearEntries,
  createEntry,
  detectTextKind,
  entryKey,
  filterEntries,
  insertEntry,
  normalizeSourceName,
  removeEntry,
  snapshot,
  touchEntry,
  togglePin
} from '../src/main/clipboard/history'
import type { ClipboardEntry } from '../src/shared/clipboard'

let seq = 0
function textEntry(text: string, now = Date.now()): ClipboardEntry {
  seq += 1
  return createEntry(
    { kind: 'text', text },
    { id: `e${seq}`, now, source: 'Chrome' }
  ) as ClipboardEntry
}

describe('剪贴板条目生成', () => {
  it('识别链接与普通文字', () => {
    expect(detectTextKind('https://example.com/a')).toBe('link')
    expect(detectTextKind('www.example.com')).toBe('link')
    expect(detectTextKind('请查收 https://example.com')).toBe('text')
  })

  it('空文本和空文件不记录', () => {
    expect(createEntry({ kind: 'text', text: '   ' }, { id: 'a', now: 1, source: '' })).toBeNull()
    expect(createEntry({ kind: 'files', files: [] }, { id: 'a', now: 1, source: '' })).toBeNull()
  })

  it('图片缺尺寸时拒绝记录，避免生成坏缩略图', () => {
    expect(
      createEntry({ kind: 'image', imageBytes: Buffer.from([1]) }, { id: 'a', now: 1, source: '' })
    ).toBeNull()
    const entry = createEntry(
      { kind: 'image', imageBytes: Buffer.alloc(10), imageWidth: 8, imageHeight: 6 },
      { id: 'a', now: 1, source: 'Pixmint' }
    )
    expect(entry).toMatchObject({ type: 'image', imageWidth: 8, imageHeight: 6, sizeBytes: 10 })
  })

  it('文件条目保存路径列表', () => {
    const entry = createEntry(
      { kind: 'files', files: ['C:/a.xlsx', 'C:/b.pdf'] },
      { id: 'a', now: 1, source: 'explorer' }
    )
    expect(entry).toMatchObject({ type: 'file', files: ['C:/a.xlsx', 'C:/b.pdf'] })
  })

  it('来源名去掉 .exe', () => {
    expect(normalizeSourceName('C:\\Program Files\\Google\\Chrome\\chrome.exe')).toBe('chrome')
    expect(normalizeSourceName(undefined)).toBe('')
  })
})

describe('插入、去重与上限', () => {
  it('同一内容再次复制时移到最前，不新增', () => {
    const a = textEntry('A', 1)
    const b = textEntry('B', 2)
    let entries = [b, a]
    const keys = new Map([
      [entryKey(b), b.id],
      [entryKey(a), a.id]
    ])
    const again = { ...a, id: 'new-a', createdAt: 3 }
    const result = insertEntry(entries, again, entryKey(again), keys)
    entries = result.entries
    expect(entries.map((e) => e.id)).toEqual(['new-a', b.id])
  })

  it('超限时淘汰最旧的未置顶条目，置顶保留', () => {
    const old = { ...textEntry('old', 1), pinned: true }
    const mid = textEntry('mid', 2)
    const fresh = textEntry('fresh', 3)
    const result = insertEntry([fresh, mid, old], textEntry('new', 4), 'text:new', new Map(), 3)
    expect(result.entries.map((e) => e.text)).toEqual(['new', 'fresh', 'old'])
  })
})

describe('置顶、删除、清空', () => {
  it('切换置顶与删除', () => {
    const a = textEntry('a')
    const b = textEntry('b')
    const pinned = togglePin([a, b], a.id)
    expect(pinned[0].pinned).toBe(true)
    expect(removeEntry(pinned, b.id)).toHaveLength(1)
  })

  it('清空只保留置顶并返回被删项', () => {
    const a = { ...textEntry('a'), pinned: true }
    const b = textEntry('b')
    const result = clearEntries([a, b])
    expect(result.kept).toEqual([a])
    expect(result.removed).toEqual([b])
  })

  it('再次使用条目时刷新时间并置顶', () => {
    const a = textEntry('a', 1)
    const b = textEntry('b', 2)
    expect(touchEntry([b, a], a.id, 9).map((e) => [e.id, e.createdAt])).toEqual([
      [a.id, 9],
      [b.id, 2]
    ])
  })
})

describe('筛选与计数', () => {
  const items = [
    textEntry('hello world'),
    createEntry({ kind: 'text', text: 'https://x.com' }, { id: 'l', now: 1, source: 'browser' }) as ClipboardEntry,
    { ...textEntry('pinned note'), pinned: true }
  ]

  it('按类型、置顶、关键词筛选', () => {
    expect(filterEntries(items, { type: 'link', pinnedOnly: false, query: '' })).toHaveLength(1)
    expect(filterEntries(items, { type: 'all', pinnedOnly: true, query: '' })).toHaveLength(1)
    expect(filterEntries(items, { type: 'all', pinnedOnly: false, query: 'HELLO' })).toHaveLength(1)
  })

  it('计数与列表长度一致', () => {
    const snap = snapshot(items)
    expect(snap.counts.all).toBe(3)
    expect(snap.counts.pinned).toBe(1)
    expect(snap.counts.link).toBe(1)
  })
})

describe('保留期（免费 / 会员）', () => {
  it('快照只带函数产出的计数，保留天数由服务层附加', () => {
    const snap = snapshot([textEntry('a')])
    expect(snap).not.toHaveProperty('pro')
    expect(Object.keys(snap)).toEqual(['entries', 'counts'])
  })
})
