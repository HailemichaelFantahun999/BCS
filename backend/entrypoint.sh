#!/bin/sh
set -e

echo "Waiting for PostgreSQL at ${POSTGRES_HOST:-db}:${POSTGRES_PORT:-5432}..."
python - <<'EOF'
import os, time, psycopg
for attempt in range(60):
    try:
        psycopg.connect(
            host=os.environ.get("POSTGRES_HOST", "db"),
            port=os.environ.get("POSTGRES_PORT", "5432"),
            dbname=os.environ.get("POSTGRES_DB", "bcs"),
            user=os.environ.get("POSTGRES_USER", "bcs"),
            password=os.environ.get("POSTGRES_PASSWORD", "bcs"),
        ).close()
        break
    except Exception:
        time.sleep(1)
else:
    raise SystemExit("Database not reachable")
EOF

python manage.py migrate --noinput
python manage.py collectstatic --noinput >/dev/null

# Role groups + first administrator (from DJANGO_SUPERUSER_* env vars). No budget data is created.
python manage.py bootstrap

exec "$@"
