$ErrorActionPreference = 'Stop'
$locations = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)
$chrome = $locations | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $chrome) { throw 'Google Chrome is required to open Clip studio.' }
Start-Process -FilePath $chrome -ArgumentList 'http://127.0.0.1:8747/#studio'
