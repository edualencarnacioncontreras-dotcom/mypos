#!/bin/bash
# ============================================================
#  MyPOS - Script de compilación para macOS
#  Compatible con Intel (x64) y Apple Silicon (arm64)
# ============================================================

set -e

echo "======================================"
echo "  MyPOS - Compilación para macOS"
echo "======================================"
echo ""

# Verificar Node.js
if ! command -v node &> /dev/null; then
    echo "ERROR: Node.js no está instalado."
    echo "Descárgalo desde: https://nodejs.org"
    exit 1
fi

echo "Node.js: $(node --version)"
echo "npm:     $(npm --version)"
echo ""

# Instalar dependencias si no existen
if [ ! -d "node_modules" ]; then
    echo "Instalando dependencias..."
    npm install
    echo ""
fi

# Detectar arquitectura del Mac
ARCH=$(uname -m)
echo "Arquitectura detectada: $ARCH"
echo ""

# Compilar según arquitectura
if [ "$ARCH" = "arm64" ]; then
    echo "Compilando para Apple Silicon (M1/M2/M3)..."
    npm run build:mac-arm
else
    echo "Compilando para Intel (x64)..."
    npm run build:mac
fi

echo ""
echo "======================================"
echo "  ✅ Compilación completada"
echo "======================================"
echo ""
echo "El archivo .dmg se encuentra en: ./dist/"
echo ""
ls -lh dist/*.dmg 2>/dev/null || echo "Busca el .dmg en la carpeta dist/"
