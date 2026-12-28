"use client";

import { useMemo } from "react";
import type { PdfText } from "@/lib/ledger";
import { layoutReport } from "@/lib/pdf";
import { RELEASE } from "@/lib/release";
import { Dialog } from "@/components/session/Dialog";
import { downloadText } from "@/components/common/format";

export const LAYOUT_REPORT_FILE_NAME = "pdf-layout-report.txt";

/**
 * Shows the redacted layout report in full before it is saved (agreed in
 * Phase 3). Nothing is sent anywhere: the owner saves it to their computer
 * and decides whether to share it.
 */
export function LayoutReportDialog({ pdf, onClose }: { pdf: PdfText; onClose: () => void }) {
  const report = useMemo(() => layoutReport(pdf, RELEASE.version), [pdf]);
  return (
    <Dialog
      title="Redacted layout report"
      description="This shows only where text sits on each page. Every digit is replaced with 9 and every word that isn't a common statement word (such as Date, Balance, month and bank names) with X's. Read it before saving. Nothing is sent anywhere."
      onClose={onClose}
      testId="layout-report-dialog"
    >
      <pre className="report-preview" tabIndex={0} aria-label="Report contents" data-testid="layout-report-text">
        {report}
      </pre>
      <div className="button-row">
        <button type="button" className="button" onClick={() => downloadText(LAYOUT_REPORT_FILE_NAME, report, "text/plain;charset=utf-8")} data-testid="save-layout-report">
          Save report to this computer
        </button>
        <button type="button" className="button button-secondary" onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  );
}
