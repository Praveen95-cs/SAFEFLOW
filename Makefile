.PHONY: help setup init-db dev-backend dev-frontend up down test lint benchmark frontend-build clean

PYTHON ?= python

help:
	@echo "SAFEFLOW Engineering Targets:"
	@echo "  make setup          - Install backend locked dependencies and frontend npm packages"
	@echo "  make init-db        - Initialize SQLite database schema"
	@echo "  make dev-backend    - Run FastAPI backend locally on :8000"
	@echo "  make dev-frontend   - Run React/Vite dashboard locally on :5173"
	@echo "  make up             - Build and start full stack with Docker Compose"
	@echo "  make down           - Stop Docker Compose stack"
	@echo "  make test           - Run Pytest suite and frontend typecheck/build"
	@echo "  make lint           - Run Ruff linter across backend app, tests, and benchmarks"
	@echo "  make benchmark      - Run 100k synthetic workload + E2E benchmark report"
	@echo "  make clean          - Remove transient test/SQLite artifacts"

setup:
	cd backend && uv pip install --system -r requirements.lock
	cd frontend && npm ci

init-db:
	cd backend && $(PYTHON) -m app.db.init_db

dev-backend:
	cd backend && uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

dev-frontend:
	cd frontend && npm run dev

up:
	docker compose up --build

down:
	docker compose down

test:
	cd backend && pytest -v
	cd frontend && npm run typecheck && npm run build

lint:
	cd backend && ruff check app tests benchmarks

benchmark:
	cd backend && $(PYTHON) -m benchmarks.run_evaluation

frontend-build:
	cd frontend && npm run typecheck && npm run build

clean:
	rm -f backend/*.db* *.db*
