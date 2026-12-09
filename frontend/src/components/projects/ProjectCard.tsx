import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, AlertTriangle, ArrowRight, Boxes, Clock, Globe, Hash } from 'lucide-react';
import { CloudProject } from '../../types';
import { ProviderLogo } from '../ProviderLogos';
import { StatusBadge, inferStatusTone } from '../common/StatusBadge';
import {
  formatRelativeTime,
  formatUtcTimestamp,
  getConnectionStatusMeta,
  getHealthStatusMeta,
  getProviderStyle,
} from '../../utils/projectFormatters';

interface ProjectCardProps {
  project: CloudProject;
}

export const ProjectCard: React.FC<ProjectCardProps> = ({ project }) => {
  const navigate = useNavigate();
  const provStyle = getProviderStyle(project.provider);
  const connMeta = getConnectionStatusMeta(project.connection_status);
  const healthMeta = getHealthStatusMeta(project.health_status);
  const alertsTotal = (project.active_alert_count || 0) + (project.open_incident_count || 0);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => navigate(`/projects/${project.id}/metrics`)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          navigate(`/projects/${project.id}/metrics`);
        }
      }}
      data-testid={`project-card-${project.id}`}
      className="group cs-card-interactive overflow-hidden cursor-pointer flex flex-col justify-between"
    >
      <div>
        <div className={`h-1 w-full bg-gradient-to-r ${provStyle.accentBar}`} />

        <div className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
                <ProviderLogo provider={project.provider} size={22} />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 truncate group-hover:text-blue-700 transition-colors">
                  {project.name}
                </h3>
                <p className="text-xs text-slate-500 truncate mt-0.5">
                  {project.provider_display_name}
                  {project.connection_name &&
                  project.connection_name !== project.name &&
                  project.connection_name.toLowerCase() !== project.provider_display_name.toLowerCase()
                    ? ` · ${project.connection_name}`
                    : ''}
                </p>
              </div>
            </div>

            <span
              className={`shrink-0 inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${provStyle.badgeBg} ${provStyle.badgeText} ${provStyle.badgeBorder}`}
            >
              {provStyle.shortLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
            {alertsTotal > 0 && (
              <StatusBadge
                label={`${alertsTotal} Alert${alertsTotal > 1 ? 's' : ''}`}
                tone="critical"
                icon={<AlertTriangle className="w-3 h-3" />}
              />
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5 bg-slate-50 border border-slate-100 rounded-xl p-3 text-xs">
            <div className="min-w-0">
              <span className="text-[11px] text-slate-400 flex items-center gap-1">
                <Hash className="w-3 h-3" /> Project ID
              </span>
              <p className="font-mono font-medium text-slate-700 truncate mt-0.5" title={project.external_project_id}>
                {project.external_project_id}
              </p>
            </div>
            <div className="min-w-0">
              <span className="text-[11px] text-slate-400 flex items-center gap-1">
                <Globe className="w-3 h-3" /> Region
              </span>
              <p className="font-medium text-slate-700 truncate mt-0.5">{project.region}</p>
            </div>
            <div>
              <span className="text-[11px] text-slate-400 flex items-center gap-1">
                <Boxes className="w-3 h-3" /> Resources
              </span>
              <p className="font-semibold text-slate-800 mt-0.5">
                {project.resource_count} {project.resource_count === 1 ? 'asset' : 'assets'}
              </p>
            </div>
            <div>
              <span className="text-[11px] text-slate-400 flex items-center gap-1">
                <Clock className="w-3 h-3" /> Last Sync
              </span>
              <p className="font-medium text-slate-700 mt-0.5 truncate" title={formatUtcTimestamp(project.last_sync_at)}>
                {formatRelativeTime(project.last_sync_at)}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="px-5 py-2.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {(['resources', 'alerts', 'logs'] as const).map((sub) => (
            <button
              key={sub}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                navigate(`/projects/${project.id}/${sub}`);
              }}
              className="px-2 py-1 rounded-lg text-[11px] font-semibold capitalize text-slate-500 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200 transition-all"
            >
              {sub}
            </button>
          ))}
        </div>

        <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-900 group-hover:text-blue-700">
          Open Explorer
          <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
        </span>
      </div>
    </div>
  );
};
