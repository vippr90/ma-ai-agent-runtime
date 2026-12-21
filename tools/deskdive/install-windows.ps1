[CmdletBinding()]
param(
    [string]$Version = "0.4.1",
    [switch]$SkipDoctor
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

if ($Version -ne "0.4.1") {
    throw "This installer is pinned to the reviewed release v0.4.1. Review the release and checksum before changing Version."
}

$archiveName = "deskdive-x86_64-pc-windows-msvc.zip"
$baseUrl = "https://github.com/lymvista/DeskDive/releases/download/v$Version"
$installDir = Join-Path $env:LOCALAPPDATA "DeskDive\bin"
$downloadDir = Join-Path $env:LOCALAPPDATA "DeskDive\downloads"
$archivePath = Join-Path $downloadDir $archiveName
$checksumsPath = Join-Path $downloadDir "SHA256SUMS"

New-Item -ItemType Directory -Force -Path $installDir, $downloadDir | Out-Null

Write-Host "[1/5] Downloading official DeskDive v$Version archive..."
Invoke-WebRequest -Uri "$baseUrl/$archiveName" -OutFile $archivePath
Invoke-WebRequest -Uri "$baseUrl/SHA256SUMS" -OutFile $checksumsPath

Write-Host "[2/5] Verifying SHA-256 against the official release manifest..."
$line = Get-Content -LiteralPath $checksumsPath |
    Where-Object { $_ -match [regex]::Escape($archiveName) } |
    Select-Object -First 1
if (-not $line) { throw "The official SHA256SUMS manifest has no entry for $archiveName. Aborting." }

$expected = (($line.Trim() -split '\s+')[0]).ToLowerInvariant()
$actual = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -ne $expected) {
    Remove-Item -LiteralPath $archivePath -Force -ErrorAction SilentlyContinue
    throw "SHA-256 mismatch. Expected $expected; received $actual. Archive removed; installation aborted."
}
Write-Host "Checksum OK: $actual"

Write-Host "[3/5] Extracting into $installDir ..."
Expand-Archive -LiteralPath $archivePath -DestinationPath $installDir -Force

$foundExe = Get-ChildItem -LiteralPath $installDir -Filter "deskdive.exe" -File -Recurse |
    Select-Object -First 1
if (-not $foundExe) {
    throw "Archive extraction completed but deskdive.exe was not found. No PATH change was made."
}
$exe = Join-Path $installDir "deskdive.exe"
if ($foundExe.FullName -ne $exe) {
    Copy-Item -LiteralPath $foundExe.FullName -Destination $exe -Force
}

Write-Host "[4/5] Adding the install directory to the current user's PATH (if absent)..."
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
$entries = @()
if ($userPath) { $entries = $userPath -split ';' | Where-Object { $_ } }
if (-not ($entries | Where-Object { $_.TrimEnd('\') -ieq $installDir.TrimEnd('\') })) {
    $newPath = (@($entries) + $installDir) -join ';'
    [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
}
$env:Path = "$installDir;$env:Path"

Write-Host "[5/5] Checking installed binary..."
$versionOutput = & $exe --version
Write-Host $versionOutput

if (-not $SkipDoctor) {
    Write-Host "Running read-only readiness diagnostics (no API keys are required)..."
    & $exe doctor --json
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "DeskDive is installed, but doctor reported one or more readiness issues. Review its JSON output."
    }
}

Write-Host ""
Write-Host "DeskDive v$Version installation files: $installDir"
Write-Host "Official archive retained at: $archivePath"
Write-Host "No daemon was started and no MCP/AI-provider configuration was changed."
Write-Host "Restart PowerShell to use the updated user PATH in new terminals."
