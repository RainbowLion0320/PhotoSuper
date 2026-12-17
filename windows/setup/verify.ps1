# Inspect Windows Installer's database and a local administrative image.
# No installation or association changes are made to this computer.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$base = Join-Path $root 'build\PhotoSuper-Windows-x64'
$package = $base + '.msi'
$portable = $base + '.zip'

function Assert-Setup([bool]$condition, [string]$message) {
    if (-not $condition) { throw $message }
}

function Get-SetupHash([IO.Stream]$source) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($source)).Replace('-', '') }
    finally { $source.Dispose(); $sha.Dispose() }
}

foreach ($file in $package, $portable) {
    $parts = (Get-Content -LiteralPath ($file + '.sha256') -Raw).Trim() -split '  '
    Assert-Setup ($parts[0] -eq (Get-SetupHash ([IO.File]::OpenRead($file))) -and
        $parts[1] -ceq [IO.Path]::GetFileName($file)) "Checksum mismatch in $file"
}

function Test-SetupTables {
    $installer = New-Object -ComObject WindowsInstaller.Installer
    $installer.UILevel = 2
    # Read-only session. Only ask Windows to resolve paths and file costs.
    $session = $installer.OpenPackage($package, 1)
    foreach ($step in 'CostInitialize', 'FileCost', 'CostFinalize') {
        Assert-Setup ($session.DoAction($step) -eq 1) "MSI path resolution failed at $step"
    }
    Assert-Setup ($session.Property('ProductLanguage') -eq '2052') 'Unexpected UI language'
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
    $shortcut = $query.Fetch()
    Assert-Setup ($shortcut.StringData(1) -eq 'ProgramMenuFolder' -and
        $shortcut.StringData(2) -ceq '[#EditorExe]' -and -not $query.Fetch()) 'Start menu shortcut changed'
    $query.Close()
    Write-Output "Per-user path, Start menu shortcut, uninstall scope and $($formats.Count) Open With formats verified"
}
Test-SetupTables
[GC]::Collect()
[GC]::WaitForPendingFinalizers()

$dir = Join-Path $root ('output\installer-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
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
Write-Output $exe.FullName
