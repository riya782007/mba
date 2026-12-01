FROM pgvector/pgvector:pg16
# Local checkouts can have a restrictive umask. The unprivileged postgres
# process needs to read both bootstrap files after the entrypoint drops root.
COPY --chmod=0444 pg_hba.conf /etc/postgresql/mba_hba.conf
COPY --chmod=0444 postgres.sql /docker-entrypoint-initdb.d/01-mba.sql
COPY --chmod=0555 sync-roles.sh /usr/local/bin/mba-sync-roles
