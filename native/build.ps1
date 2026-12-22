param([switch]$Installer)
$ErrorActionPreference = 'Stop'
$nativeRoot = $PSScriptRoot
$projectRoot = Split-Path $nativeRoot -Parent
$sdk = Join-Path $nativeRoot 'tools/dotnet/dotnet.exe'
if (!(Test-Path -LiteralPath $sdk)) {
  $found = Get-Command dotnet -ErrorAction SilentlyContinue
  if ($found) { $sdk = $found.Source } else { throw 'Install a .NET SDK or place a project-local SDK in native/tools/dotnet.' }
}
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_SKIP_FIRST_TIME_EXPERIENCE = '1'
& $sdk build (Join-Path $nativeRoot 'PowerSearch.csproj') -c Release --nologo
if ($LASTEXITCODE -ne 0) { throw 'Native build failed.' }
$build = Join-Path $nativeRoot 'bin/Release/net461'
$destination = Join-Path $projectRoot 'release/native-v1.0.0/app'
New-Item -ItemType Directory -Force -Path $destination | Out-Null
Copy-Item -Path (Join-Path $build '*') -Destination $destination -Recurse -Force
$licenses = Join-Path $destination 'licenses'
New-Item -ItemType Directory -Force -Path $licenses | Out-Null
$assets = Get-Content (Join-Path $nativeRoot 'obj/project.assets.json') -Raw | ConvertFrom-Json
$packageRoot = ($assets.packageFolders.PSObject.Properties | Select-Object -First 1).Name
foreach ($library in $assets.libraries.PSObject.Properties) {
  $packagePath = Join-Path $packageRoot $library.Value.path
  if (!(Test-Path -LiteralPath $packagePath)) { continue }
  $licenseFiles = Get-ChildItem -LiteralPath $packagePath -File | Where-Object { $_.Name -match '(?i)license|notice|copying' }
  foreach ($file in $licenseFiles) { Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $licenses ($library.Name.Replace('/', '-') + '-' + $file.Name)) -Force }
}
Copy-Item -LiteralPath (Join-Path $projectRoot 'docs/PRIVACY.md') -Destination $destination -Force
if ($Installer) {
  $compiler = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'electron-builder/Cache') -Recurse -Filter makensis.exe | Where-Object { $_.Directory.Name -eq 'Bin' } | Select-Object -First 1
  if (!$compiler) { throw 'NSIS compiler was not found. Install NSIS or build the Electron baseline once.' }
  & $compiler.FullName (Join-Path $nativeRoot 'installer.nsi')
  if ($LASTEXITCODE -ne 0) { throw 'Native installer build failed.' }
}
Write-Output $destination
