# SAFEFLOW — AI-Powered Voice Agent Safety and Invariant Verification Platform (Frontend)

React 19, TypeScript, Vite, and Tailwind CSS v4 operator console for voice-agent call monitoring, audio evidence inspection, deterministic policy management, human review, and system observability.

---

## React & TypeScript Architecture

- **Core Stack ([`package.json`](package.json)):** React `19.0.0`, TypeScript `~5.7.2`, Vite `^6.1.0`, Tailwind CSS `^4.0.0`, and `lucide-react` icons.
- **Application Shell & Routing ([`src/App.tsx`](src/App.tsx), [`src/components/AppShell.tsx`](src/components/AppShell.tsx)):** Hash-routed single-page layout supporting light and dark themes (`safeflow-theme`), keyboard-accessible global call search, reviewer identity controls, and desktop/tablet/mobile responsive navigation.
- **Reusable Components (`src/components/`):** Form primitives & validation alerts (`FormPrimitives.tsx`), accessible drag-and-drop audio uploader (`AudioDropzoneField.tsx`), PCM waveform voice evidence player (`VoiceEvidencePlayer.tsx`), live event turn console (`CallLiveConsole.tsx`), findings & transcript inspection (`FindingsPanel.tsx`, `TranscriptTimeline.tsx`, `InvariantsPanel.tsx`), decision badges (`DecisionBadge.tsx`), and SVG schematics/charts (`PipelineSchematic.tsx`, `TraceFlowBar.tsx`, `Charts.tsx`).

---

## Main Views & Monitoring Features (`src/pages/`)

1. **Overview ([`OverviewPage.tsx`](src/pages/OverviewPage.tsx)):** Decision outcome totals (`SAFE`, `WARN`, `BLOCK`, `REVIEW`, `Pending`), incomplete evaluation banners, daily call charts, recent high-risk findings, and voice evidence summary.
2. **Call Monitoring ([`CallsPage.tsx`](src/pages/CallsPage.tsx)):** Unified call table with outcome/channel/policy/incomplete filters (`useCallFilter.ts`), accessible **New Call** modal creation, and interactive **Live Call Monitor** turn ingestion.
3. **Call Investigation ([`CallInvestigationPage.tsx`](src/pages/CallInvestigationPage.tsx)):** Plain decision summary, 7-step audit traceability chain, evidence-grounded findings linked to transcript turns and audio segments, 5-agent run outputs, deterministic invariant verdicts (`INV-01`–`INV-08`), and simulated intervention triggers.
4. **Audio Recognition ([`AudioRecognitionPage.tsx`](src/pages/AudioRecognitionPage.tsx)):** Uploaded call recording manager (`.wav/.mp3/.ogg/.webm/.m4a/.flac`, `<= 25 MB`), upload progress tracking, local ASR transcription status, direct 5-agent analysis action, and synchronized word-level audio playback.
5. **Safety & Policies ([`SafetyPoliciesPage.tsx`](src/pages/SafetyPoliciesPage.tsx)):** Structured creation of versioned `Policy` snapshots (`formValidation.ts`) and live view of the `INV-01`–`INV-08` deterministic invariant registry.
6. **Human Review ([`HumanReviewPage.tsx`](src/pages/HumanReviewPage.tsx)):** Prioritized review queue (`BLOCK` > `REVIEW` > `WARN`/incomplete) with `INV-02` critical non-downgrade guards, confirmation prompts for escalations/overrides, and audit history.
7. **AI & Agent Observability ([`AgentObservabilityPage.tsx`](src/pages/AgentObservabilityPage.tsx)):** 5-agent LangGraph execution telemetry, local ML probability regime status (`safeflow-local-ml-v1.1.0`), and optional Gemini provider state.
8. **System Health & Benchmarks ([`SystemHealthBenchmarksPage.tsx`](src/pages/SystemHealthBenchmarksPage.tsx)):** Live `/health/detailed` + `/health/provider` subsystem status strictly separated from recorded offline benchmark provenance ([`src/data/benchmarkProvenance.ts`](src/data/benchmarkProvenance.ts)).

---

## Backend API Integration

- **API Client ([`src/api/client.ts`](src/api/client.ts)):** Typed `fetch` and `XMLHttpRequest` wrapper for `/health`, `/health/detailed`, `/health/provider`, `/api/v1/analytics/overview`, `/api/v1/policies`, `/api/v1/invariants`, `/api/v1/calls`, `/api/v1/calls/{id}/events`, `/analyze`, `/report`, `/reviews`, `/intervene`, `/stream` (SSE), and `/audio*` endpoints (`src/types/safeflow.ts`).
- **Base URL & Proxy:** Uses `VITE_API_BASE_URL` when set, defaulting to same-origin relative requests proxied by [`nginx.conf`](nginx.conf) in Docker (`http://localhost:3000` -> `backend:8000`).

---

## Installation & Scripts

Requires **Node.js 20+ / 24+** (`npm`):

```bash
cd frontend
npm ci
```

Verified commands from [`package.json`](package.json):

```bash
# Start Vite development server (default port 5173)
npm run dev

# Run TypeScript type checking
npm run typecheck

# Run frontend unit test suites (node --test across tests/*.test.ts)
npm test

# Type-check and build production bundle (dist/)
npm run build

# Preview built production bundle locally
npm run preview
```

Unit tests in `tests/` (`audioLibrary.test.ts`, `callFilter.test.ts`, `formValidation.test.ts`, `format.test.ts`, `humanize.test.ts`, `nginxProxy.test.ts`, `observability.test.ts`, `voiceEvidence.test.ts`) run cleanly via Node's native test runner without a browser harness.
