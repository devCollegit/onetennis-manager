FROM python:3.12-slim
WORKDIR /app
COPY server.py attendance_xlsx.py sheet_import.py ./
COPY web ./web
ENV PORT=8000
# Container must listen on all interfaces even if the public host env is missing.
ENV ONETENNIS_BIND=0.0.0.0
# Synthetic-data trial. DB lives on the container's disk and resets on redeploy.
CMD ["sh", "-c", "python3 server.py --port ${PORT} --db /tmp/trial.sqlite3 --staff-demo --quick-codes --public-host \"${ONETENNIS_PUBLIC_HOST:-$RENDER_EXTERNAL_HOSTNAME}\""]
