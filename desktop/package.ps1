param(
    [Parameter(Mandatory = $true)][string]$WebViewPackage,
    [string]$Version = '0.1.0',
    [string]$Output = 'build-release-redux'
)

$ErrorActionPreference = 'Stop'
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Enter a version such as 0.1.0.' }
$root = Split-Path -Parent $PSScriptRoot
$outputPath = [IO.Path]::GetFullPath($Output)
New-Item -ItemType Directory -Force -Path $outputPath | Out-Null
$build = Join-Path $outputPath ("package-" + [Guid]::NewGuid().ToString('N'))
$payload = Join-Path $build 'payload'
$desktop = Join-Path $payload 'desktop'
foreach ($directory in @($desktop, (Join-Path $payload 'serve/web'), (Join-Path $payload 'tools'), (Join-Path $payload 'docs'))) {
    New-Item -ItemType Directory -Force -Path $directory | Out-Null
}

$top = @('redux.py', 'tintero.py', 'VERSION', 'README.md', 'requirements-redux.txt')
$top += Get-ChildItem -LiteralPath $root -File -Filter 'LICENSE*' | ForEach-Object Name
foreach ($file in $top) { Copy-Item -LiteralPath (Join-Path $root $file) -Destination $payload }
Set-Content -LiteralPath (Join-Path $payload 'REDUX_RELEASE') -Value $Version -Encoding ascii
Copy-Item -LiteralPath (Join-Path $root 'docs/REDUX.md') -Destination (Join-Path $payload 'docs')
foreach ($file in @('gguf_reader.py', 'maya_names.py', 'strata_tokenizer.py')) {
    Copy-Item -LiteralPath (Join-Path $root "tools/$file") -Destination (Join-Path $payload 'tools')
}
Get-ChildItem -LiteralPath (Join-Path $root 'serve') -File | Where-Object Extension -In '.py','.json','.jinja' |
    Copy-Item -Destination (Join-Path $payload 'serve')
Get-ChildItem -LiteralPath (Join-Path $root 'serve/web') -File | Where-Object {
    $_.Name -notlike 'activity-*' -and ($_.Name -notlike 'project-*' -or
        $_.Name -in 'project-index.js','project-activity-index.js') -and $_.Extension -in '.js','.css','.html','.png'
} | Copy-Item -Destination (Join-Path $payload 'serve/web')
foreach ($file in @('TinteroRedux.ico','TinteroWindow.cs','build.ps1')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $desktop
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$sdk = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $WebViewPackage).Path)
try {
    $files = @{
        'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
        'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
        'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
        'LICENSE.txt' = 'WebView2-LICENSE.txt'
        'NOTICE.txt' = 'WebView2-NOTICE.txt'
    }
    foreach ($entry in $files.Keys) {
        if (-not $sdk.GetEntry($entry)) { throw "WebView2 SDK entry missing: $entry" }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($sdk.GetEntry($entry), (Join-Path $desktop $files[$entry]), $true)
    }
} finally { $sdk.Dispose() }

& (Join-Path $desktop 'build.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Failed to build the desktop launcher.' }

$archive = Join-Path $outputPath "Tintero-Redux-$Version-Windows-x64.zip"
$setup = Join-Path $outputPath "Tintero-Redux-$Version-Setup-x64.exe"
if ((Test-Path -LiteralPath $archive) -or (Test-Path -LiteralPath $setup)) {
    throw 'The target release artifacts already exist. Choose a fresh output directory.'
}
[IO.Compression.ZipFile]::CreateFromDirectory($payload, $archive)
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$icon = Join-Path $desktop 'TinteroRedux.ico'
$source = Join-Path $PSScriptRoot 'Setup.cs'
$references = @('System','System.Core','System.Windows.Forms','System.Drawing','System.Web.Extensions',
    'System.IO.Compression','System.IO.Compression.FileSystem','Microsoft.CSharp') | ForEach-Object { "/reference:$_.dll" }
& $compiler /nologo /target:winexe /platform:x64 /codepage:65001 "/out:$setup" "/win32icon:$icon" "/resource:$archive,Payload.zip" @references $source
if ($LASTEXITCODE -ne 0) { throw 'Failed to build Setup.' }

Get-FileHash -LiteralPath $setup,$archive | ForEach-Object {
    $_.Hash.ToLowerInvariant() + '  ' + (Split-Path -Leaf $_.Path)
} | Set-Content -LiteralPath (Join-Path $outputPath 'SHA256SUMS.txt') -Encoding ascii
