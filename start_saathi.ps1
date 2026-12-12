param(
    [switch]$Prod
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ServerDir = Join-Path $RootDir "server"
$WebDir = Join-Path $RootDir "web"
$PythonExe = Join-Path $ServerDir ".venv\Scripts\python.exe"

if (-not (Test-Path $PythonExe)) {
    throw "Server virtual environment not found at $PythonExe"
}

Write-Host "Starting SAATHI Server (FastAPI + SQLite WAL) on http://127.0.0.1:8000 ..."
$ServerProc = Start-Process -FilePath $PythonExe `
    -ArgumentList "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", "8000" `
    -WorkingDirectory $ServerDir `
    -PassThru

try {
    if ($Prod) {
        Write-Host "Building SAATHI Web (Production Stage Mode) ..."
        Push-Location $WebDir
        npm run build
        if ($LASTEXITCODE -ne 0) { throw "Web production build failed" }
        Pop-Location
        Write-Host "Starting SAATHI Web (Production) on http://127.0.0.1:3000 ..."
        Push-Location $WebDir
        npm run start -- -p 3000
        Pop-Location
    } else {
        Write-Host "Starting SAATHI Web (Dev) on http://127.0.0.1:3000 ..."
        Push-Location $WebDir
        npm run dev
        Pop-Location
    }
}
finally {
    if ($ServerProc -and -not $ServerProc.HasExited) {
        Write-Host "Stopping SAATHI Server (PID $($ServerProc.Id)) ..."
        Stop-Process -Id $ServerProc.Id -Force -ErrorAction SilentlyContinue
    }
}
