#!/usr/bin/env node
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

function argValue(name, fallback) {
  const index = process.argv.indexOf(name)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}

const project = path.resolve(argValue('--project', '.'))
const reviewsDir = path.resolve(project, argValue('--reviews', 'docs/reviews'))
const allowException = process.argv.includes('--allow-exception')
const maxYellow = Number(argValue('--max-yellow', '6')) || 6
const problems = []
const warnings = []

function fail(message) {
  problems.push(message)
}

function warn(message) {
  warnings.push(message)
}

function normalizeVersion(value) {
  return String(value ?? '').trim().replace(/^v/i, '')
}

async function readVersion() {
  try {
    const packageJson = JSON.parse(await fs.readFile(path.join(project, 'package.json'), 'utf8'))
    if (packageJson.version) return packageJson.version
  } catch {
    // ignore
  }

  try {
    const pyproject = await fs.readFile(path.join(project, 'pyproject.toml'), 'utf8')
    const match = pyproject.match(/^\s*version\s*=\s*["']([^"']+)["']/m)
    if (match) return match[1]
  } catch {
    // ignore
  }

  try {
    const version = (await fs.readFile(path.join(project, 'version.txt'), 'utf8')).trim()
    if (version) return version
  } catch {
    // ignore
  }

  return null
}

function compareVersion(a, b) {
  const pa = normalizeVersion(a)
    .split(/[.-]/)
    .map((part) => Number(part) || 0)
  const pb = normalizeVersion(b)
    .split(/[.-]/)
    .map((part) => Number(part) || 0)
  const length = Math.max(pa.length, pb.length)
  for (let index = 0; index < length; index += 1) {
    const diff = (pa[index] || 0) - (pb[index] || 0)
    if (diff !== 0) return diff
  }
  return 0
}

async function listReports() {
  let entries
  try {
    entries = await fs.readdir(reviewsDir)
  } catch {
    return []
  }

  const candidates = []
  for (const name of entries) {
    if (!/^iteration-.*\.json$/i.test(name)) continue
    const full = path.join(reviewsDir, name)
    let date = 0
    let version = ''
    try {
      const data = JSON.parse(await fs.readFile(full, 'utf8'))
      const parsed = parseReportDate(data.date)
      if (parsed) date = parsed.getTime()
      version = data.version || ''
    } catch {
      // 保留默认值，让后续解析阶段给出明确失败原因
    }
    candidates.push({ full, name, date, version })
  }

  candidates.sort(
    (a, b) =>
      a.date - b.date ||
      compareVersion(a.version, b.version) ||
      a.name.localeCompare(b.name, 'en')
  )
  return candidates
}

function parseReportDate(value) {
  if (!value) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const endOfDay = new Date(`${value}T23:59:59.999`)
    return Number.isNaN(endOfDay.getTime()) ? null : endOfDay
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

async function resolveGitDir() {
  const dotGit = path.join(project, '.git')
  let stat
  try {
    stat = await fs.stat(dotGit)
  } catch {
    return null
  }
  if (stat.isDirectory()) return dotGit
  if (stat.isFile()) {
    try {
      const content = (await fs.readFile(dotGit, 'utf8')).trim()
      const match = content.match(/^gitdir:\s*(.+)$/i)
      if (match) return path.resolve(project, match[1].trim())
    } catch {
      return null
    }
  }
  return null
}

async function readCommitDateFromFiles() {
  const gitDir = await resolveGitDir()
  if (!gitDir) return null
  try {
    const lines = (await fs.readFile(path.join(gitDir, 'logs', 'HEAD'), 'utf8'))
      .trim()
      .split(/\r?\n/)
    const last = lines[lines.length - 1]
    const match = last.match(/>\s+(\d+)\s+([+-]\d{4})\s/)
    if (!match) return null
    return new Date(Number(match[1]) * 1000)
  } catch {
    return null
  }
}

async function gitCommitDate() {
  try {
    const raw = execFileSync('git', ['-C', project, 'log', '-1', '--format=%cI'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
    const date = new Date(raw)
    return Number.isNaN(date.getTime()) ? null : date
  } catch {
    return readCommitDateFromFiles()
  }
}

function endOfDeadline(value) {
  if (!value) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T23:59:59.999`)
    return Number.isNaN(date.getTime()) ? null : date
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

async function checkMetricsEvidence(report) {
  const metricsRef =
    typeof report.evidence?.metrics === 'string' && report.evidence.metrics.trim()
      ? report.evidence.metrics.trim()
      : 'docs/reviews/metrics.json'
  const metricsPath = path.resolve(project, metricsRef)

  let metrics
  try {
    metrics = JSON.parse(await fs.readFile(metricsPath, 'utf8'))
  } catch {
    fail(`无法读取指标文件 ${metricsRef}`)
    return
  }

  const expected = {
    installerBytes: metrics.artifacts?.largest?.bytes ?? null,
    sourceFiles: metrics.source?.files ?? null,
    sourceLines: metrics.source?.lines ?? null,
    testFiles: metrics.source?.testFiles ?? null,
    runtimeDependencies: metrics.dependencies?.runtime ?? null,
    devDependencies: metrics.dependencies?.dev ?? null
  }
  const actual = report.metrics && typeof report.metrics === 'object' ? report.metrics : {}

  for (const [key, value] of Object.entries(expected)) {
    if (actual[key] === undefined) {
      fail(`报告 metrics 缺少 ${key}`)
    } else if (actual[key] !== value) {
      fail(`报告 metrics.${key}=${actual[key]} 与 metrics.json 的 ${value} 不一致`)
    }
  }

  console.log(`[release-gate] metrics: ${metricsRef}`)
}

function checkEvidenceChecks(report, conclusion) {
  const checks = report.evidence?.checks
  if (!Array.isArray(checks) || checks.length === 0) {
    fail('报告 evidence.checks 不能为空')
    return
  }

  for (const check of checks) {
    const name = check?.name || '(未命名)'
    const status = String(check?.status || '')
    const reason = String(check?.reason || '').trim()

    if (!['pass', 'fail', 'not_run', 'skip'].includes(status)) {
      fail(`检查 ${name} 的状态 ${status || '(empty)'} 无效`)
      continue
    }
    if (status === 'fail') {
      fail(`检查 ${name} 失败，禁止发布`)
      continue
    }
    if (conclusion === 'pass' && (status === 'not_run' || (status === 'skip' && !reason))) {
      fail(`pass 报告的检查 ${name} 状态为 ${status}${reason ? '' : ' 且缺少原因'}`)
    }
    if (conclusion === 'conditional' && status === 'not_run' && !reason) {
      fail(`conditional 报告的检查 ${name} 未运行，但缺少原因`)
    }
  }

  // 必检项：默认 typecheck / unit / e2e；项目可通过 required_checks 覆盖。
  // 背景：原实现只要求 checks 非空，一份只有“看起来没问题”的报告也能过；
  // 设计意图：把 AGENTS.md 里“pass 必须有 typecheck/unit/e2e 实际结果”变成脚本可校验的硬门禁。
  const required = Array.isArray(report.required_checks) && report.required_checks.length
    ? report.required_checks.map((name) => String(name))
    : ['typecheck', 'unit', 'e2e']
  const byName = new Map(checks.map((check) => [String(check?.name || ''), check]))
  for (const name of required) {
    const check = byName.get(name)
    if (!check) {
      fail(`evidence.checks 缺少必检项 ${name}`)
      continue
    }
    const status = String(check?.status || '')
    if (conclusion === 'pass' && status !== 'pass') {
      fail(`pass 报告的必检项 ${name} 状态为 ${status || '(empty)'}，必须为 pass`)
    }
    if (conclusion === 'conditional' && status === 'not_run' && !String(check?.reason || '').trim()) {
      fail(`conditional 报告的必检项 ${name} 未运行，但缺少原因`)
    }
  }
}

function checkYellow(report, previousReport) {
  if (!Array.isArray(report.yellow)) {
    fail('yellow 字段必须是数组')
    return
  }

  if (report.yellow.length > maxYellow) {
    fail(`黄色项 ${report.yellow.length} 个，超过上限 ${maxYellow}`)
  }

  const previousDimensions = new Set()
  if (previousReport && Array.isArray(previousReport.yellow)) {
    for (const item of previousReport.yellow) {
      if (item?.dimension) previousDimensions.add(String(item.dimension))
    }
    if (previousReport.yellow.length > 0 && previousDimensions.size === 0) {
      warn('上一份报告的黄色项缺少 dimension，跳过连续两轮校验')
    }
  }

  for (const item of report.yellow) {
    const label = item?.id || item?.item || '(未命名)'
    const dimension = item?.dimension ? String(item.dimension) : ''
    if (!dimension) {
      fail(`黄色项 ${label} 缺少 dimension`)
    } else if (previousDimensions.has(dimension)) {
      fail(`黄色项 ${label} 的维度 ${dimension} 连续两轮为黄色，必须升为红色或修复`)
    }

    const deadline = endOfDeadline(item?.deadline)
    if (!deadline) {
      fail(`黄色项 ${label} 缺少有效期限`)
    } else if (deadline.getTime() < Date.now()) {
      fail(`黄色项 ${label} 已过期，应先处理或升级为红色`)
    }
  }

  console.log(`[release-gate] yellow: ${report.yellow.length}/${maxYellow}`)
}

async function main() {
  console.log(`[release-gate] project: ${project}`)
  console.log(`[release-gate] reviews: ${reviewsDir}`)

  const version = await readVersion()
  if (!version) {
    fail('无法读取项目版本号（package.json / pyproject.toml / version.txt）')
  } else {
    console.log(`[release-gate] project version: ${version}`)
  }

  const reports = await listReports()
  const reportPath = reports.length ? reports[reports.length - 1].full : null
  const previousPath = reports.length > 1 ? reports[reports.length - 2].full : null
  if (!reportPath) {
    fail('未找到迭代回顾报告，禁止发布')
  } else {
    console.log(`[release-gate] report: ${reportPath}`)
  }

  let report = null
  if (reportPath) {
    try {
      report = JSON.parse(await fs.readFile(reportPath, 'utf8'))
    } catch (error) {
      fail(`报告无法解析：${error.message}`)
    }
  }

  let previousReport = null
  if (previousPath) {
    try {
      previousReport = JSON.parse(await fs.readFile(previousPath, 'utf8'))
    } catch {
      warn('上一份报告无法解析，跳过连续两轮校验')
    }
  }

  if (report) {
    if (version && normalizeVersion(report.version) !== normalizeVersion(version)) {
      fail(`报告版本 ${report.version} 与项目版本 ${version} 不一致`)
    }

    const conclusion = String(report.conclusion || '')
    console.log(`[release-gate] conclusion: ${conclusion || '(empty)'}`)

    if (conclusion !== 'pass' && conclusion !== 'conditional' && conclusion !== 'blocked') {
      fail(`报告结论必须是 pass、conditional 或 blocked，当前为 ${conclusion || '(empty)'}`)
    }

    const redCount = Array.isArray(report.red) ? report.red.length : 0
    if (!Array.isArray(report.red)) {
      fail('red 字段必须是数组')
    }

    const needsException = conclusion === 'blocked' || redCount > 0
    if (needsException) {
      if (!allowException) {
        fail(
          conclusion === 'blocked'
            ? '报告结论为 blocked，禁止发布'
            : `存在 ${redCount} 个未修复红色项，禁止发布`
        )
      } else {
        const exception = report.exception
        let exceptionOk = true
        if (!exception || typeof exception !== 'object') {
          fail('启用了紧急例外，但报告缺少 exception 字段')
          exceptionOk = false
        } else {
          for (const key of ['type', 'reason', 'approved_by', 'expires', 'follow_up']) {
            if (!exception[key] || String(exception[key]).trim() === '') {
              fail(`紧急例外缺少 ${key}`)
              exceptionOk = false
            }
          }
          const expires = endOfDeadline(exception.expires)
          if (!expires) {
            fail('紧急例外 expires 无效')
            exceptionOk = false
          } else if (expires.getTime() < Date.now()) {
            fail('紧急例外已过期')
            exceptionOk = false
          }
        }
        if (exceptionOk) {
          warn('紧急例外已启用：红色项未清零，发布后 48 小时内必须补完整回顾')
        }
      }
    } else {
      console.log('[release-gate] red: 0')
    }

    if (conclusion === 'pass' && Array.isArray(report.yellow) && report.yellow.length > 0) {
      fail('pass 报告不应包含黄色项，请改为 conditional 或先处理')
    }
    if (
      conclusion === 'conditional' &&
      (!Array.isArray(report.yellow) || report.yellow.length === 0)
    ) {
      fail('conditional 必须列出黄色项')
    }
    checkYellow(report, previousReport)

    if (!report.evidence || typeof report.evidence !== 'object') {
      fail('报告缺少 evidence，无法核对指标和测试结果')
    } else {
      await checkMetricsEvidence(report)
      checkEvidenceChecks(report, conclusion)
    }

    const reportDate = parseReportDate(report.date)
    const commitDate = await gitCommitDate()
    if (!reportDate) {
      fail('报告 date 缺失或无法解析')
    } else if (!commitDate) {
      warn('无法读取最后一次提交时间，跳过报告时效校验')
    } else if (reportDate.getTime() < commitDate.getTime()) {
      fail(
        `报告时间 ${reportDate.toISOString()} 早于最后一次提交 ${commitDate.toISOString()}`
      )
    }

    if (report.baseline_created !== true) {
      const baselinePath = path.join(reviewsDir, 'baseline.json')
      try {
        const baseline = JSON.parse(await fs.readFile(baselinePath, 'utf8'))
        if (!baseline.version || normalizeVersion(baseline.version) === '0.0.0') {
          fail('baseline.json 未填写有效版本号')
        } else if (
          version &&
          normalizeVersion(baseline.version) !== normalizeVersion(version)
        ) {
          warn(
            `baseline.json 版本 ${baseline.version} 与项目版本 ${version} 不一致，建议更新基线`
          )
        }
      } catch {
        fail('缺少 baseline.json，且报告未标记 baseline_created')
      }
    } else {
      console.log('[release-gate] baseline_created: true（首轮基线，跳过基线对比）')
    }
  }

  for (const message of warnings) {
    console.warn(`[release-gate] WARN  ${message}`)
  }

  if (problems.length > 0) {
    console.error('[release-gate] result: FAIL')
    for (const message of problems) {
      console.error(`  - ${message}`)
    }
    process.exit(1)
  }

  console.log('[release-gate] result: PASS')
}

main().catch((error) => {
  console.error(`[release-gate] result: FAIL ${error.message}`)
  process.exit(1)
})
