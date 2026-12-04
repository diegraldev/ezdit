param(
    [string]$Binary,
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$appDir = Join-Path $env:LOCALAPPDATA 'ezdit companion'
$target = Join-Path $appDir 'ezdit-companion.exe'
$programs = [Environment]::GetFolderPath('Programs')
$shortcutPath = Join-Path $programs 'ezdit companion.lnk'

if ($Uninstall) {
    Remove-Item -Force -ErrorAction SilentlyContinue $shortcutPath
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $appDir
    Write-Host 'ezdit companion removed from the Start menu. The pairing token was kept.'
    exit 0
}

if (-not $Binary) {
    $Binary = Join-Path $PSScriptRoot 'ezdit-companion-windows-x86_64.exe'
}
if (-not (Test-Path -LiteralPath $Binary)) {
    throw "Companion binary not found: $Binary. Pass -Binary <path-to-exe>."
}

New-Item -ItemType Directory -Force -Path $appDir | Out-Null
Copy-Item -LiteralPath $Binary -Destination $target -Force

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $target
$shortcut.WorkingDirectory = $appDir
$shortcut.IconLocation = "$target,0"
$shortcut.Description = 'Global mouse for ezdit'
$shortcut.Save()

Write-Host 'ezdit companion installed. Open "ezdit companion" from the Start menu.'
Write-Host 'It keeps running in the notification area; Quit from its tray menu to stop it.'
