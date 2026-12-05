import React, { useState } from 'react';
import { Bot, CheckCircle2, Plus, Power, WifiOff } from 'lucide-react';
import { api } from '../lib/api';
import type { AIAgent, AIProvider, AgentSpecialty } from '../shared/types';

interface TeamViewProps {
  agents: AIAgent[];
  providers: AIProvider[];
  onRefresh: () => Promise<void>;
}

const SPECIALTY_LABELS: Record<AgentSpecialty, string> = {
  analyst: 'محلل متطلبات',
  architect: 'مصمم معماري وقواعد بيانات',
  coder: 'مهندس برمجيات',
  reviewer: 'مراجع كود وأمان',
  tester: 'مهندس اختبارات',
};

export const TeamView: React.FC<TeamViewProps> = ({ agents, providers, onRefresh }) => {
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [specialty, setSpecialty] = useState<AgentSpecialty>('coder');
  const [providerId, setProviderId] = useState(providers[0]?.id ?? 'prov-gemini');
  const [modelName, setModelName] = useState('gemini-4-hydrogen');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleToggleAgent = async (agent: AIAgent) => {
    setFeedback(null);
    await api.updateAgent(agent.id, { active: !agent.active });
    await onRefresh();
  };

  const handleSwitchProvider = async (agent: AIAgent, nextProvId: string) => {
    const prov = providers.find((p) => p.id === nextProvId);
    await api.updateAgent(agent.id, {
      providerId: nextProvId,
      modelName: prov?.defaultModel || agent.modelName,
    });
    await onRefresh();
  };

  const handleSwitchModel = async (agent: AIAgent, nextModel: string) => {
    await api.updateAgent(agent.id, { modelName: nextModel });
    await onRefresh();
  };

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await api.createAgent({
      name: name.trim(),
      roleTitle: roleTitle.trim() || SPECIALTY_LABELS[specialty],
      specialty,
      responsibilities: [SPECIALTY_LABELS[specialty]],
      providerId,
      modelName,
      systemPrompt: systemPrompt.trim(),
    });
    setName('');
    setRoleTitle('');
    setSystemPrompt('');
    setShowAdd(false);
    setFeedback('تم تسجيل المساعد الجديد في الفريق.');
    await onRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-white">فريق مساعدي الذكاء الاصطناعي</h2>
          <p className="text-sm text-slate-400 mt-0.5">
            إدارة التخصصات والمسؤوليات وتبديل المزود والنماذج لكل مساعد دون تعديل منطق المهام
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium rounded-lg whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة مساعد متخصص</span>
        </button>
      </div>

      {feedback && (
        <div className="p-3 bg-emerald-950/40 border border-emerald-800 rounded-lg text-sm text-emerald-200">
          {feedback}
        </div>
      )}

      {showAdd && (
        <form
          onSubmit={handleCreateAgent}
          className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="ag-name" className="block text-xs text-slate-400 mb-1.5">
                اسم المساعد
              </label>
              <input
                id="ag-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="مثال: مهندس الواجهات"
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white"
              />
            </div>
            <div>
              <label htmlFor="ag-spec" className="block text-xs text-slate-400 mb-1.5">
                التخصص
              </label>
              <select
                id="ag-spec"
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value as AgentSpecialty)}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white"
              >
                {Object.entries(SPECIALTY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="ag-prov" className="block text-xs text-slate-400 mb-1.5">
                المزوّد والنموذج
              </label>
              <select
                id="ag-prov"
                value={providerId}
                onChange={(e) => {
                  const p = providers.find((item) => item.id === e.target.value);
                  setProviderId(e.target.value);
                  if (p) setModelName(p.defaultModel);
                }}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.defaultModel})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="ag-prompt" className="block text-xs text-slate-400 mb-1.5">
              التعليمات التوجيهية (System Prompt)
            </label>
            <textarea
              id="ag-prompt"
              rows={2}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="اكتب تعليمات التخصص والمنهجية المطلوبة..."
              className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium rounded-lg"
            >
              تسجيل المساعد
            </button>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm rounded-lg"
            >
              إلغاء
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {agents.map((agent) => {
          const prov = providers.find((p) => p.id === agent.providerId);
          const isOnline = prov?.status === 'connected';
          return (
            <div
              key={agent.id}
              className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-slate-800 flex items-center justify-center text-emerald-400 shrink-0">
                    <Bot className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-white">{agent.name}</h3>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {SPECIALTY_LABELS[agent.specialty]} · {agent.roleTitle}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleToggleAgent(agent)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                    agent.active
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>{agent.active ? 'مفعّل' : 'معطّل'}</span>
                </button>
              </div>

              <div className="text-xs text-slate-300 leading-relaxed bg-[#0B0F17] border border-slate-800/80 rounded-lg p-3">
                {agent.systemPrompt}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">المزوّد</label>
                  <select
                    aria-label={`مزوّد ${agent.name}`}
                    value={agent.providerId}
                    onChange={(e) => handleSwitchProvider(agent, e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs text-white"
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">النموذج</label>
                  <select
                    aria-label={`نموذج ${agent.name}`}
                    value={agent.modelName}
                    onChange={(e) => handleSwitchModel(agent, e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs font-mono text-white"
                  >
                    {(prov?.availableModels ?? [agent.modelName]).map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-800 text-xs">
                <span className="text-slate-400">
                  المسؤوليات: {agent.responsibilities.join(' · ')}
                </span>
                <span
                  className={`flex items-center gap-1 shrink-0 ${
                    isOnline ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {isOnline ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>متصل</span>
                    </>
                  ) : (
                    <>
                      <WifiOff className="w-3.5 h-3.5" />
                      <span>{prov?.status === 'unreachable' ? 'متعذر' : 'غير متصل'}</span>
                    </>
                  )}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
