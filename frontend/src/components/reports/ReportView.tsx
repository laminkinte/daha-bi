"use client";

import { Fragment, type ReactNode } from "react";
import ChartCard from "@/components/charts/ChartCard";
import type { Chart, ReportBlock } from "@/lib/api";
import { useT, uiLocaleTag } from "@/i18n/ui";

/** **bold** inside a line; everything else is plain text (no HTML is ever injected). */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
      <strong key={i} className="font-semibold text-[var(--text-primary)]">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

/**
 * The light formatting analysts type: blank line = new paragraph, lines starting with "- " or
 * "• " = bullet list, "1. " = numbered list, **bold**.
 */
export function RichText({ text, className = "" }: { text: string; className?: string }) {
  const paragraphs = text.replace(/\r\n/g, "\n").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);

  return (
    <div className={`space-y-3 ${className}`}>
      {paragraphs.map((p, i) => {
        const lines = p.split("\n");
        if (lines.every((l) => /^\s*[-•*]\s+/.test(l))) {
          return (
            <ul key={i} className="list-disc space-y-1.5 ps-5 marker:text-[var(--accent)]">
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*[-•*]\s+/, ""))}</li>
              ))}
            </ul>
          );
        }
        if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) {
          return (
            <ol key={i} className="list-decimal space-y-1.5 ps-5 marker:font-semibold marker:text-[var(--accent)]">
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*\d+[.)]\s+/, ""))}</li>
              ))}
            </ol>
          );
        }
        return (
          <p key={i} className="whitespace-pre-line">
            {inline(p)}
          </p>
        );
      })}
    </div>
  );
}

export const CALLOUT_STYLES: Record<"insight" | "positive" | "risk", { box: string; label: string; icon: string }> = {
  insight: {
    box: "border-[var(--accent)]/35 bg-[var(--accent-soft)]",
    label: "Key insight",
    icon: "M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2Z",
  },
  positive: {
    box: "border-[var(--status-good)]/35 bg-[var(--status-good)]/10",
    label: "Good news",
    icon: "M3 17l6-6 4 4 8-8M15 7h6v6",
  },
  risk: {
    box: "border-[var(--status-warning)]/45 bg-[var(--status-warning)]/10",
    label: "Watch out",
    icon: "M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z",
  },
};

export function Callout({ tone, children }: { tone: "insight" | "positive" | "risk"; children: ReactNode }) {
  const tr = useT();
  const style = CALLOUT_STYLES[tone] ?? CALLOUT_STYLES.insight;
  const ink = tone === "positive" ? "text-[var(--status-good)]" : tone === "risk" ? "text-[var(--status-warning)]" : "text-[var(--accent)]";

  return (
    <div className={`rounded-xl border px-4 py-3.5 ${style.box}`}>
      <div className={`mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] ${ink}`}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d={style.icon} />
        </svg>
        {tr(style.label)}
      </div>
      <div className="text-[15px] leading-7 text-[var(--text-primary)]">{children}</div>
    </div>
  );
}

/** A live chart inside a report, with the analyst's caption under it. */
export function ReportChart({ chart, caption, dataEndpoint }: { chart: Chart | undefined; caption?: string; dataEndpoint?: string }) {
  const tr = useT();
  return (
    <figure>
      {chart ? (
        <div className="h-[380px]">
          <ChartCard chart={chart} readOnly canEdit={false} dataEndpoint={dataEndpoint} />
        </div>
      ) : (
        <div className="flex h-28 items-center justify-center rounded-xl border border-dashed border-[var(--border)] text-sm text-[var(--text-muted)]">
          {tr("This chart is no longer available.")}
        </div>
      )}
      {caption?.trim() && (
        <figcaption className="mt-2 px-1 text-[13px] italic leading-6 text-[var(--text-muted)]">{caption}</figcaption>
      )}
    </figure>
  );
}

export function ReportBlockView({ block, charts, chartEndpoint }: { block: ReportBlock; charts: Record<string, Chart>; chartEndpoint?: (id: number) => string }) {
  switch (block.type) {
    case "heading":
      return block.text.trim() ? <h2 className="pt-2 text-xl font-semibold tracking-tight text-[var(--text-primary)]">{block.text}</h2> : null;
    case "text":
      return block.text.trim() ? <RichText text={block.text} className="text-[15.5px] leading-7 text-[var(--text-secondary)]" /> : null;
    case "callout":
      return block.text.trim() ? (
        <Callout tone={block.tone}>
          <RichText text={block.text} />
        </Callout>
      ) : null;
    case "chart":
      return <ReportChart chart={charts[String(block.chart_id)]} caption={block.caption} dataEndpoint={chartEndpoint?.(block.chart_id)} />;
  }
}

/** Title, byline and executive summary at the top of a report. */
export function ReportHeader({
  title,
  summary,
  author,
  date,
  badge,
}: {
  title: string;
  summary: string | null;
  author: string | null | undefined;
  date: string | null | undefined;
  badge?: ReactNode;
}) {
  const tr = useT();
  const when = date ? new Date(date).toLocaleDateString(uiLocaleTag(), { year: "numeric", month: "long", day: "numeric" }) : null;

  return (
    <header data-report-block className="border-b border-[var(--border)] pb-6">
      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-[0.1em] text-[var(--accent)]">
        {tr("Analysis report")}
        {badge}
      </div>
      <h1 className="mt-2 text-[30px] font-semibold leading-tight tracking-tight text-[var(--text-primary)] sm:text-[34px]">
        {title || tr("Untitled report")}
      </h1>
      {(author || when) && (
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          {author && when ? tr("By {author} · {date}", { author, date: when }) : author ? tr("By {author}", { author }) : when}
        </p>
      )}
      {summary?.trim() && (
        <div className="mt-5 rounded-xl bg-[var(--surface-2)] px-5 py-4">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">{tr("Executive summary")}</div>
          <RichText text={summary} className="text-[15.5px] leading-7 text-[var(--text-primary)]" />
        </div>
      )}
    </header>
  );
}

/** Real writing or a chart; a heading on its own (e.g. left over from a starting layout) is not. */
export function hasWriting(block: ReportBlock): boolean {
  return block.type === "chart" || (block.type !== "heading" && !!block.text?.trim());
}

/**
 * Headings with nothing under them (until the next heading) are left out when reading, so an
 * unfilled section of the starting layout never shows as an empty title.
 */
export function readableBlocks(blocks: ReportBlock[]): ReportBlock[] {
  return blocks.filter((block, i) => {
    if (block.type !== "heading") return hasWriting(block);
    if (!block.text.trim()) return false;
    for (let j = i + 1; j < blocks.length && blocks[j].type !== "heading"; j++) if (hasWriting(blocks[j])) return true;
    return false;
  });
}

/** A whole report, read-only: used on the report page (read mode) and the public link. */
export default function ReportView({
  title,
  summary,
  author,
  date,
  blocks,
  charts,
  chartEndpoint,
  badge,
}: {
  title: string;
  summary: string | null;
  author: string | null | undefined;
  date: string | null | undefined;
  blocks: ReportBlock[];
  charts: Record<string, Chart>;
  chartEndpoint?: (id: number) => string;
  badge?: ReactNode;
}) {
  const tr = useT();
  const shown = readableBlocks(blocks);

  return (
    <article className="space-y-6">
      <ReportHeader title={title} summary={summary} author={author} date={date} badge={badge} />
      {shown.length === 0 && <p className="text-sm text-[var(--text-muted)]">{tr("This report has no content yet.")}</p>}
      {shown.map((block, i) => (
        <section key={i} data-report-block>
          <ReportBlockView block={block} charts={charts} chartEndpoint={chartEndpoint} />
        </section>
      ))}
    </article>
  );
}
