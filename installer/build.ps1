# Збирає build\Vulyk-setup.exe. Потрібні Windows, Node.js та Inno Setup 6.
$ErrorActionPreference = 'Stop'
$NodeVersion = 'v24.24.0'
Set-Location (Split-Path $PSScriptRoot)
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
Remove-Item build -Recurse -Force -ErrorAction SilentlyContinue
$out = New-Item build\Vulyk -ItemType Directory
$app = New-Item build\Vulyk\app -ItemType Directory

Copy-Item *.js, package.json, package-lock.json, README.md $app
Copy-Item public $app -Recurse
Push-Location $app
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE) { throw 'npm ci' }
Pop-Location

# Офіційний Node.js, звірений із контрольною сумою
$zip = "node-$NodeVersion-win-x64.zip"
$sums = (Invoke-WebRequest "https://nodejs.org/dist/$NodeVersion/SHASUMS256.txt" -UseBasicParsing).Content
Invoke-WebRequest "https://nodejs.org/dist/$NodeVersion/$zip" -OutFile build\node.zip -UseBasicParsing
$want = ($sums -split "`n" | Where-Object { $_ -match "\s$([regex]::Escape($zip))\s*$" }) -replace '\s.*', ''
if (-not $want -or (Get-FileHash build\node.zip -Algorithm SHA256).Hash -ne $want) { throw 'Контрольна сума Node.js не збігається' }
Expand-Archive build\node.zip build\node
New-Item $out\node -ItemType Directory | Out-Null
Copy-Item "build\node\node-$NodeVersion-win-x64\node.exe", "build\node\node-$NodeVersion-win-x64\LICENSE" $out\node

Set-Content build\Version.cs "[assembly: System.Reflection.AssemblyVersion(`"$version.0`")]" -Encoding ascii
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 /codepage:65001 /optimize+ /win32icon:installer\vulyk.ico /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /out:$out\Vulyk.exe installer\Vulyk.cs build\Version.cs
if ($LASTEXITCODE) { throw 'csc' }

$iscc = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
& $iscc /Qp "/DVersion=$version" installer\vulyk.iss
if ($LASTEXITCODE) { throw 'Inno Setup' }
Get-Item build\Vulyk-setup.exe | ForEach-Object { '{0}: {1:N1} MB' -f $_.Name, ($_.Length / 1MB) }
