# Private key stays in the publisher's Windows user key store, outside any checkout.
[CmdletBinding()]
param([switch]$Initialize)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$public = Join-Path $root 'app\update-key.json'
$name = 'PhotoSuper.Release.v1'
$provider = [Security.Cryptography.CngProvider]::MicrosoftSoftwareKeyStorageProvider
if ($Initialize) {
    if (Test-Path -LiteralPath $public) { throw 'Public key already pinned. Refusing to replace it.' }
    if (-not [Security.Cryptography.CngKey]::Exists($name, $provider)) {
        $parameters = [Security.Cryptography.CngKeyCreationParameters]::new()
        $parameters.Provider = $provider
        $parameters.KeyUsage = [Security.Cryptography.CngKeyUsages]::Signing
        $parameters.ExportPolicy = [Security.Cryptography.CngExportPolicies]::None
        $parameters.Parameters.Add([Security.Cryptography.CngProperty]::new('Length', [BitConverter]::GetBytes(3072), 0))
        $newKey = [Security.Cryptography.CngKey]::Create([Security.Cryptography.CngAlgorithm]::Rsa, $name, $parameters)
        $newKey.Dispose()
    }
}
if (-not [Security.Cryptography.CngKey]::Exists($name, $provider)) {
    throw 'The pinned signing key is not available in this Windows profile. Do not publish an unsigned release.'
}
$key = [Security.Cryptography.CngKey]::Open($name, $provider)
$rsa = [Security.Cryptography.RSACng]::new($key)
try {
    $n = [Convert]::ToBase64String($rsa.ExportParameters($false).Modulus).TrimEnd('=').Replace('+','-').Replace('/','_')
    if ($rsa.KeySize -ne 3072 -or [Convert]::ToBase64String($rsa.ExportParameters($false).Exponent) -ne 'AQAB') {
        throw 'Unexpected signing parameters.'
    }
    if ($Initialize) {
        $jwk = [ordered]@{ kty = 'RSA'; n = $n; e = 'AQAB' } | ConvertTo-Json -Compress
        [IO.File]::WriteAllText($public, $jwk + [char]10, [Text.UTF8Encoding]::new($false))
        Write-Output 'Pinned public verification key. Keep using this Windows signing profile.'
        return
    }
    $pinned = [IO.File]::ReadAllText($public) | ConvertFrom-Json
    if ($pinned.kty -cne 'RSA' -or $pinned.n -cne $n -or $pinned.e -cne 'AQAB') { throw 'Publisher key mismatch.' }
    $payload = [Convert]::FromBase64String([Console]::ReadLine())
    $record = [Text.Encoding]::UTF8.GetString($payload) | ConvertFrom-Json
    $version = ([IO.File]::ReadAllText((Join-Path $root 'package.json')) | ConvertFrom-Json).version
    if ($record.product -cne 'PhotoSuper' -or $record.version -cne $version -or $record.schema -ne 1) {
        throw 'Unexpected product or release version.'
    }
    $hash = [Security.Cryptography.HashAlgorithmName]::SHA256
    $padding = [Security.Cryptography.RSASignaturePadding]::Pkcs1
    $signature = $rsa.SignData($payload, $hash, $padding)
    if (-not $rsa.VerifyData($payload, $signature, $hash, $padding)) { throw 'Signing failed.' }
    [Console]::WriteLine([Convert]::ToBase64String($signature))
} finally {
    $rsa.Dispose()
    $key.Dispose()
}
