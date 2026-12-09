import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import { api } from '../services/api';
import { ProjectAlertsResponse } from '../types';
import { ProjectWorkspaceLayout } from '../components/ProjectWorkspaceLayout';
import { StatusBadge, inferStatusTone } from '../components/common/StatusBadge';
import { EmptyState } from '../components/common/EmptyState';
import { ErrorBanner } from '../components/common/ErrorBanner';
import { LoadingState } from '../components/common/LoadingState';
import { formatRelativeTime, formatUtcTimestamp } from '../utils/projectFormatters';

export const ProjectAlertsPage: React.FC = () => {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();

  const [data, setData] = useState<ProjectAlertsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAlerts = useCallback(
    async (isRefresh = false) => {
      if (!projectId) return;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await api.getProjectAlerts(projectId);
        setData(res);
      } catch (err: any) {
        setError(err?.message || 'Failed to load project alerts.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [projectId]
  );

  useEffect(() => {
    setData(null);
    loadAlerts(false);
  }, [projectId, loadAlerts]);

  if (loading && !data) return <LoadingState variant="page" />;

  if (error || !data) {
    return (
      <div className="space-y-4">
        <ErrorBanner title="Unable to load project alerts" message={error || 'Project not found.'} />
        <button type="button" onClick={() => navigate('/projects')} className="cs-btn-secondary">
          Back to Projects
        </button>
      </div>
    );
  }

  const { project, alerts, incidents } = data;

  return (
    <ProjectWorkspaceLayout
      project={project}
      activeTab="alerts"
      headerActions={
        <button type="button" onClick={() => loadAlerts(true)} disabled={refreshing} className="cs-btn-secondary">
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="cs-card p-5 space-y-4">
          <h3 className="cs-section-title flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500" />
            {project.alert_source_label} ({alerts.length})
          </h3>

          {alerts.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 className="w-6 h-6 text-emerald-500" />}
              title="No threshold alerts triggered"
              description={`All metrics inside ${project.name} are currently within safe thresholds.`}
            />
          ) : (
            <div className="space-y-2.5">
              {alerts.map((al) => (
                <div
                  key={al.id}
                  className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex items-start justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-900">{al.rule_name}</span>
                      <StatusBadge label={al.severity} tone={inferStatusTone(al.severity)} />
                    </div>
                    <p className="text-xs text-slate-600">
                      {al.resource_name || project.name} · {al.metric_name}:{' '}
                      <strong>{al.observed_value.toFixed(2)}</strong> (Threshold: {al.threshold})
                    </p>
                    <p className="text-[11px] text-slate-400" title={formatUtcTimestamp(al.triggered_at)}>
                      Triggered {formatRelativeTime(al.triggered_at)}
                    </p>
                  </div>
                  <StatusBadge label={al.status} tone={inferStatusTone(al.status)} />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="cs-card p-5 space-y-4">
          <h3 className="cs-section-title flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-500" />
            Project Incidents ({incidents.length})
          </h3>

          {incidents.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 className="w-6 h-6 text-emerald-500" />}
              title={`Zero incidents for ${project.name}`}
              description="No open or historical incidents belong to this project."
            />
          ) : (
            <div className="space-y-2.5">
              {incidents.map((inc) => (
                <div key={inc.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold text-slate-500">{inc.incident_number}</span>
                    <StatusBadge label={inc.status} tone={inferStatusTone(inc.status)} />
                  </div>
                  <p className="text-xs font-bold text-slate-900">{inc.title}</p>
                  <p className="text-xs text-slate-600">{inc.description}</p>
                  {inc.root_cause && (
                    <p className="text-[11px] text-slate-500 bg-white p-2.5 rounded-lg border border-slate-200">
                      <strong>Root cause:</strong> {inc.root_cause}
                    </p>
                  )}
                  <p className="text-[11px] text-slate-400">Created {formatRelativeTime(inc.created_at)}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </ProjectWorkspaceLayout>
  );
};
