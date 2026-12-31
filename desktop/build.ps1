$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$icon = Join-Path $PSScriptRoot 'TinteroRedux.ico'
$source = Join-Path $PSScriptRoot 'TinteroWindow.cs'
$destination = Join-Path $PSScriptRoot 'TinteroRedux.exe'
$references = @('System', 'System.Core', 'System.Drawing', 'System.Windows.Forms', 'System.Net.Http',
    'System.Web.Extensions', 'Microsoft.CSharp') |
    ForEach-Object { "/reference:$_.dll" }
$webViewAssemblies = @('Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll') |
    ForEach-Object { "/reference:$(Join-Path $PSScriptRoot $_)" }

& $compiler /nologo /target:winexe /platform:x64 /codepage:65001 "/out:$destination" "/win32icon:$icon" @references @webViewAssemblies $source
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
