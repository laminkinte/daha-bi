"use client";

import { useEffect, useRef, useState } from "react";
import { Skeleton } from "@/components/Skeleton";
import ReportView from "@/components/reports/ReportView";
import { BrandLogo, BrandStyle, PoweredBy } from "@/components/BrandStyle";
import { downloadReportPdf } from "@/lib/report-export";
import { api, ApiError, type PublicReport } from "@/lib/api";
import { useT } from "@/i18n/ui";

/** An analysis report opened from its public link: read-only, charts live. */
export default function PublicReportView({ token }: { token: string }) {
  const tr = useT();
  const [report, setReport] = useState<PublicReport | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const articleRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api
      .get<PublicReport>(`/public/reports/${token}`)
      .then(setReport)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 404) setNotFound(true);
        else setError(tr("Failed to load the report."));
      });
  }, [token, tr]);

  async function exportPdf() {
    if (!articleRef.current || !report) return;
    setExporting(true);
    setError(null);
    try {
      await downloadReportPdf(articleRef.current, `${report.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-")}.pdf`);
    } catch {
      setError(tr("Failed to export the PDF."));
    } finally {
      setExporting(false);
    }
  }

  const branding = report?.branding ?? { name: "Daha BI", color: null, logo_url: null, hide_powered_by: false };

  return (
    <div className="min-h-screen bg-[var(--page-plane)]">
      <BrandStyle color={report?.branding?.color} />
      <header className="border-b border-[var(--border)] bg-[var(--surface-1)]">
        <div className="mx-auto flex max-w-4xl items-center gap-2.5 px-4 py-4 sm:px-8">
          <BrandLogo branding={branding} size={28} />
          <span className="font-semibold text-[var(--text-primary)]">{branding.name}</span>
          <span className="ms-2 rounded-full bg-[var(--page-plane)] px-2 py-0.5 text-xs text-[var(--text-muted)]">{tr("Shared report")}</span>
          {report && (
            <button
              onClick={exportPdf}
              disabled={exporting}
              className="ms-auto rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              {exporting ? tr("Exporting…") : tr("Download PDF")}
            </button>
          )}
        </div>
      </header>

      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-8 sm:py-10">
        {notFound && <p className="text-sm text-[var(--text-muted)]">{tr("This report link is invalid or is no longer shared.")}</p>}
        {error && <p className="mb-4 text-sm text-[var(--status-critical)]">{error}</p>}
        {!notFound && !report && !error && (
          <div className="space-y-4">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
        )}
        {report && (
          <>
            <div ref={articleRef} className="rounded-2xl border border-[var(--border)] bg-[var(--surface-1)] px-5 py-7 sm:px-10 sm:py-10">
              <ReportView
                title={report.title}
                summary={report.summary}
                author={report.author}
                date={report.published_at ?? report.updated_at}
                blocks={report.blocks}
                charts={report.charts}
                chartEndpoint={(id) => `/public/reports/${token}/charts/${id}/data`}
              />
            </div>
            {!report.branding?.hide_powered_by && (
              <div className="mt-6 flex justify-end">
                <PoweredBy />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
