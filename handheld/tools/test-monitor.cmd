@echo off
setlocal
if not defined IDF_PATH (
  echo Activate ESP-IDF 5.5.3 first.
  exit /b 1
)
where cl >nul 2>nul
if errorlevel 1 (
  echo Run this check from a Visual Studio x64 Native Tools shell.
  exit /b 1
)
cd /d "%~dp0.."
cmake -S tests -B build-host -G "NMake Makefiles" -DCMAKE_BUILD_TYPE=Debug
if errorlevel 1 exit /b 1
cmake --build build-host
if errorlevel 1 exit /b 1
ctest --test-dir build-host --output-on-failure
exit /b %errorlevel%
