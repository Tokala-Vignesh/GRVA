import React, { useState } from 'react';
import {
  AlertTriangle,
  Activity,
  Shield,
  FileText,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ThumbsUp,
  ThumbsDown,
  Server,
  Lightbulb,
  ShieldCheck,
  Check,
  X,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
} from 'recharts';
import { StructuredInvestigationReport } from '../../types';
import { api } from '../../services/api';
import { CHART_AXIS_TICK, CHART_COLORS, CHART_TOOLTIP_STYLE } from '../charts/chartTheme';

interface InvestigationReportCardProps {
  report: StructuredInvestigationReport;
}

interface ExpandableSectionProps {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

const ExpandableSection: React.FC<ExpandableSectionProps> = ({
  title,
  icon: Icon,
  badge,
  defaultOpen = false,
  children,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border border-slate-200 rounded-xl bg-slate-50 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-100/80 transition-colors text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          )}
          <Icon className="w-3.5 h-3.5 text-purple-600 shrink-0" />
          <span className="text-xs font-semibold text-slate-900">{title}</span>
        </div>
        {badge && (
          <span className="text-[10px] font-mono font-semibold text-slate-600 px-2 py-0.5 rounded-full bg-white border border-slate-200 shrink-0">
            {badge}
          </span>
        )}
      </button>
      {open && <div className="px-4 pb-3.5 pt-1 border-t border-slate-200 bg-white">{children}</div>}
    </div>
  );
};

export const InvestigationReportCard: React.FC<InvestigationReportCardProps> = ({ report }) => {
  const [approvalStates, setApprovalStates] = useState<
    Record<number, { status: 'pending' | 'approved' | 'rejected'; output?: string; error?: string; loading?: boolean }>
  >({});

  const confidencePct = Math.round((report.confidence || 0) * 100);
  const metricSeries = report.metrics?.series || [];
  const hasChartData = metricSeries.length > 0;

  const handleActionDecision = async (idx: number, action: any, decision: 'approve' | 'reject') => {
    setApprovalStates((prev) => ({ ...prev, [idx]: { status: 'pending', loading: true } }));

    const actionId = action?.parameters?.action_id || action?.parameters?.proposal?.action_id;
    if (!actionId) {
      setApprovalStates((prev) => ({
        ...prev,
        [idx]: {
          status: decision === 'approve' ? 'approved' : 'rejected',
          output: 'Recorded decision locally (no pending database remediation ID attached).',
          loading: false,
        },
      }));
      return;
    }

    try {
      if (decision === 'approve') {
        const res = await api.approveRemediation(actionId);
        setApprovalStates((prev) => ({
          ...prev,
          [idx]: {
            status: 'approved',
            output: res?.execution?.output || 'Remediation approved and executed.',
            loading: false,
          },
        }));
      } else {
        const res = await api.rejectRemediation(actionId);
        setApprovalStates((prev) => ({
          ...prev,
          [idx]: {
            status: 'rejected',
            output: res?.rejection?.reason || 'Remediation action rejected by operator.',
            loading: false,
          },
        }));
      }
    } catch (err: any) {
      setApprovalStates((prev) => ({
        ...prev,
        [idx]: {
          status: 'pending',
          error: err.message || 'Failed to update remediation action',
          loading: false,
        },
      }));
    }
  };

  const actionDecisions = Object.values(approvalStates);
  const approvedDecision = actionDecisions.find((d) => d.status === 'approved');
  const rejectedDecision = actionDecisions.find((d) => d.status === 'rejected');

  return (
    <div className="rounded-2xl bg-white border border-slate-200/90 p-5 space-y-4 shadow-sm">
      {/* Incident Summary & Resource Context */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Incident Summary
            </span>
            <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
              {report.incident_summary.severity}
            </span>
          </div>
          <div className="text-xs font-bold text-slate-900">
            {report.incident_summary.incident_number ? `${report.incident_summary.incident_number} · ` : ''}
            {report.incident_summary.title}
          </div>
          {report.incident_summary.summary && (
            <p className="text-xs text-slate-500 leading-relaxed">{report.incident_summary.summary}</p>
          )}
        </div>

        <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-blue-600" />
              Resource Context
            </span>
            {report.resource_context.status && (
              <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                {report.resource_context.status}
              </span>
            )}
          </div>
          <div className="text-xs font-bold text-slate-900 font-mono">
            {report.resource_context.resource_name}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500 font-mono">
            {report.resource_context.provider && (
              <span>Provider: {report.resource_context.provider.toUpperCase()}</span>
            )}
            {report.resource_context.region && (
              <span>Region: {report.resource_context.region}</span>
            )}
          </div>
        </div>
      </div>

      {/* Root Cause & Confidence */}
      <div className="rounded-xl bg-purple-50/60 border border-purple-200/80 p-4 space-y-2">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-bold text-purple-950 flex items-center gap-1.5">
            <BrainCircuit className="w-4 h-4 text-purple-700" />
            Root Cause Assessment
          </span>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-purple-800 font-medium">Confidence</span>
            <div className="w-16 h-1.5 rounded-full bg-purple-200 overflow-hidden">
              <div
                className="h-full bg-purple-600 rounded-full"
                style={{ width: `${Math.min(100, Math.max(0, confidencePct))}%` }}
              />
            </div>
            <span className="text-xs font-mono font-bold text-purple-900">{confidencePct}%</span>
          </div>
        </div>
        <p className="text-xs text-purple-950 leading-relaxed whitespace-pre-line">
          {report.root_cause || 'No root cause hypothesis recorded.'}
        </p>
      </div>

      {/* Recommendations */}
      {report.recommendations && report.recommendations.length > 0 && (
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2">
          <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
            <Lightbulb className="w-4 h-4 text-amber-500" />
            Recommendations
          </span>
          <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
            {report.recommendations.map((rec, i) => (
              <li key={i} className="leading-relaxed">{rec}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Metrics & Telemetry Chart */}
      {report.resource_context.inventory && report.resource_context.inventory.length > 0 && (
        <ExpandableSection
          title="Matched Services & Resource Inventory"
          icon={Server}
          badge={`${report.resource_context.inventory.length} resources`}
          defaultOpen={!hasChartData}
        >
          <div className="pt-2 overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-1.5 pr-3">Service / Resource</th>
                  <th className="py-1.5 pr-3">Provider</th>
                  <th className="py-1.5 pr-3">Type</th>
                  <th className="py-1.5 pr-3">Status</th>
                  <th className="py-1.5">Endpoint / Region</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800">
                {report.resource_context.inventory.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50">
                    <td className="py-1.5 pr-3 font-semibold text-slate-900">{item.resource_name}</td>
                    <td className="py-1.5 pr-3 font-mono text-[11px] uppercase text-slate-600">{item.provider}</td>
                    <td className="py-1.5 pr-3 text-slate-600">{item.instance_type || 'service'}</td>
                    <td className="py-1.5 pr-3">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          item.status === 'running'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border border-slate-200'
                        }`}
                      >
                        {item.status}
                      </span>
                    </td>
                    <td className="py-1.5 font-mono text-[11px] text-slate-600">{item.ip_address || item.region || 'Internal'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ExpandableSection>
      )}

      <ExpandableSection
        title="Metrics & Time-Series Evidence"
        icon={Activity}
        badge={`${report.metrics?.sample_count ?? 0} samples`}
        defaultOpen={hasChartData}
      >
        {hasChartData ? (
          <div className="space-y-3 pt-2">
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-center">
                <span className="text-[10px] text-slate-400 block font-medium">CPU</span>
                <span className="font-mono font-bold text-slate-900">
                  {report.metrics.latest_cpu !== null && report.metrics.latest_cpu !== undefined
                    ? `${report.metrics.latest_cpu.toFixed(1)}%`
                    : 'N/A'}
                </span>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-center">
                <span className="text-[10px] text-slate-400 block font-medium">Memory</span>
                <span className="font-mono font-bold text-slate-900">
                  {report.metrics.latest_mem !== null && report.metrics.latest_mem !== undefined
                    ? `${report.metrics.latest_mem.toFixed(1)}%`
                    : 'N/A'}
                </span>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-center">
                <span className="text-[10px] text-slate-400 block font-medium">Disk</span>
                <span className="font-mono font-bold text-slate-900">
                  {report.metrics.latest_disk !== null && report.metrics.latest_disk !== undefined
                    ? `${report.metrics.latest_disk.toFixed(1)}%`
                    : 'N/A'}
                </span>
              </div>
            </div>

            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={metricSeries}>
                  <XAxis
                    dataKey="timestamp"
                    tick={CHART_AXIS_TICK}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => (typeof v === 'string' && v.includes('T') ? v.slice(11, 16) : v)}
                  />
                  <YAxis tick={CHART_AXIS_TICK} tickLine={false} axisLine={false} domain={[0, 100]} />
                  <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                  <Area
                    type="monotone"
                    dataKey="cpu_usage_percent"
                    name="CPU %"
                    stroke={CHART_COLORS.blue}
                    strokeWidth={2}
                    fill={CHART_COLORS.blue}
                    fillOpacity={0.14}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-400 pt-2">
            No time-series metric samples available for charting in the current scope.
          </p>
        )}
      </ExpandableSection>

      {/* Anomalies & Findings */}
      <div className="space-y-2">
        <ExpandableSection
          title="Anomalies (Isolation Forest)"
          icon={AlertTriangle}
          badge={report.anomalies.is_anomaly ? `Detected (${report.anomalies.severity})` : 'Nominal'}
          defaultOpen={report.anomalies.is_anomaly}
        >
          <div className="pt-2 space-y-1.5 text-xs text-slate-600">
            <p className="text-slate-900 font-medium">{report.anomalies.summary || 'No anomalies evaluated.'}</p>
            {report.anomalies.anomaly_score !== null && report.anomalies.anomaly_score !== undefined && (
              <div className="font-mono text-[11px] text-slate-500">
                Anomaly Score: {Number(report.anomalies.anomaly_score).toFixed(3)} · Severity: {report.anomalies.severity}
              </div>
            )}
          </div>
        </ExpandableSection>

        <ExpandableSection
          title="Log Findings"
          icon={FileText}
          badge={`${report.log_findings.audit_records_analyzed} records`}
        >
          <div className="pt-2 space-y-2 text-xs text-slate-600">
            <p className="text-slate-900 font-medium">{report.log_findings.summary}</p>
            {report.log_findings.recent_actions.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {report.log_findings.recent_actions.map((act, i) => (
                  <span
                    key={i}
                    className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-700"
                  >
                    {act}
                  </span>
                ))}
              </div>
            )}
          </div>
        </ExpandableSection>
      </div>

      {/* Safe Human-in-the-Loop Remediation Approval Actions */}
      {report.action_approval?.actions && report.action_approval.actions.length > 0 && (
        <div className="space-y-3 pt-2 border-t border-slate-100">
          <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            Human-in-the-Loop Safe Remediation Proposals
          </span>

          <div className="space-y-2.5">
            {report.action_approval.actions.map((action: any, idx: number) => {
              const state = approvalStates[idx] || { status: 'pending' };
              return (
                <div
                  key={idx}
                  className="rounded-xl border border-slate-200 p-4 bg-slate-50 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-bold text-xs text-slate-900">{action.action_type}</span>
                      <span className="text-[11px] text-slate-500 ml-2">Target: {action.target_name}</span>
                    </div>
                    <span className="text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200">
                      {action.risk_level || 'Safe Non-Destructive'}
                    </span>
                  </div>

                  <p className="text-xs text-slate-600">{action.parameters?.description || action.description || 'Safe remediation policy'}</p>

                  {action.parameters?.command_preview && (
                    <div className="p-2.5 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto">
                      {action.parameters.command_preview}
                    </div>
                  )}

                  {state.status === 'pending' && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        onClick={() => handleActionDecision(idx, action, 'approve')}
                        disabled={state.loading}
                        className="px-4 py-1.5 rounded-full bg-black text-white hover:bg-slate-800 text-xs font-semibold shadow-xs flex items-center gap-1.5"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Approve &amp; Execute
                      </button>
                      <button
                        onClick={() => handleActionDecision(idx, action, 'reject')}
                        disabled={state.loading}
                        className="px-4 py-1.5 rounded-full border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-semibold"
                      >
                        Reject
                      </button>
                    </div>
                  )}

                  {state.status === 'approved' && (
                    <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>{state.output || 'Remediation approved and executed.'}</span>
                    </div>
                  )}

                  {state.status === 'rejected' && (
                    <div className="p-2.5 rounded-xl bg-slate-100 text-xs text-slate-600 flex items-center gap-2">
                      <X className="w-4 h-4 text-slate-500 shrink-0" />
                      <span>{state.output || 'Action declined by operator.'}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Verification Results */}
      {report.verification_results && (
        <div className="rounded-xl bg-emerald-50/60 border border-emerald-200 p-3.5 flex items-start gap-2.5 text-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-bold text-emerald-950">Verification Results · {report.verification_results.status}</div>
            <p className="text-emerald-800">{report.verification_results.output}</p>
          </div>
        </div>
      )}
    </div>
  );
};
