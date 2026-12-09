import React, { useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  CloudCog,
  Boxes,
  FolderKanban,
  BrainCircuit,
  AlertTriangle,
  DollarSign,
  FileSpreadsheet,
  BotMessageSquare,
  Settings,
  Shield,
  PanelLeftClose,
  PanelLeftOpen,
  Sparkles,
  User,
} from 'lucide-react';

interface SidebarProps {
  activeIncidentsCount?: number;
}

interface NavGroup {
  groupName: string;
  items: {
    name: string;
    path: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }[];
}

export const Sidebar: React.FC<SidebarProps> = ({ activeIncidentsCount = 0 }) => {
  const [collapsed, setCollapsed] = useState(false);

  const navGroups: NavGroup[] = [
    {
      groupName: 'AI & Intelligence',
      items: [
        { name: 'Your AI Team', path: '/ai-intelligence', icon: BrainCircuit },
        { name: 'AI Assistant', path: '/assistant', icon: BotMessageSquare },
        {
          name: 'Task Pipeline',
          path: '/incidents',
          icon: AlertTriangle,
          badge: activeIncidentsCount > 0 ? activeIncidentsCount : undefined,
        },
      ],
    },
    {
      groupName: 'Observability',
      items: [
        { name: 'Overview', path: '/', icon: LayoutDashboard },
        { name: 'Resource Inventory', path: '/inventory', icon: Boxes },
        { name: 'Projects Explorer', path: '/projects', icon: FolderKanban },
      ],
    },
    {
      groupName: 'Governance & Cloud',
      items: [
        { name: 'Cloud Connections', path: '/connections', icon: CloudCog },
        { name: 'Cost Analytics', path: '/costs', icon: DollarSign },
        { name: 'Reports', path: '/reports', icon: FileSpreadsheet },
        { name: 'Settings', path: '/settings', icon: Settings },
      ],
    },
  ];

  return (
    <aside
      aria-label="Primary Navigation"
      className={`${
        collapsed ? 'w-[72px]' : 'w-[230px]'
      } bg-[#FFFFFF] border-r border-[#E2E8F0] flex flex-col h-screen select-none transition-all duration-200 shrink-0 z-40 shadow-[1px_0_10px_rgba(0,0,0,0.02)]`}
    >
      {/* Brand Header */}
      <div className="h-16 flex items-center justify-between px-4 border-b border-[#F1F5F9] shrink-0">
        <div className={`flex items-center gap-3 min-w-0 ${collapsed ? 'justify-center w-full' : ''}`}>
          {/* Black rounded square logo matching reference video */}
          <div className="w-9 h-9 rounded-xl bg-black flex items-center justify-center text-white shadow-sm shrink-0">
            <Shield className="w-5 h-5 fill-white" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="font-bold text-slate-900 text-sm leading-tight tracking-tight truncate flex items-center gap-1.5">
                CloudSentinel
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-700">
                  AI
                </span>
              </div>
              <div className="text-[11px] text-slate-400 leading-tight truncate">
                Multi-Cloud Observability
              </div>
            </div>
          )}
        </div>

        {!collapsed && (
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Expand Toggle when collapsed */}
      {collapsed && (
        <div className="px-2 pt-2.5 pb-1 flex justify-center">
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            title="Expand sidebar"
            aria-label="Expand sidebar"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Navigation Groups */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
        {navGroups.map((group) => (
          <div key={group.groupName} className="space-y-1">
            {!collapsed && (
              <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {group.groupName}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    title={collapsed ? item.name : undefined}
                    className={({ isActive }) =>
                      `flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all duration-150 ${
                        collapsed ? 'justify-center px-0' : ''
                      } ${
                        isActive
                          ? 'bg-slate-900 text-white shadow-sm font-semibold'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-500'}`} />
                        {!collapsed && (
                          <span className="truncate flex-1">{item.name}</span>
                        )}
                        {!collapsed && item.badge !== undefined && (
                          <span
                            className={`px-1.5 py-0.2 text-[10px] font-bold rounded-full ${
                              isActive
                                ? 'bg-rose-500 text-white'
                                : 'bg-rose-100 text-rose-700'
                            }`}
                          >
                            {item.badge}
                          </span>
                        )}
                        {collapsed && item.badge !== undefined && (
                          <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white" />
                        )}
                      </>
                    )}
                  </NavLink>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Bottom Profile / User Avatar matching reference video */}
      <div className="p-3 border-t border-[#F1F5F9] shrink-0">
        <div
          className={`flex items-center gap-3 p-1.5 rounded-xl hover:bg-slate-100/80 transition-colors ${
            collapsed ? 'justify-center' : ''
          }`}
        >
          <div className="relative shrink-0">
            <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-slate-700 to-slate-900 text-white flex items-center justify-center font-semibold text-xs shadow-sm">
              CS
            </div>
            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-800 truncate">
                Admin Workspace
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                Local-First Secure
              </div>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
