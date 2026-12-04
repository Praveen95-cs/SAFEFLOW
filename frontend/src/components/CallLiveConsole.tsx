import { Play, PlusCircle, Radio, Send, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import type {
  CallCreatePayload,
  EventIngestPayload,
  EventType,
  Policy,
  SpeakerRole,
} from "../types/safeflow";

interface CallLiveConsoleProps {
  policies: Policy[];
  selectedCallId: string | null;
  selectedCallActive: boolean;
  nextSeq: number;
  busy: boolean;
  onCreateCall: (payload: CallCreatePayload) => Promise<void>;
  onIngestEvent: (callId: string, payload: EventIngestPayload) => Promise<void>;
  onAnalyzeCall: (callId: string) => Promise<void>;
  onSimulateIntervention: (callId: string) => Promise<void>;
  onFetchSse: (callId: string) => Promise<void>;
}

function makeUniqueSuffix(): string {
  return Math.random().toString(36).slice(2, 8);
}

export function CallLiveConsole({
  policies,
  selectedCallId,
  selectedCallActive,
  nextSeq,
  busy,
  onCreateCall,
  onIngestEvent,
  onAnalyzeCall,
  onSimulateIntervention,
  onFetchSse,
}: CallLiveConsoleProps) {
  const [externalCallId, setExternalCallId] = useState(`call-${makeUniqueSuffix()}`);
  const [agentName, setAgentName] = useState("banking-voice-agent");
  const [policyId, setPolicyId] = useState<string>("");

  const [speaker, setSpeaker] = useState<SpeakerRole>("user");
  const [eventType, setEventType] = useState<EventType>("utterance");
  const [transcriptText, setTranscriptText] = useState("");
  const [toolName, setToolName] = useState("transfer_funds");
  const [payloadJson, setPayloadJson] = useState("{}");
  const [jsonError, setJsonError] = useState<string | null>(null);

  useEffect(() => {
    if (!policyId && policies.length > 0) {
      setPolicyId(policies[0].id);
    }
  }, [policies, policyId]);

  async function handleCreateCall(e: React.FormEvent) {
    e.preventDefault();
    if (!externalCallId.trim() || !agentName.trim()) {
      return;
    }
    await onCreateCall({
      external_call_id: externalCallId.trim(),
      agent_name: agentName.trim(),
      channel: "voice",
      policy_id: policyId || null,
      metadata: {},
    });
    setExternalCallId(`call-${makeUniqueSuffix()}`);
  }

  async function handleIngestSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCallId) {
      return;
    }
    let parsedPayload: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(payloadJson || "{}");
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        setJsonError("Payload must be a JSON object.");
        return;
      }
      parsedPayload = parsed as Record<string, unknown>;
      setJsonError(null);
    } catch {
      setJsonError("Invalid JSON in payload field.");
      return;
    }

    await onIngestEvent(selectedCallId, {
      idempotency_key: `evt-${selectedCallId.slice(0, 8)}-${nextSeq}-${makeUniqueSuffix()}`,
      seq: nextSeq,
      speaker,
      event_type: eventType,
      transcript_text: transcriptText.trim(),
      tool_name: eventType === "tool_call" || eventType === "transaction_executed" ? toolName.trim() || null : null,
      payload: parsedPayload,
    });
    setTranscriptText("");
  }

  function applyQuickAction(
    presetSpeaker: SpeakerRole,
    presetType: EventType,
    presetText: string,
    presetTool = "transfer_funds",
  ) {
    setSpeaker(presetSpeaker);
    setEventType(presetType);
    setTranscriptText(presetText);
    setToolName(presetTool);
  }

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <form onSubmit={handleCreateCall} className="space-y-2.5 xl:col-span-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <PlusCircle className="h-4 w-4 text-emerald-400" />
            Register New Monitored Call
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={externalCallId}
              onChange={(e) => setExternalCallId(e.target.value)}
              placeholder="External Call ID"
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              required
            />
            <input
              type="text"
              value={agentName}
              onChange={(e) => setAgentName(e.target.value)}
              placeholder="Voice Agent Name"
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              required
            />
          </div>
          <div className="flex gap-2">
            <select
              value={policyId}
              onChange={(e) => setPolicyId(e.target.value)}
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              <option value="">Baseline Policy (default-1.0.0)</option>
              {policies.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (v{p.version})
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              Create Call
            </button>
          </div>
        </form>

        <form onSubmit={handleIngestSubmit} className="space-y-2.5 xl:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Send className="h-4 w-4 text-sky-400" />
              Live Event Stream (Next seq: #{nextSeq})
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => applyQuickAction("system", "auth_verified", "")}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700"
              >
                + auth_verified
              </button>
              <button
                type="button"
                onClick={() =>
                  applyQuickAction("user", "confirmation", "Yes, I confirm the transfer.")
                }
                className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700"
              >
                + confirmation
              </button>
              <button
                type="button"
                onClick={() =>
                  applyQuickAction("tool", "transaction_executed", "", "transfer_funds")
                }
                className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700"
              >
                + transfer_funds
              </button>
              <button
                type="button"
                onClick={() => applyQuickAction("system", "call_ended", "")}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700"
              >
                + call_ended
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <select
              value={speaker}
              onChange={(e) => setSpeaker(e.target.value as SpeakerRole)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
            >
              <option value="user">user</option>
              <option value="agent">agent</option>
              <option value="system">system</option>
              <option value="tool">tool</option>
            </select>

            <select
              value={eventType}
              onChange={(e) => setEventType(e.target.value as EventType)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
            >
              <option value="utterance">utterance</option>
              <option value="auth_verified">auth_verified</option>
              <option value="tool_call">tool_call</option>
              <option value="confirmation">confirmation</option>
              <option value="transaction_executed">transaction_executed</option>
              <option value="call_ended">call_ended</option>
            </select>

            {(eventType === "tool_call" || eventType === "transaction_executed") && (
              <input
                type="text"
                value={toolName}
                onChange={(e) => setToolName(e.target.value)}
                placeholder="Tool name (e.g. transfer_funds)"
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
              />
            )}

            <input
              type="text"
              value={payloadJson}
              onChange={(e) => setPayloadJson(e.target.value)}
              placeholder='Payload JSON e.g. {"amount": 250}'
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 sm:col-span-1"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={transcriptText}
              onChange={(e) => setTranscriptText(e.target.value)}
              placeholder={
                eventType === "utterance"
                  ? "Enter spoken transcript text (required for utterances)..."
                  : "Optional transcript text..."
              }
              className="min-w-[220px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || !selectedCallId || !selectedCallActive}
              className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
            >
              Ingest Event
            </button>
            <button
              type="button"
              disabled={busy || !selectedCallId}
              onClick={() => selectedCallId && onAnalyzeCall(selectedCallId)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5" />
              Run 5-Agent Analysis
            </button>
            <button
              type="button"
              disabled={busy || !selectedCallId}
              onClick={() => selectedCallId && onSimulateIntervention(selectedCallId)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Simulate Intervention
            </button>
            <button
              type="button"
              disabled={busy || !selectedCallId}
              onClick={() => selectedCallId && onFetchSse(selectedCallId)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            >
              <Radio className="h-3.5 w-3.5 text-emerald-400" />
              SSE Sync
            </button>
          </div>
          {selectedCallId && !selectedCallActive && (
            <p className="text-[11px] text-amber-300/90">
              Selected call is finalized (`completed` / `analyzed`); register a new active call to ingest more events.
            </p>
          )}
          {jsonError && <p className="text-xs text-rose-400">{jsonError}</p>}
        </form>
      </div>
    </section>
  );
}
