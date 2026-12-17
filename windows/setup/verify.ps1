# Inspect Windows Installer's database and a local administrative image.
# No installation or association changes are made to this computer.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$base = Join-Path $root 'build\PhotoSuper-Windows-x64'
$package = Join-Path $root 'build\installer\bin\PhotoSuper-Windows-x64.msi'
$bundle = $base + '.exe'
$portable = $base + '.zip'

function Assert-Setup([bool]$condition, [string]$message) {
    if (-not $condition) { throw $message }
}

function Get-SetupHash([IO.Stream]$source) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($source)).Replace('-', '') }
    finally { $source.Dispose(); $sha.Dispose() }
}

foreach ($file in $package, $portable, $bundle) {
    $parts = (Get-Content -LiteralPath ($file + '.sha256') -Raw).Trim() -split '  '
    Assert-Setup ($parts[0] -eq (Get-SetupHash ([IO.File]::OpenRead($file))) -and
        $parts[1] -ceq [IO.Path]::GetFileName($file)) "Checksum mismatch in $file"
}

$dir = Join-Path $root ('output\installer-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
$expectedVersion = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$nuget = if ($env:NUGET_PACKAGES) { $env:NUGET_PACKAGES } else { Join-Path $env:USERPROFILE '.nuget\packages' }
$wix = Join-Path $nuget 'wixtoolset.sdk\5.0.2\tools\net472\x64\wix.exe'
$ux = Join-Path $dir 'Bootstrap'
$payload = Join-Path $dir 'Payload'
& $wix burn extract $bundle -oba $ux -o $payload
Assert-Setup ($LASTEXITCODE -eq 0) 'Cannot extract EXE'
$embedded = Join-Path $payload 'WixAttachedContainer\PhotoSuper-Windows-x64.msi'
Assert-Setup ((Get-SetupHash ([IO.File]::OpenRead($embedded))) -ceq (Get-SetupHash ([IO.File]::OpenRead($package)))) 'EXE and MSI differ'
$package = $embedded
$meta = ([xml][IO.File]::ReadAllText((Join-Path $ux 'manifest.xml'))).BurnManifest
Assert-Setup ($meta.Registration.Arp.DisplayName -ceq 'PhotoSuper' -and
    $meta.Registration.PerMachine -ceq 'no' -and $meta.Registration.Version -ceq $expectedVersion -and
    $meta.Chain.MsiPackage.Id -ceq 'Editor' -and $meta.Chain.MsiPackage.Cache -ceq 'keep' -and
    $meta.Chain.MsiPackage.PerMachine -ceq 'no' -and $meta.Chain.MsiPackage.Version -ceq $expectedVersion -and
    $meta.Chain.MsiPackage.UpgradeCode -eq '{3F712D5E-7222-49CC-95DE-6077C4AC45DF}') 'Unexpected bundle metadata'
$bootstrap = Join-Path $root 'build\installer\dotnet\bin\PhotoSuper.Setup\release_win-x64'
foreach ($name in 'PhotoSuper.Setup.exe', 'PhotoSuper.Setup.exe.config', 'mbanative.dll', 'WixToolset.BootstrapperApplicationApi.dll', 'WebView2Loader.dll') {
    $source = if ($name -eq 'WebView2Loader.dll') { $base } else { $bootstrap }
    $inside = Get-SetupHash ([IO.File]::OpenRead((Join-Path $ux $name)))
    Assert-Setup ($inside -ceq (Get-SetupHash ([IO.File]::OpenRead((Join-Path $source $name))))) "Wrong bootstrap file $name"
}
$setupCode = [IO.File]::ReadAllBytes((Join-Path $ux 'PhotoSuper.Setup.exe'))
foreach ($encoding in [Text.Encoding]::Unicode, [Text.Encoding]::UTF8) {
    $body = $encoding.GetString($setupCode)
    Assert-Setup (-not $body.Contains('PHOTOSUPER_TEST_ACTION') -and
        -not $body.Contains('PhotoSuper-Test-') -and -not $body.Contains($root)) 'Private test code in public bootstrapper'
}
Write-Output "Verified EXE, its five setup files and embedded MSI $expectedVersion"

function Test-SetupTables {
    $installer = New-Object -ComObject WindowsInstaller.Installer
    $installer.UILevel = 2
    # Read-only session. Only ask Windows to resolve paths and file costs.
    $session = $installer.OpenPackage($package, 1)
    foreach ($step in 'CostInitialize', 'FileCost', 'CostFinalize') {
        Assert-Setup ($session.DoAction($step) -eq 1) "MSI path resolution failed at $step"
    }
    Assert-Setup ($session.Property('ProductLanguage') -eq '2052') 'Unexpected UI language'
    Assert-Setup ($session.Property('ARPSYSTEMCOMPONENT') -eq '1') 'Only the bundle may show in Installed apps'
    Assert-Setup ($session.Property('MSIRESTARTMANAGERCONTROL') -eq 'DisableShutdown') 'Never close editors automatically'
    Assert-Setup (-not $session.Property('DESKTOPLINK')) 'Desktop shortcut must be opt-in'
    Assert-Setup ($session.Property('ProductVersion') -eq $expectedVersion) 'MSI version differs from the editor'
    Assert-Setup (-not $session.Property('ALLUSERS')) 'Installation must be per user'
    $expected = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'PhotoSuper\Desktop'
    Assert-Setup ($session.Property('INSTALLFOLDER').TrimEnd('\') -eq $expected) 'Invalid user installation folder'
    $database = $installer.OpenDatabase($package, 0)
    $query = $database.OpenView('SELECT * FROM `Registry`')
    $query.Execute()
    $associations = @()
    $formats = @()
    $commands = 0
    while ($null -ne ($row = $query.Fetch())) {
        $key = $row.StringData(3)
        $name = $row.StringData(4)
        $value = $row.StringData(5)
        Assert-Setup ($row.StringData(2) -eq '1') "Not in HKCU: $key"
        if ($key -match '^Software\\Classes\\(\.\w+)\\OpenWithProgids$') {
            $associations += $Matches[1]
            Assert-Setup ($name -ceq 'PhotoSuper.LayeredImage' -and -not $value) "Invalid candidate: $key"
        } elseif ($key -eq 'Software\Classes\Applications\PhotoSuper.exe\SupportedTypes') {
            Assert-Setup ($name -match '^\.\w+$' -and -not $value) "Invalid SupportedTypes record: $name"
            $formats += $name
        } else {
            Assert-Setup ($key -eq 'Software\PhotoSuper\Install' -or
                $key -match '^Software\\Classes\\(Applications\\PhotoSuper\.exe|PhotoSuper\.LayeredImage)(\\(DefaultIcon|shell\\open(\\command)?))?$') "Unexpected registry path: $key"
            if ($key.EndsWith('\command')) {
                $commands++
                Assert-Setup ($value -ceq '"[INSTALLFOLDER]PhotoSuper.exe" "%1"') 'Unquoted shell command'
            }
        }
    }
    $query.Close()
    Assert-Setup ($commands -eq 2 -and $associations.Count -eq 4) 'Open With entry count changed'
    foreach ($ext in '.psd', '.psb', '.psdt', '.pdd') {
        Assert-Setup ($associations -contains $ext -and $formats -contains $ext) "Missing Open With candidate: $ext"
    }
    $query = $database.OpenView('SELECT `FileName`, `DirProperty` FROM `RemoveFile`')
    $query.Execute()
    while ($null -ne ($row = $query.Fetch())) {
        Assert-Setup (-not $row.StringData(1) -and $row.StringData(2) -in @('INSTALLFOLDER','PhotoSuperRoot')) 'Unexpected uninstall removal'
    }
    $query.Close()
    $query = $database.OpenView('SELECT `Directory_`, `Target` FROM `Shortcut`')
    $query.Execute()
    $destinations = @()
    while ($null -ne ($shortcut = $query.Fetch())) {
        $destinations += $shortcut.StringData(1)
        $target = if ($shortcut.StringData(1) -eq 'DesktopFolder') { '[INSTALLFOLDER]PhotoSuper.exe' } else { '[#EditorExe]' }
        Assert-Setup ($shortcut.StringData(2) -ceq $target) 'Unexpected shortcut target'
    }
    Assert-Setup ($destinations.Count -eq 2 -and $destinations -contains 'ProgramMenuFolder' -and
        $destinations -contains 'DesktopFolder') 'Shortcut destinations changed'
    $query.Close()
    $query = $database.OpenView('SELECT `Component`, `Condition` FROM `Component`')
    $query.Execute()
    $optional = $false
    while ($null -ne ($component = $query.Fetch())) {
        if ($component.StringData(1) -eq 'DesktopLink') {
            $optional = $component.StringData(2) -ceq 'DESKTOPLINK = "1"'
        }
    }
    Assert-Setup $optional 'Desktop link condition changed'
    $query.Close()
    Write-Output "Per-user path, Start menu shortcut, uninstall scope and $($formats.Count) Open With formats verified"
}
Test-SetupTables
[GC]::Collect()
[GC]::WaitForPendingFinalizers()

$log = Join-Path $dir 'extract.log'
$target = Join-Path $dir 'Administrative image'
$arguments = '/a "' + $package + '" /qn /norestart TARGETDIR="' + $target + '" /L*v "' + $log + '"'
$job = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\msiexec.exe') -ArgumentList $arguments -WindowStyle Hidden -Wait -PassThru
Assert-Setup ($job.ExitCode -eq 0) "MSI image failed with $($job.ExitCode), see $log"
$files = @(Get-ChildItem -LiteralPath $target -File -Recurse | Where-Object { $_.Extension -ne '.msi' })
$apps = @($files | Where-Object { $_.Name -eq 'PhotoSuper.exe' })
Assert-Setup ($apps.Count -eq 1) 'Missing executable in MSI'
$exe = $apps[0]

Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($portable)
try {
    Assert-Setup ($archive.Entries.Count -eq 10 -and $files.Count -eq $archive.Entries.Count) 'Package manifest mismatch'
    foreach ($entry in $archive.Entries) {
        Assert-Setup ($entry.FullName -ceq ('PhotoSuper/' + $entry.Name) -and
            $entry.Name -match '^[\w.-]+\.(exe|config|dll|txt)$') "Unexpected archive path: $($entry.FullName)"
        $zipHash = Get-SetupHash ($entry.Open())
        $msiHash = Get-SetupHash ([IO.File]::OpenRead((Join-Path $exe.DirectoryName $entry.Name)))
        Assert-Setup ($zipHash -ceq $msiHash) "MSI and ZIP differ for $($entry.Name)"
    }
} finally { $archive.Dispose() }
Write-Output "Matched all $($files.Count) MSI and ZIP files by SHA-256"
$receipt = @{
    version = $expectedVersion
    exe = (Get-SetupHash ([IO.File]::OpenRead($bundle))).ToLowerInvariant()
    zip = (Get-SetupHash ([IO.File]::OpenRead($portable))).ToLowerInvariant()
} | ConvertTo-Json
[IO.File]::WriteAllText((Join-Path $root 'build\installer\verified.json'), $receipt, [Text.UTF8Encoding]::new($false))
Write-Output $exe.FullName
