[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$Root = Join-Path $env:LOCALAPPDATA "MA-DeskDive"
$Downloads = Join-Path $Root "downloads"
$InstallDir = Join-Path $Root "FlaUI-MCP"
$Exe = Join-Path $InstallDir "FlaUI.Mcp.exe"
$Archive = Join-Path $Downloads "FlaUI-MCP-win-x64-0.2.0-self-contained.zip"
$Expected = "6428bb38aef433d8754b48cbaaff4f1eca5e98c107e89b0ad90399a9fcb1a106"

New-Item -ItemType Directory -Force -Path $Downloads | Out-Null
if (Test-Path -LiteralPath $Exe) {
    Write-Host "FlaUI-MCP v0.2.0 is already installed."
    exit 0
}

Invoke-WebRequest -Uri "https://github.com/shanselman/FlaUI-MCP/releases/download/v0.2.0/FlaUI-MCP-win-x64-0.2.0-self-contained.zip" -OutFile $Archive
$Actual = (Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
if ($Actual -ne $Expected) {
    Remove-Item -LiteralPath $Archive -Force -ErrorAction SilentlyContinue
    throw "FlaUI-MCP archive SHA-256 mismatch. The archive was removed."
}

if (Test-Path -LiteralPath $InstallDir) { Remove-Item -LiteralPath $InstallDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Expand-Archive -LiteralPath $Archive -DestinationPath $InstallDir -Force
if (-not (Test-Path -LiteralPath $Exe)) { throw "The verified archive did not contain FlaUI.Mcp.exe." }
Write-Host "FlaUI-MCP v0.2.0 installed and SHA-256 verified."
