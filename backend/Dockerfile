FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_SYSTEM_PYTHON=1 \
    DATABASE_URL=sqlite:////app/data/safeflow.db \
    LLM_PROVIDER=local_ml \
    LOCAL_ML_ENABLED=true

RUN pip install --no-cache-dir uv

COPY requirements.lock ./
RUN uv pip install --system --no-cache -r requirements.lock

COPY app ./app
COPY ml ./ml
COPY benchmarks ./benchmarks

RUN mkdir -p /app/data && python -m app.db.init_db

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health')" || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
