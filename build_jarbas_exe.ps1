$ErrorActionPreference = "Stop"

Write-Host "1/2 Compilando frontend (frontend/dist)..." -ForegroundColor Magenta
Push-Location "frontend"
npm.cmd run build
Pop-Location

Write-Host "2/2 Gerando dist\J.A.R.B.A.S.exe com PyInstaller..." -ForegroundColor Magenta
& "backend\venv_voice\Scripts\pyinstaller.exe" `
    --noconfirm `
    --clean `
    --onefile `
    --noconsole `
    --name "J.A.R.B.A.S" `
    --hidden-import "pystray._win32" `
    --hidden-import "PIL._tkinter_finder" `
    "jarbas_tray.py"

Write-Host "Pronto! Executavel criado em: $((Resolve-Path 'dist\J.A.R.B.A.S.exe').Path)" -ForegroundColor Green
