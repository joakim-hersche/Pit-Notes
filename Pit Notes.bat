@echo off
rem Starts the coach WITH a console window that prints everything (for debugging). Everyday use: the "Pit Notes"
rem icon, which has no console window. Python is looked for in: .venv next to this file, a conda env named "ibt"
rem (miniconda3 / anaconda3 / miniforge3 in your user folder), then "python" on the PATH.
title Pit Notes
cd /d "%~dp0"

set "PY="
if exist "%~dp0.venv\Scripts\python.exe" set "PY=%~dp0.venv\Scripts\python.exe"
if not defined PY for %%D in ("%USERPROFILE%\miniconda3" "%USERPROFILE%\anaconda3" "%USERPROFILE%\miniforge3" "%LOCALAPPDATA%\miniconda3") do if exist "%%~D\envs\ibt\python.exe" if not defined PY set "PY=%%~D\envs\ibt\python.exe"
if not defined PY set "PY=python"

rem Coach already running? Then just open the workbook.
netstat -ano | findstr /r /c:":8765 .*LISTENING" >nul
if %errorlevel%==0 (
    echo Pit Notes is already running - opening the workbook.
    "%PY%" "%~dp0appwin.py" >nul
    timeout /t 3 >nul
    exit /b 0
)

echo Starting Pit Notes. Close this window (or press Ctrl+C) to stop it. Python: %PY%
echo.
"%PY%" "%~dp0ibt_coach.py"
echo.
echo Pit Notes stopped.
pause
