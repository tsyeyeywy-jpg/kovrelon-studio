param([switch]$ComputerUser6,[switch]$AgentRuntime,[switch]$LocalSearch,[switch]$SearchFix,[switch]$Reliability)
$ErrorActionPreference = 'Stop'
$output = if ($Reliability) {'release-reliability'} elseif ($SearchFix) {'release-search-fix'} elseif ($LocalSearch) {'release-search'} elseif ($AgentRuntime) {'release-agent'} elseif ($ComputerUser6) {'release-cu6'} else {'release-studio'}
Push-Location -LiteralPath $PSScriptRoot
try {
    if (!(Get-Command cargo -ErrorAction SilentlyContinue) -and (Test-Path 'data\rust-tools\cargo\bin\cargo.exe')) {
        $env:RUSTUP_HOME = Join-Path $PSScriptRoot 'data\rust-tools\rustup'
        $env:CARGO_HOME = Join-Path $PSScriptRoot 'data\rust-tools\cargo'
        $env:Path = "$env:CARGO_HOME\bin;$PSScriptRoot\data\rust-tools\mingw64\bin;$env:Path"
    }
    function Invoke-StudioBuildStep {
        param([string]$Tool, [Parameter(ValueFromRemainingArguments)] [string[]]$Arguments)
        & $Tool @Arguments
        if ($LASTEXITCODE -ne 0) { throw "Build failed ($LASTEXITCODE) $Tool $Arguments" }
    }
    Invoke-StudioBuildStep cargo build --manifest-path native/Cargo.toml --release --locked
    Invoke-StudioBuildStep npm.cmd run build
    Set-Location desktop
    Invoke-StudioBuildStep node scripts/stage.mjs --studio --no-build
    Copy-Item -LiteralPath src,build,scripts,package.json -Destination studio-pack -Recurse -Force
    $electronVersion = (Get-Content node_modules/electron/package.json -Raw | ConvertFrom-Json).version
    Set-Location studio-pack
    Invoke-StudioBuildStep ../node_modules/.bin/electron-builder.cmd --win --x64 --dir "--config.directories.output=../$output" "--config.electronVersion=$electronVersion" --config.electronDist=../node_modules/electron/dist
    Set-Location ..
    if ($Reliability) { Invoke-StudioBuildStep node scripts/installer.mjs --reliability --fast }
    elseif ($SearchFix) { Invoke-StudioBuildStep node scripts/installer.mjs --search-fix --fast }
    elseif ($LocalSearch) { Invoke-StudioBuildStep node scripts/installer.mjs --search --fast }
    elseif ($AgentRuntime) { Invoke-StudioBuildStep node scripts/installer.mjs --agent --fast }
    elseif ($ComputerUser6) { Invoke-StudioBuildStep node scripts/installer.mjs --cu6 --fast }
    else { Invoke-StudioBuildStep node scripts/installer.mjs --studio --fast }
} finally {
    Pop-Location
}
