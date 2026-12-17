#!/usr/bin/env sh
# Prove the latest backup can be restored: restore it into a scratch database, compare row counts
# with the live database, run the stock check against it, then drop it. Safe to run any time.
#
#   docker compose -f docker-compose.prod.yml exec backend sh /app/scripts/test_restore.sh
set -eu
SCRATCH=campusmart_restore_test
sh "$(dirname "$0")/restore.sh" "${1:-latest}" "$SCRATCH"

URL="$DATABASE_URL"; REST="${URL#*://}"; CRED="${REST%%@*}"; HOSTPART="${REST#*@}"
export PGUSER="${CRED%%:*}" PGPASSWORD="${CRED#*:}"; HOSTPORT="${HOSTPART%%/*}"
export PGHOST="${HOSTPORT%%:*}" PGPORT="${HOSTPORT#*:}"; LIVE_DB="${HOSTPART#*/}"

status=0
for table in sales_sale sales_saleitem sales_payment inventory_stockmovement inventory_stocklevel catalogue_product core_user; do
  live=$(psql -d "$LIVE_DB" -tAc "SELECT count(*) FROM $table")
  copy=$(psql -d "$SCRATCH" -tAc "SELECT count(*) FROM $table")
  echo "$table: live $live, restored $copy"
  # The live database may have grown since the backup; the copy must never have more rows.
  [ "$copy" -le "$live" ] && [ "$copy" -gt 0 ] || status=1
done
DATABASE_URL="postgres://$PGUSER:$PGPASSWORD@$PGHOST:$PGPORT/$SCRATCH" python /app/manage.py verify_stock || status=1
psql -d postgres -c "DROP DATABASE \"$SCRATCH\"" > /dev/null
[ $status -eq 0 ] && echo "RESTORE TEST PASSED" || { echo "RESTORE TEST FAILED"; exit 1; }
