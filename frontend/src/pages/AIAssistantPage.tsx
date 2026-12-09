import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Plus,
  History,
  Trash2,
} from 'lucide-react';
import { api } from '../services/api';
import { AgentExecutionRecord } from '../types';
import { ChatMessageList, AssistantMessage } from '../components/ai/ChatMessageList';
import { ChatInputDock } from '../components/ai/ChatInputDock';

interface ConversationSession {
  id: string;
  title: string;
  updatedAt: string;
  messages: AssistantMessage[];
}

const STORAGE_KEY = 'cloudsentinel_ai_sessions_v1';

function loadSessions(): ConversationSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const AIAssistantPage: React.FC = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [sessions, setSessions] = useState<ConversationSession[]>(() => loadSessions());
  const [activeSessionId, setActiveSessionId] = useState<string>(() => `session-${Date.now()}`);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [showHistoryMenu, setShowHistoryMenu] = useState(false);

  const [inputQuery, setInputQuery] = useState('');
  const [mode, setMode] = useState<'chat' | 'investigate'>('chat');
  const [selectedResourceId, setSelectedResourceId] = useState<string>('');
  const [selectedIncidentId, setSelectedIncidentId] = useState<string>('');
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [isBusy, setIsBusy] = useState(false);

  const chatBottomRef = useRef<HTMLDivElement>(null);
  const historyMenuRef = useRef<HTMLDivElement>(null);

  // Real Backend Queries
  const { data: ollamaStatus, refetch: refetchStatus } = useQuery({
    queryKey: ['ollama-status'],
    queryFn: () => api.getOllamaStatus(),
    refetchInterval: 30000,
  });

  const {
    data: ollamaModelsData,
    refetch: refetchModels,
    isFetching: isFetchingModels,
  } = useQuery({
    queryKey: ['ollama-models'],
    queryFn: () => api.getOllamaModels(),
  });

  const { data: settingsData } = useQuery({
    queryKey: ['app-settings'],
    queryFn: () => api.getSettings(),
  });

  const { data: overviewData } = useQuery({
    queryKey: ['monitoring-overview'],
    queryFn: () => api.getOverview(),
    refetchInterval: 15000,
  });

  const { data: resourcesData } = useQuery({
    queryKey: ['resources-list'],
    queryFn: () => api.getResources(),
    refetchInterval: 15000,
  });

  const { data: incidentsData } = useQuery({
    queryKey: ['incidents-list'],
    queryFn: () => api.getIncidents(),
    refetchInterval: 15000,
  });

  // Sync active model from installed Ollama models and settings
  useEffect(() => {
    const installed = ollamaModelsData?.models || [];
    if (installed.length === 0) {
      setSelectedModel('');
      return;
    }
    if (settingsData?.ollama_model && installed.includes(settingsData.ollama_model)) {
      setSelectedModel(settingsData.ollama_model);
      return;
    }
    const localModel = ollamaModelsData?.details?.find(
      (m) => !m.is_remote && !m.is_cloud && !m.name.includes(':cloud') && !m.name.includes('-cloud')
    );
    setSelectedModel(localModel ? localModel.name : installed[0]);
  }, [settingsData, ollamaModelsData]);

  // Persist current conversation in session history (excluding incomplete streaming flags)
  useEffect(() => {
    if (messages.length === 0) return;
    const cleanMsgs = messages.map((m) => ({
      ...m,
      isStreaming: false,
      isLoading: false,
    }));
    const firstUser = cleanMsgs.find((m) => m.sender === 'user');
    const title = firstUser
      ? firstUser.text.slice(0, 48) + (firstUser.text.length > 48 ? '...' : '')
      : 'Investigation Session';

    setSessions((prev) => {
      const filtered = prev.filter((s) => s.id !== activeSessionId);
      const updated = [
        {
          id: activeSessionId,
          title,
          updatedAt: new Date().toISOString(),
          messages: cleanMsgs,
        },
        ...filtered,
      ].slice(0, 15);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // ignore storage quota errors
      }
      return updated;
    });
  }, [messages, activeSessionId]);

  // Scroll to bottom when messages update
  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Close history dropdown on outside click
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (historyMenuRef.current && !historyMenuRef.current.contains(e.target as Node)) {
        setShowHistoryMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const switchModelMutation = useMutation({
    mutationFn: (newModel: string) => api.setOllamaModel(newModel),
    onSuccess: (data) => {
      setSelectedModel(data.active_model);
      queryClient.invalidateQueries({ queryKey: ['app-settings'] });
    },
  });

  const selectedResource = useMemo(
    () => (resourcesData || []).find((r) => r.id === selectedResourceId),
    [resourcesData, selectedResourceId]
  );

  const selectedIncident = useMemo(
    () => (incidentsData || []).find((i) => i.id === selectedIncidentId),
    [incidentsData, selectedIncidentId]
  );

  const buildContextLabel = () => {
    const parts: string[] = [];
    if (selectedResource) parts.push(`${selectedResource.provider.toUpperCase()}: ${selectedResource.resource_name}`);
    if (selectedIncident) parts.push(`${selectedIncident.incident_number}`);
    return parts.length > 0 ? parts.join(' · ') : undefined;
  };

  const runChatQuery = (query: string, botMsgId: string) => {
    api.askAIStream(
      query,
      selectedModel,
      selectedResourceId || undefined,
      (token) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === botMsgId
              ? { ...m, isLoading: false, isStreaming: true, text: m.text + token }
              : m
          )
        );
      },
      (modelUsed, grounding) => {
        setIsBusy(false);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === botMsgId
              ? { ...m, isLoading: false, isStreaming: false, modelUsed, grounding }
              : m
          )
        );
      },
      (err) => {
        api
          .askAI(query, selectedResourceId || undefined, selectedModel, selectedIncidentId || undefined)
          .then((res) => {
            setIsBusy(false);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === botMsgId
                  ? {
                    ...m,
                    isLoading: false,
                    isStreaming: false,
                    text: res.response,
                    grounding: res.grounding_data,
                    modelUsed: res.model_used,
                  }
                  : m
              )
            );
          })
          .catch((e) => {
            setIsBusy(false);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === botMsgId
                  ? {
                    ...m,
                    isLoading: false,
                    isStreaming: false,
                    error: e.message || err.message || 'Failed to query backend assistant.',
                  }
                  : m
              )
            );
          });
      },
      selectedIncidentId || undefined
    );
  };

  const runInvestigationFlow = (query: string, botMsgId: string) => {
    const payload = {
      incident_id: selectedIncidentId || undefined,
      resource_id: selectedResourceId || undefined,
      query,
    };

    const applyCompletedResult = (res: any) => {
      setIsBusy(false);
      const execs: AgentExecutionRecord[] = res.agent_executions || [];
      queryClient.invalidateQueries({ queryKey: ['ai-agents-status'] });

      setMessages((prev) =>
        prev.map((m) =>
          m.id === botMsgId
            ? {
              ...m,
              isLoading: false,
              isStreaming: false,
              threadId: res.thread_id,
              agentExecutions: execs,
              investigationReport: res.structured_report,
              modelUsed: 'langgraph-supervisor',
              text: '',
            }
            : m
        )
      );
    };

    api.investigateAIStream(
      payload,
      (evt) => {
        if (evt.event === 'run_started') {
          const initialExecs: AgentExecutionRecord[] = (evt.agents || []).map((a: any) => ({
            agent_id: a.agent_id,
            agent_name: a.agent_name,
            label: a.label,
            status: 'waiting' as const,
            started_at: null,
            completed_at: null,
            duration_ms: null,
            summary: null,
          }));

          setMessages((prev) =>
            prev.map((m) =>
              m.id === botMsgId
                ? {
                  ...m,
                  threadId: evt.thread_id,
                  agentExecutions: initialExecs,
                }
                : m
            )
          );
        } else if (evt.event === 'agent_started') {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== botMsgId) return m;
              const existing = m.agentExecutions || [];
              const hasNode = existing.some((e) => e.agent_id === evt.agent_id);
              const updated = hasNode
                ? existing.map((e) =>
                  e.agent_id === evt.agent_id
                    ? { ...e, status: 'running' as const, started_at: evt.started_at }
                    : e
                )
                : [
                  ...existing,
                  {
                    agent_id: evt.agent_id,
                    agent_name: evt.agent_id,
                    status: 'running' as const,
                    started_at: evt.started_at,
                    completed_at: null,
                    duration_ms: null,
                    summary: null,
                  },
                ];
              return { ...m, agentExecutions: updated };
            })
          );
        } else if (evt.event === 'agent_completed' && evt.execution) {
          const rec: AgentExecutionRecord = evt.execution;
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== botMsgId) return m;
              const existing = m.agentExecutions || [];
              const hasNode = existing.some((e) => e.agent_id === rec.agent_id);
              const updated = hasNode
                ? existing.map((e) => (e.agent_id === rec.agent_id ? { ...e, ...rec } : e))
                : [...existing, rec];
              return { ...m, agentExecutions: updated };
            })
          );
        } else if (evt.event === 'investigation_completed' && evt.result) {
          applyCompletedResult(evt.result);
        } else if (evt.event === 'error') {
          setIsBusy(false);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === botMsgId
                ? { ...m, isLoading: false, error: evt.error || 'Investigation failed.' }
                : m
            )
          );
        }
      },
      (err) => {
        // Fallback to synchronous investigation call
        api
          .investigateAI(payload)
          .then(applyCompletedResult)
          .catch((e) => {
            setIsBusy(false);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === botMsgId
                  ? {
                    ...m,
                    isLoading: false,
                    error: e.message || err.message || 'Multi-agent investigation failed.',
                  }
                  : m
              )
            );
          });
      }
    );
  };

  const handleSend = (
    textOverride?: string,
    options?: { mode?: 'chat' | 'investigate' }
  ) => {
    const query = (textOverride ?? inputQuery).trim();
    if (!query || isBusy) return;

    const effectiveMode = options?.mode ?? mode;
    if (options?.mode) {
      setMode(options.mode);
    }

    const userMsgId = `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const botMsgId = `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const timestamp = new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });

    setMessages((prev) => [
      ...prev,
      {
        id: userMsgId,
        sender: 'user',
        mode: effectiveMode,
        text: query,
        time: timestamp,
        contextLabel: buildContextLabel(),
      },
      {
        id: botMsgId,
        sender: 'assistant',
        mode: effectiveMode,
        text: '',
        modelUsed: effectiveMode === 'investigate' ? 'langgraph-supervisor' : selectedModel,
        time: timestamp,
        isLoading: true,
        isStreaming: effectiveMode === 'chat',
      },
    ]);

    if (!textOverride) {
      setInputQuery('');
    }
    setIsBusy(true);

    if (effectiveMode === 'investigate') {
      runInvestigationFlow(query, botMsgId);
    } else {
      runChatQuery(query, botMsgId);
    }
  };

  const handleRetry = (botMsgId: string) => {
    const idx = messages.findIndex((m) => m.id === botMsgId);
    if (idx <= 0) return;
    const prevUserMsg = [...messages.slice(0, idx)].reverse().find((m) => m.sender === 'user');
    if (!prevUserMsg) return;

    setMessages((prev) =>
      prev.map((m) =>
        m.id === botMsgId
          ? { ...m, error: undefined, text: '', isLoading: true, isStreaming: m.mode === 'chat' }
          : m
      )
    );
    setIsBusy(true);

    if (prevUserMsg.mode === 'investigate') {
      runInvestigationFlow(prevUserMsg.text, botMsgId);
    } else {
      runChatQuery(prevUserMsg.text, botMsgId);
    }
  };

  const startNewSession = () => {
    if (isBusy) return;
    setMessages([]);
    setActiveSessionId(`session-${Date.now()}`);
    setShowHistoryMenu(false);
  };

  const loadSession = (session: ConversationSession) => {
    if (isBusy) return;
    setActiveSessionId(session.id);
    setMessages(session.messages);
    setShowHistoryMenu(false);
  };

  const deleteSession = (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSessions((prev) => {
      const next = prev.filter((s) => s.id !== sessionId);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch { }
      return next;
    });
    if (sessionId === activeSessionId) {
      setMessages([]);
      setActiveSessionId(`session-${Date.now()}`);
    }
  };

  const hasResources = (overviewData?.total_resources ?? resourcesData?.length ?? 0) > 0;

  return (
    <div className="flex h-full w-full bg-[#F5F7FA] overflow-hidden">
      {/* Primary AI Conversation & Investigation Workspace */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Workspace Utility Bar */}
        <div className="h-14 px-6 border-b border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={startNewSession}
              disabled={isBusy || messages.length === 0}
              className="cs-btn-secondary !h-8 !px-3"
              title="Start new investigation session"
            >
              <Plus className="w-3.5 h-3.5 text-slate-900" />
              <span>New Session</span>
            </button>

            {/* Session History Popover */}
            <div className="relative" ref={historyMenuRef}>
              <button
                type="button"
                onClick={() => setShowHistoryMenu(!showHistoryMenu)}
                className="cs-btn-secondary !h-8 !px-3"
                title="View conversation history"
              >
                <History className="w-3.5 h-3.5" />
                <span className="hidden sm:inline font-medium">History</span>
                {sessions.length > 0 && (
                  <span className="font-mono text-[10px] text-slate-400">({sessions.length})</span>
                )}
              </button>

              {showHistoryMenu && (
                <div className="absolute left-0 mt-2 w-72 bg-white border border-slate-200 rounded-2xl shadow-lg p-2 z-50 space-y-1">
                  <div className="px-2 py-1.5 cs-label border-b border-slate-100">
                    Recent Sessions
                  </div>
                  {sessions.length > 0 ? (
                    <div className="max-h-64 overflow-y-auto space-y-1">
                      {sessions.map((s) => (
                        <div
                          key={s.id}
                          onClick={() => loadSession(s)}
                          className={`flex items-center justify-between p-2 rounded-xl text-xs cursor-pointer transition ${
                            s.id === activeSessionId
                              ? 'bg-slate-100 text-slate-900 font-semibold'
                              : 'text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <span className="truncate flex-1">{s.title || 'Investigation Session'}</span>
                          <button
                            onClick={(e) => deleteSession(s.id, e)}
                            className="p-1 text-slate-400 hover:text-rose-500 rounded"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="py-4 text-center text-slate-400 text-xs">No saved sessions</div>
                  )}
                </div>
              )}
            </div>
          </div>
          <span className="hidden sm:inline text-[11px] font-medium text-slate-400">
            AI Assistant · Live SQLite Telemetry
          </span>
        </div>

        {/* Workspace Message Stream or Empty State */}
        <ChatMessageList
          messages={messages}
          hasResources={hasResources}
          onSelectPrompt={(prompt, opts) => handleSend(prompt, opts)}
          onRetry={handleRetry}
          onSelectResource={(resId) => setSelectedResourceId(resId)}
          onNavigate={(path) => navigate(path)}
          chatBottomRef={chatBottomRef}
        />

        {/* Bottom Multiline Chat & Investigation Input Dock */}
        <ChatInputDock
          value={inputQuery}
          onChange={setInputQuery}
          onSend={() => handleSend()}
          isLoading={isBusy}
          mode={mode}
          onModeChange={setMode}
          selectedResourceId={selectedResourceId}
          onResourceChange={setSelectedResourceId}
          resources={resourcesData || []}
          selectedIncidentId={selectedIncidentId}
          onIncidentChange={setSelectedIncidentId}
          incidents={incidentsData || []}
          selectedModel={selectedModel}
          ollamaModelsData={ollamaModelsData}
          onSwitchModel={(model) => switchModelMutation.mutate(model)}
          onRefreshModels={() => {
            refetchModels();
            refetchStatus();
          }}
          isFetchingModels={isFetchingModels}
        />
      </div>
    </div>
  );
};
