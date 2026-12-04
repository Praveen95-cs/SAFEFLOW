import { ShieldAlert } from "lucide-react";
import { CallList } from "../components/CallList";
import { CallLiveConsole } from "../components/CallLiveConsole";
import { DecisionBadge } from "../components/DecisionBadge";
import { EmptyState, ErrorState, LoadingState } from "../components/PageStates";
import { TranscriptTimeline } from "../components/TranscriptTimeline";
import type {
  Call,
  CallCreatePayload,
  CallReport,
  ConversationEvent,
  EventIngestPayload,
  InterventionRecommendation,
  Policy,
  SimulatedInterventionResponse,
} from "../types/safeflow";

interface LiveMonitoringPageProps {
  policies: Policy[];
  calls: Call[];
  selectedCallId: string | null;
  report: CallReport | null;
  loadingReport: boolean;
  error: string | null;
  busy: boolean;
  latestRecommendation: InterventionRecommendation | null;
  latestSimulatedIntervention: SimulatedInterventionResponse | null;
  highlightedEventId: string | null;
  onSelectCall: (callId: string) => void;
  onRefreshCalls: () => void;
  onCreateCall: (payload: CallCreatePayload) => Promise<void>;
  onIngestEvent: (callId: string, payload: EventIngestPayload) => Promise<void>;
  onReplayEvent: (event: ConversationEvent) => Promise<void>;
  onAnalyzeCall: (callId: string) => Promise<void>;
  onSimulateIntervention: (callId: string) => Promise<void>;
  onFetchSse: (callId: string) => Promise<void>;
}

export function LiveMonitoringPage({
  policies,
  calls,
  selectedCallId,
  report,
  loadingReport,
  error,
  busy,
  latestRecommendation,
  latestSimulatedIntervention,
  highlightedEventId,
  onSelectCall,
  onRefreshCalls,
  onCreateCall,
  onIngestEvent,
  onReplayEvent,
  onAnalyzeCall,
  onSimulateIntervention,
  onFetchSse,
}: LiveMonitoringPageProps) {
  const nextSeq = (report?.events.length ?? 0) + 1;
  const selectedCallActive = report?.call.status === "active";
  const latestDecision =
    report && report.safety_decisions.length > 0
      ? report.safety_decisions[report.safety_decisions.length - 1]
      : null;

  const interventionLogs = (report?.audit_logs ?? []).filter(
    (entry) => entry.action === "intervention.simulated",
  );

  return (
    <div className="space-y-4">
      {error && <ErrorState title="Live Monitoring Error" message={error} onRetry={onRefreshCalls} />}

      <CallLiveConsole
        policies={policies}
        selectedCallId={selectedCallId}
        selectedCallActive={selectedCallActive}
        nextSeq={nextSeq}
        busy={busy}
        onCreateCall={onCreateCall}
        onIngestEvent={onIngestEvent}
        onAnalyzeCall={onAnalyzeCall}
        onSimulateIntervention={onSimulateIntervention}
        onFetchSse={onFetchSse}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-4 xl:col-span-3">
          <CallList
            calls={calls}
            selectedCallId={selectedCallId}
            onSelectCall={onSelectCall}
            onRefresh={onRefreshCalls}
            loading={loadingReport}
          />
        </div>

        <div className="space-y-4 lg:col-span-8 xl:col-span-9">
          {!selectedCallId ? (
            <EmptyState
              title="No call selected"
              description="Register a new call above or select an incoming call from the left panel to stream transcript events."
            />
          ) : loadingReport && !report ? (
            <LoadingState label="Loading live call timeline..." />
          ) : report ? (
            <>
              {/* Real-Time Decision & Simulated Intervention Status */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Real-Time Safety Decision
                    </h2>
                    <DecisionBadge decision={report.call.current_decision} size="md" />
                  </div>
                  {latestDecision ? (
                    <div className="mt-2.5 space-y-1 text-xs">
                      <p className="text-slate-300">{latestDecision.rationale}</p>
                      <p className="font-mono text-[11px] tabular-nums text-slate-400">
                        stage:{latestDecision.stage} • risk:{latestDecision.risk_score.toFixed(0)}/100 •
                        latency:
                        {latestDecision.latency_ms !== null
                          ? ` ${latestDecision.latency_ms.toFixed(2)} ms`
                          : " —"}
                      </p>
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">
                      Ingest the first event to receive an immediate real-time safety decision.
                    </p>
                  )}
                </section>

                <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <ShieldAlert className="h-4 w-4 text-amber-400" aria-hidden="true" />
                      <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                        Simulated Intervention Status
                      </h2>
                    </div>
                    <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                      MVP SIMULATION ONLY
                    </span>
                  </div>

                  {latestSimulatedIntervention &&
                  latestSimulatedIntervention.call_id === selectedCallId ? (
                    <div className="mt-2.5 space-y-1 text-xs">
                      <p className="font-mono font-semibold text-amber-300">
                        Executed: {latestSimulatedIntervention.executed_action} (
                        {latestSimulatedIntervention.urgency})
                      </p>
                      <p className="text-slate-300">{latestSimulatedIntervention.reason}</p>
                      <p className="text-[11px] text-slate-500">
                        {latestSimulatedIntervention.disclaimer}
                      </p>
                    </div>
                  ) : latestRecommendation ? (
                    <div className="mt-2.5 space-y-1 text-xs">
                      <p className="font-mono font-semibold text-sky-300">
                        Recommended: {latestRecommendation.action} ({latestRecommendation.urgency})
                      </p>
                      <p className="text-slate-300">{latestRecommendation.recommended_message}</p>
                      <p className="text-[11px] text-slate-500">
                        {latestRecommendation.disclaimer}
                      </p>
                    </div>
                  ) : interventionLogs.length > 0 ? (
                    <div className="mt-2.5 space-y-1 text-xs">
                      <p className="font-mono font-semibold text-amber-300">
                        Logged simulations: {interventionLogs.length}
                      </p>
                      <p className="text-slate-400">
                        Latest:{" "}
                        {String(
                          interventionLogs[interventionLogs.length - 1].details_json
                            .executed_action ?? "simulated",
                        )}
                      </p>
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">
                      No intervention triggered yet. Ingest events or click Simulate Intervention.
                    </p>
                  )}
                </section>
              </div>

              <TranscriptTimeline
                events={report.events}
                highlightedEventId={highlightedEventId}
                onReplayEvent={(evt) => void onReplayEvent(evt)}
                busy={busy}
              />
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
