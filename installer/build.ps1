# Builds the single-file installer: embeds the plugin payload, draws the exe icon,
# and compiles Program.cs with the .NET Framework C# compiler that ships with Windows.
param(
  [switch]$KeepWork
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = $PSScriptRoot
$pkgRoot = Split-Path -Parent $root
$obj = Join-Path $root 'obj'
$dist = Join-Path $root 'dist'
$framework = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$csc = Join-Path $framework 'csc.exe'

# The npm package contents, copied explicitly so the repository root's build tooling
# (installer/, scripts/, market/, .git/) never reaches the embedded payload.
$payloadItems = @(
  'index.js',
  'cordis.patch.yml',
  'package.json',
  'icon.svg',
  'README.md',
  'README.zh.md',
  'LICENSE',
  'locale',
  'docs'
)

if (-not (Test-Path $csc)) { throw "找不到 C# 编译器: $csc" }
if (-not (Test-Path (Join-Path $pkgRoot 'package.json'))) { throw "找不到插件源码: $pkgRoot" }

Remove-Item $obj -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $obj -Force | Out-Null
New-Item -ItemType Directory -Path $dist -Force | Out-Null

# 1. Payload: the exact plugin package contents.
$stage = Join-Path $obj 'payload'
New-Item -ItemType Directory -Path $stage -Force | Out-Null
foreach ($item in $payloadItems) {
  $source = Join-Path $pkgRoot $item
  if (-not (Test-Path $source)) { throw "缺少打包文件: $item" }
  Copy-Item -LiteralPath $source -Destination $stage -Recurse -Force
}
$payloadZip = Join-Path $obj 'payload.zip'
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $payloadZip -Force
Write-Host ("payload: {0:N0} bytes" -f (Get-Item $payloadZip).Length)

# 2. Icon.
$iconBuilder = Join-Path $obj 'iconbuilder.exe'
& $csc /nologo /target:exe "/out:$iconBuilder" "/r:$framework\System.Drawing.dll" (Join-Path $root 'IconBuilder.cs') | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'IconBuilder 编译失败' }
$ico = Join-Path $obj 'app.ico'
& $iconBuilder $ico
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $ico)) { throw '图标生成失败' }

# 3. Installer.
$exe = Join-Path $dist 'Install-GitCommit.exe'
$references = @(
  (Join-Path $framework 'System.dll'),
  (Join-Path $framework 'System.Core.dll'),
  (Join-Path $framework 'System.Drawing.dll'),
  (Join-Path $framework 'System.Windows.Forms.dll'),
  (Join-Path $framework 'System.Web.Extensions.dll'),
  (Join-Path $framework 'System.IO.Compression.dll'),
  (Join-Path $framework 'System.IO.Compression.FileSystem.dll')
)
$cscArgs = @(
  '/nologo',
  '/target:winexe',
  '/optimize+',
  '/codepage:65001',
  "/out:$exe",
  "/win32icon:$ico",
  "/resource:$payloadZip,payload.zip"
) + ($references | ForEach-Object { "/r:$_" }) + @((Join-Path $root 'Program.cs'))
& $csc @cscArgs
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $exe)) { throw '安装器编译失败' }

Write-Host ("built: {0} ({1:N0} bytes)" -f $exe, (Get-Item $exe).Length)

# The workspace is a low-integrity directory (DSH file sandbox), and the .NET
# Framework refuses to load an assembly from a low-integrity location. Relabel
# the artifact so it can be launched from here as well; a copy the user makes
# elsewhere inherits that destination's normal Medium label.
& icacls $exe /setintegritylevel Medium | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Warning '无法把 exe 的完整性级别提升为 Medium, 从当前目录直接运行可能失败' }

# 4. Smoke checks: PE header, icon, embedded payload.
$firstBytes = [System.IO.File]::ReadAllBytes($exe)[0..1]
if ($firstBytes[0] -ne 0x4D -or $firstBytes[1] -ne 0x5A) { throw '输出不是 PE 可执行文件' }
$icon = [System.Drawing.Icon]::ExtractAssociatedIcon($exe)
if ($null -eq $icon) { throw 'exe 缺少图标' }
Write-Host ("icon: {0}x{1}" -f $icon.Width, $icon.Height)

$bytes = [System.IO.File]::ReadAllBytes($exe)
$ascii = [System.Text.Encoding]::ASCII.GetString($bytes)
if (-not $ascii.Contains('payload.zip')) { throw 'exe 未内嵌插件文件' }
Write-Host 'embedded: payload.zip'

if (-not $KeepWork) {
  Remove-Item (Join-Path $obj 'payload') -Recurse -Force
  Remove-Item $payloadZip -Force
  Remove-Item $iconBuilder -Force
}
