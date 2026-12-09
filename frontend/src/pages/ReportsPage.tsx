import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Check, Download, FileCode, FileSpreadsheet, FileText, RefreshCw } from 'lucide-react';
import { api } from '../services/api';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { ErrorBanner } from '../components/common/ErrorBanner';
import { StatusBadge } from '../components/common/StatusBadge';
import { LoadingState } from '../components/common/LoadingState';
import { useToast } from '../components/common/ToastContainer';

const REPORT_CATEGORIES = [
  {
    id: 'infrastructure_health',
    label: 'Infrastructure Health',
    desc: 'Connected cloud platforms, resource statuses, regions, and telemetry inventory.',
  },
  {
    id: 'incidents',
    label: 'Incidents Summary',
    desc: 'Detected infrastructure anomalies, root-cause findings, and remediation statuses.',
  },
  {
    id: 'security_events',
    label: 'Compliance & Audit Log',
    desc: 'Platform security events, advisor checks, and audit trail history.',
  },
];

const EXPORT_FORMATS = [
  { id: 'pdf', label: 'PDF Document (.pdf)', icon: FileText },
  { id: 'csv', label: 'CSV Spreadsheet (.csv)', icon: FileSpreadsheet },
  { id: 'json', label: 'JSON Data (.json)', icon: FileCode },
  { id: 'md', label: 'Markdown (.md)', icon: FileText },
];

export const ReportsPage: React.FC = () => {
  const { pushToast } = useToast();
  const [reportType, setReportType] = useState<string>('infrastructure_health');
  const [format, setFormat] = useState<string>('pdf');
  const [exportResult, setExportResult] = useState<any>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const {
    data: previewData,
    isLoading: isLoadingPreview,
    isFetching: isRefreshingPreview,
    refetch: refetchPreview,
  } = useQuery({
    queryKey: ['report-preview', reportType],
    queryFn: () => api.getReport(reportType),
  });

  const exportMutation = useMutation({
    mutationFn: async () => {
      const data = await api.exportReport(reportType, format);
      if (data?.filename) {
        await api.downloadReportFile(data.filename);
      }
      return data;
    },
    onSuccess: (data) => {
      setExportError(null);
      setExportResult(data);
      pushToast({
        tone: 'success',
        title: 'Report exported & downloaded',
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

  const previewRows = useMemo(() => {
    if (!previewData) return [];
    if (reportType === 'infrastructure_health') return previewData.resources || [];
    if (reportType === 'incidents') return previewData.incidents || [];
    return previewData.security_events || [];
  }, [previewData, reportType]);

  const summaryEntries = useMemo(() => {
    const raw = previewData?.summary;
    if (!raw || typeof raw !== 'object') return [];
    return Object.entries(raw).map(([key, val]) => ({
      label: key.replace(/_/g, ' '),
      value: typeof val === 'object' ? JSON.stringify(val) : String(val),
    }));
  }, [previewData]);

  return (
    <PageContainer>
      <PageHeader
        title="Reports"
        description="Generate, preview, and download verifiable infrastructure, incident, and compliance exports in PDF, CSV, JSON, or Markdown."
        actions={
          <button
            type="button"
            onClick={() => refetchPreview()}
            disabled={isRefreshingPreview}
            className="cs-btn-secondary"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingPreview ? 'animate-spin' : ''}`} />
            Refresh Preview
          </button>
        }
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
                  onClick={() => {
                    setReportType(item.id);
                    setExportResult(null);
                  }}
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
            All formats (PDF, CSV, JSON, Markdown) export directly from SQLite telemetry without fabricated data.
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
                <span>
                  Report Exported ({String(exportResult.format || format).toUpperCase()})
                </span>
              </div>
              {exportResult.filename && (
                <button
                  type="button"
                  onClick={() => api.downloadReportFile(exportResult.filename)}
                  className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Again
                </button>
              )}
            </div>
            <p className="text-[11px] font-mono break-all text-emerald-800">
              File saved to: {exportResult.file_path || exportResult.filename}
            </p>
          </div>
        )}
      </div>

      {/* Live Structured Preview */}
      <div className="cs-card p-6 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="cs-section-title">Live Report Preview</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {previewRows.length} record(s) ready to export for{' '}
              {REPORT_CATEGORIES.find((c) => c.id === reportType)?.label}
            </p>
          </div>
          {previewData?.generated_at && (
            <StatusBadge label={`UTC ${previewData.generated_at.slice(11, 19)}`} tone="neutral" />
          )}
        </div>

        {summaryEntries.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {summaryEntries.map((item) => (
              <div key={item.label} className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {item.label}
                </div>
                <div className="text-xs font-bold text-slate-900 mt-1 truncate" title={item.value}>
                  {item.value}
                </div>
              </div>
            ))}
          </div>
        )}

        {isLoadingPreview ? (
          <LoadingState variant="table" count={3} />
        ) : previewRows.length > 0 ? (
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  {Object.keys(previewRows[0]).map((col) => (
                    <th key={col} className="px-3.5 py-2.5 font-semibold whitespace-nowrap">
                      {col.replace(/_/g, ' ')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {previewRows.slice(0, 25).map((row: any, idx: number) => (
                  <tr key={idx} className="hover:bg-slate-50/70">
                    {Object.keys(previewRows[0]).map((col) => (
                      <td key={col} className="px-3.5 py-2.5 text-slate-700 font-mono text-[11px] max-w-[260px] truncate">
                        {row[col] !== null && row[col] !== undefined && row[col] !== '' ? String(row[col]) : '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-8 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
            No records present for this report category yet.
          </div>
        )}
      </div>
    </PageContainer>
  );
};
