#!/bin/sh
set -eu
# initdb briefly starts a socket-only server. Wait for the final TCP listener
# before reconciling roles on a retained volume.
until pg_isready -h 127.0.0.1 -U mba_app -d mba >/dev/null; do sleep 1; done
exec psql -v ON_ERROR_STOP=1 --single-transaction -U postgres -d mba -f /docker-entrypoint-initdb.d/01-mba.sql
