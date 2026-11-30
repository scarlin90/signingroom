#!/bin/sh
set -e

chmod 700 /var/lib/tor/signingroom

(
  while [ ! -f /var/lib/tor/signingroom/hostname ]; do
    sleep 1
  done
  ONION=$(cat /var/lib/tor/signingroom/hostname)
  echo "============================================================"
  echo "Signing Room Onion Service Ready:"
  echo "http://${ONION}"
  echo "============================================================"
) &

exec tor -f /etc/tor/torrc