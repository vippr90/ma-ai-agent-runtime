[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$WorkerBase = "https://ma-cloud-workspace.vippr90.workers.dev"
$Root = Join-Path $env:LOCALAPPDATA "MA-DeskDive"
$Downloads = Join-Path $Root "downloads"
$NodeDir = Join-Path $Root "node"
$StateDir = Join-Path $Root "state"
$LogDir = Join-Path $Root "logs"
$AgentPath = Join-Path $Root "ma-desktop-bridge.mjs"
$ResidentDaemonPath = Join-Path $Root "resident-daemon.mjs"
$UiaHelperPath = Join-Path $Root "ma-windows-uia.ps1"
$TokenPath = Join-Path $StateDir "device-token.dpapi"
$RunnerPath = Join-Path $Root "run-agent.ps1"
$TaskName = "MA-DeskDive-Cloud-Bridge"
$DeskDiveExe = Join-Path $env:LOCALAPPDATA "DeskDive\bin\deskdive.exe"

New-Item -ItemType Directory -Force -Path $Root, $Downloads, $NodeDir, $StateDir, $LogDir | Out-Null

# Stop the previous scheduled-task process before replacing its script. A running
# Node process keeps the old JavaScript in memory even after the file is updated.
$existingTask = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existingTask -and $existingTask.State -eq "Running") {
    Write-Host "Stopping the existing bridge so the updated agent can take effect..."
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction Stop
    $deadline = (Get-Date).AddSeconds(20)
    do {
        Start-Sleep -Milliseconds 500
        $existingTask = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    } while ($existingTask -and $existingTask.State -eq "Running" -and (Get-Date) -lt $deadline)
    if ($existingTask -and $existingTask.State -eq "Running") {
        throw "The previous bridge process did not stop. No files were replaced."
    }
}

function ConvertTo-PSLiteral([string]$Value) {
    return "'" + $Value.Replace("'", "''") + "'"
}

Write-Host "[1/6] Checking DeskDive..."
if (-not (Test-Path -LiteralPath $DeskDiveExe)) {
    $installer = Join-Path $Downloads "install-windows.ps1"
    Invoke-WebRequest -Uri "https://raw.githubusercontent.com/vippr90/ma-ai-agent-runtime/main/tools/deskdive/install-windows.ps1" -OutFile $installer
    & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File $installer -SkipDoctor
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $DeskDiveExe)) {
        throw "DeskDive installation did not complete. No bridge task was created."
    }
}

Write-Host "[2/6] Installing a checksum-verified portable Node.js 24 runtime if needed..."
$NodeExe = Join-Path $NodeDir "node.exe"
if (-not (Test-Path -LiteralPath $NodeExe)) {
    $manifestPath = Join-Path $Downloads "node-SHASUMS256.txt"
    Invoke-WebRequest -Uri "https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt" -OutFile $manifestPath
    $entry = Get-Content -LiteralPath $manifestPath | Where-Object { $_ -match '^([a-f0-9]{64})\s+\*?(node-v24\.\d+\.\d+-win-x64\.zip)$' } | Select-Object -First 1
    if (-not $entry -or $entry -notmatch '^([a-f0-9]{64})\s+\*?(node-v24\.\d+\.\d+-win-x64\.zip)$') {
        throw "Could not find the official Node.js 24 Windows x64 archive in SHASUMS256.txt."
    }
    $expectedHash = $Matches[1].ToLowerInvariant()
    $archiveName = $Matches[2]
    $archivePath = Join-Path $Downloads $archiveName
    Invoke-WebRequest -Uri "https://nodejs.org/dist/latest-v24.x/$archiveName" -OutFile $archivePath
    $actualHash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $expectedHash) {
        Remove-Item -LiteralPath $archivePath -Force -ErrorAction SilentlyContinue
        throw "Node.js archive checksum mismatch. Download removed."
    }
    $extractDir = Join-Path $Downloads "node-extract"
    if (Test-Path -LiteralPath $extractDir) { Remove-Item -LiteralPath $extractDir -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $extractDir | Out-Null
    Expand-Archive -LiteralPath $archivePath -DestinationPath $extractDir -Force
    $nodeSource = Get-ChildItem -LiteralPath $extractDir -Filter "node.exe" -File -Recurse | Select-Object -First 1
    if (-not $nodeSource) { throw "Verified Node.js archive did not contain node.exe." }
    Copy-Item -Path (Join-Path $nodeSource.Directory.FullName "*") -Destination $NodeDir -Recurse -Force
}
$nodeVersion = (& $NodeExe --version).Trim()
if ($nodeVersion -notmatch '^v(20|22|24)\.') { throw "Unsupported Node.js runtime: $nodeVersion" }

Write-Host "[3/7] Installing the native Windows UI Automation helper..."
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/vippr90/ma-ai-agent-runtime/main/tools/deskdive/ma-windows-uia.ps1" -OutFile $UiaHelperPath
if (-not (Test-Path -LiteralPath $UiaHelperPath)) { throw "Native Windows UI Automation helper download failed." }
$UiaHelperSha256 = (Get-FileHash -LiteralPath $UiaHelperPath -Algorithm SHA256).Hash.ToLowerInvariant()

# Execute the helper locally before registering the scheduled task. This catches
# PowerShell/UI Automation runtime failures instead of reporting a false install.
$PowerShellExe = Join-Path $env:SystemRoot "System32\\WindowsPowerShell\\v1.0\\powershell.exe"
$uiaProbeInput = '{"tool":"windows_list_windows","arguments":{}}'
$uiaProbeOutput = $uiaProbeInput | & $PowerShellExe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $UiaHelperPath
if ($LASTEXITCODE -ne 0 -or -not $uiaProbeOutput) {
    throw "Native Windows UI Automation helper failed its local runtime test."
}
try {
    $uiaProbe = ($uiaProbeOutput | Select-Object -Last 1) | ConvertFrom-Json -ErrorAction Stop
} catch {
    throw "Native Windows UI Automation helper returned invalid test output."
}
if (-not $uiaProbe.ok) {
    throw ("Native Windows UI Automation test failed: " + [string]$uiaProbe.error)
}
Write-Host "Native Windows UI Automation runtime test passed."

Write-Host "[4/7] Downloading the MA outbound agent..."
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/vippr90/ma-ai-agent-runtime/main/tools/deskdive/ma-desktop-bridge.mjs" -OutFile $AgentPath
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/vippr90/ma-ai-agent-runtime/main/tools/deskdive/resident-daemon.mjs" -OutFile $ResidentDaemonPath
if (-not (Test-Path -LiteralPath $ResidentDaemonPath)) { throw "DeskDive resident daemon module download failed." }
$AgentSha256 = (Get-FileHash -LiteralPath $AgentPath -Algorithm SHA256).Hash.ToLowerInvariant()

Write-Host "[5/7] Securing or creating the paired device token..."
$deviceToken = $null
if (Test-Path -LiteralPath $TokenPath) {
    $encryptedToken = (Get-Content -LiteralPath $TokenPath -Raw).Trim()
    $secureToken = ConvertTo-SecureString -String $encryptedToken
    $tokenPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    try { $deviceToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPtr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPtr) }
} else {
    $secureCode = Read-Host "Paste the one-time MA pairing code" -AsSecureString
    $codePtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureCode)
    try { $pairCode = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($codePtr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($codePtr) }

    # Secure console paste may include control characters; remove them before
    # building an HTTP header and validate the one-time code format.
    $pairCode = -join ($pairCode.ToCharArray() | Where-Object {
        $charCode = [int]$_
        $charCode -ge 33 -and $charCode -le 126
    })
    if ($pairCode -notmatch '^ma_pair_[a-f0-9]{32}$') {
        $pairCode = $null
        throw "The pairing code format is invalid. Copy the full code again without quotes."
    }

    try {
        $pairResponse = Invoke-RestMethod -Method Post -Uri "$WorkerBase/api/desktop-bridge/pair" -Headers @{ Authorization = "Bearer $pairCode" } -ContentType "application/json" -Body (@{ name = $env:COMPUTERNAME } | ConvertTo-Json -Compress)
    } catch {
        $detail = ($_.Exception.Message -replace '[\x00-\x1F\x7F]', ' ').Trim()
        throw "Cloud pairing request failed. The code may be expired or already used. No token was saved. Details: $detail"
    } finally {
        $pairCode = $null
    }
    $deviceToken = $pairResponse.token
    if (-not $deviceToken) { throw "Cloud pairing did not return a device token." }
    $secureToken = ConvertTo-SecureString -String $deviceToken -AsPlainText -Force
    $encryptedToken = ConvertFrom-SecureString -SecureString $secureToken
    Set-Content -LiteralPath $TokenPath -Value $encryptedToken -Encoding ASCII
}

Write-Host "[6/7] Registering the per-user auto-start task..."
$runnerTemplate = @'
$ErrorActionPreference = "Stop"
$Root = __ROOT__
$TokenPath = __TOKEN_PATH__
$NodeExe = __NODE_EXE__
$AgentPath = __AGENT_PATH__
$DeskDiveExe = __DESKDIVE_EXE__
$UiaHelperPath = __UIA_HELPER_PATH__
$LogPath = __LOG_PATH__

function Write-BridgeLog([string]$Message) {
    $stamp = Get-Date -Format "yyyy-MM-ddTHH:mm:ss.fffK"
    Add-Content -LiteralPath $LogPath -Value "[$stamp] $Message"
}

try {
    $encryptedToken = (Get-Content -LiteralPath $TokenPath -Raw -ErrorAction Stop).Trim()
    $secureToken = ConvertTo-SecureString -String $encryptedToken -ErrorAction Stop
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    try { $deviceToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    if ([string]::IsNullOrWhiteSpace($deviceToken)) { throw "Device token decrypted to an empty value." }
} catch {
    Write-BridgeLog ("FATAL: unable to load the DPAPI device token: " + $_.Exception.Message)
    throw
}

$env:MA_DESKTOP_BRIDGE_URL = "https://ma-cloud-workspace.vippr90.workers.dev"
$env:MA_DESKTOP_BRIDGE_TOKEN = $deviceToken
$env:DESKDIVE_BIN = $DeskDiveExe
$env:MA_UIA_HELPER = $UiaHelperPath
$env:MA_UIA_POWERSHELL = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$env:MA_DESKTOP_BRIDGE_AGENT_SHA256 = "__AGENT_SHA256__"
Write-BridgeLog "Supervisor started; agent SHA-256=$env:MA_DESKTOP_BRIDGE_AGENT_SHA256"

# Keep the scheduled task alive even if Node exits unexpectedly. Each restart
# is recorded with its exit code; a delay prevents a rapid crash/restart loop.
while ($true) {
    try {
        if (-not (Test-Path -LiteralPath $NodeExe)) { throw "Node executable not found: $NodeExe" }
        if (-not (Test-Path -LiteralPath $AgentPath)) { throw "Bridge agent not found: $AgentPath" }
        Write-BridgeLog "Starting MA Desktop Bridge agent."
        & $NodeExe $AgentPath *>> $LogPath
        $agentExitCode = $LASTEXITCODE
        Write-BridgeLog "Agent process exited with code $agentExitCode; restarting in 10 seconds."
    } catch {
        Write-BridgeLog ("Agent launch failure: " + $_.Exception.Message + "; retrying in 10 seconds.")
    }
    Start-Sleep -Seconds 10
}
'@
$runner = $runnerTemplate.Replace("__ROOT__", (ConvertTo-PSLiteral $Root)).Replace("__TOKEN_PATH__", (ConvertTo-PSLiteral $TokenPath)).Replace("__NODE_EXE__", (ConvertTo-PSLiteral $NodeExe)).Replace("__AGENT_PATH__", (ConvertTo-PSLiteral $AgentPath)).Replace("__DESKDIVE_EXE__", (ConvertTo-PSLiteral $DeskDiveExe)).Replace("__UIA_HELPER_PATH__", (ConvertTo-PSLiteral $UiaHelperPath)).Replace("__LOG_PATH__", (ConvertTo-PSLiteral (Join-Path $LogDir "agent.log"))).Replace("__AGENT_SHA256__", $AgentSha256)
Set-Content -LiteralPath $RunnerPath -Value $runner -Encoding UTF8

$currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$actionArgs = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $RunnerPath + '"'
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument $actionArgs
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
$principal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Seconds 0)
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null

Write-Host "[7/7] Starting the bridge and checking the cloud connection..."
Start-ScheduledTask -TaskName $TaskName
Start-Sleep -Seconds 3
$taskState = (Get-ScheduledTask -TaskName $TaskName).State
if ($taskState -ne "Running") { throw "The Windows task did not stay running. Check $LogDir for agent.log." }
$probeHeaders = @{ Authorization = "Bearer $deviceToken" }
try {
    $null = Invoke-RestMethod -Method Get -Uri "$WorkerBase/api/desktop-bridge/agent/next" -Headers $probeHeaders
} catch {
    throw "The local task was created, but MA Cloud did not accept the device token. Check the task and pairing state."
}
Write-Host ""
Write-Host "MA DeskDive Cloud Bridge has been installed for this Windows user."
Write-Host "Task: $TaskName"
Write-Host "Node.js: $nodeVersion"
Write-Host "Device token: stored with Windows DPAPI (not displayed)."
Write-Host "Logs: $(Join-Path $LogDir 'agent.log')"
Write-Host "The bridge starts at Windows sign-in and reconnects automatically."
Write-Host "This is an outbound HTTPS connection; no inbound PC port is opened."
