@echo off
rem Doppelklick startet die App (das Konsolenfenster schliesst sich sofort wieder).
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
