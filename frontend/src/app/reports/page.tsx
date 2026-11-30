"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import RequireAuth from "@/components/RequireAuth";
import { RowSkeleton } from "@/components/Skeleton";
import { EmptyState } from "@/components/EmptyState";
import { Modal, BTN_PRIMARY, BTN_SECONDARY, FIELD_INPUT, FIELD_LABEL } from "@/components/Modal";
import { api, ApiError, type AnalysisReportSummary, type ReportBlock } from "@/lib/api";
import { useT, translate, uiLocaleTag } from "@/i18n/ui";

function ReportIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Z" />
      <path d="M14 3v6h6M8 13h8M8 17h5" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

type TemplateKey = "analysis" | "brief" | "blank";

/** Starting structures, written in the analyst's interface language. */
function templateBlocks(key: TemplateKey): ReportBlock[] {
  const h = (text: string): ReportBlock => ({ type: "heading", text: translate(text) });
  const p = (): ReportBlock => ({ type: "text", text: "" });
  if (key === "analysis") {
    return [
      h("Objective"),
      p(),
      h("Data and method"),
      p(),
      h("What the data shows"),
      p(),
      { type: "callout", tone: "insight", text: "" },
      h("Recommendations"),
      p(),
      h("Limitations and next steps"),
      p(),
    ];
  }
  if (key === "brief") {
    return [
      { type: "callout", tone: "insight", text: "" },
      h("Key findings"),
      p(),
      h("Recommendations"),
      p(),
    ];
  }
  return [p()];
}

function NewReportDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const tr = useT();
  const [title, setTitle] = useState("");
  const [template, setTemplate] = useState<TemplateKey>("analysis");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const options: { key: TemplateKey; title: string; hint: string }[] = [
    { key: "analysis", title: tr("Full analysis"), hint: tr("Objective, data and method, findings, recommendations, next steps.") },
    { key: "brief", title: tr("Executive brief"), hint: tr("A headline insight, key findings and recommendations.") },
    { key: "blank", title: tr("Blank report"), hint: tr("Start from an empty page.") },
  ];

  async function create(e?: FormEvent) {
    e?.preventDefault();
    if (!title.trim() || creating) return;
    setCreating(true);
    setError(null);
    try {
      const report = await api.post<{ id: number }>("/analysis-reports", { title: title.trim(), blocks: templateBlocks(template) });
      onCreated(report.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tr("Failed to create the report."));
      setCreating(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      icon={<ReportIcon />}
      title={tr("New analysis report")}
      description={tr("Explain your analysis in writing, with live charts from your dashboards.")}
      footer={
        <>
          {error && <p className="me-auto text-sm text-[var(--status-critical)]">{error}</p>}
          <button onClick={onClose} className={BTN_SECONDARY}>
            {tr("Cancel")}
          </button>
          <button onClick={() => create()} disabled={!title.trim() || creating} className={BTN_PRIMARY}>
            {creating ? tr("Creating…") : tr("Create report")}
          </button>
        </>
      }
    >
      <form onSubmit={create} className="space-y-5 p-5">
        <div>
          <label className={FIELD_LABEL}>{tr("Title")}</label>
          <input
            data-autofocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={tr("e.g. Why Q3 sales dropped in the North region")}
            className={FIELD_INPUT}
            maxLength={255}
          />
        </div>
        <div>
          <label className={FIELD_LABEL}>{tr("Structure")}</label>
          <div className="grid gap-2.5 sm:grid-cols-3">
            {options.map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => setTemplate(o.key)}
                aria-pressed={template === o.key}
                className={`rounded-xl border p-3.5 text-start transition-colors ${
                  template === o.key ? "border-[var(--accent)] bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]" : "border-[var(--border)] hover:border-[var(--accent)]/50"
                }`}
              >
                <span className="block text-sm font-semibold text-[var(--text-primary)]">{o.title}</span>
                <span className="mt-0.5 block text-xs text-[var(--text-muted)]">{o.hint}</span>
              </button>
            ))}
          </div>
        </div>
      </form>
    </Modal>
  );
}

function ReportsList() {
  const tr = useT();
  const router = useRouter();
  const [reports, setReports] = useState<AnalysisReportSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | "draft" | "published">("all");

  useEffect(() => {
    api
      .getRetrying<AnalysisReportSummary[]>("/analysis-reports")
      .then(setReports)
      .catch((err) => {
        setReports([]);
        setError(err instanceof ApiError ? err.message : tr("Failed to load reports."));
      });
  }, [tr]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (reports ?? []).filter(
      (r) => (status === "all" || r.status === status) && (!q || r.title.toLowerCase().includes(q) || (r.summary ?? "").toLowerCase().includes(q)),
    );
  }, [reports, search, status]);

  const fmt = (iso: string) => new Date(iso).toLocaleDateString(uiLocaleTag(), { year: "numeric", month: "short", day: "numeric" });

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-10">
      <div className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-1)] p-6 sm:p-8">
        <div aria-hidden className="pointer-events-none absolute -end-24 -top-24 h-72 w-72 rounded-full opacity-[0.16] blur-3xl" style={{ background: "var(--accent-glow)" }} />
        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.1em] text-[var(--accent)]">{tr("Explain your analysis")}</p>
            <h1 className="mt-1.5 text-[28px] font-semibold leading-tight tracking-tight">{tr("Analysis reports")}</h1>
            <p className="mt-1.5 max-w-lg text-sm text-[var(--text-secondary)]">
              {tr("Write up what you found, how you found it and what to do next, around live charts. Share it with your team or anyone with a link.")}
            </p>
          </div>
          <button
            onClick={() => setCreating(true)}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-[var(--accent-hover)]"
          >
            <PlusIcon />
            {tr("New report")}
          </button>
        </div>
      </div>

      {creating && <NewReportDialog onClose={() => setCreating(false)} onCreated={(id) => router.push(`/reports/${id}`)} />}

      {error && <p className="mt-3 text-sm text-[var(--status-critical)]">{error}</p>}

      {reports && reports.length > 0 && (
        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-1)] p-0.5 text-sm" role="group">
            {(["all", "draft", "published"] as const).map((s) => (
              <button
                key={s}
                onClick={() => setStatus(s)}
                aria-pressed={status === s}
                className={`rounded-md px-3 py-1.5 ${status === s ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"}`}
              >
                {s === "all" ? tr("All") : s === "draft" ? tr("Drafts") : tr("Published")}
              </button>
            ))}
          </div>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tr("Search reports...")}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-sm outline-none sm:max-w-xs"
          />
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {reports === null && (
          <>
            <RowSkeleton />
            <RowSkeleton />
            <RowSkeleton />
          </>
        )}
        {reports?.length === 0 && !error && (
          <div className="sm:col-span-2 lg:col-span-3">
            <EmptyState
              icon={<ReportIcon size={28} />}
              title={tr("No reports yet")}
              description={tr("Turn your dashboards into a story: explain the question, the method, what the data shows and what to do about it.")}
              action={
                <button onClick={() => setCreating(true)} className="inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white">
                  <PlusIcon />
                  {tr("Write your first report")}
                </button>
              }
            />
          </div>
        )}
        {reports && reports.length > 0 && filtered.length === 0 && (
          <p className="py-6 text-center text-sm text-[var(--text-muted)] sm:col-span-2 lg:col-span-3">{tr("No reports match your search.")}</p>
        )}
        {filtered.map((r) => (
          <Link
            key={r.id}
            href={`/reports/${r.id}`}
            className="group flex flex-col rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-4 transition-all hover:-translate-y-0.5 hover:border-[var(--accent)]/40 hover:shadow-lg"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="mt-0.5 text-[var(--accent)]">
                <ReportIcon />
              </span>
              <div className="flex shrink-0 gap-1.5">
                {r.is_shared && <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">{tr("Public")}</span>}
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    r.status === "published" ? "bg-[var(--status-good)]/12 text-[var(--status-good)]" : "bg-[var(--surface-2)] text-[var(--text-secondary)]"
                  }`}
                >
                  {r.status === "published" ? tr("Published") : tr("Draft")}
                </span>
              </div>
            </div>
            <div className="mt-3 line-clamp-2 font-semibold tracking-tight text-[var(--text-primary)] group-hover:text-[var(--accent)]">{r.title}</div>
            <div className="mt-1 line-clamp-3 min-h-[3.75rem] text-[13px] leading-5 text-[var(--text-muted)]">{r.summary || tr("No summary yet")}</div>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--border)] pt-2.5 text-xs text-[var(--text-muted)]">
              {r.author && <span>{r.author.name}</span>}
              <span>{tr("{count} chart(s)", { count: r.chart_count })}</span>
              <span className="ms-auto">{tr("Updated {date}", { date: fmt(r.updated_at) })}</span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

export default function ReportsPage() {
  return (
    <RequireAuth>
      <ReportsList />
    </RequireAuth>
  );
}
