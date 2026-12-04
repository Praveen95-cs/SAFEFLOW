import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiClient } from "./api/client";
import { AppShell } from "./components/AppShell";
import { AgentAnalysisPage } from "./pages/AgentAnalysisPage";
import { AnalyticsPage } from "./pages/AnalyticsPage";
import { CallDetailsPage } from "./pages/CallDetailsPage";
import { LiveMonitoringPage } from "./pages/LiveMonitoringPage";
import { OverviewPage } from "./pages/OverviewPage";
import { PolicyManagementPage } from "./pages/PolicyManagementPage";
import type {
  AnalyticsOverview,
  Call,
  CallCreatePayload,
  CallReport,
  ConversationEvent,
  EventIngestPayload,
  HealthResponse,
  HumanReviewCreatePayload,
  InterventionRecommendation,
  InvariantDefinition,
  PageKey,
  Policy,
  PolicyCreatePayload,
  SimulatedInterventionResponse,
} from "./types/safeflow";

const VALID_PAGES: PageKey[] = ["overview", "live", "agents", "details", "policies", "analytics"];

function readPageFromHash(): PageKey {
  const raw = window.location.hash.replace("#", "") as PageKey;
  return VALID_PAGES.includes(raw) ? raw : "overview";
}

export function App() {
  const [activePage, setActivePage] = useState<PageKey>(readPageFromHash);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [invariants, setInvariants] = useState<InvariantDefinition[]>([]);
  const [calls, setCalls] = useState<Call[]>([]);
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);
  const [report, setReport] = useState<CallReport | null>(null);

  const [loadingShell, setLoadingShell] = useState(true);
  const [loadingReport, setLoadingReport] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [highlightedEventId, setHighlightedEventId] = useState<string | null>(null);
  const [latestRecommendation, setLatestRecommendation] =
    useState<InterventionRecommendation | null>(null);
  const [latestSimulatedIntervention, setLatestSimulatedIntervention] =
    useState<SimulatedInterventionResponse | null>(null);
  const reportRequestSeq = useRef(0);

  const navigate = useCallback((page: PageKey) => {
    setActivePage(page);
    window.location.hash = page;
  }, []);

  useEffect(() => {
    function handleHashChange() {
      setActivePage(readPageFromHash());
    }
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  const loadGlobalData = useCallback(async () => {
    setLoadingShell(true);
    setErrorMsg(null);
    try {
      const [h, ov, pols, invs, callList] = await Promise.all([
        apiClient.getHealth(),
        apiClient.getAnalyticsOverview(),
        apiClient.listPolicies(),
        apiClient.listInvariants(),
        apiClient.listCalls(),
      ]);
      setHealth(h);
      setOverview(ov);
      setPolicies(pols);
      setInvariants(invs);
      setCalls(callList);
      setSelectedCallId((prev) => prev ?? (callList.length > 0 ? callList[0].id : null));
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to reach SAFEFLOW backend.");
    } finally {
      setLoadingShell(false);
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
        setErrorMsg(err instanceof ApiError ? err.message : "Failed to load call report.");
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
      setNotice(`Policy '${created.name}' v${created.version} created.`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to create policy.");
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
      setNotice(`Call '${created.external_call_id}' registered.`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to create call.");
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
        `Event #${res.event.seq} processed — Real-time decision: ${res.realtime_decision?.decision ?? "NONE"}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to ingest event.");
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
          ? `Idempotent replay verified for key '${evt.idempotency_key}' (no duplicate row).`
          : "Event ingested.",
      );
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Replay check failed.");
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
        `5-Agent post-call analysis finished: ${decision.decision} (eval: ${decision.evaluation_status}).`,
      );
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Post-call analysis failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateIntervention(callId: string) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.simulateIntervention(callId);
      setLatestSimulatedIntervention(res);
      await Promise.all([loadGlobalData(), loadCallReport(callId)]);
      setNotice(`Simulated intervention logged: ${res.executed_action} (${res.urgency}).`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Simulated intervention failed.");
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
      setNotice("Synchronized live call snapshot via SSE /stream.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "SSE sync failed.");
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
      setNotice(`Human review recorded (${payload.status}).`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to submit human review.");
    } finally {
      setBusy(false);
    }
  }

  function handleInspectCall(callId: string) {
    setSelectedCallId(callId);
    navigate("details");
  }

  function handleJumpToEvent(eventId: string) {
    setHighlightedEventId(eventId);
    navigate("details");
  }

  return (
    <AppShell
      activePage={activePage}
      onNavigate={navigate}
      health={health}
      calls={calls}
      selectedCallId={selectedCallId}
      onSelectCall={setSelectedCallId}
      onRefreshAll={() => {
        void loadGlobalData();
        if (selectedCallId) {
          void loadCallReport(selectedCallId);
        }
      }}
      refreshing={loadingShell || loadingReport}
    >
      {notice && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-2 text-xs text-sky-200"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[11px] font-medium text-sky-300 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {activePage === "overview" && (
        <OverviewPage
          overview={overview}
          loading={loadingShell}
          error={errorMsg}
          onRetry={() => void loadGlobalData()}
          onInspectCall={handleInspectCall}
          onNavigate={navigate}
        />
      )}

      {activePage === "live" && (
        <LiveMonitoringPage
          policies={policies}
          calls={calls}
          selectedCallId={selectedCallId}
          report={report}
          loadingReport={loadingReport}
          error={errorMsg}
          busy={busy}
          latestRecommendation={latestRecommendation}
          latestSimulatedIntervention={latestSimulatedIntervention}
          highlightedEventId={highlightedEventId}
          onSelectCall={setSelectedCallId}
          onRefreshCalls={() => void loadGlobalData()}
          onCreateCall={handleCreateCall}
          onIngestEvent={handleIngestEvent}
          onReplayEvent={handleReplayEvent}
          onAnalyzeCall={handleAnalyzeCall}
          onSimulateIntervention={handleSimulateIntervention}
          onFetchSse={handleFetchSse}
        />
      )}

      {activePage === "agents" && (
        <AgentAnalysisPage
          report={report}
          loading={loadingReport}
          error={errorMsg}
          busy={busy}
          onRetry={() => selectedCallId && void loadCallReport(selectedCallId)}
          onAnalyzeCall={handleAnalyzeCall}
          onJumpToEvent={handleJumpToEvent}
        />
      )}

      {activePage === "details" && (
        <CallDetailsPage
          report={report}
          loading={loadingReport}
          error={errorMsg}
          busy={busy}
          highlightedEventId={highlightedEventId}
          onSelectEvidenceEvent={setHighlightedEventId}
          onReplayEvent={handleReplayEvent}
          onSubmitReview={handleSubmitReview}
          onRetry={() => selectedCallId && void loadCallReport(selectedCallId)}
        />
      )}

      {activePage === "policies" && (
        <PolicyManagementPage
          policies={policies}
          invariants={invariants}
          loading={loadingShell}
          error={errorMsg}
          busy={busy}
          onCreatePolicy={handleCreatePolicy}
          onRetry={() => void loadGlobalData()}
        />
      )}

      {activePage === "analytics" && (
        <AnalyticsPage
          overview={overview}
          loading={loadingShell}
          error={errorMsg}
          onRetry={() => void loadGlobalData()}
        />
      )}
    </AppShell>
  );
}

export default App;
