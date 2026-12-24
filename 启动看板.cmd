@echo off
powershell.exe -NoProfile -File "%~dp0tracker.ps1"
if errorlevel 1 pause
