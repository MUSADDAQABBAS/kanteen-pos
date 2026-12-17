#!/usr/bin/env sh
# Restore a CampusMart backup into a database.
#
#   scripts/restore.sh <file.dump | latest> [target_database]
#
# Runs inside the backend container (it has pg_restore 17):
#   docker compose -f docker-compose.prod.yml exec backend sh /app/scripts/restore.sh latest
#
# With no target database the LIVE database is replaced. Stop the app first:
#   docker compose -f docker-compose.prod.yml stop web worker beat
set -eu

FILE="${1:?Usage: restore.sh <file.dump|latest> [target_database]}"
BACKUP_DIR="${BACKUP_DIR:-/backups}"
if [ "$FILE" = "latest" ]; then
  FILE="$(ls -1t "$BACKUP_DIR"/campusmart-*.dump 2>/dev/null | head -n 1 || true)"
  [ -n "$FILE" ] || { echo "No backups in $BACKUP_DIR (to fetch the off-site copy: rclone copy \$BACKUP_REMOTE $BACKUP_DIR)"; exit 1; }
fi
[ -f "$FILE" ] || { echo "Backup file not found: $FILE"; exit 1; }

# Connection details from DATABASE_URL (postgres://user:password@host:port/name).
URL="${DATABASE_URL:?DATABASE_URL is not set}"
REST="${URL#*://}"; CRED="${REST%%@*}"; HOSTPART="${REST#*@}"
export PGUSER="${CRED%%:*}" PGPASSWORD="${CRED#*:}"
HOSTPORT="${HOSTPART%%/*}"; export PGHOST="${HOSTPORT%%:*}" PGPORT="${HOSTPORT#*:}"
LIVE_DB="${HOSTPART#*/}"
TARGET="${2:-$LIVE_DB}"

pg_restore --list "$FILE" > /dev/null || { echo "Not a readable backup: $FILE"; exit 1; }

if [ "$TARGET" = "$LIVE_DB" ]; then
  if [ "${RESTORE_CONFIRM:-}" != "yes" ]; then
    printf 'This REPLACES all data in "%s" with %s. Type yes to continue: ' "$TARGET" "$(basename "$FILE")"
    read -r answer; [ "$answer" = "yes" ] || { echo "Cancelled."; exit 1; }
  fi
  pg_restore --clean --if-exists --no-owner --single-transaction -d "$TARGET" "$FILE"
else
  psql -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$TARGET\"" -c "CREATE DATABASE \"$TARGET\""
  pg_restore --no-owner --single-transaction -d "$TARGET" "$FILE"
fi
echo "Restored $(basename "$FILE") into $TARGET."
