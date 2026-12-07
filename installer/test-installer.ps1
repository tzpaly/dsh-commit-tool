# Verifies the built installer end to end against throwaway DSH homes.
# It never touches the real profile: every run points DSH_HOME at a temp directory.
param(
  [string]$Exe = (Join-Path $PSScriptRoot 'dist\Install-GitCommit.exe')
)

$ErrorActionPreference = 'Stop'
$failures = 0
function Assert($condition, $message) {
  if ($condition) { Write-Host ("  ok   " + $message) }
  else { $script:failures++; Write-Host ("  FAIL " + $message) -ForegroundColor Red }
}
function Quote($value) { return '"' + $value + '"' }
function NewJsonFile($path, $content) {
  New-Item -ItemType Directory -Path (Split-Path -Parent $path) -Force | Out-Null
  [System.IO.File]::WriteAllText($path, $content, (New-Object System.Text.UTF8Encoding($false)))
}
function RunSilent($exePath, $homePath) {
  $env:DSH_HOME = $homePath
  $process = Start-Process -FilePath $exePath -ArgumentList '/silent' -Wait -PassThru
  return $process.ExitCode
}
function BundleCount($manifestPath) {
  $json = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  return @($json.dsh.profile.bundles | Where-Object { $_ -eq 'dsh-commit-tool' }).Count
}
function AllBundles($manifestPath) {
  $json = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  return @($json.dsh.profile.bundles)
}

if (-not (Test-Path $Exe)) { throw "找不到安装器: $Exe" }

$work = Join-Path $env:TEMP ('dsh-installer-test-' + [guid]::NewGuid().ToString('N'))
$homeDir = Join-Path $work 'home\.dsh'
$desktopManifest = Join-Path $homeDir 'profiles\desktop\package.json'
$webManifest = Join-Path $homeDir 'profiles\web\package.json'

try {
  New-Item -ItemType Directory -Path $work -Force | Out-Null

  Write-Host 'case 1: 全新 profile (无依赖, 无插件条目)'
  NewJsonFile $desktopManifest @'
{
  "name": "dsh-profile-desktop",
  "private": true,
  "dependencies": {
    "dsh-better-sidebar": "^0.33.0"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "dsh-better-sidebar"
      ]
    }
  }
}
'@
  $exit = RunSilent $Exe $homeDir
  Assert ($exit -eq 0) "退出码为 0 (实际 $exit)"
  $pluginDir = Join-Path $homeDir 'plugins\dsh-commit-tool'
  Assert (Test-Path (Join-Path $pluginDir 'index.js')) '插件入口已释放'
  Assert (Test-Path (Join-Path $pluginDir 'cordis.patch.yml')) 'patch 已释放'
  Assert (Test-Path (Join-Path $pluginDir 'locale\zh.json')) 'locale 已释放'
  Assert (Test-Path (Join-Path $pluginDir 'docs\preview.svg')) 'docs 已释放'
  Assert ((Get-Content -LiteralPath (Join-Path $pluginDir 'package.json') -Raw | ConvertFrom-Json).name -eq 'dsh-commit-tool') 'package.json 名称正确'

  $json = Get-Content -LiteralPath $desktopManifest -Raw -Encoding UTF8 | ConvertFrom-Json
  Assert ($json.dependencies.'dsh-commit-tool' -eq 'file:../../plugins/dsh-commit-tool') '依赖使用相对 file: 规范'
  Assert ($json.dependencies.'dsh-better-sidebar' -eq '^0.33.0') '已有依赖未被破坏'
  Assert ((BundleCount $desktopManifest) -eq 1) 'bundle 已加入且只有一条'
  Assert ((AllBundles $desktopManifest) -contains 'dsh-better-sidebar') '已有 bundle 保留'
  Assert (Test-Path (Join-Path $homeDir 'profiles\desktop\node_modules\dsh-commit-tool\index.js')) 'node_modules 副本存在'
  Assert ((Get-ChildItem (Join-Path $homeDir 'profiles\desktop\node_modules\dsh-commit-tool') -Recurse -File).Count -eq (Get-ChildItem $pluginDir -Recurse -File).Count) 'node_modules 副本文件数与源码一致'
  Assert (@(Get-ChildItem (Split-Path -Parent $desktopManifest) -Filter 'package.json.bak-*').Count -eq 1) '写入了 package.json 备份'
  $raw = Get-Content -LiteralPath $desktopManifest -Raw -Encoding UTF8
  Assert ($raw -match "`n  `"name`"") '输出为 2 空格缩进的格式化 JSON'
  Assert ($raw.EndsWith("`n")) '文件以换行结尾'

  Write-Host 'case 2: 重复安装 (幂等 + 已有旧依赖需更新)'
  NewJsonFile $webManifest @'
{
  "name": "dsh-profile-web",
  "private": true,
  "dependencies": {
    "dsh-commit-tool": "link:C:/old/location"
  },
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base", "dsh-commit-tool"]
    }
  }
}
'@
  $env:DSH_HOME = $homeDir
  $exit = RunSilent $Exe $homeDir
  Assert ($exit -eq 0) "第二次退出码为 0 (实际 $exit)"
  Assert ((BundleCount $desktopManifest) -eq 1) '重复运行不会重复添加 bundle'
  $web = Get-Content -LiteralPath $webManifest -Raw -Encoding UTF8 | ConvertFrom-Json
  Assert ($web.dependencies.'dsh-commit-tool' -eq 'file:../../plugins/dsh-commit-tool') '旧 link: 依赖被更新为 file:'
  Assert ((BundleCount $webManifest) -eq 1) '已有 bundle 条目未重复'
  Assert (Test-Path (Join-Path $homeDir 'profiles\web\node_modules\dsh-commit-tool\index.js')) '第二个 profile 也完成安装'

  Write-Host 'case 3: node_modules 里是目录联接 (pnpm link) 时不得删除链接目标'
  $sentinelTarget = Join-Path $work 'sentinel-target'
  New-Item -ItemType Directory -Path $sentinelTarget -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $sentinelTarget 'keep.txt') -Value 'keep'
  $linkPath = Join-Path $homeDir 'profiles\web\node_modules\dsh-commit-tool'
  Remove-Item -LiteralPath $linkPath -Recurse -Force
  New-Item -ItemType Junction -Path $linkPath -Target $sentinelTarget | Out-Null
  $exit = RunSilent $Exe $homeDir
  Assert ($exit -eq 0) "联接场景退出码为 0 (实际 $exit)"
  Assert (Test-Path (Join-Path $sentinelTarget 'keep.txt')) '链接目标未被删除'
  Assert (Test-Path (Join-Path $linkPath 'index.js')) '链接已替换为真实副本'

  Write-Host 'case 4: 没有 DSH profile'
  $emptyHome = Join-Path $work 'empty\.dsh'
  New-Item -ItemType Directory -Path (Join-Path $emptyHome 'profiles') -Force | Out-Null
  $exit = RunSilent $Exe $emptyHome
  Assert ($exit -eq 1) "无 profile 时退出码为 1 (实际 $exit)"
  $log = Join-Path $env:TEMP 'dsh-git-commit-install.log'
  Assert ((Test-Path $log) -and ((Get-Content -LiteralPath $log -Raw) -match '没有找到任何 DSH 配置')) '日志说明了失败原因'

  Write-Host 'case 5: GUI 可创建并在 /gui-smoke 下自动关闭'
  $process = Start-Process -FilePath $Exe -ArgumentList '/gui-smoke' -Wait -PassThru
  Assert ($process.ExitCode -eq 0) "gui-smoke 退出码为 0 (实际 $($process.ExitCode))"
}
finally {
  Remove-Item Env:\DSH_HOME -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ''
if ($failures -gt 0) {
  Write-Host ("失败断言: {0}" -f $failures) -ForegroundColor Red
  exit 1
}
Write-Host '全部通过' -ForegroundColor Green
exit 0
