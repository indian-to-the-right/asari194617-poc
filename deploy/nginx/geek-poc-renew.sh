#!/bin/sh
set -eu

if [ "${RENEWED_LINEAGE:-}" = /etc/letsencrypt/live/api.geek-poc.asari194617.com ]; then
    nginx -t
    systemctl reload nginx
fi
