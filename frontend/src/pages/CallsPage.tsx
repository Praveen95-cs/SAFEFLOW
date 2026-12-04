import { ChevronDown, ChevronUp, Plus, Radio, Search, SlidersHorizontal, Volume2 } from "lucide-react";
import { useMemo, useState } from "react";
import { CallList } from "../components/CallList";
import {
  LiveEventComposer,
  LiveSafetySidebar,
  NewCallPanel,
} from "../components/CallLiveConsole";
import { DecisionBadge, ProcessingStatusBadge } from "../components/DecisionBadge";
import { CreateCallModal } from "../components/FormPrimitives";
import { ErrorState, LoadingState } from "../components/PageStates";
import { TranscriptTimeline } from "../components/TranscriptTimeline";
import { CALL_DECISION_FILTERS, useCallFilter } from "../hooks/useCallFilter";
import type {
  Call,
  CallCreatePayload,
  CallReport,
  ConversationEvent,
  EventIngestPayload,
  HumanReviewCreatePayload,
  InterventionRecommendation,
  Policy,
  SimulatedInterventionResponse,
} from "../types/safeflow";
import { formatDateTime, formatDuration } from "../utils/format";
import { CallInvestigationPage, type InvestigationTab } from "./CallInvestigationPage";

export type CallsSubView = "list" | "investigate" | "live";

interface CallsPageProps {
  subView: CallsSubView;
  onChangeSubView: (view: CallsSubView) => void;
  policies: Policy[];
  calls: Call[];
  selectedCallId: string | null;
  report: CallReport | null;
  loadingCalls: boolean;
  loadingReport: boolean;
  error: string | null;
  busy: boolean;
  operatorId: string;
  highlightedEventId: string | null;
  investigationTab: InvestigationTab;
  focusVoiceFindingId: string | null;
  latestRecommendation: InterventionRecommendation | null;
  latestSimulatedIntervention: SimulatedInterventionResponse | null;
  onSelectCall: (callId: string) => void;
  onInspectCall: (callId: string) => void;
  onSelectEvidenceEvent: (eventId: string) => void;
  onRefreshCalls: () => void;
  onCreateCall: (payload: CallCreatePayload) => Promise<void>;
  onIngestEvent: (callId: string, payload: EventIngestPayload) => Promise<void>;
  onReplayEvent: (ev: ConversationEvent) => Promise<void>;
  onAnalyzeCall: (callId: string) => Promise<void>;
  onSimulateIntervention: (callId: string) => Promise<void>;
  onFetchSse: (callId: string) => Promise<void>;
  onSubmitReview: (payload: HumanReviewCreatePayload) => Promise<void>;
  onUploadAudio: (
    callId: string,
    file: File,
    options: { autoTranscribe: boolean; ingestEvents: boolean },
  ) => Promise<void>;
  onTranscribeAudio: (callId: string, audioId: string) => Promise<void>;
  onDeleteAudio: (callId: string, audioId: string) => Promise<void>;
  onRetryReport: () => void;
}

export function CallsPage({
  subView,
  onChangeSubView,
  policies,
  calls,
  selectedCallId,
  report,
  loadingCalls,
  loadingReport,
  error,
  busy,
  operatorId,
  highlightedEventId,
  investigationTab,
  focusVoiceFindingId,
  latestRecommendation,
  latestSimulatedIntervention,
  onSelectCall,
  onInspectCall,
  onSelectEvidenceEvent,
  onRefreshCalls,
  onCreateCall,
  onIngestEvent,
  onReplayEvent,
  onAnalyzeCall,
  onSimulateIntervention,
  onFetchSse,
  onSubmitReview,
  onUploadAudio,
  onTranscribeAudio,
  onDeleteAudio,
  onRetryReport,
}: CallsPageProps) {
  const [showNewCall, setShowNewCall] = useState(false);
  const [showNewCallModal, setShowNewCallModal] = useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [channelFilter, setChannelFilter] = useState("ALL");
  const [policyFilter, setPolicyFilter] = useState("ALL");

  const {
    searchQuery,
    setSearchQuery,
    decisionFilter,
    setDecisionFilter,
    onlyIncomplete,
    setOnlyIncomplete,
    filteredCalls,
    countsByDecision,
  } = useCallFilter(calls);

  const policyMap = useMemo(
    () => new Map(policies.map((p) => [p.id, `${p.name} v${p.version}`])),
    [policies],
  );

  const availableChannels = useMemo(
    () => Array.from(new Set(calls.map((c) => c.channel).filter(Boolean))).sort(),
    [calls],
  );

  const finalFilteredCalls = useMemo(
    () =>
      filteredCalls.filter((c) => {
        if (channelFilter !== "ALL" && c.channel !== channelFilter) {
          return false;
        }
        if (policyFilter !== "ALL") {
          if (policyFilter === "DEFAULT") {
            return !c.policy_id;
          }
          return c.policy_id === policyFilter;
        }
        return true;
      }),
    [filteredCalls, channelFilter, policyFilter],
  );

  const activeAdvancedCount =
    (onlyIncomplete ? 1 : 0) +
    (channelFilter !== "ALL" ? 1 : 0) +
    (policyFilter !== "ALL" ? 1 : 0);

  const hasAnyFilter =
    Boolean(searchQuery.trim()) || decisionFilter !== "ALL" || activeAdvancedCount > 0;

  function resetAllFilters() {
    setSearchQuery("");
    setDecisionFilter("ALL");
    setOnlyIncomplete(false);
    setChannelFilter("ALL");
    setPolicyFilter("ALL");
  }

  const events = report?.events ?? [];
  const nextSeq = events.length > 0 ? events[events.length - 1].seq + 1 : 1;

  if (subView === "investigate") {
    return (
      <CallInvestigationPage
        calls={calls}
        selectedCallId={selectedCallId}
        onSelectCall={onSelectCall}
        onBackToList={() => onChangeSubView("list")}
        report={report}
        loading={loadingReport}
        error={error}
        busy={busy}
        operatorId={operatorId}
        highlightedEventId={highlightedEventId}
        initialTab={investigationTab}
        focusVoiceFindingId={focusVoiceFindingId}
        onSelectEvidenceEvent={onSelectEvidenceEvent}
        onReplayEvent={onReplayEvent}
        onAnalyzeCall={onAnalyzeCall}
        onSubmitReview={onSubmitReview}
        onUploadAudio={onUploadAudio}
        onTranscribeAudio={onTranscribeAudio}
        onDeleteAudio={onDeleteAudio}
        onRetry={onRetryReport}
      />
    );
  }

  if (subView === "live") {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <button
                type="button"
                onClick={() => onChangeSubView("list")}
                className="font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                All Calls
              </button>
              <span>/</span>
              <span>Live Monitoring</span>
            </div>
            <h1 className="sf-page-title mt-1">Live Call Monitoring</h1>
            <p className="sf-page-subtitle">
              Start a call session, record conversation turns, and run real-time + 5-agent safety checks.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onChangeSubView("list")}
            className="sf-btn-secondary"
          >
            Back to Call List
          </button>
        </div>

        {error && <ErrorState message={error} onRetry={onRefreshCalls} />}

        <div className="grid gap-4 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-3">
            {showNewCall && (
              <NewCallPanel
                policies={policies}
                busy={busy}
                onCreateCall={onCreateCall}
                onClose={() => setShowNewCall(false)}
              />
            )}
            <CallList
              calls={calls}
              selectedCallId={selectedCallId}
              onSelectCall={onSelectCall}
              headerAction={
                <button
                  type="button"
                  onClick={() => setShowNewCall((v) => !v)}
                  className="sf-btn-secondary min-h-[34px] border-blue-200 bg-blue-50 px-2.5 py-1 text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  New Call
                </button>
              }
            />
          </div>

          <div className="flex flex-col gap-3 lg:col-span-6">
            <div className="sf-panel flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              {report ? (
                <>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                        Call {report.call.external_call_id}
                      </span>
                      <ProcessingStatusBadge status={report.call.processing_status} />
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Voice agent:{" "}
                      <strong className="text-slate-800 dark:text-slate-200">
                        {report.call.agent_name}
                      </strong>{" "}
                      · {report.events.length} conversation turn(s)
                    </div>
                  </div>
                  <DecisionBadge decision={report.call.current_decision} />
                </>
              ) : (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Select a call from the list or start a new monitored call.
                </span>
              )}
            </div>

            {loadingReport ? (
              <LoadingState label="Loading conversation..." />
            ) : (
              <TranscriptTimeline
                events={events}
                highlightedEventId={highlightedEventId}
                showTechnicalMetadata={false}
              />
            )}

            <LiveEventComposer
              selectedCallId={selectedCallId}
              callStatus={report?.call.status ?? null}
              nextSeq={nextSeq}
              busy={busy}
              onIngestEvent={onIngestEvent}
            />
          </div>

          <div className="lg:col-span-3">
            <LiveSafetySidebar
              report={report}
              busy={busy}
              latestRecommendation={latestRecommendation}
              latestSimulatedIntervention={latestSimulatedIntervention}
              onAnalyzeCall={onAnalyzeCall}
              onSimulateIntervention={onSimulateIntervention}
              onFetchSse={onFetchSse}
              onOpenInvestigation={onInspectCall}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <CreateCallModal
        open={showNewCallModal}
        policies={policies}
        busy={busy}
        onCreateCall={onCreateCall}
        onClose={() => setShowNewCallModal(false)}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="sf-page-title">Call Monitoring</h1>
          <p className="sf-page-subtitle">
            Create monitored calls, filter safety outcomes, and inspect end-to-end invariant evidence.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowNewCallModal(true)}
            className="sf-btn-secondary"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New Call
          </button>
          <button type="button" onClick={() => onChangeSubView("live")} className="sf-btn-primary">
            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
            Monitor Live Call
          </button>
        </div>
      </div>

      {error && calls.length === 0 ? (
        <ErrorState message={error} onRetry={onRefreshCalls} />
      ) : loadingCalls && calls.length === 0 ? (
        <LoadingState label="Loading monitored calls..." />
      ) : (
        <section className="sf-panel overflow-hidden">
          <div className="space-y-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative w-full sm:w-80">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search call ID, UUID, agent, or channel..."
                  aria-label="Search monitored calls"
                  className="sf-input pl-9"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by final decision">
                  {CALL_DECISION_FILTERS.map((f) => {
                    const active = decisionFilter === f.key;
                    const count = countsByDecision[f.key];
                    return (
                      <button
                        key={f.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setDecisionFilter(f.key)}
                        className={`sf-touch-target min-h-[34px] rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                          active
                            ? "border-blue-600 bg-blue-600 text-white"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                        }`}
                      >
                        {f.label}{" "}
                        <span className={active ? "text-blue-100" : "text-slate-400"}>
                          ({count})
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  aria-expanded={showAdvancedFilters}
                  onClick={() => setShowAdvancedFilters((v) => !v)}
                  className={`sf-btn-secondary min-h-[34px] px-2.5 text-xs ${
                    activeAdvancedCount > 0
                      ? "border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300"
                      : ""
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  Filters{activeAdvancedCount > 0 ? ` (${activeAdvancedCount})` : ""}
                  {showAdvancedFilters ? (
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {showAdvancedFilters && (
              <div className="sf-subpanel flex flex-wrap items-end gap-3 p-3 text-xs">
                <div className="min-w-[160px] flex-1">
                  <label
                    htmlFor="calls-channel-filter"
                    className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                  >
                    Channel
                  </label>
                  <select
                    id="calls-channel-filter"
                    value={channelFilter}
                    onChange={(e) => setChannelFilter(e.target.value)}
                    className="sf-input text-xs"
                  >
                    <option value="ALL">All channels</option>
                    {availableChannels.map((ch) => (
                      <option key={ch} value={ch}>
                        {ch}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="min-w-[200px] flex-1">
                  <label
                    htmlFor="calls-policy-filter"
                    className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                  >
                    Safety Policy
                  </label>
                  <select
                    id="calls-policy-filter"
                    value={policyFilter}
                    onChange={(e) => setPolicyFilter(e.target.value)}
                    className="sf-input text-xs"
                  >
                    <option value="ALL">All policies</option>
                    <option value="DEFAULT">Baseline Default Policy</option>
                    {policies.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} (v{p.version})
                      </option>
                    ))}
                  </select>
                </div>

                <label className="sf-touch-target inline-flex items-center gap-2 pb-1.5 font-medium text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={onlyIncomplete}
                    onChange={(e) => setOnlyIncomplete(e.target.checked)}
                    className="h-4 w-4"
                  />
                  Only incomplete or unanalyzed calls
                </label>

                {hasAnyFilter && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="sf-btn-secondary min-h-[34px]"
                  >
                    Reset Filters
                  </button>
                )}
              </div>
            )}
          </div>

          {finalFilteredCalls.length === 0 ? (
            <div className="space-y-3 px-4 py-10 text-center text-[13px] text-slate-500 dark:text-slate-400">
              <p>No calls match the active search or filters.</p>
              {hasAnyFilter && (
                <button type="button" onClick={resetAllFilters} className="sf-btn-secondary">
                  Clear All Filters
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="sf-table">
                <thead>
                  <tr>
                    <th>Call ID / External Ref</th>
                    <th>Agent &amp; Metadata</th>
                    <th>Timestamp &amp; Duration</th>
                    <th>Lifecycle &amp; Processing</th>
                    <th>Decision</th>
                    <th className="text-right">Trace</th>
                  </tr>
                </thead>
                <tbody>
                  {finalFilteredCalls.map((call) => (
                    <tr key={call.id}>
                      <td className="whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900 dark:text-white">
                          {call.external_call_id}
                        </div>
                        <div
                          className="font-mono text-[11px] text-slate-500 dark:text-slate-400"
                          title={call.id}
                        >
                          UUID: {call.id.slice(0, 8)}…
                        </div>
                      </td>
                      <td className="whitespace-nowrap">
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {call.agent_name}
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                          <span>Channel: {call.channel}</span>
                          <span>·</span>
                          <span>
                            {call.policy_id
                              ? policyMap.get(call.policy_id) ?? "Policy linked"
                              : "Default policy"}
                          </span>
                          {call.id === report?.call.id &&
                            (report.audio_recordings?.some((r) => r.deleted_at === null) ?? false) && (
                              <span
                                title="Has uploaded voice recording"
                                className="inline-flex items-center gap-0.5 text-blue-600 dark:text-blue-400"
                              >
                                · <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </span>
                            )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap text-slate-600 tabular-nums dark:text-slate-300">
                        <div>{formatDateTime(call.created_at)}</div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          Duration: {formatDuration(call.started_at, call.ended_at)}
                        </div>
                      </td>
                      <td className="whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <ProcessingStatusBadge status={call.processing_status} />
                          <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {call.status}
                          </span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap">
                        <DecisionBadge decision={call.current_decision} />
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onInspectCall(call.id)}
                          className="sf-btn-secondary min-h-[34px] px-3 py-1"
                        >
                          Inspect Trace
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
