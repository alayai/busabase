@echo off
setlocal
cd /d "%~dp0"
if exist ".tmp\runtime\node_modules\node-win-x64\bin\node.exe" set "PATH=%CD%\.tmp\runtime\node_modules\node-win-x64\bin;%PATH%"
set "ONTOLOGY_TEST_URL=http://127.0.0.1:15420"
node scripts\ontology-trial-data.mjs
if errorlevel 1 (
 echo Could not verify trial data. Check that the app is running.
 exit /b 1
)
echo Ready. Open docs\ontology\TRIAL.html to record the two independent sessions.
