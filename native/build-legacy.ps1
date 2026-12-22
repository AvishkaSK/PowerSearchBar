param([switch]$Installer)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
Push-Location $projectRoot
try {
  $references = Join-Path $PSScriptRoot 'packages/Microsoft.NETFramework.ReferenceAssemblies.net461.1.0.3/build/.NETFramework/v4.6.1'
  if (!(Test-Path -LiteralPath $references)) { throw 'Restore Microsoft.NETFramework.ReferenceAssemblies.net461 1.0.3 with NuGet first.' }
  $compatibility = Join-Path $PSScriptRoot 'tools/net461-runtime'
  if (!(Test-Path -LiteralPath (Join-Path $compatibility 'netstandard.dll'))) { throw 'Run node scripts/fetch-net461-support.mjs first.' }
  $output = Join-Path $projectRoot 'release/native-v1.0.0/app'
  New-Item -ItemType Directory -Path $output -Force | Out-Null
  $arguments = @('/noconfig', '/nologo', '/nostdlib+', '/target:winexe', '/platform:anycpu32bitpreferred', '/optimize+', ('/out:' + (Join-Path $output 'PowerSearch.exe')), '/win32icon:src/assets/icon.ico', '/win32manifest:native/app.manifest', '/resource:native/update-trust.json,PowerSearch.update-trust.json', '/resource:src/assets/icon.ico,PowerSearch.icon.ico')
  $frameworkNames = @('mscorlib.dll','System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll','System.Xml.dll','System.Web.Extensions.dll','System.Runtime.Serialization.dll','Microsoft.CSharp.dll')
  $referenceFiles = @($frameworkNames | ForEach-Object { Get-Item -LiteralPath (Join-Path $references $_) }) + @(Get-ChildItem -LiteralPath (Join-Path $references 'Facades') -Filter '*.dll')
  foreach ($file in $referenceFiles) { $arguments += '/r:' + $file.FullName }
  $arguments += '/r:' + (Join-Path $compatibility 'netstandard.dll')
  Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'packages') -Directory | ForEach-Object {
    $libraryDirectory = Join-Path $_.FullName 'lib/netstandard2.0'
    if (Test-Path -LiteralPath $libraryDirectory) {
      foreach ($file in (Get-ChildItem -LiteralPath $libraryDirectory -Filter '*.dll')) { $arguments += '/r:' + $file.FullName; Copy-Item -LiteralPath $file.FullName -Destination $output -Force }
    }
  }
  Copy-Item -Path (Join-Path $compatibility '*.dll') -Destination $output -Force
  $attributes = Join-Path $PSScriptRoot 'tools/BuildAttributes.cs'
  @'
using System.Reflection;
using System.Runtime.Versioning;
[assembly: AssemblyTitle("Power Search")]
[assembly: AssemblyCompany("AVI'S HOME")]
[assembly: AssemblyProduct("Power Search")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]
[assembly: TargetFramework(".NETFramework,Version=v4.6.1")]
'@ | Set-Content -LiteralPath $attributes -Encoding UTF8
  $arguments += $attributes
  foreach ($file in (Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.cs')) { $arguments += $file.FullName }
  $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
  if (!(Test-Path -LiteralPath $compiler)) { $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework/v4.0.30319/csc.exe' }
  & $compiler @arguments
  if ($LASTEXITCODE -ne 0) { throw 'Native .NET 4.6.1 compilation failed.' }
  @'
<?xml version="1.0" encoding="utf-8"?>
<configuration><startup><supportedRuntime version="v4.0" sku=".NETFramework,Version=v4.6.1" /></startup><runtime><assemblyBinding xmlns="urn:schemas-microsoft-com:asm.v1"><dependentAssembly><assemblyIdentity name="System.Memory" publicKeyToken="cc7b13ffcd2ddd51" culture="neutral"/><bindingRedirect oldVersion="0.0.0.0-4.0.2.0" newVersion="4.0.2.0"/></dependentAssembly><dependentAssembly><assemblyIdentity name="System.Buffers" publicKeyToken="cc7b13ffcd2ddd51" culture="neutral"/><bindingRedirect oldVersion="0.0.0.0-4.0.2.0" newVersion="4.0.2.0"/></dependentAssembly><dependentAssembly><assemblyIdentity name="System.Runtime.CompilerServices.Unsafe" publicKeyToken="b03f5f7f11d50a3a" culture="neutral"/><bindingRedirect oldVersion="0.0.0.0-6.0.0.0" newVersion="6.0.0.0"/></dependentAssembly></assemblyBinding></runtime></configuration>
'@ | Set-Content -LiteralPath (Join-Path $output 'PowerSearch.exe.config') -Encoding UTF8
  Copy-Item -LiteralPath 'LICENSE.txt','native/NATIVE-NOTICES.txt','docs/PRIVACY.md' -Destination $output -Force
  $licenses = Join-Path $output 'licenses'; New-Item -ItemType Directory -Path $licenses -Force | Out-Null
  foreach ($package in (Get-ChildItem native/packages -Directory)) {
    foreach ($file in (Get-ChildItem -LiteralPath $package.FullName -File | Where-Object { $_.Name -match '(?i)license|notice|copying' })) { Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $licenses ($package.Name + '-' + $file.Name)) -Force }
  }
  foreach ($file in (Get-ChildItem -LiteralPath $compatibility -File | Where-Object { $_.Name -match '(?i)license|notice|source' })) { Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $licenses ('Microsoft-compatibility-' + $file.Name)) -Force }
  if ($Installer) {
    $nsis = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'electron-builder/Cache') -Recurse -Filter makensis.exe | Where-Object { $_.Directory.Name -eq 'Bin' } | Select-Object -First 1
    if (!$nsis) { throw 'Install NSIS or build the Electron baseline once to populate its compiler cache.' }
    & $nsis.FullName (Join-Path $PSScriptRoot 'installer.nsi')
    if ($LASTEXITCODE -ne 0) { throw 'NSIS installer compilation failed.' }
  }
  Write-Output $output
} finally { Pop-Location }
