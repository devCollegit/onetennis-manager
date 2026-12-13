FROM python:3.12-slim
WORKDIR /app
COPY server.py build_standalone.py ./
COPY web ./web
ENV PORT=8000
# Synthetic-data trial. DB lives on the container's disk and resets on redeploy.
CMD ["sh", "-c", "python3 server.py --port ${PORT} --db /tmp/trial.sqlite3 --staff-demo --quick-codes --public-host ${ONETENNIS_PUBLIC_HOST}"]
