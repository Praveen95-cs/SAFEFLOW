.PHONY: help setup init-db dev-backend dev-frontend up down run test lint evaluate benchmark build-ml-dataset train-ml evaluate-ml frontend-build clean

PYTHON ?= python

help:
	@echo "SAFEFLOW Engineering Targets:"
	@echo "  make setup          - Install backend locked dependencies and frontend npm packages"
	@echo "  make init-db        - Initialize SQLite database schema"
	@echo "  make dev-backend    - Run FastAPI backend locally on :8000 (local_ml default, no API key needed)"
	@echo "  make dev-frontend   - Run React/Vite dashboard locally on :5173"
	@echo "  make up             - Build and start full stack with Docker Compose"
	@echo "  make down           - Stop Docker Compose stack"
	@echo "  make run            - One-command offline end-to-end sample evaluation (< 3 min, no API key)"
	@echo "  make evaluate       - Alias for make run (verify ML SHA-256, schema, tests, 100K/200 benchmarks)"
	@echo "  make test           - Run full Pytest suite and frontend tests/typecheck/build"
	@echo "  make lint           - Run Ruff linter across app, tests, benchmarks, and ml"
	@echo "  make benchmark      - Run 100k synthetic workload + 200 E2E + 200 concurrent benchmark"
	@echo "  make evaluate-ml    - Evaluate local ML v1.1.0 offline metrics"
	@echo "  make clean          - Remove transient test/SQLite artifacts"

setup:
	cd backend && uv pip install --system -r requirements.lock
	cd frontend && npm ci

init-db:
	cd backend && $(PYTHON) -m app.db.init_db

dev-backend:
	cd backend && $(PYTHON) -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

dev-frontend:
	cd frontend && npm run dev

up:
	docker compose up --build

down:
	docker compose down

run: evaluate

evaluate:
	cd backend && $(PYTHON) -m benchmarks.sample_evaluate

test:
	cd backend && $(PYTHON) -m pytest -v
	cd frontend && npm test && npm run typecheck && npm run build

lint:
	cd backend && $(PYTHON) -m ruff check app tests benchmarks ml

benchmark:
	cd backend && $(PYTHON) -m benchmarks.run_evaluation

build-ml-dataset:
	cd backend && $(PYTHON) -m ml.datasets.build_dataset

train-ml:
	cd backend && $(PYTHON) -m ml.train

evaluate-ml:
	cd backend && $(PYTHON) -m ml.evaluate

frontend-build:
	cd frontend && npm run typecheck && npm run build

clean:
	rm -f backend/*.db* *.db*
