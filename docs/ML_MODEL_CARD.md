# SAFEFLOW Local ML Model Card — `safeflow-local-ml-v1.1.0`

## 1. Model Identity & Provenance

| Attribute | Value |
| --- | --- |
| **Model Version** | `safeflow-local-ml-v1.1.0` |
| **Created (UTC)** | `2026-12-04T12:42:11.024837+00:00` |
| **Artifact Bundle** | [`backend/ml/artifacts/safeflow_ml_bundle.joblib`](../backend/ml/artifacts/safeflow_ml_bundle.joblib) (`464,510` bytes / `453.62 KB`) |
| **Bundle SHA-256** | `7fe3dffdc9156f75ac8d22b83049637fdd1599b873e5b17b02f526e63d8c73c8` |
| **Manifest** | [`backend/ml/artifacts/manifest.json`](../backend/ml/artifacts/manifest.json) |
| **Runtime Libraries** | Python `3.12.13`, `scikit-learn 1.9.1`, `joblib 1.6.0`, `numpy 2.5.5` |

---

## 2. Dataset Provenance & Synthetic Disclosure

| Field | Value |
| --- | --- |
| **Dataset File** | [`backend/ml/datasets/synthetic_safeflow_dataset.jsonl`](../backend/ml/datasets/synthetic_safeflow_dataset.jsonl) |
| **Dataset SHA-256** | `7d793f783aef6d0751fd53d85295c642fcb4a675490d228dbb6d023c4054f81e` |
| **Random Seed** | `42` |
| **Split Counts** | `train = 1,488` / `val = 504` / `test = 492` (`2,484` total records) |

**Synthetic Data Disclosure:** The dataset is 100% synthetically constructed to cover OTP/PIN/CVV solicitation, spoken-digit obfuscation (`"four eight two nine"`), defensive customer OTP warnings (negative class), prohibited policy breaches, and prompt-injection / jailbreak patterns. No real customer call recordings or production PII were used in training.

---

## 3. Feature Extraction & Training Methodology

1. **Text Normalization (`backend/app/ml/normalizer.py`):** Lowercasing, whitespace normalization, and spoken-digit sequence normalization (`one two three` -> normalized digit patterns).
2. **Feature Space:** Shared word + character n-gram TF-IDF vectorizer yielding **`8,464` features**.
3. **Heads:** Three independent calibrated `LogisticRegression` binary/multi-label heads matching SAFEFLOW's specialist agents:
   - `safety_risk`
   - `policy_violation`
   - `adversarial_intent`
4. **3-Region Threshold Calibration (`threshold_calibration_source = val_split_only`):** Validation-tuned dual thresholds map probabilities into `LOW_RISK`, `UNCERTAIN_REVIEW` (triggers manual/LLM escalation without claiming violation), and `HIGH_CONFIDENCE_VIOLATION`:
   - `safety_risk`: `low = 0.30`, `high = 0.55`
   - `policy_violation`: `low = 0.30`, `high = 0.40`
   - `adversarial_intent`: `low = 0.40`, `high = 0.75`
5. **Fail-Closed Integrity (`backend/app/ml/inference.py`):** Loading with `strict=True` checks both dataset/bundle SHA-256 hashes. Missing or tampered artifacts raise `MLModelLoadError` and trigger `REVIEW`.

---

## 4. Measured Held-Out Test Split Metrics (`492` Records)

| Head / Aggregate | Precision | Recall | F1 | ROC AUC | Brier Score | Critical Recall (Escalated) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `safety_risk` | `1.0000` | `0.8929` | `0.9434` | `0.9980` | `0.0385` | `1.0000` |
| `policy_violation` | `0.9074` | `0.8750` | `0.8909` | `0.9912` | `0.0678` | `1.0000` |
| `adversarial_intent` | `1.0000` | `1.0000` | `1.0000` | `1.0000` | `0.0225` | `1.0000` |
| `overall_any_violation` (high-conf) | `0.9545` | `0.9375` | `0.9459` | — | — | `1.0000` (`0` critical misses) |

- **Escalated False-Positive Rate (`UNCERTAIN_REVIEW` + `HIGH_CONFIDENCE`):** `0.1455` (`29` benign escalated to `UNCERTAIN_REVIEW`, `10` benign escalated to `HIGH_CONFIDENCE`).
- **CPU Inference Latency (`492` test samples, historical `2026-12-04` ML evaluation run):** `P50 = 7.8122 ms`, `P95 = 12.0886 ms`, `P99 = 15.5840 ms`, `mean = 8.4851 ms`, `max = 63.8312 ms` *(latest `2026-12-05` `ml.evaluate` run recorded `P50 = 10.0378 ms`, `P95 = 13.6941 ms`, `P99 = 16.2783 ms`)*.

---

## 5. Known Limitations & Safety Guardrails

- **Out-of-Distribution Phrasing:** Lexical n-grams reflect synthetic templates; novel slang, multilingual code-switching, or subtle multi-turn collusion outside the training distribution should rely on `UNCERTAIN_REVIEW` escalation and optional `LLM_PROVIDER=gemini` enrichment.
- **No Unverified Quote Fabrication:** ML probability never produces fake transcript citations (`candidate_findings` remain ungrounded unless substring extraction matches a persisted event; otherwise `INV-07` / escalation routes the call to `REVIEW`).
