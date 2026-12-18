$ErrorActionPreference = "Stop"

$projectRoot = (Get-Location).Path
$exePath = Join-Path $projectRoot "dist\J.A.R.B.A.S.exe"
$startupDir = [Environment]::GetFolderPath("Startup")
$shortcutPath = Join-Path $startupDir "J.A.R.B.A.S.lnk"

$wsh = New-Object -ComObject WScript.Shell
$sc = $wsh.CreateShortcut($shortcutPath)

if (Test-Path $exePath) {
    $sc.TargetPath = $exePath
    $sc.WorkingDirectory = $projectRoot
    Write-Host "Registrando J.A.R.B.A.S.exe na inicializacao do Windows..." -ForegroundColor Magenta
} else {
    $pythonw = Join-Path $projectRoot "backend\venv_voice\Scripts\pythonw.exe"
    $sc.TargetPath = $pythonw
    $sc.Arguments = "`"$(Join-Path $projectRoot 'jarbas_tray.py')`""
    $sc.WorkingDirectory = $projectRoot
    Write-Host "Registrando jarbas_tray.py (pythonw silencioso) na inicializacao do Windows..." -ForegroundColor Magenta
}

$sc.Description = "J.A.R.B.A.S. - Inteligencia Pessoal em Segundo Plano (Duas Palminhas)"
$sc.Save()

Write-Host "Atalho criado em: $shortcutPath" -ForegroundColor Green
Write-Host "A partir do proximo boot, o J.A.R.B.A.S. sobe automaticamente na bandeja do relogio." -ForegroundColor Cyan
