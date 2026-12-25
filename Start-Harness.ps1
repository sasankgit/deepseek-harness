param([switch]$Share)

$ErrorActionPreference = 'Stop'

$currentIdentity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($currentIdentity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $PSCommandPath + '"'
    if ($Share) {
        $process = Start-Process -FilePath (Get-Process -Id $PID).Path -ArgumentList "$arguments -Share" -Verb RunAs -Wait -PassThru
        exit $process.ExitCode
    }
    Start-Process -FilePath (Get-Process -Id $PID).Path -ArgumentList $arguments -Verb RunAs
    exit
}

$root = $PSScriptRoot
$env:DSH_HOME = Join-Path $root '.dsh'
$env:PATH = (Join-Path $root 'tools') + ';' + $env:PATH
$urlFile = Join-Path $env:DSH_HOME 'web-url.txt'
$bindAddress = '127.0.0.1'
$webOptions = @()
if ($Share) {
    $wifi = Get-NetIPConfiguration | Where-Object {
        $_.NetAdapter.NdisPhysicalMedium -eq 9 -and $_.IPv4DefaultGateway
    } | Select-Object -First 1
    $address = $wifi.IPv4Address | Select-Object -First 1
    if (-not $address) { throw 'Connect this PC to Wi-Fi before starting the shared Harness.' }
    $bindAddress = $address.IPAddress
    $webOptions = @('--host', $bindAddress, '--no-open')
    if (Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 3081 -State Listen -ErrorAction SilentlyContinue) {
        throw 'Stop the localhost Harness before starting the shared Harness.'
    }
}
$loginUrlPattern = 'http://' + [regex]::Escape($bindAddress) + ':3081/\?token=[A-Za-z0-9_-]+'

function Show-SharedLoginUrl([string]$url) {
    Write-Host 'Open this full sign-in URL in each browser on the same Wi-Fi.'
    Write-Host $url
}

if (-not $Share) {
    $trayScript = Join-Path $root 'Tray-Harness.ps1'

    if (-not (Test-Path -LiteralPath $trayScript)) {
        throw "Harness tray monitor not found: $trayScript"
    }
    $powershellExe = (Get-Command powershell.exe).Source
    $trayArguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $trayScript + '"'
    Start-Process -FilePath $powershellExe -ArgumentList $trayArguments -WindowStyle Hidden | Out-Null
}

if ($Share) {
    $ruleName = "DeepSeekHarness-WiFi-$bindAddress"
    if (-not (Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue)) {
        New-NetFirewallRule -Name $ruleName -DisplayName 'DeepSeek Harness Wi-Fi' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3081 -LocalAddress $bindAddress -RemoteAddress LocalSubnet -InterfaceAlias $wifi.InterfaceAlias | Out-Null
    }
}

$listener = New-Object System.Net.Sockets.TcpClient
$portIsBusy = $false
try {
    $listener.Connect($bindAddress, 3081)
    $portIsBusy = $true
}
catch [System.Net.Sockets.SocketException] {
    $portIsBusy = $false
}
finally {
    $listener.Dispose()
}

if ($portIsBusy) {
    if (Test-Path -LiteralPath $urlFile) {
        $existingUrl = (Get-Content -LiteralPath $urlFile -Raw).Trim()
        if ($existingUrl -match "^$loginUrlPattern$") {
            try {
                Invoke-WebRequest -Uri $existingUrl -UseBasicParsing -TimeoutSec 5 | Out-Null
                Write-Host "Harness is already running: $existingUrl"
                if ($Share) { Show-SharedLoginUrl $existingUrl }
                else { Start-Process $existingUrl }
                exit 0
            }
            catch {
                throw "Port 3081 is occupied, but the recorded Harness URL did not respond: $($_.Exception.Message)"
            }
        }
    }
    throw "Port 3081 is already in use and no valid Harness URL is recorded in $urlFile."
}

$pnpmCommand = Get-Command pnpm -ErrorAction SilentlyContinue
if (-not $pnpmCommand) {
    $pnpmFallback = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback'
    if (Test-Path -LiteralPath (Join-Path $pnpmFallback 'pnpm.cmd')) {
        $env:PATH = $pnpmFallback + ';' + $env:PATH
        $pnpmCommand = Get-Command pnpm -ErrorAction SilentlyContinue
    }
}
if (-not $pnpmCommand) {
    throw 'pnpm was not found. Install pnpm or add it to PATH, then relaunch the harness.'
}

$env:LM_STUDIO_API_KEY = if ($env:LM_STUDIO_API_KEY) { $env:LM_STUDIO_API_KEY } else { 'lm-studio' }

$firecrawlFile = Join-Path $root 'firecrawl.env'
if (-not (Test-Path -LiteralPath $firecrawlFile)) {
    throw "Firecrawl key file missing: $firecrawlFile"
}
$firecrawlKey = (Get-Content -LiteralPath $firecrawlFile -Raw).Trim()
if ($firecrawlKey -match '^(?:FIRECRAWL_API_KEY|FIRECRAWL_KEY)=(.*)$') {
    $firecrawlKey = $Matches[1].Trim().Trim('"').Trim("'")
}
if (-not $firecrawlKey.StartsWith('fc-')) {
    throw 'firecrawl.env must contain a Firecrawl API key, either as a raw value or FIRECRAWL_API_KEY=value.'
}
$env:FIRECRAWL_API_KEY = $firecrawlKey

if (-not $env:NGROK_API_KEY) {
    $ngrokFile = Join-Path $root 'ngrok.env'
    if (Test-Path -LiteralPath $ngrokFile) {
        $ngrokKey = (Get-Content -LiteralPath $ngrokFile -Raw).Trim()
        if ($ngrokKey -match '^NGROK_API_KEY=(.*)$') {
            $ngrokKey = $Matches[1].Trim().Trim('"').Trim("'")
        }
        if ($ngrokKey) { $env:NGROK_API_KEY = $ngrokKey }
    }
}

Push-Location $root
try {
    $previousErrorActionPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $pnpmCommand.Source dsh web --port 3081 @webOptions 2>&1 | ForEach-Object {
            $line = "$_"
            Write-Output $line
            if ($line -match $loginUrlPattern) {
                $loginUrl = $Matches[0]
                [System.IO.File]::WriteAllText($urlFile, $loginUrl)
                if ($Share) { Show-SharedLoginUrl $loginUrl }
            }
        }
        $launcherExitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousErrorActionPreference
    }
    if ($launcherExitCode -ne 0) { exit $launcherExitCode }
}
finally {
    Pop-Location
}
