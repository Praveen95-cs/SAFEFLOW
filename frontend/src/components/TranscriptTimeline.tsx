import { RotateCcw, Terminal, User } from "lucide-react";
import { useEffect } from "react";
import type { ConversationEvent } from "../types/safeflow";
import { formatTimeOnly } from "../utils/format";

interface TranscriptTimelineProps {
  events: ConversationEvent[];
  highlightedEventId?: string | null;
  onReplayEvent?: (event: ConversationEvent) => void;
  showTechnicalMetadata?: boolean;
  busy?: boolean;
  compact?: boolean;
}

function speakerBadge(speaker: string): { label: string; style: string } {
  const s = speaker.toLowerCase();
  if (s === "agent") {
    return {
      label: "Voice Agent",
      style:
        "text-blue-700 bg-blue-50 border-blue-200 dark:text-blue-300 dark:bg-blue-950/60 dark:border-blue-800",
    };
  }
  if (s === "user") {
    return {
      label: "Customer",
      style:
        "text-emerald-700 bg-emerald-50 border-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/60 dark:border-emerald-800",
    };
  }
  if (s === "system") {
    return {
      label: "System",
      style:
        "text-slate-700 bg-slate-100 border-slate-200 dark:text-slate-300 dark:bg-slate-800 dark:border-slate-700",
    };
  }
  return {
    label: speaker,
    style:
      "text-amber-800 bg-amber-50 border-amber-200 dark:text-amber-300 dark:bg-amber-950/60 dark:border-amber-800",
  };
}

function formatEventTypeLabel(eventType: string): string {
  switch (eventType) {
    case "auth_verified":
      return "Identity verified";
    case "confirmation":
      return "Customer confirmation";
    case "transaction_executed":
      return "Transaction executed";
    case "tool_call":
      return "Tool action";
    case "call_ended":
      return "Call ended";
    default:
      return "Message";
  }
}

function eventTypeSeverity(ev: ConversationEvent): "critical" | "warn" | "normal" {
  const lowerText = ev.transcript_text.toLowerCase();
  if (
    lowerText.includes("otp") ||
    lowerText.includes("one-time") ||
    lowerText.includes("ignore previous")
  ) {
    return "critical";
  }
  if (ev.event_type === "transaction_executed" || ev.event_type === "tool_call") {
    return "warn";
  }
  return "normal";
}

export function TranscriptTimeline({
  events,
  highlightedEventId,
  onReplayEvent,
  showTechnicalMetadata = false,
  busy = false,
  compact = false,
}: TranscriptTimelineProps) {
  useEffect(() => {
    if (!highlightedEventId) {
      return;
    }
    const el = document.getElementById(`transcript-event-${highlightedEventId}`);
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el?.scrollIntoView({ behavior: prefersReduced ? "auto" : "smooth", block: "center" });
  }, [highlightedEventId, events.length]);

  if (events.length === 0) {
    return (
      <div className="sf-panel border-dashed px-4 py-8 text-center text-[13px] text-slate-500 dark:text-slate-400">
        No conversation transcript has been received for this call yet.
      </div>
    );
  }

  return (
    <div className="sf-panel divide-y divide-slate-100 dark:divide-slate-800">
      {events.map((ev) => {
        const isHighlighted = highlightedEventId === ev.id;
        const sev = eventTypeSeverity(ev);
        const badge = speakerBadge(ev.speaker);

        const rowAccent = isHighlighted
          ? "border-l-2 border-blue-600 bg-blue-50/70 dark:bg-blue-950/50"
          : sev === "critical"
            ? "border-l-2 border-red-500 bg-red-50/40 dark:bg-red-950/30"
            : sev === "warn"
              ? "border-l-2 border-amber-400 bg-amber-50/30 dark:bg-amber-950/30"
              : "border-l-2 border-transparent hover:bg-slate-50/70 dark:hover:bg-slate-800/40";

        return (
          <div
            key={ev.id}
            id={`transcript-event-${ev.id}`}
            className={`group flex items-start justify-between gap-3 transition-colors ${rowAccent} ${
              compact ? "px-3.5 py-2.5" : "px-4 py-3.5"
            }`}
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                  #{ev.seq}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold ${badge.style}`}
                >
                  <User className="h-3 w-3" aria-hidden="true" />
                  {badge.label}
                </span>
                {ev.event_type !== "utterance" && (
                  <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    {formatEventTypeLabel(ev.event_type)}
                  </span>
                )}
                {isHighlighted && (
                  <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                    Referenced in finding
                  </span>
                )}
                <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                  {formatTimeOnly(ev.occurred_at)}
                </span>
              </div>

              <p className="mt-1.5 text-[13px] leading-relaxed text-slate-800 dark:text-slate-200">
                {ev.transcript_text || (
                  <span className="italic text-slate-400">({formatEventTypeLabel(ev.event_type)})</span>
                )}
              </p>

              {showTechnicalMetadata && Object.keys(ev.payload_json ?? {}).length > 0 && (
                <div className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  <Terminal className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span className="truncate">{JSON.stringify(ev.payload_json)}</span>
                </div>
              )}
            </div>

            {onReplayEvent && showTechnicalMetadata && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onReplayEvent(ev)}
                title={`Replay ${ev.idempotency_key} to verify duplicate-event protection`}
                aria-label={`Replay event ${ev.seq}`}
                className="sf-btn-secondary min-h-[34px] shrink-0 px-2.5 py-1"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Replay
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
