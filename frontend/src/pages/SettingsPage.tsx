import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Clock, Cpu, Database, Download, Save, Upload } from 'lucide-react';
import { api } from '../services/api';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { StatusBadge } from '../components/common/StatusBadge';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { LoadingState } from '../components/common/LoadingState';
import { useToast } from '../components/common/ToastContainer';

export const SettingsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [backupPathInput, setBackupPathInput] = useState('');
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);

  const { data: settingsData, isLoading } = useQuery({
    queryKey: ['app-settings'],
    queryFn: () => api.getSettings(),
  });

  const { data: ollamaModels } = useQuery({
    queryKey: ['ollama-models'],
    queryFn: () => api.getOllamaModels(),
  });

  const [form, setForm] = useState({
    theme: 'light',
    discovery_interval_seconds: '900',
    metrics_interval_seconds: '300',
    private_host_interval_seconds: '60',
    alert_interval_seconds: '60',
    ollama_base_url: 'http://127.0.0.1:11434',
    ollama_model: 'llama3.2',
    autonomous_remediation: 'true',
    data_retention_days: '30',
  });

  useEffect(() => {
    const installed = ollamaModels?.models || [];
    if (settingsData) {
      setForm((prev) => {
        const nextModel =
          settingsData.ollama_model &&
          (installed.length === 0 || installed.includes(settingsData.ollama_model))
            ? settingsData.ollama_model
            : installed[0] || settingsData.ollama_model || prev.ollama_model;
        return {
          ...prev,
          ...settingsData,
          theme: 'light',
          ollama_model: nextModel,
        };
      });
    }
  }, [settingsData, ollamaModels]);

  const updateMutation = useMutation({
    mutationFn: (newSettings: Record<string, string>) =>
      api.updateSettings({ ...newSettings, theme: 'light' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['app-settings'] });
      setSaveSuccess(true);
      pushToast({
        tone: 'success',
        title: 'Settings saved',
        description: 'Monitoring intervals, Ollama configuration, and retention policy updated.',
      });
      setTimeout(() => setSaveSuccess(false), 3000);
    },
    onError: (err: any) => {
      pushToast({
        tone: 'error',
        title: 'Failed to save settings',
        description: err?.message || 'Unable to persist configuration.',
      });
    },
  });

  const backupMutation = useMutation({
    mutationFn: () => api.createBackup(),
    onSuccess: (data) => {
      const msg = `Backup successfully created at: ${data.backup_path}`;
      setBackupMessage(msg);
      pushToast({ tone: 'success', title: 'Database backup created', description: data.backup_path });
    },
    onError: (err: any) => {
      const msg = `Backup failed: ${err?.message || 'Unknown error'}`;
      setBackupMessage(msg);
      pushToast({ tone: 'error', title: 'Backup failed', description: err?.message || 'Unknown error' });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (path: string) => api.restoreBackup(path),
    onSuccess: () => {
      setConfirmRestoreOpen(false);
      setBackupMessage('Database successfully restored. Safety snapshot created.');
      queryClient.invalidateQueries();
      pushToast({
        tone: 'success',
        title: 'Database restored',
        description: 'SQLite database restored and safety snapshot preserved.',
      });
    },
    onError: (err: any) => {
      setConfirmRestoreOpen(false);
      const msg = `Restore failed: ${err?.message || 'File not found or invalid .db path'}`;
      setBackupMessage(msg);
      pushToast({ tone: 'error', title: 'Restore failed', description: msg });
    },
  });

  if (isLoading) {
    return (
      <PageContainer maxWidth="narrow">
        <PageHeader
          title="Settings"
          description="Configure monitoring intervals, Ollama AI inference, and SQLite database retention."
        />
        <LoadingState variant="cards" count={3} />
      </PageContainer>
    );
  }

  return (
    <PageContainer maxWidth="narrow">
      <PageHeader
        title="Settings"
        description="Configure background polling cadence, local/cloud Ollama model inference, and SQLite retention."
        actions={
          <div className="flex items-center gap-2">
            <StatusBadge label="White Enterprise Theme" tone="neutral" />
            <button
              type="button"
              onClick={() => updateMutation.mutate(form)}
              disabled={updateMutation.isPending}
              className="cs-btn-primary"
            >
              <Save className="w-3.5 h-3.5" />
              {updateMutation.isPending ? 'Saving...' : 'Save Configuration'}
            </button>
          </div>
        }
      />

      <div className="space-y-5">
        <section className="cs-card p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-blue-600" />
              <h3 className="cs-section-title">Background Monitoring Frequencies</h3>
            </div>
            <StatusBadge label="Scheduler Active" tone="info" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="cs-label block mb-1.5">Resource Discovery Interval (seconds)</label>
              <input
                type="number"
                value={form.discovery_interval_seconds}
                onChange={(e) => setForm({ ...form, discovery_interval_seconds: e.target.value })}
                className="cs-input w-full"
              />
              <span className="text-[11px] text-slate-400 mt-1 block">Default: 900s (15 min)</span>
            </div>

            <div>
              <label className="cs-label block mb-1.5">Metrics Polling Interval (seconds)</label>
              <input
                type="number"
                value={form.metrics_interval_seconds}
                onChange={(e) => setForm({ ...form, metrics_interval_seconds: e.target.value })}
                className="cs-input w-full"
              />
              <span className="text-[11px] text-slate-400 mt-1 block">Default: 300s (5 min)</span>
            </div>

            <div>
              <label className="cs-label block mb-1.5">Private Host Ping Interval (seconds)</label>
              <input
                type="number"
                value={form.private_host_interval_seconds}
                onChange={(e) => setForm({ ...form, private_host_interval_seconds: e.target.value })}
                className="cs-input w-full"
              />
              <span className="text-[11px] text-slate-400 mt-1 block">Default: 60s (1 min)</span>
            </div>

            <div>
              <label className="cs-label block mb-1.5">Alert Baseline Evaluation Interval (seconds)</label>
              <input
                type="number"
                value={form.alert_interval_seconds}
                onChange={(e) => setForm({ ...form, alert_interval_seconds: e.target.value })}
                className="cs-input w-full"
              />
              <span className="text-[11px] text-slate-400 mt-1 block">Default: 60s (1 min)</span>
            </div>
          </div>
        </section>

        <section className="cs-card p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-violet-600" />
              <h3 className="cs-section-title">Ollama AI Engine</h3>
            </div>
            <StatusBadge
              label={ollamaModels?.models?.length ? `${ollamaModels.models.length} model(s) ready` : 'Offline'}
              tone={ollamaModels?.models?.length ? 'ai' : 'warning'}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="cs-label block mb-1.5">Ollama Base URL</label>
              <input
                type="text"
                value={form.ollama_base_url}
                onChange={(e) => setForm({ ...form, ollama_base_url: e.target.value })}
                className="cs-input w-full font-mono"
              />
              <span className="text-[11px] text-slate-400 mt-1 block">Default: http://127.0.0.1:11434</span>
            </div>

            <div>
              <label className="cs-label block mb-1.5">Active Model Name</label>
              <select
                value={form.ollama_model}
                onChange={(e) => setForm({ ...form, ollama_model: e.target.value })}
                className="cs-select w-full"
              >
                {ollamaModels?.models && ollamaModels.models.length > 0 ? (
                  ollamaModels.models.map((m) => {
                    const detail = ollamaModels.details?.find((d) => d.name === m);
                    const isCloud = Boolean(
                      detail?.is_remote ||
                        detail?.is_cloud ||
                        m.toLowerCase().includes(':cloud') ||
                        m.toLowerCase().includes('-cloud')
                    );
                    return (
                      <option key={m} value={m}>
                        {m} {isCloud ? '(Ollama Cloud)' : '(Local)'}
                      </option>
                    );
                  })
                ) : (
                  <option value={form.ollama_model}>
                    No models installed in Ollama (run: ollama pull {form.ollama_model})
                  </option>
                )}
              </select>
              <span className="text-[11px] text-slate-400 mt-1 block">
                Used for AI Assistant chat, incident RCA, and capacity explanations
              </span>
            </div>

            <div className="md:col-span-2 pt-2 border-t border-slate-100">
              <label className="cs-label block mb-1.5">Autonomous Remediation Policy</label>
              <select
                value={form.autonomous_remediation}
                onChange={(e) => setForm({ ...form, autonomous_remediation: e.target.value })}
                className="cs-select w-full md:w-96"
              >
                <option value="true">Fully Autonomous (Auto-execute safe allowlisted fixes)</option>
                <option value="false">Manual Gate (Wait for operator approval in Review Queue)</option>
              </select>
              <span className="text-[11px] text-slate-400 mt-1 block">
                When enabled, the AI team automatically restarts crashed containers and resolves verified incidents.
              </span>
            </div>
          </div>
        </section>

        <section className="cs-card p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-600" />
              <h3 className="cs-section-title">SQLite Database Retention &amp; Backup</h3>
            </div>
            <StatusBadge label="WAL Mode" tone="healthy" />
          </div>

          <div className="space-y-4 text-xs">
            <div>
              <label className="cs-label block mb-1.5">Telemetry Data Retention (days)</label>
              <input
                type="number"
                value={form.data_retention_days}
                onChange={(e) => setForm({ ...form, data_retention_days: e.target.value })}
                className="cs-input w-48"
              />
              <span className="text-[11px] text-slate-400 mt-1 block">
                Metrics older than this threshold are automatically pruned
              </span>
            </div>

            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => backupMutation.mutate()}
                disabled={backupMutation.isPending}
                className="cs-btn-primary"
              >
                <Download className="w-3.5 h-3.5" />
                {backupMutation.isPending ? 'Creating Backup...' : 'Create Instant Database Backup'}
              </button>

              <div className="flex items-center gap-2 flex-wrap">
                <input
                  type="text"
                  placeholder="Path to .db backup file..."
                  value={backupPathInput}
                  onChange={(e) => setBackupPathInput(e.target.value)}
                  className="cs-input w-64 font-mono"
                />
                <button
                  type="button"
                  onClick={() => backupPathInput && setConfirmRestoreOpen(true)}
                  disabled={restoreMutation.isPending || !backupPathInput}
                  className="cs-btn-secondary"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Restore
                </button>
              </div>
            </div>

            {backupMessage && (
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-[11px] font-mono break-all">
                {backupMessage}
              </div>
            )}
          </div>
        </section>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => updateMutation.mutate(form)}
            disabled={updateMutation.isPending}
            className="cs-btn-primary"
          >
            <Save className="w-3.5 h-3.5" />
            {updateMutation.isPending ? 'Saving Settings...' : 'Save Configuration'}
          </button>

          {saveSuccess && (
            <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1.5">
              <Check className="w-4 h-4" />
              Settings updated successfully
            </span>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmRestoreOpen}
        title="Restore SQLite Database"
        description={`Replace the active database with "${backupPathInput}"? CloudSentinel AI will automatically create a safety snapshot before restoring.`}
        confirmLabel="Restore Database"
        danger
        loading={restoreMutation.isPending}
        onConfirm={() => restoreMutation.mutate(backupPathInput)}
        onCancel={() => setConfirmRestoreOpen(false)}
      />
    </PageContainer>
  );
};
