import { Bot, Cpu, ShieldCheck, Terminal, User } from "lucide-react";
import type { ConversationEvent } from "../types/safeflow";

interface TranscriptTimelineProps {
  events: ConversationEvent[];
  highlightedEventId: string | null;
  onReplayEvent: (event: ConversationEvent) => void;
  busy: boolean;
}

export function TranscriptTimeline({
  events,
  highlightedEventId,
  onReplayEvent,
  busy,
}: TranscriptTimelineProps) {
  return (
    <section className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/70">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <h3 className="text-sm font-semibold text-slate-100">
          Ordered Event & Transcript Timeline ({events.length})
        </h3>
        <span className="text-[11px] text-slate-400">Sequence-enforced & idempotent</span>
      </div>

      <div className="max-h-[420px] space-y-2.5 overflow-y-auto p-4">
        {events.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
            No events ingested yet for this call. Use the event console above to stream events.
          </div>
        ) : (
          events.map((evt) => {
            const isHighlighted = evt.id === highlightedEventId;
            const SpeakerIcon =
              evt.speaker === "user"
                ? User
                : evt.speaker === "agent"
                  ? Bot
                  : evt.speaker === "tool"
                    ? Terminal
                    : evt.event_type === "auth_verified"
                      ? ShieldCheck
                      : Cpu;

            return (
              <div
                key={evt.id}
                className={`rounded-lg border p-3 transition ${
                  isHighlighted
                    ? "border-amber-400 bg-amber-500/10 ring-1 ring-amber-400/50"
                    : "border-slate-800 bg-slate-950/70"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sky-300">
                      #{evt.seq}
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-200">
                      <SpeakerIcon className="h-3.5 w-3.5 text-slate-400" />
                      {evt.speaker}
                    </span>
                    <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                      {evt.event_type}
                    </span>
                    {evt.tool_name && (
                      <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                        tool:{evt.tool_name}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-slate-500">
                      key:{evt.idempotency_key}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onReplayEvent(evt)}
                      title="Re-submit identical event to verify idempotent duplicate prevention"
                      className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700 disabled:opacity-50"
                    >
                      Test Replay
                    </button>
                  </div>
                </div>

                {evt.transcript_text && (
                  <p className="mt-2 text-sm leading-relaxed text-slate-100">
                    {evt.transcript_text}
                  </p>
                )}

                {Object.keys(evt.payload_json).length > 0 && (
                  <pre className="mt-2 overflow-x-auto rounded bg-slate-900/90 p-2 font-mono text-[11px] text-slate-300">
                    {JSON.stringify(evt.payload_json)}
                  </pre>
                )}

                <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-slate-500">
                  <span>id:{evt.id}</span>
                  <span>{new Date(evt.occurred_at).toLocaleTimeString()}</span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
