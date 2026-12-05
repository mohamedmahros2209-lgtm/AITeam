import React, { useEffect, useState } from 'react';
import { MessageSquare, Send } from 'lucide-react';
import { api } from '../lib/api';
import type { AIAgent, ChatMessage, Project } from '../shared/types';

interface ChatViewProps {
  projects: Project[];
  selectedProjectId: string;
  agents: AIAgent[];
}

export const ChatView: React.FC<ChatViewProps> = ({
  projects,
  selectedProjectId,
  agents,
}) => {
  const activeAgents = agents.filter((a) => a.active);
  const [selectedAgentId, setSelectedAgentId] = useState(activeAgents[0]?.id ?? agents[0]?.id ?? '');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const projectId = selectedProjectId || projects[0]?.id || '';

  const loadChat = async () => {
    if (!projectId || !selectedAgentId) return;
    try {
      const list = await api.listChat(projectId, selectedAgentId);
      setMessages(list);
    } catch {
      // ignore initial load error
    }
  };

  useEffect(() => {
    loadChat();
  }, [projectId, selectedAgentId]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !selectedAgentId || !input.trim()) return;
    setError(null);
    setSending(true);
    try {
      await api.sendChat({ projectId, agentId: selectedAgentId, message: input.trim() });
      setInput('');
      await loadChat();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال الرسالة.');
    } finally {
      setSending(false);
    }
  };

  const currentAgent = agents.find((a) => a.id === selectedAgentId);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-3 bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-2">
        <h3 className="text-sm font-semibold text-white mb-3">اختر المساعد للتواصل</h3>
        {agents.map((ag) => (
          <button
            key={ag.id}
            type="button"
            onClick={() => setSelectedAgentId(ag.id)}
            className={`w-full text-right p-3 rounded-lg border transition-colors ${
              selectedAgentId === ag.id
                ? 'bg-emerald-500/10 border-emerald-500/40 text-white'
                : 'bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700'
            }`}
          >
            <div className="text-sm font-medium">{ag.name}</div>
            <div className="text-xs text-slate-400 font-mono mt-0.5 truncate">{ag.modelName}</div>
          </button>
        ))}
      </div>

      <div className="lg:col-span-9 bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col min-h-[520px]">
        <div className="pb-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <MessageSquare className="w-4 h-4 text-emerald-400" />
            <div>
              <div className="text-sm font-semibold text-white">
                {currentAgent?.name ?? 'محادثة المساعد'}
              </div>
              <div className="text-xs text-slate-400">
                متصل بسياق المشروع المحمي وذاكرة القرارات
              </div>
            </div>
          </div>
          {currentAgent && (
            <span className="text-xs font-mono text-slate-400">{currentAgent.modelName}</span>
          )}
        </div>

        <div className="flex-1 py-4 space-y-4 overflow-y-auto max-h-[380px]">
          {messages.length === 0 ? (
            <div className="text-center text-sm text-slate-400 py-12">
              ابدأ الحوار مع {currentAgent?.name} لمناقشة تفاصيل المشروع أو مراجعة الكود.
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`p-4 rounded-xl text-sm leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-emerald-950/30 border border-emerald-800/50 text-slate-100 mr-8'
                    : 'bg-[#0B0F17] border border-slate-800 text-slate-200 ml-8'
                }`}
              >
                <div className="text-xs text-slate-400 mb-1.5 flex items-center justify-between">
                  <span>{m.role === 'user' ? 'أنت' : currentAgent?.name}</span>
                  {m.modelUsed && (
                    <span className="font-mono tabular-nums">
                      {m.modelUsed} · {m.tokensUsed} رمز
                    </span>
                  )}
                </div>
                <div className="whitespace-pre-wrap">{m.content}</div>
              </div>
            ))
          )}
        </div>

        {error && (
          <div className="mb-3 p-3 bg-rose-950/50 border border-rose-800 rounded-lg text-xs text-rose-200">
            {error}
          </div>
        )}

        <form onSubmit={handleSend} className="pt-3 border-t border-slate-800 flex items-center gap-3">
          <input
            type="text"
            aria-label="رسالتك إلى المساعد"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="اسأل المساعد عن معمارية المشروع، المهمة، أو اطلب تحليلاً..."
            className="flex-1 px-4 py-2.5 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="flex items-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-medium rounded-lg whitespace-nowrap"
          >
            <Send className="w-4 h-4" />
            <span>{sending ? 'جارٍ الإرسال...' : 'إرسال'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
