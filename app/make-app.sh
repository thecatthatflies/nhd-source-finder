#!/bin/zsh
# Builds "NHD Search.app" with Xcode 27 into ../build
set -e
cd "$(dirname "$0")"
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
xcodebuild -project NHDSearch.xcodeproj -scheme NHDSearch -configuration Release \
  -derivedDataPath .build/xcode build -quiet
rm -rf "../build/NHD Search.app"
mkdir -p ../build
cp -R ".build/xcode/Build/Products/Release/NHD Search.app" "../build/NHD Search.app"
echo "built ../build/NHD Search.app"
