"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import RequireAuth from "@/components/RequireAuth";
import { Skeleton } from "@/components/Skeleton";
import { Modal, BTN_PRIMARY, BTN_SECONDARY, FIELD_INPUT, FIELD_LABEL } from "@/components/Modal";
import ReportView, { CALLOUT_STYLES, ReportChart, hasWriting } from "@/components/reports/ReportView";
import { useAuth } from "@/lib/auth-context";
import { downloadReportPdf } from "@/lib/report-export";
import { api, ApiError, type AnalysisReport, type ReportBlock, type ReportChartOption, type ReportDraft } from "@/lib/api";
import { useT, translate } from "@/i18n/ui";

type SaveState = "saved" | "dirty" | "saving" | "error";
type BlockType = ReportBlock["type"];

const ICONS: Record<string, string> = {
  heading: "M6 4v16M18 4v16M6 12h12",
  text: "M4 6h16M4 12h16M4 18h10",
  callout: "M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2Z",
  chart: "M6 20V10M12 20V4M18 20v-7",
  up: "m18 15-6-6-6 6",
  down: "m6 9 6 6 6-6",
  trash: "M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6",
  plus: "M12 5v14M5 12h14",
  spark: "M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2ZM19 15l.7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7L19 15Z",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7",
  download: "M12 3v12m0 0 4-4m-4 4-4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  pencil: "M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5Z",
};

function Icon({ name, size = 15 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

const TOOLBAR_BTN =
  "inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-50";
const ICON_BTN =
  "flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] disabled:opacity-30";

/** A textarea that grows with its content, so long write-ups read like a document. */
function GrowingTextarea({ value, onChange, className = "", ...rest }: { value: string; onChange: (v: string) => void; className?: string; placeholder?: string; maxLength?: number; rows?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      rows={rest.rows ?? 2}
      className={`w-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-[var(--text-muted)]/70 ${className}`}
      {...rest}
    />
  );
}

/* ---------------- dialogs ---------------- */

function ChartPicker({ onClose, onPick }: { onClose: () => void; onPick: (chartId: number) => void }) {
  const tr = useT();
  const [options, setOptions] = useState<ReportChartOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<ReportChartOption[]>("/analysis-reports/chart-options")
      .then(setOptions)
      .catch((err) => {
        setOptions([]);
        setError(err instanceof ApiError ? err.message : tr("Failed to load charts."));
      });
  }, [tr]);

  return (
    <Modal open onClose={onClose} size="lg" icon={<Icon name="chart" size={18} />} title={tr("Add a chart")} description={tr("Pick a chart from your dashboards. It stays live: readers see the current data.")}>
      <div className="max-h-[60vh] space-y-4 overflow-y-auto p-5">
        {error && <p className="text-sm text-[var(--status-critical)]">{error}</p>}
        {options === null && <Skeleton className="h-24 w-full" />}
        {options?.length === 0 && !error && (
          <p className="text-sm text-[var(--text-muted)]">
            {tr("No charts yet. Build charts on a dashboard first, then explain them here.")}{" "}
            <Link href="/dashboards" className="font-medium text-[var(--accent)]">
              {tr("Go to dashboards")}
            </Link>
          </p>
        )}
        {options?.map((d) => (
          <div key={d.id}>
            <div className="mb-1.5 text-xs font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">{d.name}</div>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {d.charts.map((c) => (
                <button
                  key={c.id}
                  onClick={() => onPick(c.id)}
                  className="flex items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-start text-sm hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
                >
                  <span className="text-[var(--accent)]">
                    <Icon name="chart" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]">{tr(c.title)}</span>
                  <span className="shrink-0 text-[11px] text-[var(--text-muted)]">{tr(c.type)}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}

/** Turns the AI's draft into report blocks: sections, charts with captions, findings, recommendations. */
function draftToBlocks(draft: ReportDraft, chartIds: number[]): ReportBlock[] {
  const captions = new Map(draft.chart_captions.map((c) => [c.chart_id, c.caption]));
  const blocks: ReportBlock[] = [];
  draft.sections.forEach((s, i) => {
    if (s.heading) blocks.push({ type: "heading", text: s.heading });
    if (s.body) blocks.push({ type: "text", text: s.body });
    // The charts go with the section that explains the data (the last one).
    if (i === draft.sections.length - 1) chartIds.forEach((id) => blocks.push({ type: "chart", chart_id: id, caption: captions.get(id) ?? "" }));
  });
  if (draft.sections.length === 0) chartIds.forEach((id) => blocks.push({ type: "chart", chart_id: id, caption: captions.get(id) ?? "" }));
  if (draft.key_findings.length) {
    blocks.push({ type: "heading", text: translate("Key findings") });
    blocks.push({ type: "callout", tone: "insight", text: draft.key_findings.map((f) => `- ${f}`).join("\n") });
  }
  if (draft.recommendations.length) {
    blocks.push({ type: "heading", text: translate("Recommendations") });
    blocks.push({ type: "text", text: draft.recommendations.map((r, i) => `${i + 1}. ${r}`).join("\n") });
  }
  return blocks;
}

function AiDraftDialog({
  title,
  initialChartIds,
  hasContent,
  onClose,
  onDraft,
}: {
  title: string;
  initialChartIds: number[];
  hasContent: boolean;
  onClose: () => void;
  onDraft: (draft: ReportDraft, chartIds: number[], replace: boolean) => void;
}) {
  const tr = useT();
  const [options, setOptions] = useState<ReportChartOption[] | null>(null);
  const [picked, setPicked] = useState<number[]>(initialChartIds);
  const [objective, setObjective] = useState("");
  const [replace, setReplace] = useState(!hasContent);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<ReportChartOption[]>("/analysis-reports/chart-options").then(setOptions).catch(() => setOptions([]));
  }, []);

  const toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 12 ? p : [...p, id]));

  async function run() {
    if (!picked.length || working) return;
    setWorking(true);
    setError(null);
    try {
      const res = await api.post<{ draft: ReportDraft }>("/analysis-reports/ai-draft", { title, objective: objective.trim() || null, chart_ids: picked });
      onDraft(res.draft, picked, replace);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tr("The AI could not write a draft. Try again in a moment."));
      setWorking(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      icon={<Icon name="spark" size={18} />}
      title={tr("Draft with AI")}
      description={tr("The AI reads the real numbers behind the charts you pick and writes a first draft. You review and edit everything.")}
      footer={
        <>
          {error && <p className="me-auto text-sm text-[var(--status-critical)]">{error}</p>}
          <button onClick={onClose} className={BTN_SECONDARY}>
            {tr("Cancel")}
          </button>
          <button onClick={run} disabled={!picked.length || working} className={BTN_PRIMARY}>
            {working ? tr("Writing the draft…") : tr("Write draft")}
          </button>
        </>
      }
    >
      <div className="space-y-5 p-5">
        <div>
          <label className={FIELD_LABEL}>
            {tr("Which charts should it explain?")} <span className="font-normal text-[var(--text-muted)]">{tr("({count} selected, up to 12)", { count: picked.length })}</span>
          </label>
          <div className="max-h-64 space-y-3 overflow-y-auto rounded-lg border border-[var(--border)] p-3">
            {options === null && <Skeleton className="h-16 w-full" />}
            {options?.length === 0 && <p className="text-sm text-[var(--text-muted)]">{tr("No charts yet. Build charts on a dashboard first, then explain them here.")}</p>}
            {options?.map((d) => (
              <div key={d.id}>
                <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">{d.name}</div>
                {d.charts.map((c) => (
                  <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-[var(--surface-2)]">
                    <input type="checkbox" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} className="accent-[var(--accent)]" />
                    <span className="truncate text-[var(--text-primary)]">{tr(c.title)}</span>
                  </label>
                ))}
              </div>
            ))}
          </div>
        </div>
        <div>
          <label className={FIELD_LABEL}>
            {tr("What question are you answering?")} <span className="font-normal text-[var(--text-muted)]">{tr("(optional)")}</span>
          </label>
          <textarea
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            rows={3}
            maxLength={2000}
            placeholder={tr("e.g. Why did revenue fall in the North, and where should we invest next quarter?")}
            className={`${FIELD_INPUT} resize-none`}
          />
        </div>
        {hasContent && (
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="radio" checked={!replace} onChange={() => setReplace(false)} className="accent-[var(--accent)]" />
              {tr("Add the draft after what I've written")}
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" checked={replace} onChange={() => setReplace(true)} className="accent-[var(--accent)]" />
              {tr("Replace the report's content")}
            </label>
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ---------------- block editor ---------------- */

function InsertChoices({ onInsert, onCancel }: { onInsert: (type: BlockType) => void; onCancel?: () => void }) {
  const tr = useT();
  const choices: { type: BlockType; label: string }[] = [
    { type: "heading", label: tr("Heading") },
    { type: "text", label: tr("Text") },
    { type: "callout", label: tr("Callout") },
    { type: "chart", label: tr("Chart") },
  ];
  return (
    <div data-export-ignore="true" className="flex flex-wrap items-center gap-1.5">
      {choices.map((c) => (
        <button
          key={c.type}
          onClick={() => onInsert(c.type)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
        >
          <Icon name={c.type} size={13} />
          {c.label}
        </button>
      ))}
      {onCancel && (
        <button onClick={onCancel} className="px-2 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]">
          {tr("Cancel")}
        </button>
      )}
    </div>
  );
}

function BlockEditor({
  block,
  chart,
  first,
  last,
  onChange,
  onMove,
  onRemove,
  onInsertBelow,
}: {
  block: ReportBlock;
  chart: AnalysisReport["charts"][string] | undefined;
  first: boolean;
  last: boolean;
  onChange: (b: ReportBlock) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
  onInsertBelow: (type: BlockType) => void;
}) {
  const tr = useT();
  const [inserting, setInserting] = useState(false);
  const labels: Record<BlockType, string> = { heading: tr("Heading"), text: tr("Text"), callout: tr("Callout"), chart: tr("Chart") };

  return (
    <div className="group/block rounded-xl border border-transparent p-2 -mx-2 focus-within:border-[var(--border)] focus-within:bg-[var(--surface-1)]">
      <div className="mb-1 flex items-center gap-1 text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-muted)]">
        <Icon name={block.type} size={12} />
        <span className="me-auto">{labels[block.type]}</span>
        <button onClick={() => setInserting((v) => !v)} className={ICON_BTN} title={tr("Add a block below")} aria-label={tr("Add a block below")}>
          <Icon name="plus" size={14} />
        </button>
        <button onClick={() => onMove(-1)} disabled={first} className={ICON_BTN} title={tr("Move up")} aria-label={tr("Move up")}>
          <Icon name="up" size={14} />
        </button>
        <button onClick={() => onMove(1)} disabled={last} className={ICON_BTN} title={tr("Move down")} aria-label={tr("Move down")}>
          <Icon name="down" size={14} />
        </button>
        <button onClick={onRemove} className={`${ICON_BTN} hover:!text-[var(--status-critical)]`} title={tr("Remove block")} aria-label={tr("Remove block")}>
          <Icon name="trash" size={14} />
        </button>
      </div>

      {block.type === "heading" && (
        <input
          value={block.text}
          onChange={(e) => onChange({ ...block, text: e.target.value })}
          placeholder={tr("Section heading")}
          maxLength={255}
          className="w-full bg-transparent text-xl font-semibold tracking-tight text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]/70"
        />
      )}

      {block.type === "text" && (
        <GrowingTextarea
          value={block.text}
          onChange={(text) => onChange({ ...block, text })}
          placeholder={tr("Write your explanation… (blank line = new paragraph, “- ” = bullet, **bold**)")}
          maxLength={20000}
          rows={3}
          className="text-[15.5px] leading-7 text-[var(--text-secondary)]"
        />
      )}

      {block.type === "callout" && (
        <div className={`rounded-xl border px-4 py-3 ${CALLOUT_STYLES[block.tone].box}`}>
          <div className="mb-1.5 flex flex-wrap gap-1">
            {(["insight", "positive", "risk"] as const).map((tone) => (
              <button
                key={tone}
                onClick={() => onChange({ ...block, tone })}
                aria-pressed={block.tone === tone}
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${block.tone === tone ? "bg-[var(--surface-1)] text-[var(--text-primary)] shadow-sm" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"}`}
              >
                {tr(CALLOUT_STYLES[tone].label)}
              </button>
            ))}
          </div>
          <GrowingTextarea
            value={block.text}
            onChange={(text) => onChange({ ...block, text })}
            placeholder={tr("The one thing readers must remember, e.g. “Mobile money now drives 62% of sales.”")}
            maxLength={20000}
            className="text-[15px] leading-7 text-[var(--text-primary)]"
          />
        </div>
      )}

      {block.type === "chart" && (
        <div>
          <ReportChart chart={chart} />
          <input
            value={block.caption ?? ""}
            onChange={(e) => onChange({ ...block, caption: e.target.value })}
            placeholder={tr("Caption: what should the reader notice in this chart?")}
            maxLength={1000}
            className="mt-2 w-full rounded-md border border-[var(--border)] bg-transparent px-3 py-1.5 text-[13px] italic text-[var(--text-secondary)] outline-none focus:border-[var(--accent)]"
          />
        </div>
      )}

      {inserting && (
        <div className="mt-2">
          <InsertChoices
            onInsert={(type) => {
              setInserting(false);
              onInsertBelow(type);
            }}
            onCancel={() => setInserting(false)}
          />
        </div>
      )}
    </div>
  );
}

/* ---------------- page ---------------- */

function Editor({ id }: { id: number }) {
  const tr = useT();
  const router = useRouter();
  const { user } = useAuth();
  const [report, setReport] = useState<AnalysisReport | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [blocks, setBlocks] = useState<ReportBlock[]>([]);
  const [charts, setCharts] = useState<AnalysisReport["charts"]>({});
  const [mode, setMode] = useState<"edit" | "read">("edit");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [chartAt, setChartAt] = useState<number | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const articleRef = useRef<HTMLDivElement>(null);
  const version = useRef(0);

  useEffect(() => {
    api
      .getRetrying<AnalysisReport>(`/analysis-reports/${id}`)
      .then((r) => {
        setReport(r);
        setTitle(r.title);
        setSummary(r.summary ?? "");
        setBlocks(r.blocks);
        setCharts(r.charts);
        setMode(r.can_edit ? "edit" : "read");
      })
      .catch((err) => setLoadError(err instanceof ApiError && err.status === 403 ? tr("You don't have access to this report.") : err instanceof ApiError && err.status === 404 ? tr("This report doesn't exist or was deleted.") : tr("Failed to load the report.")));
  }, [id, tr]);

  const save = useCallback(async () => {
    const at = version.current;
    setSaveState("saving");
    try {
      const res = await api.put<AnalysisReport>(`/analysis-reports/${id}`, { title: title.trim() || tr("Untitled report"), summary: summary || null, blocks });
      setCharts(res.charts);
      setReport((r) => (r ? { ...r, status: res.status, updated_at: res.updated_at } : r));
      setSaveState(version.current === at ? "saved" : "dirty");
      setError(null);
      return true;
    } catch (err) {
      setSaveState("error");
      setError(err instanceof ApiError ? err.message : tr("Failed to save the report."));
      return false;
    }
  }, [id, title, summary, blocks, tr]);

  // Autosave a moment after the analyst stops typing.
  useEffect(() => {
    if (saveState !== "dirty") return;
    const timer = setTimeout(save, 1200);
    return () => clearTimeout(timer);
  }, [saveState, save]);

  useEffect(() => {
    if (saveState === "saved") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saveState]);

  function touch() {
    version.current += 1;
    setSaveState("dirty");
  }

  function updateBlocks(next: (b: ReportBlock[]) => ReportBlock[]) {
    setBlocks(next);
    touch();
  }

  function insertAt(index: number, type: BlockType) {
    if (type === "chart") {
      setChartAt(index);
      return;
    }
    const block: ReportBlock = type === "callout" ? { type, tone: "insight", text: "" } : { type, text: "" };
    updateBlocks((b) => [...b.slice(0, index), block, ...b.slice(index)]);
  }

  async function flush() {
    return saveState === "saved" ? true : save();
  }

  async function action(name: string, fn: () => Promise<AnalysisReport>) {
    setBusy(name);
    setError(null);
    try {
      if (!(await flush())) return;
      const res = await fn();
      setReport(res);
      setCharts(res.charts);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tr("Something went wrong. Please try again."));
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!confirm(tr("Delete the report \"{title}\"? This can't be undone.", { title }))) return;
    setBusy("delete");
    try {
      await api.del(`/analysis-reports/${id}`);
      setSaveState("saved");
      router.push("/reports");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tr("Failed to delete the report."));
      setBusy(null);
    }
  }

  async function exportPdf() {
    setBusy("pdf");
    setError(null);
    const previous = mode;
    setMode("read");
    try {
      // Let read mode render and the charts load before capturing.
      await new Promise((r) => setTimeout(r, 1500));
      if (articleRef.current) {
        await downloadReportPdf(articleRef.current, `${(title || "report").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-")}.pdf`, user?.low_bandwidth_mode ?? false);
      }
    } catch {
      setError(tr("Failed to export the PDF."));
    } finally {
      setMode(previous);
      setBusy(null);
    }
  }

  async function exportExcel() {
    setBusy("excel");
    setError(null);
    try {
      if (!(await flush())) return;
      const name = (title || "report").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-");
      await api.download(`/analysis-reports/${id}/export/excel`, `${name}.xlsx`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tr("Failed to export Excel."));
    } finally {
      setBusy(null);
    }
  }

  const shareUrl = report?.share_token && typeof window !== "undefined" ? `${window.location.origin}/report/${report.share_token}` : null;

  async function copyLink() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt(tr("Copy this link:"), shareUrl);
    }
  }

  if (loadError) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <p className="text-sm text-[var(--text-muted)]">{loadError}</p>
        <Link href="/reports" className="mt-3 inline-block text-sm font-medium text-[var(--accent)]">
          {tr("Back to reports")}
        </Link>
      </div>
    );
  }

  if (!report) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-10">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const editing = mode === "edit" && report.can_edit;
  // Only real writing counts: an untouched starting layout is replaced by an AI draft, not kept above it.
  const hasContent = blocks.some(hasWriting);
  const statusBadge = (
    <span className={`rounded-full px-2 py-0.5 text-[10.5px] tracking-normal ${report.status === "published" ? "bg-[var(--status-good)]/12 text-[var(--status-good)]" : "bg-[var(--surface-2)] text-[var(--text-secondary)]"}`}>
      {report.status === "published" ? tr("Published") : tr("Draft")}
    </span>
  );
  const saveLabel: Record<SaveState, string> = { saved: tr("All changes saved"), dirty: tr("Unsaved changes"), saving: tr("Saving…"), error: tr("Not saved") };

  let toolbar: ReactNode = null;
  if (report.can_edit || report.can_manage) {
    toolbar = (
      <div className="flex flex-wrap items-center gap-2">
        {report.can_edit && (
          <button onClick={() => setMode(editing ? "read" : "edit")} className={TOOLBAR_BTN}>
            <Icon name={editing ? "eye" : "pencil"} />
            {editing ? tr("Preview") : tr("Edit")}
          </button>
        )}
        {report.can_edit && (
          <button onClick={() => setAiOpen(true)} className={TOOLBAR_BTN}>
            <Icon name="spark" />
            {tr("Draft with AI")}
          </button>
        )}
        <button onClick={exportPdf} disabled={busy === "pdf"} className={TOOLBAR_BTN}>
          <Icon name="download" />
          {busy === "pdf" ? tr("Exporting…") : tr("PDF")}
        </button>
        <button onClick={exportExcel} disabled={busy === "excel"} className={TOOLBAR_BTN}>
          <Icon name="download" />
          {busy === "excel" ? tr("Exporting…") : tr("Excel")}
        </button>
        {report.can_manage &&
          (report.is_shared ? (
            <>
              <button onClick={copyLink} className={TOOLBAR_BTN}>
                <Icon name="link" />
                {copied ? tr("Link copied") : tr("Copy public link")}
              </button>
              <button onClick={() => action("unshare", () => api.del<AnalysisReport>(`/analysis-reports/${id}/share`))} disabled={!!busy} className={TOOLBAR_BTN}>
                {tr("Turn off link")}
              </button>
            </>
          ) : (
            <button onClick={() => action("share", () => api.post<AnalysisReport>(`/analysis-reports/${id}/share`))} disabled={!!busy} className={TOOLBAR_BTN}>
              <Icon name="link" />
              {tr("Share link")}
            </button>
          ))}
        {report.can_edit &&
          (report.status === "published" ? (
            <button onClick={() => action("unpublish", () => api.post<AnalysisReport>(`/analysis-reports/${id}/unpublish`))} disabled={!!busy} className={TOOLBAR_BTN}>
              {tr("Back to draft")}
            </button>
          ) : (
            <button
              onClick={() => action("publish", () => api.post<AnalysisReport>(`/analysis-reports/${id}/publish`))}
              disabled={!!busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-sm font-medium text-white shadow-sm hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {busy === "publish" ? tr("Publishing…") : tr("Publish")}
            </button>
          ))}
        {report.can_manage && (
          <button onClick={remove} disabled={!!busy} className={`${TOOLBAR_BTN} !text-[var(--status-critical)]`} title={tr("Delete report")} aria-label={tr("Delete report")}>
            <Icon name="trash" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-8 sm:py-8">
      <div className="mb-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3 text-sm">
          <Link href="/reports" className="text-[var(--text-muted)] hover:text-[var(--text-primary)]">
            ← {tr("Reports")}
          </Link>
          {report.can_edit && (
            <span className={`text-xs ${saveState === "error" ? "text-[var(--status-critical)]" : "text-[var(--text-muted)]"}`} aria-live="polite">
              {saveLabel[saveState]}
            </span>
          )}
        </div>
        {toolbar}
      </div>

      {error && <p className="mb-4 rounded-lg bg-[var(--status-critical)]/10 px-3 py-2 text-sm text-[var(--status-critical)]">{error}</p>}
      {report.is_shared && shareUrl && report.can_manage && (
        <p className="mb-4 break-all rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--text-secondary)]">
          {tr("Anyone with this link can read the report and its charts:")} <span className="font-medium text-[var(--accent)]">{shareUrl}</span>
        </p>
      )}

      <div ref={articleRef} className="rounded-2xl border border-[var(--border)] bg-[var(--surface-1)] px-5 py-7 sm:px-10 sm:py-10">
        {editing ? (
          <div className="space-y-5">
            <div className="border-b border-[var(--border)] pb-6">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-[0.1em] text-[var(--accent)]">
                {tr("Analysis report")}
                {statusBadge}
              </div>
              <GrowingTextarea
                value={title}
                onChange={(v) => {
                  setTitle(v.replace(/\n/g, " "));
                  touch();
                }}
                placeholder={tr("Report title")}
                maxLength={255}
                rows={1}
                className="mt-2 text-[30px] font-semibold leading-tight tracking-tight text-[var(--text-primary)]"
              />
              <p className="mt-1 text-sm text-[var(--text-muted)]">{report.author ? tr("By {author}", { author: report.author.name }) : null}</p>
              <div className="mt-5 rounded-xl bg-[var(--surface-2)] px-5 py-4">
                <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">{tr("Executive summary")}</div>
                <GrowingTextarea
                  value={summary}
                  onChange={(v) => {
                    setSummary(v);
                    touch();
                  }}
                  placeholder={tr("In two or three sentences: what did you find, and what should the reader do about it?")}
                  maxLength={5000}
                  className="text-[15.5px] leading-7 text-[var(--text-primary)]"
                />
              </div>
            </div>

            {blocks.map((block, i) => (
              <BlockEditor
                key={i}
                block={block}
                chart={block.type === "chart" ? charts[String(block.chart_id)] : undefined}
                first={i === 0}
                last={i === blocks.length - 1}
                onChange={(b) => updateBlocks((all) => all.map((x, j) => (j === i ? b : x)))}
                onMove={(dir) =>
                  updateBlocks((all) => {
                    const next = [...all];
                    [next[i], next[i + dir]] = [next[i + dir], next[i]];
                    return next;
                  })
                }
                onRemove={() => updateBlocks((all) => all.filter((_, j) => j !== i))}
                onInsertBelow={(type) => insertAt(i + 1, type)}
              />
            ))}

            <div className="rounded-xl border border-dashed border-[var(--border)] p-4">
              <p className="mb-2 text-xs text-[var(--text-muted)]">{tr("Add to the end of the report")}</p>
              <InsertChoices onInsert={(type) => insertAt(blocks.length, type)} />
            </div>
          </div>
        ) : (
          <ReportView
            title={title}
            summary={summary}
            author={report.author?.name}
            date={report.published_at ?? report.updated_at}
            blocks={blocks}
            charts={charts}
            badge={statusBadge}
          />
        )}
      </div>

      {chartAt !== null && (
        <ChartPicker
          onClose={() => setChartAt(null)}
          onPick={(chartId) => {
            const at = chartAt;
            setChartAt(null);
            updateBlocks((b) => [...b.slice(0, at), { type: "chart", chart_id: chartId, caption: "" }, ...b.slice(at)]);
          }}
        />
      )}

      {aiOpen && (
        <AiDraftDialog
          title={title}
          initialChartIds={blocks.filter((b) => b.type === "chart").map((b) => (b as { chart_id: number }).chart_id)}
          hasContent={hasContent || !!summary.trim()}
          onClose={() => setAiOpen(false)}
          onDraft={(draft, chartIds, replace) => {
            setAiOpen(false);
            const drafted = draftToBlocks(draft, replace ? chartIds : chartIds.filter((id) => !blocks.some((b) => b.type === "chart" && b.chart_id === id)));
            if (replace || !summary.trim()) setSummary(draft.summary);
            updateBlocks((b) => (replace ? drafted : [...b, ...drafted]));
            setMode("edit");
          }}
        />
      )}
    </div>
  );
}

export default function ReportEditor({ id }: { id: number }) {
  return (
    <RequireAuth>
      <Editor id={id} />
    </RequireAuth>
  );
}
