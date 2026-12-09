import React from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Boxes,
  Clock,
  Globe,
  Hash,
  LineChart,
  ScrollText,
} from 'lucide-react';
import { CloudProject } from '../types';
import { ProviderLogo } from './ProviderLogos';
import { Breadcrumbs } from './layout/Breadcrumbs';
import { PageContainer } from './layout/PageContainer';
import { StatusBadge, inferStatusTone } from './common/StatusBadge';
import {
  formatRelativeTime,
  formatUtcTimestamp,
  getConnectionStatusMeta,
  getHealthStatusMeta,
  getProviderStyle,
} from '../utils/projectFormatters';

interface ProjectWorkspaceLayoutProps {
  project: CloudProject;
  activeTab: 'metrics' | 'resources' | 'alerts' | 'logs';
  headerActions?: React.ReactNode;
  children: React.ReactNode;
}

const TAB_LABELS: Record<ProjectWorkspaceLayoutProps['activeTab'], string> = {
  metrics: 'Metrics Explorer',
  resources: 'Resources',
  alerts: 'Alerts',
  logs: 'Logs',
};

export const ProjectWorkspaceLayout: React.FC<ProjectWorkspaceLayoutProps> = ({
  project,
  activeTab,
  headerActions,
  children,
}) => {
  const navigate = useNavigate();
  const provStyle = getProviderStyle(project.provider);
  const connMeta = getConnectionStatusMeta(project.connection_status);
  const healthMeta = getHealthStatusMeta(project.health_status);
  const totalAlerts = (project.active_alert_count || 0) + (project.open_incident_count || 0);

  const navTabs = [
    {
      key: 'metrics' as const,
      label: 'Metrics Explorer',
      path: `/projects/${project.id}/metrics`,
      icon: LineChart,
    },
    {
      key: 'resources' as const,
      label: `Resources (${project.resource_count})`,
      path: `/projects/${project.id}/resources`,
      icon: Boxes,
    },
    {
      key: 'alerts' as const,
      label: totalAlerts > 0 ? `Alerts (${totalAlerts})` : 'Alerts',
      path: `/projects/${project.id}/alerts`,
      icon: AlertTriangle,
    },
    {
      key: 'logs' as const,
      label: 'Logs',
      path: `/projects/${project.id}/logs`,
      icon: ScrollText,
    },
  ];

  return (
    <PageContainer>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Breadcrumbs
          items={[
            { label: 'Projects Explorer', to: '/projects' },
            { label: project.name, to: `/projects/${project.id}/metrics` },
            { label: TAB_LABELS[activeTab] },
          ]}
        />

        <button
          type="button"
          onClick={() => navigate('/projects')}
          className="cs-btn-secondary"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Projects
        </button>
      </div>

      <div className="cs-card overflow-hidden">
        <div className={`h-1 w-full bg-gradient-to-r ${provStyle.accentBar}`} />
        <div className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
              <ProviderLogo provider={project.provider} size={26} />
            </div>
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900 tracking-tight truncate">{project.name}</h2>
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${provStyle.badgeBg} ${provStyle.badgeText} ${provStyle.badgeBorder}`}
                >
                  {provStyle.shortLabel}
                </span>
                <StatusBadge
                  label={connMeta.label}
                  tone={inferStatusTone(project.connection_status)}
                  dot
                  pulse={project.connection_status === 'syncing'}
                />
                <StatusBadge
                  label={healthMeta.label}
                  tone={inferStatusTone(project.health_status)}
                  icon={<Activity className="w-3 h-3" />}
                />
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1 font-mono text-slate-600" title="Project ID / Reference">
                  <Hash className="w-3.5 h-3.5 text-slate-400" />
                  {project.external_project_id}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Globe className="w-3.5 h-3.5 text-slate-400" />
                  {project.region}
                </span>
                <span
                  className="inline-flex items-center gap-1"
                  title={`Last Sync: ${formatUtcTimestamp(project.last_sync_at)}`}
                >
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  Synced {formatRelativeTime(project.last_sync_at)}
                </span>
              </div>
            </div>
          </div>

          {headerActions && <div className="flex flex-wrap items-center gap-2 shrink-0">{headerActions}</div>}
        </div>

        <div className="px-5 border-t border-slate-100 bg-slate-50/70 flex items-center gap-1 overflow-x-auto">
          {navTabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <NavLink
                key={tab.key}
                to={tab.path}
                className={({ isActive }) =>
                  `inline-flex items-center gap-2 px-4 py-3 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                    isActive
                      ? 'border-slate-900 text-slate-900 bg-white'
                      : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
                  }`
                }
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </NavLink>
            );
          })}
        </div>
      </div>

      {children}
    </PageContainer>
  );
};
