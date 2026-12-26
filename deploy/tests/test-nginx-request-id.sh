#!/usr/bin/env bash
# Local nginx only, using Unix sockets for both the client and the test upstream.
set -euo pipefail

config=$(cd "$(dirname "$0")/../nginx" && pwd)/geek-poc.conf
tmp=$(mktemp -d /tmp/geek-nginx.XXXXXXXX)
cleanup() {
  if [[ -n "${pid:-}" ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" || true
  fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
cd "$tmp"

cat > nginx.conf <<'NGINX'
daemon off;
master_process off;
pid nginx.pid;
error_log error.log;
events {}
http {
  client_body_temp_path body;
  proxy_temp_path proxy;
  fastcgi_temp_path fastcgi;
  scgi_temp_path scgi;
  uwsgi_temp_path uwsgi;
  access_log off;
  server {
    listen unix:upstream.sock;
    add_header X-Request-ID $http_x_request_id always;
    add_header X-Received-ID $http_x_request_id always;
    if ($arg_case = timeout) { return 504; }
    if ($arg_case = gateway) { return 502; }
    return 503;
  }
  include proxy.conf;
}
NGINX

sed -e 's/listen 80;/listen unix:http.sock;/' \
    -e 's/listen 443 ssl;/listen unix:api.sock;/' \
    -e '/letsencrypt/d' \
    -e 's|/var/log/nginx/geek-poc.access.log|access.log|g' \
    -e 's|http://127.0.0.1:18097|http://unix:upstream.sock|g' \
    "$config" > proxy.conf
nginx -p "$tmp/" -e stderr -t -c nginx.conf
nginx -p "$tmp/" -e stderr -c nginx.conf &
pid=$!
for _ in {1..100}; do
  if [[ -S api.sock ]]; then break; fi
  sleep 0.05
done

check() {
  local id target=${4:-/v1/maps/static?spot_id=private-query}
  curl --silent --show-error --noproxy '*' --max-time 4 --unix-socket api.sock \
    -H 'X-Request-ID: 11111111111111111111111111111111' \
    -H 'Authorization: Bearer private-token' \
    -D headers -o /dev/null "http://localhost$target&case=$1"
  grep -q '^HTTP/1.1 503 ' headers
  [[ $(grep -ci '^X-Request-ID:' headers) == 1 ]]
  id=$(awk '/^X-Request-ID:/ {print $2}' headers | tr -d '\r')
  [[ "$id" =~ ^[a-f0-9]{32}$ && "$id" != 11111111111111111111111111111111 ]]
  if [[ "$2" == 503 ]]; then grep -q "^X-Received-ID: $id" headers; fi
  grep -q "request_id=$id upstream_status=$2 upstream_seconds=[0-9.]* reason=$3" access.log
}

check maps 503 api_unavailable
check gateway 502 upstream_bad_gateway
check timeout 504 upstream_timeout
check gateway 502 upstream_bad_gateway '/v1/posts?near_latitude=37.90&near_longitude=139.02'

rm -- upstream.sock
check unavailable 502 upstream_bad_gateway '/v1/posts?near_latitude=37.90&near_longitude=139.02'
check unavailable 502 upstream_bad_gateway '/healthz?probe=disconnected-upstream'
grep -q 'probe=disconnected-upstream' error.log
if grep -Eq 'private-token|spot_id|private-query|near_latitude|near_longitude' access.log error.log; then exit 1; fi
