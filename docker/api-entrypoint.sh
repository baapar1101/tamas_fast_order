#!/bin/sh
# Prepares /data (a Docker volume or a Hamravesh disk, which may arrive
# root-owned), applies migrations, then runs the API as the unprivileged
# `node` user.
set -e

for dir in /data/storage /data/private-storage /data/app-private; do
  mkdir -p "$dir"
done

# Photos recovered after the November 2026 server loss (and copied from the
# old server's apps/api/storage: product/, slide/) ship inside the image;
# copy any that the disk does not have yet (never overwrite newer files).
if [ -d /app/seed-uploads ]; then
  cp -rn /app/seed-uploads/. /data/storage/ 2>/dev/null || true
fi

if [ "$(id -u)" = "0" ]; then
  chown -R node:node /data/storage /data/private-storage /data/app-private 2>/dev/null || true
  chmod 700 /data/private-storage /data/app-private 2>/dev/null || true
  RUN_AS="setpriv --reuid=node --regid=node --init-groups"
else
  RUN_AS=""
fi

if [ "${RUN_MIGRATIONS:-true}" != "false" ]; then
  echo "applying database migrations..."
  $RUN_AS node dist/src/db/migrate.js
fi

watermark_site=${PUBLIC_SITE_URL:-https://tamasmarket.com}
if [ "${PRODUCT_WATERMARK_BACKFILL:-false}" = "true" ] \
  && [ "${STORAGE_DRIVER:-}" = "s3" ] \
  && [ "${watermark_site%/}" = "https://tamasmarket.com" ] \
  && [ "${1:-}" = "node" ] && [ "${2:-}" = "dist/src/index.js" ]; then
  # Once per production data volume. Keep the API available while images are scanned.
  $RUN_AS flock -n /data/app-private/product-watermark-v1.lock sh -c '
    done_file=/data/app-private/product-watermark-v1.done
    [ ! -f "$done_file" ] || exit 0
    sleep 20
    umask 077
    nice -n 10 node dist/scripts/clean-product-watermarks.js --apply \
      >> /data/app-private/product-watermark-v1.log 2>&1 && touch "$done_file"
  ' &
fi

exec $RUN_AS "$@"
