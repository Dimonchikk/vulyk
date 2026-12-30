# Перевіряє встановлювач на чистій Windows: встановлення, запуск, повторне встановлення, видалення.
$ErrorActionPreference = 'Stop'
$setup = (Resolve-Path "$PSScriptRoot\..\build\Vulyk-setup.exe").Path
$app = "$env:LOCALAPPDATA\Programs\Vulyk"
$data = "$env:LOCALAPPDATA\Vulyk"
$uk = -join [char[]](0x412, 0x443, 0x43B, 0x438, 0x43A)
function Check($ok, $what) { if (-not $ok) { throw "FAIL: $what" }; "ok: $what" }
function Up { try { (Invoke-RestMethod http://127.0.0.1:4317/api/ping -TimeoutSec 3).app -eq 'vulyk' } catch { $false } }
function Wait($want) { foreach ($i in 1..40) { if ((Up) -eq $want) { return $true }; Start-Sleep -Milliseconds 500 }; $false }
function Install { $p = Start-Process $setup '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /TASKS=desktopicon' -PassThru -Wait; Check ($p.ExitCode -eq 0) 'installed' }
# Node.js із системи прибираємо з PATH: програма має обійтися власним
$env:PATH = "$env:WINDIR\System32;$env:WINDIR;$env:WINDIR\System32\WindowsPowerShell\v1.0"
Check (-not (Get-Command node -ErrorAction SilentlyContinue)) 'no system node'
Check (-not (Up)) 'port is free'

Install
Check (Test-Path "$([Environment]::GetFolderPath('Desktop'))\$uk.lnk") 'desktop shortcut'
Check (Test-Path "$([Environment]::GetFolderPath('Programs'))\$uk.lnk") 'start menu shortcut'
Start-Process "$app\Vulyk.exe"
Check (Wait $true) 'started'
Check ((Invoke-WebRequest http://127.0.0.1:4317/ -UseBasicParsing).StatusCode -eq 200) 'page opens'
$h = @{ origin = 'http://127.0.0.1:4317' }
Invoke-RestMethod http://127.0.0.1:4317/api/tasks -Method Post -Headers $h -ContentType 'application/json' -Body '{"brief":"Demo","demo":true}' | Out-Null
$status = ''
foreach ($i in 1..60) { $t = (Invoke-RestMethod http://127.0.0.1:4317/api/state).tasks[0]; $status = $t.status; if ($t.ask) { Invoke-RestMethod "http://127.0.0.1:4317/api/tasks/$($t.id)/answer" -Method Post -Headers $h -ContentType 'application/json' -Body (@{ id = $t.ask.id; allow = $true } | ConvertTo-Json) | Out-Null }; if ($status -in 'approval', 'failed') { break }; Start-Sleep 1 }
Check ($status -eq 'approval') "demo task finished ($status)"
Check (Test-Path "$data\tasks.json") 'data is kept outside the program folder'
function Folder($b) { Invoke-RestMethod http://127.0.0.1:4317/api/folders -Method Post -Headers $h -ContentType 'application/json; charset=utf-8' -Body ($b | ConvertTo-Json) }
$desk = [Environment]::GetFolderPath('Desktop')
$b = Folder @{ browse = $true }
Check (($b.path -eq $env:USERPROFILE) -and ($b.dirs.Count -gt 0)) 'folder window opens in the user folder'
Check ((@($b.places.path) -contains $desk) -and (@($b.places.path) -contains 'C:\')) 'desktop and disks are listed'
New-Item -ItemType Directory "$desk\Vulyk test" -Force | Out-Null
Check (@((Folder @{ browse = $true; path = $desk }).dirs.name) -contains 'Vulyk test') 'folders inside are listed'
Check ((Folder @{ path = "$desk\Vulyk test" }).folder -eq "$desk\Vulyk test") 'folder is added'
Check ((Folder @{ browse = $true; path = 'C:\Windows' }).blocked) 'system folder cannot be chosen'
# Справжній Claude Code: завантаження, встановлення й відкриття входу без термінала
$claude = { param($b) Invoke-RestMethod http://127.0.0.1:4317/api/claude -Method Post -Headers $h -ContentType 'application/json' -Body $b }
Check (-not (Invoke-RestMethod http://127.0.0.1:4317/api/state).settings.claude.installed) 'Claude Code is not here yet'
& $claude '{"connect":true}' | Out-Null
$c = $null
foreach ($i in 1..240) { Start-Sleep 1; $c = (Invoke-RestMethod http://127.0.0.1:4317/api/state).connect; if ($c.link -or $c.error) { break } }
if (-not $c.link) { $c | ConvertTo-Json }
Check ($c.link -like 'https://claude.ai/*') 'Claude Code installs itself and opens the sign-in page'
Check (Test-Path "$env:USERPROFILE\.local\bin\claude.exe") 'Claude Code is in its usual place'
& $claude '{"cancel":true}' | Out-Null
foreach ($i in 1..20) { Start-Sleep 1; $s = Invoke-RestMethod http://127.0.0.1:4317/api/state; if ($s.connect.step -eq 'idle') { break } }
Check (($s.connect.step -eq 'idle') -and $s.settings.claude.installed -and -not $s.settings.ready) 'sign-in can be cancelled'
Check ($s.settings.browserFound) 'browser for agents is found'
# Встановлювач Claude Code відмовляє (замість папки .local лежить файл): «Вулик» працює з власною копією
Get-Process claude -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2
# Windows ще кілька секунд може тримати папку після зупинки Claude
foreach ($i in 1..30) { try { Rename-Item "$env:USERPROFILE\.local" '.local-was' -ErrorAction Stop; break } catch { if ($i -eq 30) { throw }; Get-Process claude -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 1 } }
New-Item -ItemType File "$env:USERPROFILE\.local" | Out-Null
Check (-not (& $claude '{}').installed) 'usual Claude Code is gone'
& $claude '{"connect":true}' | Out-Null
foreach ($i in 1..300) { Start-Sleep 1; $c = (Invoke-RestMethod http://127.0.0.1:4317/api/state).connect; if ($c.link -or $c.error) { break } }
if (-not $c.link) { $c | ConvertTo-Json }
Get-Content "$env:LOCALAPPDATA\Vulyk\connect.log" -ErrorAction SilentlyContinue | Select-Object -Last 12
Check ($c.link -like 'https://claude.ai/*') 'refused install: own copy opens the sign-in page'
Check ((Invoke-RestMethod http://127.0.0.1:4317/api/state).settings.claude.own -or (Test-Path "$env:LOCALAPPDATA\Vulyk\claude-code\claude.exe")) 'own copy is in the Vulyk folder'
& $claude '{"cancel":true}' | Out-Null
foreach ($i in 1..20) { Start-Sleep 1; $s = Invoke-RestMethod http://127.0.0.1:4317/api/state; if ($s.connect.step -eq 'idle') { break } }
Check ($s.settings.claude.installed -and $s.settings.claude.own) 'own copy is used'
Remove-Item "$env:USERPROFILE\.local"; Rename-Item "$env:USERPROFILE\.local-was" '.local'
Start-Process "$app\Vulyk.exe" -Wait
Check (@(Get-Process Vulyk).Count -eq 1) 'second start opens the same program'

Install
Check (Wait $false) 'update closes the running program'
Start-Process "$app\Vulyk.exe"
Check (Wait $true) 'starts after update'
Check (@((Invoke-RestMethod http://127.0.0.1:4317/api/state).tasks).Count -eq 1) 'tasks survive the update'

# Кнопка «Оновити»: завантажує, встановлює й відкриває програму знову
Start-Process "$app\Vulyk.exe" '--quit' -Wait
Check (Wait $false) 'quits'
Copy-Item "$app\node\node.exe" "$env:TEMP\release-node.exe"
$release = Start-Process "$env:TEMP\release-node.exe" "`"$PSScriptRoot\..\test\fake-release.mjs`" `"$setup`" 4318" -PassThru -WindowStyle Hidden
$env:VULYK_RELEASES = 'http://127.0.0.1:4318/'
Start-Process "$app\Vulyk.exe"
Check (Wait $true) 'starts before the update'
$post = { param($b) Invoke-RestMethod http://127.0.0.1:4317/api/update -Method Post -Headers $h -ContentType 'application/json' -Body $b }
Check ((& $post '{"check":true}').version -eq '99.0.0') 'new version is noticed'
$old = @(Get-Process node | Where-Object { $_.Path -eq "$app\node\node.exe" })[0].Id
Check (-not (& $post '{}').page) 'update starts inside the program'
$new = $old
foreach ($i in 1..90) { Start-Sleep 1; $n = @(Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$app\node\node.exe" }); if ($n.Count -and ($n[0].Id -ne $old) -and (Up)) { $new = $n[0].Id; break } }
if ($new -eq $old) { try { (Invoke-RestMethod http://127.0.0.1:4317/api/state).update | ConvertTo-Json } catch { "$_" }; Get-Process Vulyk* | Format-Table Id, Path }
Check ($new -ne $old) 'button installs the update and the program opens again'
Check (@((Invoke-RestMethod http://127.0.0.1:4317/api/state).tasks).Count -eq 1) 'tasks survive the button update'
Check (@(Get-Process Vulyk).Count -eq 1) 'one program after the update'
Stop-Process $release.Id

Start-Process "$app\unins000.exe" '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait
foreach ($i in 1..20) { if (-not (Test-Path "$app\Vulyk.exe")) { break }; Start-Sleep 1 }
Check (Wait $false) 'uninstall closes the program'
Check (-not (Test-Path "$app\app")) 'program files are removed'
Check (Test-Path "$data\tasks.json") 'silent uninstall keeps the tasks'
