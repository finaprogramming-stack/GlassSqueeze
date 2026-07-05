$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not (Test-Path ".venv")) {
    py -3.12 -m venv .venv
}

& ".\.venv\Scripts\Activate.ps1"
python -m pip install --upgrade pip
pip install -r requirements.txt
pyinstaller --noconsole --onefile --name GlassSqueeze --add-data "web;web" app.py

Write-Host ""
Write-Host "EXE готов: $PSScriptRoot\dist\GlassSqueeze.exe"
