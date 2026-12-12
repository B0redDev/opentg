# Installs the latest opentg release into %LOCALAPPDATA%\Programs\opentg (or $env:OPENTG_INSTALL_DIR), on your PATH.
# irm https://raw.githubusercontent.com/B0redDev/opentg/main/install.ps1 | iex
$ErrorActionPreference = 'Stop'
# Windows PowerShell 5.1 draws a progress bar slower than it downloads, and may not offer TLS 1.2 by itself.
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$repo = 'B0redDev/opentg'
$dir = if ($env:OPENTG_INSTALL_DIR) { $env:OPENTG_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\opentg' }
# One build: Windows on ARM runs it emulated.
$asset = 'opentg-windows-x64.zip'
$base = "https://github.com/$repo/releases/latest/download"
$tmp = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid())
New-Item -ItemType Directory $tmp | Out-Null
try {
  Invoke-WebRequest "$base/$asset" -OutFile "$tmp\$asset" -UseBasicParsing
  Invoke-WebRequest "$base/checksums.txt" -OutFile "$tmp\checksums.txt" -UseBasicParsing
  $line = Get-Content "$tmp\checksums.txt" | Where-Object { $_ -match " $([regex]::Escape($asset))$" }
  $expected = if ($line) { ($line -split ' ')[0] } else { '' }
  $actual = (Get-FileHash "$tmp\$asset" -Algorithm SHA256).Hash.ToLower()
  if ($expected -ne $actual) { throw 'The download does not match its checksum: nothing was installed.' }
  Expand-Archive "$tmp\$asset" -DestinationPath "$tmp\out"
  New-Item -ItemType Directory -Force $dir | Out-Null
  # Windows does not replace a program that runs: the daemon of an earlier install stops first.
  if (Test-Path "$dir\opentg.exe") {
    try { & "$dir\opentg.exe" daemon stop *> $null } catch {}
    Get-Process opentg -ErrorAction SilentlyContinue | Where-Object Path -eq "$dir\opentg.exe" | Wait-Process -Timeout 10
  }
  Move-Item -Force "$tmp\out\*" $dir
} finally {
  Remove-Item -Recurse -Force $tmp
}

Write-Host "opentg $(& "$dir\opentg.exe" --version) installed in $dir."
$path = [Environment]::GetEnvironmentVariable('Path', 'User')
if (-not (($path -split ';') -contains $dir)) {
  [Environment]::SetEnvironmentVariable('Path', (@($path, $dir) | Where-Object { $_ }) -join ';', 'User')
  Write-Host "Added $dir to your PATH: open a new terminal to use it."
}
Write-Host 'Next: opentg setup'
