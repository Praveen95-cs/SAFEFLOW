import { CheckCircle2, ExternalLink, ShieldAlert, ShieldCheck, Volume2, XCircle } from "lucide-react";
import type { AgentFinding, SeverityLevel } from "../types/safeflow";
import { formatAgentPlainName } from "../utils/humanize";
import { formatAudioTimestamp, getFindingAudioRef } from "../utils/voiceEvidence";

interface FindingsPanelProps {
  findings: AgentFinding[];
  onJumpToEvent?: (eventId: string) => void;
  onPlayAudioEvidence?: (findingId: string) => void;
  hasFailedChecks?: boolean;
  emptyRunYet?: boolean;
}

const SEVERITY_BADGE: Record<SeverityLevel, string> = {
  critical:
    "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300",
  high: "border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950/60 dark:text-orange-300",
  medium:
    "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  low: "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
};

const SEVERITY_LABEL: Record<SeverityLevel, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

export function FindingsPanel({
  findings,
  onJumpToEvent,
  onPlayAudioEvidence,
  hasFailedChecks = false,
  emptyRunYet = false,
}: FindingsPanelProps) {
  return (
    <div className="sf-panel">
      {findings.length === 0 ? (
        <div className="flex items-start gap-2.5 px-4 py-5 text-[13px] text-slate-600 dark:text-slate-300">
          {hasFailedChecks ? (
            <>
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>
                No verified issues were recorded by the checks that succeeded,{" "}
                <strong>but some safety checks could not finish.</strong> Review the Final Result
                section below before clearing this call.
              </span>
            </>
          ) : emptyRunYet ? (
            <span>
              No safety issues have been recorded yet. Run a full safety check once conversation
              events are present.
            </span>
          ) : (
            <>
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>No safety or policy issues were detected in this conversation.</span>
            </>
          )}
        </div>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {findings.map((finding) => (
            <div key={finding.id} className="px-4 py-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
              <div className="flex flex-wrap items-start justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${SEVERITY_BADGE[finding.severity]}`}
                    >
                      {SEVERITY_LABEL[finding.severity]}
                    </span>
                    <span className="text-xs font-medium text-slate-600 capitalize dark:text-slate-400">
                      {finding.category.replace(/_/g, " ")}
                    </span>
                    <span
                      title={`Raw agent key: ${finding.source_agent}`}
                      className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    >
                      Agent: {formatAgentPlainName(finding.source_agent)}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center gap-1.5 text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    <ShieldAlert className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
                    <span>{finding.title}</span>
                  </div>
                  <p className="mt-1 text-[13px] leading-relaxed text-slate-600 dark:text-slate-300">
                    {finding.description}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {getFindingAudioRef(finding) ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
                      <Volume2 className="h-3 w-3" aria-hidden="true" />
                      Audio Verified
                    </span>
                  ) : finding.verified ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      Transcript-Only
                    </span>
                  ) : null}

                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2.5 py-0.5 text-[11px] font-medium ${
                      finding.verified
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                        : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                    }`}
                  >
                    {finding.verified ? (
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-3 w-3" aria-hidden="true" />
                    )}
                    {finding.verified ? "Confirmed in transcript" : "Needs evidence check"}
                  </span>
                </div>
              </div>

              {finding.evidence_refs_json.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {finding.evidence_refs_json.map((ev, idx) => (
                    <div key={`${ev.event_id}-${idx}`} className="flex max-w-full flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onJumpToEvent?.(ev.event_id)}
                        className="sf-btn-secondary min-h-[34px] max-w-full px-2.5 py-1 text-left font-normal"
                      >
                        <ExternalLink className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                        <span className="truncate">
                          Turn #{ev.seq}: &ldquo;{ev.quote}&rdquo;
                        </span>
                      </button>
                      {ev.audio_verified && ev.start_ms != null && onPlayAudioEvidence && (
                        <button
                          type="button"
                          onClick={() => onPlayAudioEvidence(finding.id)}
                          className="sf-btn-secondary min-h-[34px] border-blue-200 bg-blue-50 px-2.5 py-1 text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300"
                        >
                          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Play {formatAudioTimestamp(ev.start_ms)}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
