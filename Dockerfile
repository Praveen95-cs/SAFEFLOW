# Root single-container SAFEFLOW build (Backend API + Built Frontend SPA)
FROM node:24-alpine AS frontend-builder

WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm ci
COPY frontend/index.html frontend/tsconfig.json frontend/vite.config.ts ./
COPY frontend/src ./src
RUN npm run build

FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DATABASE_URL=sqlite:////app/data/safeflow.db \
    SAFEFLOW_STATIC_DIR=/app/static \
    LLM_PROVIDER=local_ml \
    LOCAL_ML_ENABLED=true

RUN pip install --no-cache-dir uv

COPY backend/requirements.lock ./requirements.lock
RUN uv pip install --system --no-cache -r requirements.lock

COPY backend/app ./app
COPY backend/ml ./ml
COPY backend/benchmarks ./benchmarks
COPY --from=frontend-builder /frontend/dist ./static

RUN mkdir -p /app/data && python -m app.db.init_db

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health')" || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
