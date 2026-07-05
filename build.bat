@echo off
setlocal
cd /d "%~dp0"
if not exist .venv (
  py -3.12 -m venv .venv
)
call .venv\Scripts\activate.bat
python -m pip install --upgrade pip
pip install -r requirements.txt
pyinstaller --noconsole --onefile --name GlassSqueeze --add-data "web;web" app.py
echo.
echo EXE готов: %cd%\dist\GlassSqueeze.exe
pause
