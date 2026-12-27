#!/bin/bash
set -euo pipefail
source infra/release/version.sh
unset SDKROOT DEVELOPER_DIR MACOSX_DEPLOYMENT_TARGET CC CXX LD AR
output="$PWD/.local/release-assets"
mkdir -p "$output"
builddir="$PWD/.local/apple-release"
common=(-quiet -project apps/apple/Yomu.xcodeproj -configuration Release -derivedDataPath "$builddir"
  "MARKETING_VERSION=$version" "CURRENT_PROJECT_VERSION=$build" CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM=)
products="$builddir/Build/Products"
check_version() {
  [[ $(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$1") = "$version" ]]
  [[ $(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' "$1") = "$build" ]]
}
/usr/bin/xcodebuild "${common[@]}" -scheme YomuMac -destination 'generic/platform=macOS' \
  ONLY_ACTIVE_ARCH=NO 'ARCHS=arm64 x86_64' CODE_SIGN_IDENTITY=- CODE_SIGN_INJECT_BASE_ENTITLEMENTS=NO build
mac="$products/Release/YomuMac.app"
check_version "$mac/Contents/Info.plist"
archs=$(lipo -archs "$mac/Contents/MacOS/YomuMac")
[[ " $archs " == *" arm64 "* && " $archs " == *" x86_64 "* ]]
codesign --verify --deep --strict "$mac"
ditto -c -k --keepParent "$mac" "$output/yomu-$version-macos-universal.zip"
/usr/bin/xcodebuild "${common[@]}" -scheme Yomu -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
ios="$products/Release-iphoneos/Yomu.app"
check_version "$ios/Info.plist"
check_version "$ios/PlugIns/Share.appex/Info.plist"
[[ $(lipo -archs "$ios/Yomu") == arm64 ]]
stage=$(mktemp -d "$builddir/package.XXXXXXXX")
mkdir "$stage/Payload"
ditto "$ios" "$stage/Payload/Yomu.app"
ditto -c -k --keepParent "$stage/Payload" "$output/yomu-$version-ios-unsigned.ipa"
unzip -tq "$output/yomu-$version-ios-unsigned.ipa"
unzip -tq "$output/yomu-$version-macos-universal.zip"
