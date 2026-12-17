# Can Studio be installed while other apps still use it? (#119) Used by .github/workflows/install-while-open.yml.
# 1. Installs the setup exe silently and leaves a marker file in the install folder.
# 2. Starts what runs next to Studio on Naveen's PC: an Electron app that has read through the install folder (like the
#    Claude desktop app) and Studio's connector (node ...\agent-plugin\server\mcp-server.mjs, like Claude Code).
# 3. Installs again with both still running. It worked if the installer exits 0 and the marker is gone (the old copy
#    was really removed and replaced).
# -ExpectFail turns the result round, for the control run on an asar build that should fail.
param(
  [Parameter(Mandatory)] [string]$Setup,
  [Parameter(Mandatory)] [string]$Electron,
  [switch]$ExpectFail
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'studio-folder.ps1')

function Install($label) {
  Write-Host "$label install: starting"
  # WaitForExit, not Start-Process -Wait: PowerShell 7's -Wait also waits for every process the installer started.
  $p = Start-Process $Setup -ArgumentList '/S' -PassThru
  $null = $p.Handle   # Windows PowerShell 5.1 gives no ExitCode unless the handle was read early
  # A normal install takes under a minute. When files are held, the old uninstaller can keep retrying for good, so
  # after 5 minutes it counts as failed (-1).
  if (-not $p.WaitForExit(300000)) {
    Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '*AnythingO*' -or $_.Name -like 'Un_*' -or $_.Name -like 'Uninstall*' } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    if (-not $p.HasExited) { $p.Kill($true) }
    Write-Host "$label install was still running after 5 minutes (stuck), stopped it."
    return -1
  }
  Write-Host "$label install exit code: $($p.ExitCode)"
  return $p.ExitCode
}
function Start-Held($file, $arguments) {
  $info = New-Object System.Diagnostics.ProcessStartInfo $file
  foreach ($a in $arguments) { [void]$info.ArgumentList.Add($a) }
  $info.UseShellExecute = $false
  $info.RedirectStandardInput = $true   # kept open, so the connector waits for messages like it does under Claude Code
  return [System.Diagnostics.Process]::Start($info)
}

if ((Install 'First') -ne 0) { throw 'The first install failed, so nothing was tested.' }
$folder = Find-StudioFolder
if (-not $folder) { throw 'Installed, but the Studio folder was not found.' }
Write-Host "Installed $(Get-StudioVersion $folder) in $folder"
$layout = if (Test-Path (Join-Path $folder 'resources\app.asar')) { 'packed (app.asar)' } else { 'unpacked (resources\app)' }
Write-Host "Layout: $layout"
foreach ($needed in 'resources\agent-plugin\server\mcp-server.mjs') {
  if (-not (Test-Path (Join-Path $folder $needed))) { throw "The install has no $needed." }
}
if ($layout -like 'unpacked*') {
  foreach ($needed in 'resources\app\electron\blender_scene.py', 'resources\app\electron\blender_photoreal.py', 'resources\app\dist\index.html') {
    if (-not (Test-Path (Join-Path $folder $needed))) { throw "The install has no $needed." }
  }
  $count = (Get-ChildItem (Join-Path $folder 'resources\app') -Recurse -File).Count
  Write-Host "resources\app holds $count files"
}

$marker = Join-Path $folder 'resources\install-test-marker.txt'
Set-Content $marker 'left by check-install-while-open.ps1'
$ready = Join-Path $env:RUNNER_TEMP 'holder-ready.txt'
Remove-Item $ready -ErrorAction SilentlyContinue
Write-Host 'Starting the Electron holder and the connector'
$holder = Start-Held $Electron @((Join-Path $PSScriptRoot 'install-holder.cjs'), $folder, $ready)
$connector = Start-Held 'node' @((Join-Path $folder 'resources\agent-plugin\server\mcp-server.mjs'), '--client', 'claude')
for ($i = 0; $i -lt 60 -and -not (Test-Path $ready); $i++) { Start-Sleep -Milliseconds 500 }
if (-not (Test-Path $ready)) { throw 'The Electron holder did not start.' }
Write-Host "Holder: $(Get-Content $ready)"
Start-Sleep -Seconds 2
if ($connector.HasExited) { throw "The connector stopped by itself (exit $($connector.ExitCode)), so it held nothing." }
if ($holder.HasExited) { throw 'The Electron holder stopped by itself.' }

$code = Install 'Second (Electron app and connector running)'
$markerGone = -not (Test-Path $marker)
Write-Host "Old copy replaced: $markerGone; installed now: $(Get-StudioVersion (Find-StudioFolder))"
foreach ($p in $holder, $connector) { if (-not $p.HasExited) { $p.Kill($true) } }

$worked = ($code -eq 0) -and $markerGone
if ($ExpectFail) {
  if ($worked) { throw 'The control build installed fine, so this test does not reproduce the lock.' }
  # The lock shows as NSIS exit 2 ("Failed to uninstall old application files") or as an install stuck retrying (-1).
  if ($code -ne 2 -and $code -ne -1) { throw "The control build failed in another way (exit $code), not with the lock." }
  Write-Host "As expected, the control build could not be installed while open (exit $code$(if ($code -eq -1) { ', stuck' }))." -ForegroundColor Green
  return
}
if (-not $worked) { throw "Installing while Studio's files were in use failed (exit $code, old copy replaced: $markerGone)." }
Write-Host 'Installed while the Electron app and the connector were running.' -ForegroundColor Green
