@echo off
rem Double-click starts the app (the console window closes right away).
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
