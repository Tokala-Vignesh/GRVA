import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  ChevronDown,
  Cloud,
  HardDrive,
  RefreshCw,
  Check,
  Settings2,
  Loader2,
  Bot,
  MessageSquare,
} from 'lucide-react';
import { CloudResource, Incident, OllamaModelsResponse } from '../../types';

interface ChatInputDockProps {
  value: string;
  onChange: (val: string) => void;
  onSend: () => void;
  isLoading: boolean;
  mode: 'chat' | 'investigate';
  onModeChange: (mode: 'chat' | 'investigate') => void;
  selectedResourceId: string;
  onResourceChange: (id: string) => void;
  resources: CloudResource[];
  selectedIncidentId: string;
  onIncidentChange: (id: string) => void;
  incidents: Incident[];
  selectedModel: string;
  ollamaModelsData?: OllamaModelsResponse;
  onSwitchModel: (model: string) => void;
  onRefreshModels: () => void;
  isFetchingModels?: boolean;
}

export const ChatInputDock: React.FC<ChatInputDockProps> = ({
  value,
  onChange,
  onSend,
  isLoading,
  mode,
  onModeChange,
  selectedResourceId,
  onResourceChange,
  resources,
  selectedIncidentId,
  onIncidentChange,
  incidents,
  selectedModel,
  ollamaModelsData,
  onSwitchModel,
  onRefreshModels,
  isFetchingModels = false,
}) => {
  const [isModelMenuOpen, setIsModelMenuOpen] = useState(false);
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [customModelInput, setCustomModelInput] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsModelMenuOpen(false);
        setShowCustomInput(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 160)}px`;
    }
  }, [value]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isLoading && value.trim().length > 0) {
        onSend();
      }
    }
  };

  const activeModelDetails = ollamaModelsData?.details?.find((m) => m.name === selectedModel);
  const isCloudModel = Boolean(
    activeModelDetails?.is_remote ||
      activeModelDetails?.is_cloud ||
      selectedModel.toLowerCase().includes(':cloud') ||
      selectedModel.toLowerCase().includes('-cloud')
  );
  const canSend = !isLoading && value.trim().length > 0;

  return (
    <div className="border-t border-slate-200 bg-white px-6 py-4 shrink-0">
      <div className="max-w-4xl mx-auto rounded-2xl bg-slate-50 border border-slate-200 focus-within:border-slate-400 focus-within:bg-white transition-all">
        {/* Multiline Input */}
        <div className="px-4 pt-3.5 pb-2">
          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isLoading}
            placeholder={
              mode === 'investigate'
                ? 'Describe the incident or issue for 7-agent LangGraph investigation... (Enter to run, Shift+Enter for newline)'
                : 'Ask about CPU anomalies, active incidents, cloud connectors, or service telemetry... (Enter to send, Shift+Enter for newline)'
            }
            aria-label="AI Assistant query input"
            className="w-full bg-transparent text-xs text-slate-900 placeholder-slate-400 resize-none focus:outline-none max-h-[160px] overflow-y-auto leading-relaxed disabled:opacity-60"
          />
        </div>

        {/* Bottom Controls Bar */}
        <div className="px-3.5 py-2.5 border-t border-slate-200/80 bg-white/80 rounded-b-2xl flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {/* Mode Switcher */}
            <div className="inline-flex items-center rounded-xl bg-slate-100 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => onModeChange('chat')}
                className={`inline-flex items-center gap-1.5 px-3 h-7 rounded-lg transition-all ${
                  mode === 'chat'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Conversational SQLite-grounded assistant"
              >
                <MessageSquare className="w-3 h-3" />
                <span>Chat</span>
              </button>
              <button
                type="button"
                onClick={() => onModeChange('investigate')}
                className={`inline-flex items-center gap-1.5 px-3 h-7 rounded-lg transition-all ${
                  mode === 'investigate'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Execute full 7-agent LangGraph root cause workflow"
              >
                <Bot className="w-3 h-3" />
                <span>Investigate</span>
              </button>
            </div>

            {/* Resource Context Selector */}
            <select
              value={selectedResourceId}
              onChange={(e) => onResourceChange(e.target.value)}
              aria-label="Resource context"
              title="Scope query to a specific cloud resource"
              className="cs-select !h-8 max-w-[175px] truncate"
            >
              <option value="">All Resources</option>
              {resources.map((r) => (
                <option key={r.id} value={r.id}>
                  [{r.provider.toUpperCase()}] {r.resource_name}
                </option>
              ))}
            </select>

            {/* Incident Context Selector */}
            <select
              value={selectedIncidentId}
              onChange={(e) => onIncidentChange(e.target.value)}
              aria-label="Incident context"
              title="Scope query to an active incident"
              className="cs-select !h-8 max-w-[175px] truncate"
            >
              <option value="">No Incident</option>
              {incidents.map((inc) => (
                <option key={inc.id} value={inc.id}>
                  {inc.incident_number}: {inc.title}
                </option>
              ))}
            </select>

            {/* Compact Model Selector */}
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setIsModelMenuOpen(!isModelMenuOpen)}
                className="cs-btn-secondary !h-8 !px-3 font-mono max-w-[165px]"
                title="Select Ollama model"
              >
                {isCloudModel ? (
                  <Cloud className="w-3 h-3 text-blue-500 shrink-0" />
                ) : (
                  <HardDrive className="w-3 h-3 text-emerald-600 shrink-0" />
                )}
                <span className="truncate">{selectedModel || 'No model'}</span>
                <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
              </button>

              {isModelMenuOpen && (
                <div className="absolute bottom-10 left-0 w-72 bg-white border border-slate-200 rounded-2xl shadow-xl p-2.5 z-50 text-xs space-y-1.5">
                  <div className="flex items-center justify-between px-2 py-1 border-b border-slate-100">
                    <span className="text-xs font-bold text-slate-700">Ollama Models</span>
                    <button
                      type="button"
                      onClick={onRefreshModels}
                      disabled={isFetchingModels}
                      className="p-1 rounded text-slate-400 hover:text-slate-700"
                      title="Refresh installed models"
                    >
                      <RefreshCw className={`w-3 h-3 ${isFetchingModels ? 'animate-spin' : ''}`} />
                    </button>
                  </div>

                  <div className="max-h-48 overflow-y-auto space-y-1">
                    {ollamaModelsData?.models && ollamaModelsData.models.length > 0 ? (
                      ollamaModelsData.models.map((mName) => {
                        const detail = ollamaModelsData.details?.find((d) => d.name === mName);
                        const isRemote = Boolean(
                          detail?.is_remote ||
                            detail?.is_cloud ||
                            mName.toLowerCase().includes(':cloud') ||
                            mName.toLowerCase().includes('-cloud')
                        );
                        const isSelected = selectedModel === mName;
                        return (
                          <button
                            key={mName}
                            type="button"
                            onClick={() => {
                              onSwitchModel(mName);
                              setIsModelMenuOpen(false);
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-left transition ${
                              isSelected
                                ? 'bg-slate-100 text-slate-900 font-semibold'
                                : 'text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            <span className="truncate flex-1">{mName}</span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium shrink-0 ${
                                isRemote
                                  ? 'bg-blue-50 text-blue-600 border border-blue-200'
                                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              }`}
                            >
                              {isRemote ? 'Cloud' : 'Local'}
                            </span>
                            {isSelected && <Check className="w-3.5 h-3.5 text-slate-900 shrink-0" />}
                          </button>
                        );
                      })
                    ) : (
                      <div className="p-2.5 text-center text-slate-500 text-xs space-y-1">
                        <div className="font-semibold text-slate-700">No models pulled in Ollama</div>
                        <div className="text-[11px] font-mono text-slate-400">Run: ollama pull llama3.2</div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Send Action Button */}
          <button
            type="button"
            onClick={onSend}
            disabled={!canSend}
            className="cs-btn-primary !h-8"
            title={mode === 'investigate' ? 'Run 7-Agent Investigation' : 'Send message'}
          >
            {isLoading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>{mode === 'investigate' ? 'Running...' : 'Sending...'}</span>
              </>
            ) : (
              <>
                <span>{mode === 'investigate' ? 'Run 7-Agent RCA' : 'Send'}</span>
                <Send className="w-3 h-3" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
