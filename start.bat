@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul
title CELL-KB v2.0 电芯研发知识库与流式 AI 工作台
cd /d "%~dp0"

echo ============================================================
echo   正在启动 CELL-KB v2.0 电芯研发知识库工作台...
echo ============================================================

where python >nul 2>nul
if errorlevel 1 (
    echo [错误] 未检测到 python，请确认 Python 3 已加入环境变量 PATH。
    pause
    exit /b 1
)

if not exist ".env" (
    echo [提示] 尚未检测到 .env，已为你从 .env.example 自动复制一份（仅存本机）
    copy /Y ".env.example" ".env" >nul
)

set "KB_HOST=127.0.0.1"
set "KB_PORT=8765"
if exist ".env" (
    for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
        set "KEY=%%~A"
        set "VAL=%%~B"
        if /i "!KEY!"=="KB_HOST" if not "!VAL!"=="" set "KB_HOST=!VAL!"
        if /i "!KEY!"=="KB_PORT" if not "!VAL!"=="" set "KB_PORT=!VAL!"
    )
)
set "KB_HOST=!KB_HOST: =!"
set "KB_PORT=!KB_PORT: =!"

rem 延迟 2 秒自动打开默认浏览器访问本地工作台
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://!KB_HOST!:!KB_PORT!"

python app.py
pause
