@echo off
:: Cambiar al directorio donde esta este .bat (fix: ENOENT package.json)
cd /d "%~dp0"

echo ============================================
echo   MyPOS v3.0 — Compilar instalador
echo   Modo Archivo Compartido (sin servidor)
echo ============================================
echo.

:: Verificar Node.js
where node >nul 2>nul
if %ERRORLEVEL% neq 0 (
    echo [ERROR] Node.js no encontrado.
    echo Descargalo en: https://nodejs.org
    pause
    exit /b 1
)

echo [1/3] Instalando dependencias...
call npm install
if %ERRORLEVEL% neq 0 (
    echo [ERROR] Fallo npm install
    pause
    exit /b 1
)

echo.
echo [2/3] Compilando instalador de Windows...
call npm run build
if %ERRORLEVEL% neq 0 (
    echo [ERROR] Fallo la compilacion
    pause
    exit /b 1
)

echo.
echo [3/3] Listo!
echo El instalador esta en la carpeta: dist\
echo.
echo Nota: Ya NO se necesita node_modules\ws
echo La sincronizacion es por archivo compartido en red.
echo.
pause
