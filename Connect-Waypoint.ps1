$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$picker = New-Object System.Windows.Forms.FolderBrowserDialog
$picker.Description = 'Choose the same project folder you connect in Waypoint. New Waypoint websites will open in your browser and VS Code.'
try {
  if ($picker.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    $runner = Join-Path $PSScriptRoot 'windows-preview.mjs'
    & node $runner --workspace $picker.SelectedPath --watch --open-preview --open-code
  }
} finally {
  $picker.Dispose()
}

