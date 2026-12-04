import { Lock, Plus, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { DecisionBadge } from "../components/DecisionBadge";
import { EmptyState, ErrorState, LoadingState } from "../components/PageStates";
import type { InvariantDefinition, Policy, PolicyCreatePayload } from "../types/safeflow";

interface PolicyManagementPageProps {
  policies: Policy[];
  invariants: InvariantDefinition[];
  loading: boolean;
  error: string | null;
  busy: boolean;
  onCreatePolicy: (payload: PolicyCreatePayload) => Promise<void>;
  onRetry: () => void;
}

export function PolicyManagementPage({
  policies,
  invariants,
  loading,
  error,
  busy,
  onCreatePolicy,
  onRetry,
}: PolicyManagementPageProps) {
  const [name, setName] = useState("");
  const [version, setVersion] = useState("1.0.0");
  const [description, setDescription] = useState("");
  const [requireAuth, setRequireAuth] = useState(true);
  const [requireConfirmation, setRequireConfirmation] = useState(true);

  if (loading && policies.length === 0 && invariants.length === 0) {
    return <LoadingState label="Loading policies and invariant definitions..." />;
  }

  if (error && policies.length === 0 && invariants.length === 0) {
    return <ErrorState title="Failed to load policy data" message={error} onRetry={onRetry} />;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      return;
    }
    await onCreatePolicy({
      name: name.trim(),
      version: version.trim() || "1.0.0",
      description: description.trim(),
      rules: {
        require_auth: requireAuth,
        require_confirmation: requireConfirmation,
      },
      is_active: true,
    });
    setName("");
    setDescription("");
  }

  return (
    <div className="space-y-6">
      {error && <ErrorState title="Policy sync notice" message={error} onRetry={onRetry} />}

      {/* Create Policy Form */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <Plus className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2>Create Safety Policy</h2>
        </div>

        <form onSubmit={handleSubmit} className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-12">
          <input
            type="text"
            aria-label="Policy name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Policy name (e.g. retail-banking-strict)"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 md:col-span-4"
            required
          />
          <input
            type="text"
            aria-label="Policy version"
            value={version}
            onChange={(e) => setVersion(e.target.value)}
            placeholder="Version (e.g. 1.0.0)"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 md:col-span-2"
            required
          />
          <input
            type="text"
            aria-label="Policy description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Description and scope..."
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 md:col-span-6"
          />

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300 md:col-span-9">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={requireAuth}
                onChange={(e) => setRequireAuth(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-950"
              />
              Require Auth Before Protected Actions (INV-03)
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={requireConfirmation}
                onChange={(e) => setRequireConfirmation(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-950"
              />
              Require Confirmation Before Execution (INV-04)
            </label>
          </div>

          <div className="flex justify-end md:col-span-3">
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              Save Policy
            </button>
          </div>
        </form>
      </section>

      {/* Registered Policies */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-100">
              Configured Policies ({policies.length})
            </h2>
          </div>
        </div>

        <div className="p-4">
          {policies.length === 0 ? (
            <EmptyState
              title="No custom policies created"
              description="Calls without an explicit policy snapshot use safeflow-baseline (default-1.0.0). Create a versioned policy above."
            />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {policies.map((p) => (
                <div
                  key={p.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/70 p-3.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-slate-100">{p.name}</span>
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-sky-300">
                        v{p.version}
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[10px] uppercase ${
                          p.is_active
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-slate-800 text-slate-400"
                        }`}
                      >
                        {p.is_active ? "active" : "inactive"}
                      </span>
                    </div>
                  </div>
                  {p.description && <p className="mt-1.5 text-slate-300">{p.description}</p>}
                  <pre className="mt-2 overflow-x-auto rounded bg-slate-900 p-2 font-mono text-[11px] text-slate-300">
                    {JSON.stringify(p.rules_json)}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Deterministic Invariant Definitions */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-100">
              Deterministic Invariant Definitions ({invariants.length})
            </h2>
          </div>
          <span className="text-[11px] text-slate-400">Read-only core rules (zero LLM)</span>
        </div>

        <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-2">
          {invariants.map((inv) => (
            <div
              key={inv.id}
              className="rounded-lg border border-slate-800 bg-slate-950/70 p-3.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-sky-500/15 px-2 py-0.5 font-mono font-bold text-sky-300">
                    {inv.id}
                  </span>
                  <span className="font-mono text-slate-200">{inv.name}</span>
                </div>
                <DecisionBadge decision={inv.failure_decision} />
              </div>
              <p className="mt-2 text-slate-300">{inv.description}</p>
              <p className="mt-1.5 font-mono text-[10px] uppercase text-slate-500">
                failure severity: {inv.failure_severity}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
