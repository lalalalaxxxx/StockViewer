@echo off
powershell.exe -NoProfile -File "%~dp0tracker.ps1" -Stop
if errorlevel 1 pause
