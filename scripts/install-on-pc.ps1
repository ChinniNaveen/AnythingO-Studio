# One command to build and install AnythingO Studio on this PC from a branch (Naveen, 11 Nov 2026: "make the process
# easy"). Run it in PowerShell from a clone of the repo:
#   powershell -ExecutionPolicy Bypass -File scripts\install-on-pc.ps1 -Branch main
# With -BuildOnly it only builds; Studio then offers the new version itself (Install update button, #122).
# It fetches the branch, builds the installer, installs silently and prints the old and new version. Studio itself must
# be closed first: the script stops if it is open, so unsaved work is never lost. Nothing is opened afterwards.
# Since 0.6.132 (#119) Studio ships unpacked, so the Claude app and Claude Code's Studio connector can stay open. Only
# the first install over an older (packed) copy may still need the Claude app fully quit (tray icon > Quit).
param(
  [string]$Branch = 'main',
  [switch]$SkipBuild,   # install the newest setup exe in release\ without fetching or building
  [switch]$BuildOnly    # build the installer but don't install it
)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

function Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }

if (-not $SkipBuild) {
  Step "Getting $Branch"
  if (git status --porcelain --untracked-files=no) { throw 'This folder has local changes. Commit or stash them, then run again.' }
  git fetch origin $Branch
  if ($LASTEXITCODE) { throw "Could not fetch $Branch." }
  git checkout -B $Branch "origin/$Branch"
  if ($LASTEXITCODE) { throw "Could not check out $Branch." }
  $version = (Get-Content package.json -Raw | ConvertFrom-Json).version
  Step "Building the $version installer (a few minutes)"
  npm ci
  if ($LASTEXITCODE) { throw 'npm ci failed.' }
  npm run dist:installer
  if ($LASTEXITCODE) { throw 'Building the installer failed.' }
}

$setup = Get-ChildItem release -Filter 'AnythingO-Studio-*-setup.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $setup) { throw 'No installer found in release\.' }
Write-Host "Installer: $($setup.FullName) ($([math]::Round($setup.Length / 1MB)) MB)"
# Studio's Install update button (#122) looks in this folder, so a -BuildOnly build shows up in Studio as an update.
$sourceFile = Join-Path $env:APPDATA 'AnythingOFlow\update-source.json'
$release = (Resolve-Path release).Path
$known = try { (Get-Content $sourceFile -Raw | ConvertFrom-Json).folder } catch { '' }
if ($known -ne $release) {
  New-Item -ItemType Directory -Force -Path (Split-Path $sourceFile) | Out-Null
  [System.IO.File]::WriteAllText($sourceFile, (@{ folder = $release } | ConvertTo-Json))
  Write-Host "Studio will look for updates in $release"
}
if ($BuildOnly) { Write-Host 'Open Studio: it offers this version under Install update (top right, or About > Updates).'; return }

Step 'Checking that Studio is closed'
if (Get-Process -Name 'AnythingO Studio' -ErrorAction SilentlyContinue) { throw 'AnythingO Studio is open. Close it, then run again.' }

. (Join-Path $PSScriptRoot 'studio-folder.ps1')
$oldFolder = Find-StudioFolder
$before = Get-StudioVersion $oldFolder
# An all-users copy (Program Files) is upgraded in place: /allusers, which shows one Windows admin prompt.
$installArgs = if (Test-StudioAllUsers $oldFolder) { Write-Host 'Studio is installed for all users: Windows will ask for admin rights once.'; '/S /allusers' } else { '/S' }
$wanted = if ($setup.Name -match 'AnythingO-Studio-(\d+\.\d+\.\d+)-setup') { $Matches[1] } else { '' }
if (-not $wanted) { Write-Host "The installer's name has no version, so the version check is skipped." -ForegroundColor Yellow }

Step 'Installing'
$run = Start-Process $setup.FullName -ArgumentList $installArgs -PassThru
$null = $run.Handle   # Windows PowerShell 5.1 gives no ExitCode unless the handle was read before the process ended
$run.WaitForExit()
$folder = Find-StudioFolder
$after = Get-StudioVersion $folder
Write-Host "Installer exit code $($run.ExitCode). Studio: $(if ($before) { $before } else { 'not installed' }) -> $(if ($after) { $after } else { 'not found' })"
if (-not $folder) { throw 'The install finished, but Studio was not found in Programs.' }
if ($wanted -and $after -eq $wanted -and $run.ExitCode -ne 0) {
  Write-Host "Studio is now $after, but the installer exited with code $($run.ExitCode). Check Studio opens." -ForegroundColor Yellow
} elseif ($run.ExitCode -ne 0 -or ($wanted -and $after -ne $wanted)) {
  throw "Studio is still $after, not $wanted. Something has the old copy's files open. If the old copy is older than 0.6.132, quit the Claude app fully (tray icon > Quit), then run this again with -SkipBuild."
}
Write-Host "`nInstalled AnythingO Studio $after in $folder. Open it from the desktop icon." -ForegroundColor Green
