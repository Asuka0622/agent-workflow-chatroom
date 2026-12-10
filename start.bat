@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先安装 Node.js 20+：https://nodejs.org/
  pause
  exit /b 1
)
echo [RINNE RELAY] 正在检查环境并快速启动本地服务...
node scripts\setup.mjs %*
if errorlevel 1 (
  echo.
  echo [提示] 启动未完成，请查看上方报错信息。
  pause
)
