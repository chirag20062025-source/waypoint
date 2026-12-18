param([Parameter(Mandatory=$true)][string]$Sdk,[Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference = 'Stop'
$kit = (Resolve-Path -LiteralPath $Sdk).Path
$null = New-Item -ItemType Directory -Force $Destination
$out = (Resolve-Path -LiteralPath $Destination).Path
Copy-Item "$kit/lib/net462/Microsoft.Web.WebView2.Core.dll","$kit/lib/net462/Microsoft.Web.WebView2.WinForms.dll","$kit/runtimes/win-x64/native/WebView2Loader.dll","$kit/LICENSE.txt","$kit/NOTICE.txt" -Destination $out -Force
Copy-Item "$PSScriptRoot/../local-projects.mjs" -Destination $out -Force
Copy-Item "$PSScriptRoot/ui" -Destination $out -Recurse -Force
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 "/out:$out\Waypoint.exe" "/r:$out\Microsoft.Web.WebView2.Core.dll" "/r:$out\Microsoft.Web.WebView2.WinForms.dll" /r:System.Net.Http.dll /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll "$PSScriptRoot\Browser.cs"
if ($LASTEXITCODE -ne 0) { throw 'Waypoint compilation failed.' }
