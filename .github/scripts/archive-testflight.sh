#!/usr/bin/env bash
set -euo pipefail

if ! [[ -n "$ASC_API_KEY" && "$ASC_API_KEY_ID" =~ ^[A-Z0-9]{10}$ &&
    "$ASC_ISSUER_ID" =~ ^[[:xdigit:]]{8}(-[[:xdigit:]]{4}){3}-[[:xdigit:]]{12}$ ]]; then
  echo '::error::Set the App Store Connect team key, key ID, and issuer ID on the testflight environment.'
  exit 1
fi
if ! [[ -n "$IOS_DISTRIBUTION_P12" && -n "$IOS_DISTRIBUTION_P12_PASSWORD" &&
    -n "$IOS_APP_STORE_PROFILE" ]]; then
  echo '::error::Set the distribution certificate, certificate password, and App Store profile on the testflight environment.'
  exit 1
fi

umask 077
private_dir="$(mktemp -d "$RUNNER_TEMP/testflight.XXXXXXXX")"
keychain="$private_dir/signing.keychain-db"
installed_profile=''
original_keychains=()
while IFS= read -r entry; do
  entry="${entry#*\"}"
  entry="${entry%\"}"
  if [[ -n "$entry" ]]; then original_keychains+=("$entry"); fi
done < <(security list-keychains -d user)

cleanup() {
  if [[ -n "$installed_profile" ]]; then rm -f -- "$installed_profile"; fi
  if [[ -f "$keychain" ]]; then
    security delete-keychain "$keychain" >/dev/null 2>&1 || true
    if [[ ${#original_keychains[@]} -gt 0 ]]; then
      security list-keychains -d user -s "${original_keychains[@]}" || true
    fi
  fi
  rm -rf -- "$private_dir"
}
trap cleanup EXIT

bundle_id=com.asari194617.geekpoc
key_file="$private_dir/AuthKey_$ASC_API_KEY_ID.p8"
certificate="$private_dir/distribution.p12"
profile="$private_dir/distribution.mobileprovision"
decoded_profile="$private_dir/profile.plist"
archive="$private_dir/YorimichiRide.xcarchive"
options="$private_dir/ExportOptions.plist"
printf '%s\n' "$ASC_API_KEY" >"$key_file"
printf '%s' "$IOS_DISTRIBUTION_P12" | /usr/bin/base64 -D >"$certificate"
printf '%s' "$IOS_APP_STORE_PROFILE" | /usr/bin/base64 -D >"$profile"
unset ASC_API_KEY IOS_DISTRIBUTION_P12 IOS_APP_STORE_PROFILE

keychain_password="$(openssl rand -hex 24)"
security create-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$keychain_password" "$keychain"
security import "$certificate" -P "$IOS_DISTRIBUTION_P12_PASSWORD" -f pkcs12 \
  -T /usr/bin/codesign -T /usr/bin/security -k "$keychain"
unset IOS_DISTRIBUTION_P12_PASSWORD
security set-key-partition-list -S apple-tool:,apple: -s -k "$keychain_password" "$keychain" >/dev/null
unset keychain_password
security list-keychains -d user -s "$keychain"

security cms -D -i "$profile" -o "$decoded_profile"
identities="$(security find-identity -v -p codesigning "$keychain" | awk '/Apple Distribution:/ {print $2}')"
profile_metadata="$(python3 - "$decoded_profile" "$APPLE_TEAM_ID" "$bundle_id" "$identities" <<'PY'
from datetime import datetime, timezone
from hashlib import sha1
import plistlib
import re
import sys

path, team, bundle_id, identities = sys.argv[1:]
with open(path, 'rb') as file:
    profile = plistlib.load(file)
entitlements = profile['Entitlements']
expires = profile['ExpirationDate'].replace(tzinfo=timezone.utc)
profile_id = profile['UUID']
if (
    profile.get('TeamIdentifier') != [team]
    or entitlements.get('application-identifier') != f'{team}.{bundle_id}'
    or entitlements.get('get-task-allow') is not False
    or not entitlements.get('com.apple.developer.associated-domains')
    or 'ProvisionedDevices' in profile
    or profile.get('ProvisionsAllDevices')
    or expires <= datetime.now(timezone.utc)
    or not re.fullmatch(r'[A-Fa-f0-9]{8}(?:-[A-Fa-f0-9]{4}){3}-[A-Fa-f0-9]{12}', profile_id)
):
    raise SystemExit('The profile must be a valid App Store profile for this bundle, with Associated Domains.')
certificates = {sha1(cert).hexdigest().upper() for cert in profile['DeveloperCertificates']}
matching = certificates.intersection(identities.split())
if len(matching) != 1:
    raise SystemExit('The App Store profile must match one Apple Distribution identity in the imported keychain.')
print(profile_id, next(iter(matching)))
PY
)"
read -r profile_id signing_identity <<<"$profile_metadata"

profile_directory="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
mkdir -p "$profile_directory"
profile_destination="$profile_directory/$profile_id.mobileprovision"
if [[ -e "$profile_destination" ]]; then
  cmp -s "$profile" "$profile_destination"
else
  cp "$profile" "$profile_destination"
  installed_profile="$profile_destination"
fi

node "$(dirname "$0")/configure-testflight-signing.cjs" "$APPLE_TEAM_ID" "$bundle_id" "$profile_id"
build_number="$((1000 + GITHUB_RUN_NUMBER)).$GITHUB_RUN_ATTEMPT"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $build_number" ios/app/Info.plist
xcodebuild archive -workspace ios/app.xcworkspace -scheme app -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$archive" \
  CURRENT_PROJECT_VERSION="$build_number"

app_version="$(/usr/libexec/PlistBuddy -c 'Print :ApplicationProperties:CFBundleShortVersionString' "$archive/Info.plist")"
archived_build="$(/usr/libexec/PlistBuddy -c 'Print :ApplicationProperties:CFBundleVersion' "$archive/Info.plist")"
if ! [[ "$app_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$archived_build" == "$build_number" ]]; then
  echo '::error::Xcode did not archive the expected version and build number.'
  exit 1
fi
archive_sdk="$(bash "$(dirname "$0")/check-testflight-archive-sdk.sh" "$archive")"
printf 'Verified iPhoneOS SDK %s in the archived app.\n' "$archive_sdk"

plutil -create xml1 "$options"
plutil -insert method -string app-store-connect "$options"
plutil -insert destination -string upload "$options"
plutil -insert teamID -string "$APPLE_TEAM_ID" "$options"
plutil -insert signingStyle -string manual "$options"
plutil -insert signingCertificate -string "$signing_identity" "$options"
plutil -insert provisioningProfiles -dictionary "$options"
/usr/libexec/PlistBuddy -c "Add :provisioningProfiles:$bundle_id string $profile_id" "$options"
plutil -insert manageAppVersionAndBuildNumber -bool NO "$options"
plutil -insert testFlightInternalTestingOnly -bool YES "$options"
xcodebuild -exportArchive -archivePath "$archive" -exportPath "$private_dir/export" \
  -exportOptionsPlist "$options" -allowProvisioningUpdates -authenticationKeyPath "$key_file" \
  -authenticationKeyID "$ASC_API_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID"
printf 'app_version=%s\nbuild_number=%s\n' "$app_version" "$build_number" >>"$GITHUB_OUTPUT"
printf 'Uploaded iOS build %s (%s) to internal TestFlight with iPhoneOS SDK %s.\n' \
  "$app_version" "$build_number" "$archive_sdk" >>"$GITHUB_STEP_SUMMARY"
