#!/usr/bin/env bash
set -euo pipefail

archive="$1"
minimum_major="${IOS_SDK_MIN_MAJOR:-27}"

fail() {
  printf '::error::%s\n' "$1" >&2
  exit 1
}

if ! [[ "$minimum_major" =~ ^[1-9][0-9]*$ ]]; then
  fail 'IOS_SDK_MIN_MAJOR must be a positive integer.'
fi

app_path="$(/usr/libexec/PlistBuddy -c 'Print :ApplicationProperties:ApplicationPath' "$archive/Info.plist")"
app="$archive/Products/$app_path"
bundle_sdk="$(/usr/libexec/PlistBuddy -c 'Print :DTSDKName' "$app/Info.plist")"
if ! [[ "$bundle_sdk" =~ ^iphoneos([0-9]+)(\.[0-9]+)*$ ]] ||
   (( 10#${BASH_REMATCH[1]} < minimum_major )); then
  fail "The archived app Info.plist must report iPhoneOS SDK $minimum_major or later (found $bundle_sdk)."
fi

executable="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Info.plist")"
binary_sdk="$(xcrun vtool -show-build "$app/$executable" | awk '
  $1 == "cmd" { platform = "" }
  $1 == "platform" { platform = $2 }
  $1 == "sdk" && platform != "" { print platform ":" $2 }
' | sort -u)"
if ! [[ "$binary_sdk" =~ ^IOS:([0-9]+)(\.[0-9]+)*$ ]] ||
   (( 10#${BASH_REMATCH[1]} < minimum_major )); then
  fail "The archived executable must target iOS and use SDK $minimum_major or later (found ${binary_sdk:-no SDK})."
fi

printf '%s\n' "${binary_sdk#IOS:}"
