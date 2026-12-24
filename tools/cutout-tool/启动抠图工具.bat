@echo off
chcp 65001 >nul
title 萌物集 · 抠图小工具
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js，请先安装 Node.js 22 或更高版本。
  pause
  exit /b 1
)

node server.js

if errorlevel 1 (
  echo.
  echo 抠图工具已退出，请查看上面的错误信息。
  pause
)
