import {
  Activity,
  BarChart3,
  Cpu,
  FileSearch,
  LayoutDashboard,
  Menu,
  Radio,
  RefreshCw,
  Shield,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { Call, HealthResponse, PageKey } from "../types/safeflow";

interface NavItem {
  key: PageKey;
  label: string;
  icon: typeof LayoutDashboard;
}

const NAV_ITEMS: NavItem[] = [
  { key: "overview", label: "Overview", icon: LayoutDashboard },
  { key: "live", label: "Live Monitoring", icon: Radio },
  { key: "agents", label: "Agent Analysis", icon: Cpu },
  { key: "details", label: "Call Details", icon: FileSearch },
  { key: "policies", label: "Policy Management", icon: ShieldCheck },
  { key: "analytics", label: "Analytics", icon: BarChart3 },
];

interface AppShellProps {
  activePage: PageKey;
  onNavigate: (page: PageKey) => void;
  health: HealthResponse | null;
  calls: Call[];
  selectedCallId: string | null;
  onSelectCall: (callId: string) => void;
  onRefreshAll: () => void;
  refreshing: boolean;
  children: ReactNode;
}

export function AppShell({
  activePage,
  onNavigate,
  health,
  calls,
  selectedCallId,
  onSelectCall,
  onRefreshAll,
  refreshing,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMobileMenuOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const currentNav = NAV_ITEMS.find((item) => item.key === activePage) ?? NAV_ITEMS[0];

  function handleSelectNav(key: PageKey) {
    onNavigate(key);
    setMobileMenuOpen(false);
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-sky-600 focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>

      <div className="flex min-h-screen">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-800 bg-slate-900/80 lg:flex">
          <div className="flex items-center gap-3 border-b border-slate-800 px-5 py-4">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500/15 ring-1 ring-sky-500/40">
              <Shield className="h-5 w-5 text-sky-400" aria-hidden="true" />
            </div>
            <div>
              <span className="block text-sm font-bold tracking-tight text-slate-100">
                SAFEFLOW
              </span>
              <span className="block text-[11px] text-slate-400">Safety & Invariant Ops</span>
            </div>
          </div>

          <nav aria-label="Primary navigation" className="flex-1 space-y-1 p-3">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = item.key === activePage;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleSelectNav(item.key)}
                  aria-current={isActive ? "page" : undefined}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
                    isActive
                      ? "bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/40"
                      : "text-slate-300 hover:bg-slate-800/80 hover:text-slate-100"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="border-t border-slate-800 p-4 text-[11px] text-slate-400">
            <div className="flex items-center gap-2">
              <Activity
                className={`h-3.5 w-3.5 ${health?.status === "ok" ? "text-emerald-400" : "text-rose-400"}`}
                aria-hidden="true"
              />
              <span>
                {health ? `API ${health.status} • SQLite ${health.database}` : "API disconnected"}
              </span>
            </div>
            <p className="mt-1 text-[10px] text-slate-500">
              All metrics computed live from backend database.
            </p>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden" role="dialog" aria-modal="true">
            <div
              className="fixed inset-0 bg-slate-950/80"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <aside className="relative z-50 flex w-72 flex-col border-r border-slate-800 bg-slate-900">
              <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3.5">
                <div className="flex items-center gap-2">
                  <Shield className="h-5 w-5 text-sky-400" aria-hidden="true" />
                  <span className="text-sm font-bold text-slate-100">SAFEFLOW</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <nav aria-label="Mobile navigation" className="flex-1 space-y-1 p-3">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive = item.key === activePage;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => handleSelectNav(item.key)}
                      aria-current={isActive ? "page" : undefined}
                      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium ${
                        isActive
                          ? "bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/40"
                          : "text-slate-300 hover:bg-slate-800"
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </aside>
          </div>
        )}

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-900/90 px-4 py-3 backdrop-blur sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(true)}
                  aria-label="Open navigation menu"
                  aria-expanded={mobileMenuOpen}
                  className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 lg:hidden"
                >
                  <Menu className="h-5 w-5" aria-hidden="true" />
                </button>
                <div>
                  <h1 className="text-base font-bold tracking-tight text-slate-100">
                    {currentNav.label}
                  </h1>
                  <p className="text-[11px] text-slate-400">
                    Deterministic Invariant Verification & Hybrid Monitoring
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {calls.length > 0 && (
                  <label className="flex items-center gap-2 text-xs text-slate-400">
                    <span className="hidden sm:inline">Active Call:</span>
                    <select
                      aria-label="Select monitored call"
                      value={selectedCallId ?? ""}
                      onChange={(e) => onSelectCall(e.target.value)}
                      className="max-w-[220px] rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                    >
                      {calls.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.external_call_id} ({c.current_decision ?? "PENDING"})
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <button
                  type="button"
                  onClick={onRefreshAll}
                  disabled={refreshing}
                  aria-label="Refresh backend data"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-sky-400"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  Refresh
                </button>
              </div>
            </div>
          </header>

          <main id="main-content" className="mx-auto w-full max-w-[1600px] flex-1 p-4 sm:p-6">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
