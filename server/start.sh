#!/bin/sh
set -e

echo "Running database migrations..."
i=0
until node_modules/.bin/node-pg-migrate up; do
  i=$((i+1)); [ "$i" -ge 30 ] && { echo "migrations failed after 30 tries" >&2; exit 1; }
  echo "migrate failed (DB not ready?), retry $i/30 in 2s"; sleep 2
done

exec node dist/index.js
