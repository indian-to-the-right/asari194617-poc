#!/usr/bin/env bash
set -euo pipefail

deploy=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
test_root=$(mktemp -d)
trap 'rm -rf -- "$test_root"' EXIT
export BACKUP_MOUNT="$test_root/mount"
export BACKUP_STATE_DIRECTORY="$test_root/state"
export BACKUP_CONFIGURATION_DIRECTORY="$test_root/configuration"
export BACKUP_KEEP_GENERATIONS=2
export PATH="$test_root/bin:$PATH"
target="$BACKUP_MOUNT/yorimichi-db"
mkdir -p -- "$test_root/bin" "$BACKUP_STATE_DIRECTORY" "$BACKUP_MOUNT"
mkdir -m 0700 -- "$target"
real_date=$(command -v date)
export real_date
export test_now=1800000000

cat > "$test_root/bin/mountpoint" <<'SH'
#!/usr/bin/env bash
[[ ${BACKUP_TEST_MOUNTED:-true} == true ]]
SH
cat > "$test_root/bin/date" <<'SH'
#!/usr/bin/env bash
if [[ $# == 1 && $1 == +%s ]]; then
  printf '%d\n' "$test_now"
else
  exec "$real_date" "$@"
fi
SH
cat > "$test_root/bin/docker" <<'SH'
#!/usr/bin/env bash
printf '%s\n' 'A logical dump.'
[[ ${BACKUP_TEST_DUMP_FAILS:-false} != true ]]
SH
chmod +x "$test_root/bin/"*

backup() {
  bash "$deploy/backup-db.sh" "$1"
}

expect_failure() {
  local message=$1 output
  shift
  if output=$("$@" 2>&1) || [[ $output != *"$message"* ]]; then
    printf 'Expected failure containing %s. Got %s\n' "$message" "$output" >&2
    exit 1
  fi
}

archive_name() {
  "$real_date" -u -d "@$1" '+geek-poc-db-%Y%m%dT%H%M%SZ.sql.gz'
}

expect_failure 'No completed database backup' backup check
BACKUP_TEST_MOUNTED=false expect_failure 'is not mounted' backup create
backup create
first="$target/$(archive_name "$test_now")"
[[ $(gzip -dc -- "$first") == 'A logical dump.' ]]
[[ $(stat -c '%a' -- "$first") == 600 ]]
backup check
test_now=$(( test_now + 3600 ))
failed="$target/$(archive_name "$test_now")"
BACKUP_TEST_DUMP_FAILS=true expect_failure 'Previous generations were preserved' backup create
[[ -f $first && ! -e $failed ]]
[[ -z $(find "$target" -name '.backup.*' -print) ]]
test_now=$(( test_now + 3600 ))
expect_failure 'outside the maximum age' backup check
backup create
second="$target/$(archive_name "$test_now")"
test_now=$(( test_now + 3600 ))
touch -- "$target/other.sql.gz"
backup create
[[ ! -e $first && -f $second && -f "$target/$(archive_name "$test_now")" && -f "$target/other.sql.gz" ]]
backup check
printf 'Backup tests passed.\n'
