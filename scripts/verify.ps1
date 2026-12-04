<#
verify.ps1 - delivery gate for the vibe coding workflow.

Usage:
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify.ps1 [-Path <project>] [-SkipTests]

Checks:
  1. git working tree state (info only)
  2. Python pytest (only when pytest is configured) or Node typecheck/test/build via the project's package manager
  3. docs/CHANGELOG.md updated (working tree or last commit; warn only)
  4. prints an acceptance matrix template

Exit code: 0 = no FAIL, 1 = at least one FAIL.
#>
param(
    [string]$Path = ".",
    [switch]$SkipTests
)

$ErrorActionPreference = "Continue"

# Node fallback: try common install locations when node is not on PATH.
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    $nodeDirs = @("$env:USERPROFILE\Tools\node", "$env:LOCALAPPDATA\Programs\node", "C:\Program Files\nodejs")
    foreach ($dir in $nodeDirs) {
        if (Test-Path -LiteralPath "$dir\node.exe") {
            $env:PATH = "$dir;$env:PATH"
            Write-Output "INFO node not in PATH; using $dir"
            break
        }
    }
}

$results = New-Object System.Collections.ArrayList

function Add-Result($name, $status, $detail) {
    [void]$results.Add([pscustomobject]@{ Name = $name; Status = $status; Detail = $detail })
}

if (-not (Test-Path -LiteralPath $Path)) {
    Write-Output "FAIL  project path not found: $Path"
    exit 1
}

Push-Location -LiteralPath $Path

# ---------- 1. git ----------
if (Test-Path -LiteralPath ".git") {
    $dirty = @(git status --porcelain 2>$null)
    if ($dirty.Count -gt 0) {
        Add-Result "git" "INFO" ("uncommitted changes: " + $dirty.Count + " file(s)")
        foreach ($line in $dirty) { Write-Output ("      " + $line) }
    }
    else {
        Add-Result "git" "PASS" "working tree clean"
    }
}
else {
    Add-Result "git" "WARN" "not a git repository"
}

# ---------- 2. tests / typecheck / build ----------
if (-not $SkipTests) {
    $ran = $false

    # Python：只在明确是 pytest 项目时才跑；仅存在 tests/ 不再视为 Python 项目，
    # 避免 Node 项目的 tests/ 被误跑 pytest。
    $looksPython = (Test-Path -LiteralPath "pytest.ini") -or (Test-Path -LiteralPath "tox.ini") -or (Test-Path -LiteralPath "conftest.py") -or (Test-Path -LiteralPath "pyproject.toml")
    if ($looksPython) {
        $py = ".venv\Scripts\python.exe"
        if (-not (Test-Path -LiteralPath $py)) { $py = "python" }
        Write-Output ""
        Write-Output "--- pytest ---"
        & $py -m pytest -q | ForEach-Object { Write-Output $_ }
        $code = $LASTEXITCODE
        if ($code -eq 0) {
            Add-Result "pytest" "PASS" "all tests passed"
        }
        elseif ($code -eq 5) {
            Add-Result "pytest" "WARN" "no tests collected"
        }
        else {
            Add-Result "pytest" "FAIL" ("exit code " + $code)
        }
        $ran = $true
    }

    if (Test-Path -LiteralPath "package.json") {
        try {
            $pkg = Get-Content -LiteralPath "package.json" -Raw | ConvertFrom-Json
            $scripts = $pkg.scripts
            if (-not $scripts) {
                Add-Result "package.json" "WARN" "no scripts"
            }
            else {
                $pm = "npm"
                $pkgManager = ""
                if ($pkg.packageManager) { $pkgManager = [string]$pkg.packageManager }
                if ($pkgManager -match "^pnpm@") { $pm = "pnpm" }
                elseif ($pkgManager -match "^yarn@") { $pm = "yarn" }
                elseif ($pkgManager -match "^bun@") { $pm = "bun" }
                elseif (Test-Path -LiteralPath "pnpm-lock.yaml") { $pm = "pnpm" }
                elseif (Test-Path -LiteralPath "yarn.lock") { $pm = "yarn" }
                elseif (Test-Path -LiteralPath "bun.lockb") { $pm = "bun" }

                $runScript = {
                    param($Name, $Label)
                    $cmd = $scripts.$Name
                    if (-not $cmd) { return }
                    $cmdText = [string]$cmd
                    # 只拦真正的 watch 模式。不能因为命令里出现 dev/start 就跳过：
                    # start-server-and-test 这类标准测试脚本会被误判为长驻进程。
                    # 注意保持单行：PowerShell 5.1 在脚本块里会把换行后的 -or 拆成独立语句并输出。
                    $isWatch = (($cmdText -match "(^|\s)(--watch|-w)(\s|=|$)") -or (($cmdText -match "\bvitest\b") -and ($cmdText -notmatch "\brun\b")))
                    if ($isWatch) {
                        Add-Result $Label "WARN" "script uses watch mode, skipped"
                        return
                    }
                    $pmCommand = Get-Command $pm -ErrorAction SilentlyContinue
                    if (-not $pmCommand -and $pm -eq "npm") {
                        $pmCommand = Get-Command pnpm -ErrorAction SilentlyContinue
                        if ($pmCommand) { $pm = "pnpm" }
                    }
                    if (-not $pmCommand) {
                        Add-Result $Label "WARN" ($pm + " not found")
                        return
                    }
                    Write-Output ""
                    Write-Output ("--- " + $Label + " (" + $pm + " run " + $Name + ") ---")
                    & $pmCommand.Source "run" $Name | ForEach-Object { Write-Output $_ }
                    if ($LASTEXITCODE -eq 0) {
                        Add-Result $Label "PASS" "passed"
                    }
                    else {
                        Add-Result $Label "FAIL" ("exit code " + $LASTEXITCODE)
                    }
                }

                if ($scripts.typecheck) { & $runScript "typecheck" "typecheck" }
                if ($scripts.test) { & $runScript "test" "test" }
                if ($scripts.build) { & $runScript "build" "build" }
                if ($scripts.typecheck -or $scripts.test -or $scripts.build) { $ran = $true }
            }
        }
        catch {
            Add-Result "package.json" "WARN" ("package.json check failed: " + $_.Exception.Message)
        }
    }

    if (-not $ran) {
        Add-Result "tests" "WARN" "no test runner detected"
    }
}
else {
    Add-Result "tests" "INFO" "skipped by -SkipTests"
}

# ---------- 3. changelog ----------
$changelog = Join-Path (Get-Location) "docs\CHANGELOG.md"
if (Test-Path -LiteralPath $changelog) {
    if (Test-Path -LiteralPath ".git") {
        $working = @(git status --porcelain -- docs/CHANGELOG.md 2>$null)
        $lastFiles = @(git log -1 --name-only --pretty=format: 2>$null)
        if ($working.Count -gt 0 -or ($lastFiles -contains "docs/CHANGELOG.md")) {
            Add-Result "changelog" "PASS" "docs/CHANGELOG.md updated (working tree or last commit)"
        }
        else {
            Add-Result "changelog" "WARN" "docs/CHANGELOG.md not modified"
        }
    }
    else {
        Add-Result "changelog" "INFO" "git unavailable, verify manually"
    }
}
else {
    Add-Result "changelog" "WARN" "docs/CHANGELOG.md missing"
}

# ---------- summary ----------
Write-Output ""
Write-Output "=== VERIFY SUMMARY ==="
foreach ($r in $results) {
    Write-Output ("{0,-10} {1,-6} {2}" -f $r.Name, $r.Status, $r.Detail)
}

$fails = @($results | Where-Object { $_.Status -eq "FAIL" }).Count
$warns = @($results | Where-Object { $_.Status -eq "WARN" }).Count
Write-Output ""
Write-Output ("FAIL={0} WARN={1}" -f $fails, $warns)

Write-Output ""
Write-Output "=== ACCEPTANCE MATRIX (fill before delivery) ==="
Write-Output "| Scenario | Input / Steps | Result | Evidence |"
Write-Output "|---|---|---|---|"
Write-Output "| user path 1 |  | PASS/FAIL |  |"
Write-Output "| failure path 1 |  | PASS/FAIL |  |"

Pop-Location

if ($fails -gt 0) { exit 1 }
exit 0
