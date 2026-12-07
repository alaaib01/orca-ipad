#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SKIP_WEB=false
BUILD_SIM=false
BUILD_MAC=false

for arg in "$@"; do
  case "$arg" in
    --skip-web) SKIP_WEB=true ;;
    --sim) BUILD_SIM=true ;;
    --mac) BUILD_MAC=true ;;
    --all)
      BUILD_SIM=true
      BUILD_MAC=true
      ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Usage: $0 [--skip-web] [--sim] [--mac] [--all]" >&2
      exit 1
      ;;
  esac
done

cd "$ROOT_DIR"

if [ "$SKIP_WEB" = false ]; then
  echo "[orca-ipad] Building web bundle..."
  pnpm build:web
fi

WEB_DIST="$ROOT_DIR/dist/web"
WEB_BUNDLE="$ROOT_DIR/ios/OrcaIPad/WebBundle"

if [ -d "$WEB_DIST" ]; then
  echo "[orca-ipad] Copying dist/web -> ios/OrcaIPad/WebBundle..."
  rm -rf "$WEB_BUNDLE"
  mkdir -p "$WEB_BUNDLE"
  cp -R "$WEB_DIST/." "$WEB_BUNDLE/"
else
  echo "[orca-ipad] Warning: $WEB_DIST not found; keeping existing $WEB_BUNDLE"
fi

if [ "$BUILD_SIM" = true ]; then
  echo "[orca-ipad] Building OrcaIPad for iOS Simulator..."
  xcodebuild \
    -project "$ROOT_DIR/ios/OrcaIPad.xcodeproj" \
    -scheme OrcaIPad \
    -sdk iphonesimulator \
    -destination 'generic/platform=iOS Simulator' \
    CODE_SIGNING_ALLOWED=NO \
    build
  echo "[orca-ipad] iOS Simulator build succeeded."
fi

if [ "$BUILD_MAC" = true ]; then
  echo "[orca-ipad] Building native macOS OrcaMac (Orca.app)..."
  MAC_DERIVED="$ROOT_DIR/dist/macos-derived"
  xcodebuild \
    -project "$ROOT_DIR/ios/OrcaIPad.xcodeproj" \
    -scheme OrcaMac \
    -sdk macosx \
    -configuration Release \
    -derivedDataPath "$MAC_DERIVED" \
    CODE_SIGNING_ALLOWED=NO \
    build
  APP_PATH="$MAC_DERIVED/Build/Products/Release/Orca.app"
  echo "[orca-ipad] macOS build succeeded: $APP_PATH"
fi
