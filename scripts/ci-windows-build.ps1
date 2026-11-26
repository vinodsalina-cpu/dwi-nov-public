$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$started = [DateTime]::UtcNow
$report = (New-Item -ItemType Directory -Force (Join-Path $PWD 'reports/win32-x64')).FullName
$csv = Join-Path $report 'vm-resources.csv'
$scratch = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $scratch | Out-Null
$stopFile = Join-Path $scratch 'stop-sampling'

$processors = @(Get-CimInstance Win32_Processor)
$system = Get-CimInstance Win32_ComputerSystem
$os = Get-CimInstance Win32_OperatingSystem
$disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$($PWD.Drive.Name):'"
$metadata = [ordered]@{
    processors = @($processors | Select-Object Name, Manufacturer, Architecture, NumberOfLogicalProcessors)
    logical_processors = $system.NumberOfLogicalProcessors
    ram_bytes = [long]$system.TotalPhysicalMemory
    visible_ram_bytes = [long]$os.TotalVisibleMemorySize * 1KB
    os = $os.Caption
    os_version = $os.Version
    os_architecture = $os.OSArchitecture
    workspace_disk_bytes = $disk.Size
    workspace_disk_free_start_bytes = $disk.FreeSpace
    start_utc = $started.ToString('o')
    sample_interval_seconds = 5
    source_commit = $env:CI_COMMIT_SHA
    resources_scope = 'Windows VM totals during job script, including the OS and sampler'
}
$metadata | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $report 'vm-environment.json')
Write-Host ($metadata | ConvertTo-Json -Depth 4 -Compress)
if (!$processors.Count -or ($processors | Where-Object { $_.Manufacturer -ne 'GenuineIntel' -or $_.Architecture -ne 9 })) {
    throw 'This job requires a Windows x64 VM reporting an Intel CPU. The build did not start.'
}
if ($metadata.ram_bytes -lt 2GB) {
    throw 'This job requires at least 2 GiB of RAM. The build did not start.'
}

$logger = Start-Job -ArgumentList $csv, $stopFile, $metadata.visible_ram_bytes -ScriptBlock {
    param($path, $stop, $visibleRam)
    $ErrorActionPreference = 'Stop'
    function Record-Sample {
        $cpu = Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'"
        $memory = Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory
        $disk = Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'" -ErrorAction SilentlyContinue
        if ($null -eq $cpu.PercentProcessorTime -or $null -eq $memory.AvailableBytes) {
            throw 'Windows CPU or memory counters are unavailable.'
        }
        $network = @(Get-CimInstance Win32_PerfFormattedData_Tcpip_NetworkInterface -ErrorAction SilentlyContinue)
        [pscustomobject]@{
            timestamp_utc = [DateTime]::UtcNow.ToString('o')
            cpu_percent = $cpu.PercentProcessorTime
            ram_used_bytes = $visibleRam - [long]$memory.AvailableBytes
            ram_available_bytes = $memory.AvailableBytes
            disk_read_bytes_per_second = $disk.DiskReadBytesPersec
            disk_write_bytes_per_second = $disk.DiskWriteBytesPersec
            network_received_bytes_per_second = $(if ($network.Count) {
                ($network | Measure-Object -Property BytesReceivedPersec -Sum).Sum
            })
            network_sent_bytes_per_second = $(if ($network.Count) {
                ($network | Measure-Object -Property BytesSentPersec -Sum).Sum
            })
        } | Export-Csv -LiteralPath $path -NoTypeInformation -Append
    }
    Record-Sample
    while (!(Test-Path -LiteralPath $stop)) {
        Start-Sleep -Seconds 5
        Record-Sample
    }
}

try {
    for ($attempt = 0; $attempt -lt 20 -and !(Test-Path -LiteralPath $csv); $attempt++) {
        if ($logger.State -in @('Failed', 'Stopped', 'Completed')) { break }
        Start-Sleep -Seconds 1
    }
    if (!(Test-Path -LiteralPath $csv)) {
        throw 'VM sampling could not start. The build did not start.'
    }
    $version = '22.23.5'
    $nodeZip = Join-Path $scratch 'node.zip'
    Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/v$version/node-v$version-win-x64.zip" -OutFile $nodeZip
    if ((Get-FileHash $nodeZip).Hash -ne '4a191082e9706866830379d577d2cc8a50c776fcd9436a8d061b063ed0d9a0e3') {
        throw 'Unexpected Node.js archive digest.'
    }
    Expand-Archive -LiteralPath $nodeZip -DestinationPath $scratch
    $env:Path = (Join-Path $scratch "node-v$version-win-x64") + ';' + $env:Path
    & node -p "JSON.stringify({version:process.version, platform:process.platform, arch:process.arch})"
    if ($LASTEXITCODE -ne 0) { throw 'Native Node.js startup failed.' }
    & corepack.cmd enable --install-directory (Join-Path $scratch "node-v$version-win-x64") pnpm
    if ($LASTEXITCODE -ne 0) { throw 'Could not enable the pinned pnpm version.' }
    & pnpm.cmd install --frozen-lockfile --ignore-scripts
    if ($LASTEXITCODE -ne 0) { throw 'Locked dependency installation failed.' }
    $failures = @()
    foreach ($suite in @('test:project-context', 'test:review')) {
        & pnpm.cmd run $suite
        if ($LASTEXITCODE -ne 0) { $failures += $suite }
    }

    if ($env:DWI_WINDOWS_PACKAGE -eq 'true') {
        $assetZip = Join-Path $scratch 'modernbert-v13.zip'
        $uri = "$env:CI_API_V4_URL/projects/$env:CI_PROJECT_ID/packages/generic/dwi-modernbert/v13/modernbert-v13.zip"
        # curl drops basic credentials on cross-host redirects to object storage.
        & curl.exe --fail --silent --show-error --location --user "gitlab-ci-token:$env:CI_JOB_TOKEN" --output $assetZip $uri
        if ($LASTEXITCODE -ne 0) { throw 'Could not download the private v13 model package.' }
        if ((Get-FileHash $assetZip).Hash -ne '8788876e7dde50f4ea054f8e1a50d40da4e07fc01ee2f9348238d277f6cd0178') {
            throw 'Unexpected ModernBERT archive digest.'
        }
        Expand-Archive -LiteralPath $assetZip -DestinationPath $scratch
        $env:DWI_BUILD_CHECKPOINT = $scratch
        $env:DWI_ONNX_GRAPHS = Join-Path $scratch 'graphs'
        $vsix = Join-Path $report 'dwi-nov-win32-x64.vsix'
        & pnpm.cmd exec vsce package --target win32-x64 --allow-missing-repository --no-rewrite-relative-links --out $vsix
        if ($LASTEXITCODE -ne 0) { throw 'Windows VSIX packaging failed.' }
        $hash = (Get-FileHash $vsix).Hash.ToLowerInvariant()
        "$hash  dwi-nov-win32-x64.vsix" | Set-Content (Join-Path $report 'vsix.sha256')
        Write-Host "Windows VSIX SHA-256 $hash"
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $installed = Join-Path $scratch 'unpacked-vsix'
        [IO.Compression.ZipFile]::ExtractToDirectory($vsix, $installed)
        & node scripts/ci-windows-inference.cjs (Join-Path $installed 'extension') $report
        if ($LASTEXITCODE -ne 0) { $failures += 'packaged native inference' }
        & node test/windows-project-prompts.cjs (Join-Path $installed 'extension') $report $scratch
        if ($LASTEXITCODE -ne 0) { $failures += 'VS Code prompt scenarios' }
    }
    if ($failures.Count) { throw ('Failed Windows checks: ' + ($failures -join ', ')) }
}
finally {
    New-Item -ItemType File -Force $stopFile | Out-Null
    $done = Wait-Job $logger -Timeout 15
    if (!$done) {
        Write-Warning 'The resource sampler did not stop within 15 seconds.'
        Stop-Job $logger
    }
    $loggerState = $logger.State
    Receive-Job $logger -ErrorAction Continue
    Remove-Job $logger -Force
    Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue

    if (Test-Path -LiteralPath $csv) {
        $samples = @(Import-Csv -LiteralPath $csv)
        $summary = [ordered]@{
            samples = $samples.Count
            sampler_state = $loggerState
            script_seconds = [Math]::Round(([DateTime]::UtcNow - $started).TotalSeconds, 2)
            peak_cpu_percent = ($samples | ForEach-Object { [double]$_.cpu_percent } | Measure-Object -Maximum).Maximum
            mean_cpu_percent = [Math]::Round(($samples | ForEach-Object { [double]$_.cpu_percent } | Measure-Object -Average).Average, 2)
            peak_ram_used_bytes = ($samples | ForEach-Object { [long]$_.ram_used_bytes } | Measure-Object -Maximum).Maximum
            workspace_disk_free_end_bytes = (Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$($PWD.Drive.Name):'").FreeSpace
        }
        $summary | ConvertTo-Json | Set-Content (Join-Path $report 'vm-resource-summary.json')
        Write-Host ($summary | ConvertTo-Json -Compress)
    }
}
if ($loggerState -ne 'Completed') { throw 'VM resource sampling was interrupted.' }
