import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Check, Download, FileCode, FileSpreadsheet, FileText } from 'lucide-react';
import { api } from '../services/api';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { ErrorBanner } from '../components/common/ErrorBanner';
import { StatusBadge } from '../components/common/StatusBadge';
import { useToast } from '../components/common/ToastContainer';

const REPORT_CATEGORIES = [
  {
    id: 'infrastructure_health',
    label: 'Infrastructure Health',
    desc: 'Connected compute nodes, synchronization health states, and telemetry coverage.',
  },
  {
    id: 'incidents',
    label: 'Incidents Summary',
    desc: 'Detected infrastructure anomalies, root-cause findings, and remediation records.',
  },
  {
    id: 'security_events',
    label: 'Compliance & Audit Log',
    desc: 'Platform audit trails, policy compliance checks, and access change history.',
  },
];

const EXPORT_FORMATS = [
  { id: 'pdf', label: 'PDF Document (.pdf)', icon: FileText },
  { id: 'csv', label: 'CSV Spreadsheet (.csv)', icon: FileSpreadsheet },
  { id: 'json', label: 'Raw JSON (.json)', icon: FileCode },
];

export const ReportsPage: React.FC = () => {
  const { pushToast } = useToast();
  const [reportType, setReportType] = useState<string>('infrastructure_health');
  const [format, setFormat] = useState<string>('pdf');
  const [exportResult, setExportResult] = useState<any>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const exportMutation = useMutation({
    mutationFn: () => api.exportReport(reportType, format),
    onSuccess: (data) => {
      setExportError(null);
      setExportResult(data);
      pushToast({
        tone: 'success',
        title: 'Report exported',
        description: data?.filename ? `Saved ${data.filename}` : 'Report generated successfully.',
      });
    },
    onError: (err: any) => {
      const msg = err?.message || 'Report generation failed';
      setExportError(msg);
      pushToast({
        tone: 'error',
        title: 'Export failed',
        description: msg,
      });
    },
  });

  return (
    <PageContainer maxWidth="narrow">
      <PageHeader
        title="Reports"
        description="Generate verifiable infrastructure, incident, and compliance exports from live SQLite telemetry."
      />

      <div className="cs-card p-6 space-y-6">
        <div className="space-y-2.5">
          <label className="cs-label block">Report Category</label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {REPORT_CATEGORIES.map((item) => {
              const active = reportType === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setReportType(item.id)}
                  className={`p-4 rounded-xl border text-left transition ${
                    active
                      ? 'bg-slate-50 border-slate-900 ring-1 ring-slate-900 shadow-xs'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-xs text-slate-900">{item.label}</span>
                    {active && <StatusBadge label="Selected" tone="info" />}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">{item.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2.5">
          <label className="cs-label block">Export Format</label>
          <div className="flex flex-wrap gap-2.5">
            {EXPORT_FORMATS.map((fmt) => {
              const Icon = fmt.icon;
              const active = format === fmt.id;
              return (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => setFormat(fmt.id)}
                  className={`inline-flex items-center gap-2 px-4 h-10 rounded-xl border text-xs font-semibold transition ${
                    active
                      ? 'bg-slate-900 border-slate-900 text-white shadow-xs'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{fmt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-3 flex-wrap">
          <span className="text-xs text-slate-500">
            Exports reflect current database records without fabricated metrics.
          </span>
          <button
            type="button"
            onClick={() => exportMutation.mutate()}
            disabled={exportMutation.isPending}
            className="cs-btn-primary"
          >
            <Download className={`w-3.5 h-3.5 ${exportMutation.isPending ? 'animate-spin' : ''}`} />
            {exportMutation.isPending ? 'Generating Report...' : 'Generate & Download Report'}
          </button>
        </div>

        {exportError && (
          <ErrorBanner
            title="Report generation failed"
            message={exportError}
            onRetry={() => exportMutation.mutate()}
          />
        )}

        {exportResult && (
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 font-semibold text-emerald-800">
                <Check className="w-4 h-4 text-emerald-600" />
                <span>Report Generated Successfully</span>
              </div>
              {exportResult.filename && (
                <button
                  type="button"
                  onClick={() => api.downloadReportFile(exportResult.filename)}
                  className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  Save Copy
                </button>
              )}
            </div>
            <p className="text-[11px] font-mono break-all text-emerald-800">
              File saved to: {exportResult.file_path || exportResult.filename}
            </p>
            {exportResult.data && (
              <pre className="mt-2 max-h-56 overflow-auto p-3 rounded-lg bg-white border border-emerald-200 text-[11px] font-mono text-slate-800">
                {JSON.stringify(exportResult.data, null, 2)}
              </pre>
            )}
          </div>
        )}
      </div>
    </PageContainer>
  );
};
