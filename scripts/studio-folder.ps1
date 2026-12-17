# Where AnythingO Studio is installed on this PC (#119). Dot-source it, then call Find-StudioFolder.
# The installer keeps an upgrade in the folder of the first install, so it is not always Programs\AnythingO Studio:
# It can also be installed for all users in Program Files, which is where Naveen's PC has it (found 13 Nov 2026).
# Windows' uninstall entries (all-users first) name the real folder; the known folders are the fallback.
# Returns $null when Studio is not installed.
function Find-StudioFolder {
  $keys = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
  foreach ($entry in Get-ItemProperty $keys -ErrorAction SilentlyContinue) {
    if ($entry.DisplayName -notlike 'AnythingO Studio*' -and $entry.DisplayName -notlike 'Flows*') { continue }
    $line = [string]$entry.UninstallString
    if ($line -match '^\s*"([^"]+)"' -or $line -match '^\s*(\S+\.exe)') {
      $folder = Split-Path $Matches[1] -Parent
      if (Test-Path (Join-Path $folder 'AnythingO Studio.exe')) { return $folder }
    }
  }
  $known = @((Join-Path $env:ProgramFiles 'AnythingO Studio')) + ('AnythingO Studio', 'Flows', 'flows' | ForEach-Object { Join-Path $env:LOCALAPPDATA "Programs\$_" })
  foreach ($folder in $known) { if (Test-Path (Join-Path $folder 'AnythingO Studio.exe')) { return $folder } }
  return $null
}

# Installed for all users (Program Files)? Then an upgrade needs /allusers, or it lands in a second, per-user copy.
function Test-StudioAllUsers($folder) { return [bool]$folder -and $folder.StartsWith($env:ProgramFiles, [StringComparison]::OrdinalIgnoreCase) }

function Get-StudioVersion($folder) {
  if (-not $folder) { return '' }
  $exe = Join-Path $folder 'AnythingO Studio.exe'
  if (-not (Test-Path $exe)) { return '' }
  # Windows may show 0.6.132 as 0.6.132.0: keep the first three parts.
  return ((([string](Get-Item $exe).VersionInfo.ProductVersion) -split '\.')[0..2] -join '.')
}
