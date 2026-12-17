# Puts FFmpeg and FFprobe in .tools/media-runtime for a source checkout (npm run setup:media). The installed app has its
# own copies in resources\tools, so it needs nothing from here.
$ErrorActionPreference = 'Stop'
$workspace = Split-Path $PSScriptRoot -Parent
$runtime = Join-Path $workspace '.tools/media-runtime'
function Invoke-Checked([string]$Executable, [string[]]$Arguments) {
  & $Executable @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Executable failed with exit code $LASTEXITCODE" }
}
Invoke-Checked npm.cmd @('install', '--prefix', $runtime, '--ignore-scripts', '--no-audit', '--no-fund', 'ffmpeg-static@5.3.0', 'ffprobe-static@3.1.0')
Push-Location (Join-Path $runtime 'node_modules/ffmpeg-static')
try { Invoke-Checked node @('install.js') } finally { Pop-Location }
Write-Output 'FFmpeg and FFprobe are ready in .tools/media-runtime.'
