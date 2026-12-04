import {
  Activity,
  AlertTriangle,
  AudioLines,
  Bell,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  LayoutDashboard,
  Menu,
  Moon,
  PhoneCall,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Sun,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type {
  Call,
  ComponentHealthStatus,
  HealthResponse,
  PageKey,
  ThemeMode,
} from "../types/safeflow";
import { formatDecisionLabel, formatHealthLabel, formatProcessingLabel } from "../utils/humanize";
import { validateOperatorIdentity } from "../utils/formValidation";
import { DecisionBadge } from "./DecisionBadge";
import { FormField } from "./FormPrimitives";

interface NavItem {
  key: PageKey;
  label: string;
  icon: typeof LayoutDashboard;
  group: "operations" | "telemetry";
}

const NAV_ITEMS: NavItem[] = [
  { key: "overview", label: "Overview", icon: LayoutDashboard, group: "operations" },
  { key: "calls", label: "Call Monitoring", icon: PhoneCall, group: "operations" },
  { key: "audio", label: "Audio Recognition", icon: AudioLines, group: "operations" },
  { key: "policies", label: "Safety & Policies", icon: ShieldCheck, group: "operations" },
  { key: "review", label: "Human Review", icon: ClipboardCheck, group: "operations" },
  { key: "observability", label: "AI & Agent Observability", icon: Cpu, group: "telemetry" },
  { key: "health", label: "System Health & Benchmarks", icon: Activity, group: "telemetry" },
];

const PAGE_TITLES: Record<PageKey, string> = {
  overview: "Overview",
  calls: "Call Monitoring",
  audio: "Audio Recognition",
  policies: "Safety & Policies",
  review: "Human Review Queue",
  observability: "AI & Agent Observability",
  health: "System Health & Benchmarks",
};

interface AppShellProps {
  activePage: PageKey;
  onNavigate: (page: PageKey) => void;
  health: HealthResponse | null;
  calls: Call[];
  pendingReviewCount: number;
  onInspectCall: (callId: string) => void;
  operatorId: string;
  onChangeOperatorId: (nextId: string) => void;
  onRefreshAll: () => void;
  refreshing: boolean;
  theme: ThemeMode;
  onToggleTheme: () => void;
  children: ReactNode;
}

export function AppShell({
  activePage,
  onNavigate,
  health,
  calls,
  pendingReviewCount,
  onInspectCall,
  operatorId,
  onChangeOperatorId,
  onRefreshAll,
  refreshing,
  theme,
  onToggleTheme,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [activeSearchIndex, setActiveSearchIndex] = useState(-1);
  const [notifOpen, setNotifOpen] = useState(false);
  const [operatorOpen, setOperatorOpen] = useState(false);
  const [operatorDraft, setOperatorDraft] = useState(operatorId);
  const [operatorError, setOperatorError] = useState<string | null>(null);

  const searchListboxId = useId();
  const searchRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const operatorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOperatorDraft(operatorId);
  }, [operatorId]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMobileMenuOpen(false);
        setSearchFocused(false);
        setActiveSearchIndex(-1);
        setNotifOpen(false);
        setOperatorOpen(false);
      }
    }
    function onClickOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (searchRef.current && !searchRef.current.contains(target)) {
        setSearchFocused(false);
        setActiveSearchIndex(-1);
      }
      if (notifRef.current && !notifRef.current.contains(target)) {
        setNotifOpen(false);
      }
      if (operatorRef.current && !operatorRef.current.contains(target)) {
        setOperatorOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onClickOutside);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onClickOutside);
    };
  }, []);

  const attentionCalls = useMemo(
    () =>
      calls
        .filter(
          (c) =>
            c.current_decision === "BLOCK" ||
            c.current_decision === "REVIEW" ||
            c.current_decision === "WARN" ||
            c.processing_status !== "COMPLETED",
        )
        .slice(0, 12),
    [calls],
  );

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return [];
    }
    return calls
      .filter(
        (c) =>
          c.id.toLowerCase().includes(q) ||
          c.external_call_id.toLowerCase().includes(q) ||
          c.agent_name.toLowerCase().includes(q) ||
          formatDecisionLabel(c.current_decision).toLowerCase().includes(q),
      )
      .slice(0, 6);
  }, [calls, searchQuery]);

  const showSearchPopover = searchFocused && searchQuery.trim().length > 0;

  useEffect(() => {
    setActiveSearchIndex(-1);
  }, [searchQuery]);

  function handleSelectNav(key: PageKey) {
    onNavigate(key);
    setMobileMenuOpen(false);
  }

  function handlePickSearchCall(callId: string) {
    onInspectCall(callId);
    setSearchQuery("");
    setSearchFocused(false);
    setActiveSearchIndex(-1);
  }

  function handleSearchInputKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (!showSearchPopover || searchResults.length === 0) {
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveSearchIndex((prev) => (prev + 1) % searchResults.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveSearchIndex((prev) => (prev <= 0 ? searchResults.length - 1 : prev - 1));
    } else if (e.key === "Enter" && activeSearchIndex >= 0 && searchResults[activeSearchIndex]) {
      e.preventDefault();
      handlePickSearchCall(searchResults[activeSearchIndex].id);
    } else if (e.key === "Escape") {
      setSearchFocused(false);
      setActiveSearchIndex(-1);
    }
  }

  const overallHealth: ComponentHealthStatus = health?.overall_health ?? "Unavailable";
  const healthLabel = formatHealthLabel(overallHealth);
  const initials = operatorId.trim().slice(0, 1).toUpperCase() || "O";

  const sidebarBody = (
    <div
      className="flex h-full flex-col text-slate-100"
      style={{ backgroundColor: "var(--sf-rail)" }}
    >
      <div className="flex h-15 items-center justify-between border-b border-slate-800/90 px-4">
        <button
          type="button"
          onClick={() => handleSelectNav("overview")}
          className="sf-touch-target flex items-center gap-2.5 text-left"
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-600 text-white">
            <Shield className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-white">SAFEFLOW</div>
            <div className="text-[11px] font-medium text-slate-400">
              Evidence Ledger &amp; Console
            </div>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="sf-touch-target inline-flex h-10 w-10 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
          aria-label="Close navigation menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Primary navigation">
        {[
          { id: "operations", title: "Safety Operations" },
          { id: "telemetry", title: "Observability & Proof" },
        ].map((section) => (
          <div key={section.id} className="space-y-1">
            <div className="px-3 pb-1 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
              {section.title}
            </div>
            {NAV_ITEMS.filter((i) => i.group === section.id).map((item) => {
              const Icon = item.icon;
              const isActive = item.key === activePage;
              const showReviewCount = item.key === "review" && pendingReviewCount > 0;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleSelectNav(item.key)}
                  aria-current={isActive ? "page" : undefined}
                  className={`sf-touch-target flex min-h-[38px] w-full items-center justify-between rounded-r-md border-l-2 px-3 py-2 text-left text-[13px] transition-colors motion-reduce:transition-none ${
                    isActive
                      ? "border-blue-400 bg-slate-800/90 font-semibold text-white"
                      : "border-transparent font-medium text-slate-300 hover:bg-slate-800/50 hover:text-white"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${isActive ? "text-blue-400" : "text-slate-400"}`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {showReviewCount && (
                    <span className="ml-2 rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-300 tabular-nums">
                      {pendingReviewCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="border-t border-slate-800/90 p-3">
        <button
          type="button"
          onClick={() => handleSelectNav("health")}
          className="sf-touch-target flex min-h-[40px] w-full items-center justify-between rounded-md border border-slate-800 bg-slate-950/70 px-3 py-2 text-left text-xs hover:bg-slate-800"
        >
          <span className="flex items-center gap-2">
            {healthLabel === "Working" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            ) : healthLabel === "Needs attention" ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            )}
            <span className="font-semibold text-slate-100">{healthLabel}</span>
          </span>
          <span className="text-[11px] font-medium text-slate-400">System</span>
        </button>
      </div>
    </div>
  );

  return (
    <div
      className="min-h-screen overflow-x-clip"
      style={{ backgroundColor: "var(--sf-canvas)", color: "var(--sf-text)" }}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-blue-600 focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>

      <aside
        aria-label="Primary sidebar"
        className="fixed inset-y-0 left-0 z-30 hidden w-[260px] border-r border-slate-800 lg:block"
      >
        {sidebarBody}
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/70"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside
            aria-label="Mobile navigation drawer"
            className="relative z-10 w-[260px] max-w-[85vw] border-r border-slate-800 shadow-2xl"
          >
            {sidebarBody}
          </aside>
        </div>
      )}

      <div className="flex min-h-screen flex-col lg:pl-[260px]">
        <header
          className="sticky top-0 z-20 flex min-h-[60px] flex-wrap items-center justify-between gap-2.5 border-b px-4 py-2 sm:px-6"
          style={{
            backgroundColor: "var(--sf-surface)",
            borderColor: "var(--sf-border)",
          }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="sf-btn-secondary h-10 w-10 shrink-0 px-0 lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="hidden shrink-0 border-r border-slate-200 pr-3 lg:block dark:border-slate-800">
              <div className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">
                {PAGE_TITLES[activePage]}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                SAFEFLOW Evidence &amp; Verification
              </div>
            </div>

            <div ref={searchRef} className="relative min-w-0 flex-1 sm:max-w-[260px] lg:flex-initial lg:max-w-none">
              <div className="relative flex items-center">
                <Search
                  className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  role="combobox"
                  aria-expanded={showSearchPopover}
                  aria-controls={showSearchPopover ? searchListboxId : undefined}
                  aria-activedescendant={
                    activeSearchIndex >= 0 ? `${searchListboxId}-opt-${activeSearchIndex}` : undefined
                  }
                  value={searchQuery}
                  onFocus={() => setSearchFocused(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchFocused(true);
                  }}
                  onKeyDown={handleSearchInputKeyDown}
                  placeholder="Search call ID, UUID, or agent..."
                  aria-label="Search monitored calls"
                  className="sf-input w-full pr-8 pl-9 lg:w-64 lg:focus:w-80"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setActiveSearchIndex(-1);
                    }}
                    aria-label="Clear call search"
                    className="absolute right-2 rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              {showSearchPopover && (
                <div
                  id={searchListboxId}
                  role="listbox"
                  aria-label="Matching calls"
                  className="sf-panel absolute left-0 mt-1.5 w-80 max-w-[calc(100vw-2rem)] py-1 shadow-lg"
                >
                  {searchResults.length === 0 ? (
                    <div className="px-3 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                      No calls match &ldquo;{searchQuery}&rdquo;.
                    </div>
                  ) : (
                    searchResults.map((call, idx) => {
                      const activeOption = idx === activeSearchIndex;
                      return (
                        <button
                          key={call.id}
                          id={`${searchListboxId}-opt-${idx}`}
                          role="option"
                          aria-selected={activeOption}
                          type="button"
                          onClick={() => handlePickSearchCall(call.id)}
                          className={`flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                            activeOption
                              ? "bg-blue-50 dark:bg-blue-950/60"
                              : "hover:bg-slate-50 dark:hover:bg-slate-800"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {call.external_call_id}
                            </div>
                            <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {call.agent_name} · {formatProcessingLabel(call.processing_status)}
                            </div>
                          </div>
                          <DecisionBadge decision={call.current_decision} />
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate("health")}
              title="View live component health and benchmarks"
              className="sf-btn-secondary hidden md:inline-flex"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  healthLabel === "Working"
                    ? "bg-emerald-500"
                    : healthLabel === "Needs attention"
                      ? "bg-amber-500"
                      : "bg-red-500"
                }`}
                aria-hidden="true"
              />
              <span>System: {healthLabel}</span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              title={theme === "dark" ? "Light theme" : "Dark theme"}
              className="sf-btn-secondary w-9 px-0 md:w-9"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4 text-amber-400" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((prev) => !prev);
                  setOperatorOpen(false);
                }}
                aria-label="Calls requiring review or attention"
                aria-expanded={notifOpen}
                className="sf-btn-secondary relative w-9 px-0"
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                {attentionCalls.length > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white tabular-nums">
                    {attentionCalls.length}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div
                  role="dialog"
                  aria-label="Calls needing attention"
                  className="sf-panel absolute right-0 mt-1.5 w-80 max-w-[calc(100vw-2rem)] shadow-lg"
                >
                  <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Needs Attention ({attentionCalls.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        onNavigate("review");
                      }}
                      className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      Open review queue
                    </button>
                  </div>
                  <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                    {attentionCalls.length === 0 ? (
                      <div className="px-3.5 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                        No calls currently require review or action.
                      </div>
                    ) : (
                      attentionCalls.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            onInspectCall(c.id);
                          }}
                          className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {c.external_call_id}
                            </div>
                            <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {c.agent_name} · {formatProcessingLabel(c.processing_status)}
                            </div>
                          </div>
                          <DecisionBadge decision={c.current_decision} />
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onRefreshAll}
              disabled={refreshing}
              aria-label="Refresh operational data"
              className="sf-btn-secondary"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-blue-600 dark:text-blue-400" : ""}`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            <div ref={operatorRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setOperatorOpen((prev) => !prev);
                  setNotifOpen(false);
                }}
                aria-label="Operator profile menu"
                aria-expanded={operatorOpen}
                title={`Reviewer: ${operatorId}`}
                className="sf-touch-target flex h-9 w-9 items-center justify-center rounded-full bg-slate-800 text-xs font-semibold text-white hover:bg-slate-700 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                {initials}
              </button>

              {operatorOpen && (
                <div
                  role="dialog"
                  aria-label="Operator identity settings"
                  className="sf-panel absolute right-0 mt-1.5 w-72 p-4 shadow-lg"
                >
                  <div className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                    Reviewer Identity
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Recorded on manual human reviews, audio grants, and simulated interventions.
                  </p>
                  <form
                    className="mt-3 space-y-3"
                    noValidate
                    onSubmit={(e) => {
                      e.preventDefault();
                      const err = validateOperatorIdentity(operatorDraft);
                      if (err) {
                        setOperatorError(err);
                        return;
                      }
                      setOperatorError(null);
                      onChangeOperatorId(operatorDraft.trim());
                      setOperatorOpen(false);
                    }}
                  >
                    <FormField
                      id="header-operator-id"
                      label="Reviewer Name / ID"
                      required
                      error={operatorError ?? undefined}
                    >
                      <input
                        id="header-operator-id"
                        type="text"
                        aria-invalid={Boolean(operatorError)}
                        aria-describedby={operatorError ? "header-operator-id-error" : undefined}
                        value={operatorDraft}
                        onChange={(e) => {
                          setOperatorDraft(e.target.value);
                          if (operatorError) setOperatorError(null);
                        }}
                        placeholder="e.g. ops-analyst"
                        className="sf-input"
                      />
                    </FormField>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setOperatorDraft(operatorId);
                          setOperatorError(null);
                          setOperatorOpen(false);
                        }}
                        className="sf-btn-secondary min-h-[34px]"
                      >
                        Cancel
                      </button>
                      <button type="submit" className="sf-btn-primary min-h-[34px]">
                        Save Identity
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          </div>
        </header>

        <main id="main-content" className="mx-auto w-full max-w-[1380px] flex-1 p-4 sm:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
