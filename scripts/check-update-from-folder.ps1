# Does Studio's Install update button work from an update folder? (#122) Used by .github/workflows/install-while-open.yml
# after a first install. It asks electron/app-update.cjs (the same code the button uses) what the folder offers,
# checks the installer against latest.yml, starts it with runInstaller (the button's own call), and checks the version.
param(
  [Parameter(Mandatory)] [string]$Folder,
  [Parameter(Mandatory)] [string]$Expect
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'studio-folder.ps1')

$studio = Find-StudioFolder
if (-not $studio) { throw 'Studio is not installed, so there is nothing to update.' }
$before = Get-StudioVersion $studio
$exe = Join-Path $studio 'AnythingO Studio.exe'
Write-Host "Installed: $before in $studio"
$env:UPDATE_FOLDER = $Folder; $env:UPDATE_CURRENT = $before; $env:UPDATE_EXE = $exe
$plan = node -e @'
const u = require('./electron/app-update.cjs');
(async () => {
  const offer = await u.folderUpgrade(process.env.UPDATE_FOLDER, process.env.UPDATE_CURRENT);
  if (!offer) { console.log(JSON.stringify({ none: true })); return; }
  const file = await u.checkFolderInstaller(offer);
  // The same call the Install update button makes; quit is Studio closing, which here is this script ending.
  const pid = u.runInstaller(file, process.env.UPDATE_EXE, { quit: () => {} });
  console.log(JSON.stringify({ version: offer.version, checked: Boolean(offer.sha512), file, args: u.installerArgs(process.env.UPDATE_EXE), pid }));
})().catch((e) => { console.log(JSON.stringify({ error: e.message })); });
'@ | ConvertFrom-Json
if ($plan.error) { throw "The update was refused: $($plan.error)" }
if ($plan.none) { throw "The folder offered no update over $before." }
if (-not $plan.checked) { throw 'The folder had no latest.yml, so the installer was not checked.' }
Write-Host "Offered $($plan.version): $($plan.file) $($plan.args -join ' ') (installer pid $($plan.pid))"

$p = Get-Process -Id $plan.pid -ErrorAction SilentlyContinue
if ($p -and -not $p.WaitForExit(300000)) { $p.Kill($true); throw 'The update was still installing after 5 minutes.' }
# The NSIS installer can hand over to a copy of itself; wait until no setup process is left.
for ($i = 0; $i -lt 120 -and (Get-Process | Where-Object { $_.Path -like '*release-update*' -or $_.Name -like 'Un_*' }); $i++) { Start-Sleep -Seconds 1 }
Start-Sleep -Seconds 5
# --force-run opens the new Studio, as the button does for a person. Close it again.
Get-Process -Name 'AnythingO Studio' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
$after = Get-StudioVersion (Find-StudioFolder)
Write-Host "Studio: $before -> $after"
if ($after -ne $Expect) { throw "Studio is $after after the update, not $Expect." }
if (Test-StudioAllUsers (Find-StudioFolder)) { throw 'The update moved Studio into Program Files.' }
Write-Host "Updated from the folder to $after, for this user only." -ForegroundColor Green
