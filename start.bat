@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先安装 Node.js 24 LTS（最低 22.12.0）：https://nodejs.org/
  if not defined CI pause
  exit /b 1
)
node scripts\setup.mjs %*
set "rc=%errorlevel%"
if not "%rc%"=="0" (
  echo.
  echo [提示] 启动未完成，请查看上方报错信息。
  if not defined CI pause
)
exit /b %rc%
