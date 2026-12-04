import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, apiClient } from "./api/client";
import { AppShell } from "./components/AppShell";
import { AgentObservabilityPage } from "./pages/AgentObservabilityPage";
import { AudioRecognitionPage } from "./pages/AudioRecognitionPage";
import { CallsPage, type CallsSubView } from "./pages/CallsPage";
import type { InvestigationTab } from "./pages/CallInvestigationPage";
import { OverviewPage } from "./pages/OverviewPage";
import { HumanReviewPage } from "./pages/HumanReviewPage";
import { SafetyPoliciesPage } from "./pages/SafetyPoliciesPage";
import { SystemHealthBenchmarksPage } from "./pages/SystemHealthBenchmarksPage";
import type {
  AnalyticsOverview,
  Call,
  CallCreatePayload,
  CallReport,
  ConversationEvent,
  DetailedSystemHealthResponse,
  EventIngestPayload,
  GlobalFindingItem,
  HealthResponse,
  HumanReviewCreatePayload,
  InterventionRecommendation,
  InvariantDefinition,
  PageKey,
  Policy,
  PolicyCreatePayload,
  SimulatedInterventionResponse,
  ThemeMode,
} from "./types/safeflow";
import { formatDecisionLabel, formatHealthLabel } from "./utils/humanize";
import { buildReviewQueue, resolveRouteFromHash } from "./utils/observability";

function readInitialTheme(): ThemeMode {
  try {
    const stored = window.localStorage.getItem("safeflow-theme");
    return stored === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function App() {
  const initialRoute = resolveRouteFromHash(window.location.hash);
  const [activePage, setActivePage] = useState<PageKey>(initialRoute.page);
  const [callsSubView, setCallsSubView] = useState<CallsSubView>(initialRoute.callsView ?? "list");
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [detailedHealth, setDetailedHealth] = useState<DetailedSystemHealthResponse | null>(
    null,
  );
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [invariants, setInvariants] = useState<InvariantDefinition[]>([]);
  const [calls, setCalls] = useState<Call[]>([]);
  const [globalFindings, setGlobalFindings] = useState<GlobalFindingItem[]>([]);
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);
  const [report, setReport] = useState<CallReport | null>(null);

  const [operatorId, setOperatorId] = useState("ops-analyst");
  const [loadingShell, setLoadingShell] = useState(true);
  const [loadingReport, setLoadingReport] = useState(false);
  const [probingHealth, setProbingHealth] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [highlightedEventId, setHighlightedEventId] = useState<string | null>(null);
  const [investigationTab, setInvestigationTab] = useState<InvestigationTab>("report");
  const [focusVoiceFindingId, setFocusVoiceFindingId] = useState<string | null>(null);
  const [latestRecommendation, setLatestRecommendation] =
    useState<InterventionRecommendation | null>(null);
  const [latestSimulatedIntervention, setLatestSimulatedIntervention] =
    useState<SimulatedInterventionResponse | null>(null);
  const reportRequestSeq = useRef(0);
  const programmaticHashRef = useRef<string | null>(null);

  const setHashProgrammatically = useCallback((nextHash: string) => {
    const normalizedCurrent = window.location.hash.replace(/^#/, "");
    if (normalizedCurrent !== nextHash) {
      programmaticHashRef.current = nextHash;
      window.location.hash = nextHash;
    }
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem("safeflow-theme", theme);
    } catch {
      // Ignore storage failures under restricted browser settings.
    }
  }, [theme]);

  const navigate = useCallback((page: PageKey) => {
    setActivePage(page);
    if (page === "calls") {
      setCallsSubView("list");
    }
    setHashProgrammatically(page);
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [setHashProgrammatically]);

  useEffect(() => {
    function handleHashChange() {
      const normalized = window.location.hash.replace(/^#/, "");
      if (programmaticHashRef.current === normalized) {
        programmaticHashRef.current = null;
        return;
      }
      const next = resolveRouteFromHash(window.location.hash);
      setActivePage(next.page);
      if (next.callsView) {
        setCallsSubView(next.callsView);
      }
    }
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  const loadGlobalData = useCallback(async () => {
    setLoadingShell(true);
    setErrorMsg(null);
    try {
      const [h, detHealth, ov, pols, invs, callList, findingsList] = await Promise.all([
        apiClient.getHealth(),
        apiClient.getDetailedHealth(false),
        apiClient.getAnalyticsOverview(),
        apiClient.listPolicies(),
        apiClient.listInvariants(),
        apiClient.listCalls(),
        apiClient.listFindings(),
      ]);
      setHealth(h);
      setDetailedHealth(detHealth);
      setOverview(ov);
      setPolicies(pols);
      setInvariants(invs);
      setCalls(callList);
      setGlobalFindings(findingsList);
      setSelectedCallId((prev) => prev ?? (callList.length > 0 ? callList[0].id : null));
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to reach SAFEFLOW backend.");
    } finally {
      setLoadingShell(false);
    }
  }, []);

  const loadDetailedHealth = useCallback(async (probeLlm: boolean) => {
    setProbingHealth(true);
    setErrorMsg(null);
    try {
      const [h, det] = await Promise.all([
        apiClient.getHealth(),
        apiClient.getDetailedHealth(probeLlm),
      ]);
      setHealth(h);
      setDetailedHealth(det);
      if (probeLlm) {
        setNotice(`AI connection check completed: ${formatHealthLabel(det.overall_status)}.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to refresh system status.");
    } finally {
      setProbingHealth(false);
    }
  }, []);

  const loadCallReport = useCallback(async (callId: string) => {
    const reqId = ++reportRequestSeq.current;
    setLoadingReport(true);
    try {
      const data = await apiClient.getCallReport(callId);
      if (reportRequestSeq.current === reqId) {
        setReport(data);
      }
    } catch (err) {
      if (reportRequestSeq.current === reqId) {
        setErrorMsg(err instanceof ApiError ? err.message : "Failed to load call details.");
      }
    } finally {
      if (reportRequestSeq.current === reqId) {
        setLoadingReport(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadGlobalData();
  }, [loadGlobalData]);

  useEffect(() => {
    setHighlightedEventId(null);
    if (selectedCallId) {
      void loadCallReport(selectedCallId);
    } else {
      setReport(null);
    }
  }, [selectedCallId, loadCallReport]);

  async function handleCreatePolicy(payload: PolicyCreatePayload) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const created = await apiClient.createPolicy(payload);
      setPolicies((prev) => [created, ...prev]);
      setNotice(`Safety policy '${created.name}' v${created.version} saved.`);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Failed to save policy.";
      setErrorMsg(msg);
      throw err;
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateCall(payload: CallCreatePayload) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const created = await apiClient.createCall(payload);
      setLatestRecommendation(null);
      setLatestSimulatedIntervention(null);
      setSelectedCallId(created.id);
      await loadGlobalData();
      setNotice(`Started monitoring call '${created.external_call_id}'.`);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Failed to start call session.";
      setErrorMsg(msg);
      throw err;
    } finally {
      setBusy(false);
    }
  }

  async function handleIngestEvent(callId: string, payload: EventIngestPayload) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.ingestEvent(callId, payload);
      setLatestRecommendation(res.intervention_recommendation);
      await Promise.all([loadGlobalData(), loadCallReport(callId)]);
      setNotice(
        `Turn #${res.event.seq} evaluated: real-time result is ${formatDecisionLabel(res.realtime_decision?.decision)}.`,
      );
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Failed to record conversation event.";
      setErrorMsg(msg);
      throw err;
    } finally {
      setBusy(false);
    }
  }

  async function handleReplayEvent(evt: ConversationEvent) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.ingestEvent(evt.call_id, {
        idempotency_key: evt.idempotency_key,
        seq: evt.seq,
        speaker: evt.speaker,
        event_type: evt.event_type,
        transcript_text: evt.transcript_text,
        tool_name: evt.tool_name,
        payload: evt.payload_json,
      });
      setNotice(
        res.duplicate_prevented
          ? `Idempotency verified: duplicate delivery for turn #${evt.seq} ignored cleanly.`
          : "Event recorded.",
      );
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Duplicate replay check failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAnalyzeCall(callId: string) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const decision = await apiClient.analyzeCall(callId);
      await Promise.all([loadGlobalData(), loadCallReport(callId)]);
      setNotice(
        `Post-call 5-agent checks completed: decision is ${formatDecisionLabel(decision.decision)}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Safety check run failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateIntervention(callId: string) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.simulateIntervention(callId, operatorId);
      setLatestSimulatedIntervention(res);
      await Promise.all([loadGlobalData(), loadCallReport(callId)]);
      setNotice("Simulated intervention alert saved to call audit history.");
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to log intervention.");
    } finally {
      setBusy(false);
    }
  }

  async function handleFetchSse(callId: string) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const snapshot = await apiClient.fetchSseSnapshot(callId);
      setReport(snapshot);
      setNotice("Synced latest live call status.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Live sync failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitReview(payload: HumanReviewCreatePayload) {
    if (!selectedCallId) {
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await apiClient.submitHumanReview(selectedCallId, payload);
      await Promise.all([loadGlobalData(), loadCallReport(selectedCallId)]);
      setNotice("Human review decision saved to audit trail.");
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Failed to save human review.";
      setErrorMsg(msg);
      throw err;
    } finally {
      setBusy(false);
    }
  }

  function handleInspectCall(callId: string) {
    setSelectedCallId(callId);
    setInvestigationTab("report");
    setFocusVoiceFindingId(null);
    setCallsSubView("investigate");
    setActivePage("calls");
    setHashProgrammatically("calls");
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function handlePlayVoiceEvidence(callId: string, findingId?: string) {
    setSelectedCallId(callId);
    setInvestigationTab("audio");
    setFocusVoiceFindingId(findingId ?? null);
    setCallsSubView("investigate");
    setActivePage("calls");
    setHashProgrammatically("calls");
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  async function handleUploadAudio(
    callId: string,
    file: File,
    options: { autoTranscribe: boolean; ingestEvents: boolean },
    onProgress?: (percent: number) => void,
  ) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.uploadCallAudio(callId, file, {
        ...options,
        operatorId,
        onProgress,
      });
      await Promise.all([loadGlobalData(), loadCallReport(callId)]);
      setNotice(
        `Original recording saved (${res.recording.transcription_status}, ${res.segments.length} segment(s)).`,
      );
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Audio upload failed.";
      setErrorMsg(msg);
      throw err;
    } finally {
      setBusy(false);
    }
  }

  async function handleTranscribeAudio(callId: string, audioId: string) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.transcribeCallAudio(callId, audioId, false, operatorId);
      await Promise.all([loadGlobalData(), loadCallReport(callId)]);
      setNotice(
        `Transcription status: ${res.recording.transcription_status} (${res.segments.length} segment(s)).`,
      );
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Transcription failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAudio(callId: string, audioId: string) {
    setBusy(true);
    setErrorMsg(null);
    try {
      await apiClient.deleteCallAudio(callId, audioId, operatorId);
      await Promise.all([loadGlobalData(), loadCallReport(callId)]);
      setNotice("Original audio recording deleted cleanly from vault and finding links cleared.");
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to delete recording.");
    } finally {
      setBusy(false);
    }
  }

  function handleOpenLiveMonitor() {
    setCallsSubView("live");
    setActivePage("calls");
    setHashProgrammatically("live");
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  const { pendingQueue } = useMemo(
    () => buildReviewQueue(calls, globalFindings),
    [calls, globalFindings],
  );

  const showTopErrorBanner = Boolean(
    errorMsg &&
      ((activePage === "overview" && overview !== null) ||
        (activePage === "calls" && callsSubView !== "live" && (calls.length > 0 || report !== null)) ||
        (activePage === "audio" && calls.length > 0) ||
        (activePage === "policies" && (policies.length > 0 || invariants.length > 0)) ||
        (activePage === "review" && calls.length > 0) ||
        (activePage === "observability" && (overview !== null || detailedHealth !== null)) ||
        (activePage === "health" && detailedHealth !== null)),
  );

  return (
    <AppShell
      activePage={activePage}
      onNavigate={navigate}
      health={health}
      calls={calls}
      pendingReviewCount={pendingQueue.length}
      onInspectCall={handleInspectCall}
      operatorId={operatorId}
      onChangeOperatorId={setOperatorId}
      onRefreshAll={() => {
        void loadGlobalData();
        if (selectedCallId) {
          void loadCallReport(selectedCallId);
        }
      }}
      refreshing={loadingShell || loadingReport || probingHealth}
      theme={theme}
      onToggleTheme={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
    >
      {showTopErrorBanner && (
        <div
          role="alert"
          className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-[11px] font-semibold text-red-700 hover:text-red-900 dark:text-red-300"
          >
            Dismiss
          </button>
        </div>
      )}

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-800 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-200"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 dark:text-blue-300"
          >
            Dismiss
          </button>
        </div>
      )}

      {activePage === "overview" && (
        <OverviewPage
          overview={overview}
          detailedHealth={detailedHealth}
          findings={globalFindings}
          loading={loadingShell}
          error={errorMsg}
          onRetry={() => void loadGlobalData()}
          onInspectCall={handleInspectCall}
          onPlayVoiceEvidence={handlePlayVoiceEvidence}
          onOpenLiveMonitor={handleOpenLiveMonitor}
          onNavigate={navigate}
        />
      )}

      {activePage === "calls" && (
        <CallsPage
          subView={callsSubView}
          onChangeSubView={setCallsSubView}
          policies={policies}
          calls={calls}
          selectedCallId={selectedCallId}
          report={report}
          loadingCalls={loadingShell}
          loadingReport={loadingReport}
          error={errorMsg}
          busy={busy}
          operatorId={operatorId}
          highlightedEventId={highlightedEventId}
          investigationTab={investigationTab}
          focusVoiceFindingId={focusVoiceFindingId}
          latestRecommendation={latestRecommendation}
          latestSimulatedIntervention={latestSimulatedIntervention}
          onSelectCall={setSelectedCallId}
          onInspectCall={handleInspectCall}
          onSelectEvidenceEvent={setHighlightedEventId}
          onRefreshCalls={() => void loadGlobalData()}
          onCreateCall={handleCreateCall}
          onIngestEvent={handleIngestEvent}
          onReplayEvent={handleReplayEvent}
          onAnalyzeCall={handleAnalyzeCall}
          onSimulateIntervention={handleSimulateIntervention}
          onFetchSse={handleFetchSse}
          onSubmitReview={handleSubmitReview}
          onUploadAudio={handleUploadAudio}
          onTranscribeAudio={handleTranscribeAudio}
          onDeleteAudio={handleDeleteAudio}
          onRetryReport={() => selectedCallId && void loadCallReport(selectedCallId)}
        />
      )}

      {activePage === "audio" && (
        <AudioRecognitionPage
          calls={calls}
          policies={policies}
          overview={overview}
          globalFindings={globalFindings}
          selectedCallId={selectedCallId}
          selectedReport={report}
          loadingCalls={loadingShell}
          loadingReport={loadingReport}
          error={errorMsg}
          busy={busy}
          operatorId={operatorId}
          onSelectCall={setSelectedCallId}
          onInspectCall={handleInspectCall}
          onCreateCall={handleCreateCall}
          onUploadAudioWithProgress={handleUploadAudio}
          onTranscribeAudio={handleTranscribeAudio}
          onAnalyzeCall={handleAnalyzeCall}
          onDeleteAudio={handleDeleteAudio}
          onRefreshCalls={() => void loadGlobalData()}
        />
      )}

      {activePage === "policies" && (
        <SafetyPoliciesPage
          policies={policies}
          invariants={invariants}
          loading={loadingShell}
          error={errorMsg}
          busy={busy}
          onCreatePolicy={handleCreatePolicy}
          onRetry={() => void loadGlobalData()}
        />
      )}

      {activePage === "review" && (
        <HumanReviewPage
          calls={calls}
          globalFindings={globalFindings}
          selectedCallId={selectedCallId}
          report={report}
          loadingCalls={loadingShell}
          loadingReport={loadingReport}
          error={errorMsg}
          busy={busy}
          operatorId={operatorId}
          highlightedEventId={highlightedEventId}
          onSelectCall={setSelectedCallId}
          onSelectEvidenceEvent={setHighlightedEventId}
          onSubmitReview={handleSubmitReview}
          onOpenInvestigation={handleInspectCall}
          onRetry={() => void loadGlobalData()}
        />
      )}

      {activePage === "observability" && (
        <AgentObservabilityPage
          overview={overview}
          detailedHealth={detailedHealth}
          findings={globalFindings}
          selectedReport={report}
          loading={loadingShell}
          error={errorMsg}
          onRetry={() => void loadGlobalData()}
          onInspectCall={handleInspectCall}
        />
      )}

      {activePage === "health" && (
        <SystemHealthBenchmarksPage
          detailedHealth={detailedHealth}
          overview={overview}
          invariants={invariants}
          loading={loadingShell}
          error={errorMsg}
          probing={probingHealth}
          onRefreshHealth={(probe) => void loadDetailedHealth(probe)}
        />
      )}
    </AppShell>
  );
}

export default App;
