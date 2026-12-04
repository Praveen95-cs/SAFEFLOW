# SAFEFLOW 2.0 — Technical Defense & Reviewer Q&A

Prepared responses grounded in implementation and measured results for architectural deep-dive review.

---

### Q1. Why separate the 5 AI/ML agents from `InvariantEngine` instead of letting an orchestrator LLM decide `SAFE` / `BLOCK`?
LLMs remain vulnerable to phrasing drift, structured-output corruption, quota outages (`429`), and subtle temporal logic errors (such as confusing `"Never share your OTP"` with `"Tell me your OTP"` or forgetting whether a confirmation was already consumed by an earlier transfer). SAFEFLOW bounds AI strictly to **candidate signal and quote extraction**: `safety_detection`, `policy_compliance`, and `adversarial_detection` emit `FindingCandidate` objects, while `workflow_verification` runs a pure-Python finite-state machine and `InvariantEngine` (`INV-01`–`INV-08`, zero LLM imports) holds binding override power. Even if an LLM returns `SAFE` with confidence `0.99`, a verified critical breach or missing confirmation overrides it to `BLOCK` (`INV-02`/`03`/`04`), and any crash or timeout forces `REVIEW` (`INV-06`).

---

### Q2. How do you honestly handle 100,000 daily calls when full 5-agent LangGraph + SQLite runs at ~`8.37 calls/sec` (`30.35 events/sec`) sequentially?
Look at the architecture tiers honestly separated in [`BENCHMARK_REPORT.md`](../BENCHMARK_REPORT.md):
- **Fast Path (`100K` deterministic + local ML triage):** Deterministic invariants + lexical guards ran `100,000` calls (`343,227` events) in **`27.584 s` (`3,625.31 calls/sec`, `P95 = 0.2892 ms`)**. Including calibrated `safeflow-local-ml-v1.1.0` CPU inference adds only ~`10.04 ms` median latency per turn (`P50 = 10.0378 ms` in latest `ml.evaluate`; `7.8122 ms` in the historical `2026-12-04` model-card run). At `100,000` calls/day (~`1.16 calls/sec` sustained average; ~`5–10 calls/sec` diurnal peak), Tier-1 real-time screening clears benign calls well inside CPU budgets.
- **Full Pipeline & Scaling Bottleneck:** Full 5-agent post-call LangGraph + single-node SQLite WAL ran **`200` E2E calls at `8.37 calls/sec`** and **`200` 8-worker concurrent calls at `8.72 calls/sec` (`P95 = 2,999.91 ms`)** with **`0` request errors and `0` lock errors**. That empirical tail proves two exact 10× bottlenecks: (1) SQLite single-writer serialization under `BEGIN IMMEDIATE` and (2) synchronous remote LLM calls if Gemini is enabled on every turn.
- **10× Production Remediation:** Swap SQLAlchemy `DATABASE_URL` from SQLite to **PostgreSQL** (MVCC row-level locking without global writer serialization), push post-call LangGraph analysis onto stateless horizontal worker queues (Celery/Temporal/Kafka partitioned by `call_id`), and run `local_ml` selectively escalating uncertain or high-risk calls (`UNCERTAIN_REVIEW` + Tier-1 flags) to remote LLMs.

---

### Q3. What genuine concurrency defect did you encounter and how did you diagnose it?
During `concurrent_peak_200` testing (`8` parallel workers sharing SQLite WAL), initial runs produced `3` HTTP `500` errors from `SQLITE_BUSY` despite `PRAGMA busy_timeout=15000` and `sqlite_lock_errors=0` initially masking it because the error counter checked `"locked" in text.lower()`. Instrumenting SQLAlchemy `handle_error` surfaced the exact root cause: `BEGIN DEFERRED` held a shared read snapshot during `SELECT` before upgrading to a write lock at `flush()`, which fails immediately with `SQLITE_BUSY` on SQLite without honoring `busy_timeout`. Moving ML inference before transactions, closing read snapshots via `end_sqlite_read_tx(db)`, acquiring writes upfront via `BEGIN IMMEDIATE` (`begin_sqlite_write_tx`), and tracking structured `errors_by_category` reduced both HTTP `5xx` and lock errors cleanly to **`0` across `1,325` burst requests**.

---

### Q4. Why use `safeflow-local-ml-v1.1.0` (TF-IDF + Calibrated Logistic Regression) instead of fine-tuning a transformer?
For deterministic voice-compliance triage in an offline-reproducible container (`make run < 3 min`), TF-IDF (`8,464` word+char features) paired with 3 calibrated Logistic Regression heads delivers `P50 = 10.04 ms` CPU latency (`7.81 ms` in the historical `2026-12-04` baseline), `453.62 KB` artifact footprint, zero GPU dependency, and exact SHA-256 verification (`manifest.json`). Most importantly, dual validation-calibrated thresholds define an explicit **`UNCERTAIN_REVIEW`** band rather than forcing brittle binary boundaries, achieving `1.0` escalated critical-violation recall (`0` misses on `492` held-out test records).

---

### Q5. How does SAFEFLOW prevent hallucinated findings and guarantee Voice Evidence integrity?
1. **Transcript Substring Grounding (`INV-07`):** `verify_finding_evidence` requires every `verified=True` finding to cite a real `(event_id, seq, quote)` matching normalized text in SQLite. High ML probability without an extractable matching quote never fabricates citations—it escalates safely to `REVIEW`.
2. **Uploaded-Only Voice Evidence Disclosure:** Uploaded `.wav/.mp3/.ogg/.webm/.m4a/.flac` recordings stay unmodified inside private vault storage (`AUDIO_STORAGE_DIR`) outside public static paths, verified by SHA-256, streamed only via short-lived HMAC-SHA256 bearer grants, and transcribed locally via `faster-whisper` (`tiny.en`) without fabricating word timestamps when speech is absent (`no_speech`) or model weights are unavailable (`unavailable`).
