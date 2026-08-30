#!/usr/bin/env bash
set -Eeuo pipefail

APP_DIR=${APP_DIR:-/opt/letterly}
BACKUP_DIR=${BACKUP_DIR:-/var/backups/sage}
DB_FILE=${SAGE_DATA_FILE:-$APP_DIR/data/sage.sqlite}
KEEP_DAYS=${KEEP_DAYS:-14}

install -d -m 700 "$BACKUP_DIR"
if [[ ! -f "$DB_FILE" ]]; then
  echo "Database not found: $DB_FILE" >&2
  exit 1
fi

stamp=$(date -u +%Y%m%dT%H%M%SZ)
tmp="$BACKUP_DIR/sage-$stamp.sqlite"
node --input-type=module -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync(process.argv[1]); db.exec('VACUUM INTO ' + JSON.stringify(process.argv[2])); db.close();" "$DB_FILE" "$tmp"
chmod 600 "$tmp"
find "$BACKUP_DIR" -type f -name 'sage-*.sqlite' -mtime "+$KEEP_DAYS" -delete
printf 'Created %s\n' "$tmp"
