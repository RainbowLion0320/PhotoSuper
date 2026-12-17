# This runs only against a freshly generated, isolated installer (see
# setup-lifecycle.js). No production product, association or link is targeted.
param([Parameter(Mandatory)][ValidatePattern('^PhotoSuper-Test-[a-f0-9]{12}$')][string]$Identity)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$qa = Join-Path $repo ('output\' + $Identity)
$data = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $qa 'identity.json') | ConvertFrom-Json
$profileRoot = [Environment]::GetFolderPath('LocalApplicationData')
$local = Join-Path $profileRoot $Identity
$extra = $local + '-Custom'
$default = Join-Path $local 'Desktop'
$custom = Join-Path (Join-Path $extra $data.custom) $Identity
$reg = 'HKCU:\Software\' + $Identity + '\Install'
$arp = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
$portable = Join-Path $repo 'build\PhotoSuper-Windows-x64'
$published = Join-Path $qa 'PhotoSuper-Windows-x64.exe'
$future = Join-Path $qa 'later\PhotoSuper-Windows-x64.exe'
$legacy = Join-Path $qa 'prior\bin\PhotoSuper-Windows-x64.msi'
$nuget = if ($env:NUGET_PACKAGES) { $env:NUGET_PACKAGES } else { Join-Path $env:USERPROFILE '.nuget\packages' }
$wix = Join-Path $nuget 'wixtoolset.sdk\5.0.2\tools\net472\x64\wix.exe'
$source = Join-Path $qa 'sample.psd'
$project = Join-Path $default 'My Project.psd'
$draft = Join-Path $local 'Recovery\draft.psd'
$preference = Join-Path $local 'Preferences.json'
$testLog = Join-Path $qa 'cycle.txt'

function Assert-SetupCycle([bool]$ok, [string]$message) {
    if (-not $ok) { throw $message }
}
function Get-FileDigest([string]$path) {
    (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash
}
function Get-ProductEntries {
    Get-ChildItem -LiteralPath $arp | Get-ItemProperty | Where-Object DisplayName -eq $Identity
}
function Write-TestResult([string]$message) {
    Add-Content -LiteralPath $testLog -Encoding UTF8 -Value $message
    Write-Output $message
}
function Assert-Kept {
    Assert-SetupCycle ((Get-FileDigest $source) -eq (Get-FileDigest $project)) 'Artwork changed'
    Assert-SetupCycle ((Get-FileDigest $source) -eq (Get-FileDigest $draft)) 'Draft changed'
    Assert-SetupCycle ([IO.File]::ReadAllText($preference) -ceq '{"theme":"dark"}') 'Preferences changed'
}
function Assert-Removed {
    Assert-Kept
    Assert-SetupCycle (@(Get-ProductEntries).Count -eq 0) 'Orphan entry in Installed apps'
    Assert-SetupCycle (-not (Test-Path -LiteralPath $reg)) 'Orphan setup record'
    Assert-SetupCycle (-not (Test-Path -LiteralPath ('HKCU:\Software\' + $Identity + '\Classes\Applications\PhotoSuper.exe'))) 'Orphan Open With record'
    foreach ($file in Get-ChildItem -LiteralPath $portable -File) {
        foreach ($dir in $default, $custom) {
            Assert-SetupCycle (-not (Test-Path -LiteralPath (Join-Path $dir $file.Name))) "Orphan file $($file.Name)"
        }
    }
    Assert-SetupCycle (@(Get-ChildItem -LiteralPath $local -File -Filter '*.lnk' -Recurse).Count -eq 0) 'Orphan links'
}
function Assert-Installed([string]$expected, [string]$version, [bool]$shortcut) {
    Assert-Kept
    $entries = @(Get-ProductEntries)
    Assert-SetupCycle ($entries.Count -eq 1 -and $entries[0].DisplayVersion -eq $version) 'Expected one current entry in Installed apps'
    $props = Get-ItemProperty -LiteralPath $reg
    Assert-SetupCycle ($props.Directory.TrimEnd('\') -eq $expected -and $props.Version -eq $version) 'Install path or version changed'
    $files = @(Get-ChildItem -LiteralPath $portable -File)
    Assert-SetupCycle ($files.Count -eq 10) 'Expected 10 editor files'
    foreach ($item in $files) {
        Assert-SetupCycle ((Get-FileDigest $item.FullName) -eq (Get-FileDigest (Join-Path $expected $item.Name))) "Mismatch: $($item.Name)"
    }
    $link = $Identity + '.lnk'
    Assert-SetupCycle (Test-Path -LiteralPath (Join-Path $local ('TestPrograms\' + $link))) 'Start menu link missing'
    Assert-SetupCycle ((Test-Path -LiteralPath (Join-Path $local ('TestDesktop\' + $link))) -eq $shortcut) 'Desktop link not as requested'
    $cmd = (Get-Item -LiteralPath ('HKCU:\Software\' + $Identity + '\Classes\Applications\PhotoSuper.exe\shell\open\command')).GetValue('')
    Assert-SetupCycle ($cmd -ceq ('"' + $expected + '\PhotoSuper.exe" "%1"')) 'Open With target changed'
    Write-TestResult "One entry, version $version, 10 identical files, desktop shortcut $shortcut, Open With and user files checked"
}
function Invoke-SetupStep([string]$name, [string]$action, [string]$exe, [string]$mode = '', [int]$expected = 0) {
    $env:PHOTOSUPER_TEST_ACTION = $action
    $binary = $exe
    $switch = ''
    if ($mode -in 'modify','uninstall') {
        $entries = @(Get-ProductEntries)
        Assert-SetupCycle ($entries.Count -eq 1) 'Expected a unique Registered apps entry'
        $command = if ($mode -eq 'modify') { $entries[0].ModifyPath } else { $entries[0].UninstallString }
        Assert-SetupCycle ($command -match ('^"([^"]+)" +[/-]' + $mode + '$')) 'Invalid maintenance command'
        $binary = $Matches[1]
        $engine = Join-Path (Split-Path -Parent $exe) 'engine.exe'
        Assert-SetupCycle ((Get-FileDigest $binary) -eq (Get-FileDigest $engine)) 'Unexpected cached maintenance engine'
        $switch = '-' + $mode
    } elseif ($mode -eq 'quiet') { $switch = '-quiet' }
    elseif ($mode -eq 'quiet-remove') { $switch = '-quiet -uninstall' }
    $log = Join-Path $qa ($name + '.log')
    $process = Start-Process -FilePath $binary -ArgumentList ($switch + ' -norestart -log "' + $log + '"') -WindowStyle Hidden -PassThru
    Assert-SetupCycle ($process.WaitForExit(240000)) "Timeout in $name. Inspect $log"
    Assert-SetupCycle (($process.ExitCode -band 65535) -eq $expected) "Failed $name ($($process.ExitCode)), see $log"
    if ($expected -eq 0) {
        Assert-SetupCycle (-not (Select-String -LiteralPath $log -Pattern 'w350:|Test failed:|e000: Error' -Quiet)) "Unexpected engine error in $log"
    }
    Write-TestResult "$name returned $expected"
}

Assert-SetupCycle ($data.root -ceq $Identity -and $data.custom -match '^[\p{L} ]+$') 'Bad isolated identity'
Assert-SetupCycle (@(Get-ProductEntries).Count -eq 0) 'Existing product'
foreach ($path in $local, $extra, $reg, $testLog) {
    Assert-SetupCycle (-not (Test-Path -LiteralPath $path)) 'Use a fresh test identity'
}
foreach ($file in $published, $future, $legacy) {
    $digest = (Get-Content -LiteralPath ($file + '.sha256') -Raw).Split(' ')[0]
    Assert-SetupCycle ((Get-FileDigest $file) -eq $digest) 'Test bundle hash mismatch'
    if ($file -ne $legacy) {
        $base = Split-Path -Parent $file
        $manifestDir = Join-Path $base 'ba'
        & $wix burn detach $file -engine (Join-Path $base 'engine.exe')
        Assert-SetupCycle ($LASTEXITCODE -eq 0) 'Cannot read engine'
        & $wix burn extract $file -oba $manifestDir
        Assert-SetupCycle ($LASTEXITCODE -eq 0) 'Cannot read manifest'
        $meta = ([xml][IO.File]::ReadAllText((Join-Path $manifestDir 'manifest.xml'))).BurnManifest
        $code = if ($file -eq $published) { $data.currentCode } else { $data.nextCode }
        Assert-SetupCycle ($meta.Registration.Arp.DisplayName -ceq $Identity -and
            $meta.Chain.MsiPackage.ProductCode -eq ('{' + $code + '}') -and
            $meta.Chain.MsiPackage.UpgradeCode -ne '{3F712D5E-7222-49CC-95DE-6077C4AC45DF}') 'Unexpected product identity'
    }
}

$install = New-Object -ComObject WindowsInstaller.Installer
$install.UILevel = 2
$inspect = $install.OpenPackage($legacy, 1)
Assert-SetupCycle ($inspect.Property('ProductName') -ceq $Identity -and
    $inspect.Property('ProductCode') -eq ('{' + $data.legacyCode + '}') -and
    $inspect.Property('UpgradeCode') -ne '{3F712D5E-7222-49CC-95DE-6077C4AC45DF}') 'Unexpected legacy MSI'
[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($inspect)
[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($install)
$log = Join-Path $qa 'prior.log'
$prior = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\msiexec.exe') -WindowStyle Hidden -Wait -PassThru -ArgumentList ('/i "' + $legacy + '" /qn /norestart /L*v "' + $log + '"')
Assert-SetupCycle ($prior.ExitCode -eq 0 -and (Get-ItemProperty -LiteralPath $reg).Directory.TrimEnd('\') -eq $default) 'Cannot seed original editor'
New-Item -ItemType Directory -Path (Split-Path -Parent $draft) | Out-Null
[IO.File]::Copy($source, $project)
[IO.File]::Copy($source, $draft)
[IO.File]::WriteAllText($preference, '{"theme":"dark"}')
Invoke-SetupStep 'legacy-update' 'update' $published
Assert-Installed $default $data.version $false
Invoke-SetupStep 'cancel-manage' 'cancel' $published 'modify'
Invoke-SetupStep 'cancel-removal' 'dismiss' $published 'uninstall' 1602
Assert-Installed $default $data.version $false
Remove-Item -LiteralPath (Join-Path $default 'README.txt')
Invoke-SetupStep 'restore-file' 'repair' $published 'modify'
Assert-Installed $default $data.version $false
Invoke-SetupStep 'remove-first' 'remove' $published 'uninstall'
Assert-Removed

$foreign = Join-Path $default 'README.txt'
[IO.File]::WriteAllText($foreign, 'another application')
Invoke-SetupStep 'conflicting-directory' 'blocked' $published
Assert-SetupCycle ([IO.File]::ReadAllText($foreign) -ceq 'another application') 'Foreign file overwritten'
Remove-Item -LiteralPath $foreign
Invoke-SetupStep 'abort-setup' 'abort' $published '' 1602
Assert-Removed
Invoke-SetupStep 'default-install' 'install' $published
Assert-Installed $default $data.version $false
Invoke-SetupStep 'unattended-cleanup' 'quiet' $published 'quiet-remove'
Assert-Removed

Invoke-SetupStep 'custom-install' 'custom' $published
Assert-Installed $custom $data.version $true
Remove-Item -LiteralPath (Join-Path $custom 'PhotoSuper.exe')
Invoke-SetupStep 'restore-editor' 'repair' $published 'modify'
Assert-Installed $custom $data.version $true
Invoke-SetupStep 'in-place-upgrade' 'update' $future
Assert-Installed $custom $data.next $true
Invoke-SetupStep 'downgrade-guard' 'older' $published
Assert-Installed $custom $data.next $true
Invoke-SetupStep 'remove-upgrade' 'remove' $future 'uninstall'
Assert-Removed

# Save only our own test results. Unknown content prevents directory removal.
$reports = Join-Path $qa 'screens'
New-Item -ItemType Directory -Path $reports | Out-Null
$screenDir = Join-Path $local 'Reports'
foreach ($result in Get-ChildItem -LiteralPath $screenDir -File) {
    if ($result.Name -eq 'steps.txt' -or $result.Name -match '^[a-z]+-[A-Za-z]+\.png$') {
        [IO.File]::Copy($result.FullName, (Join-Path $reports $result.Name))
        Remove-Item -LiteralPath $result.FullName
    }
}
Remove-Item -LiteralPath $project, $draft, $preference
foreach ($dir in $default, (Split-Path -Parent $draft), $screenDir, $local, $custom, (Split-Path -Parent $custom), $extra) {
    if (Test-Path -LiteralPath $dir) { [IO.Directory]::Delete($dir, $false) }
}
Write-TestResult 'Passed: upgrade, repair, cancellation, custom paths, maintenance, downgrade guard, uninstall and retained files'
