import { db } from '@/api/client';
import React, { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Link2, X, Plus, AlertTriangle } from 'lucide-react';

import UserAvatar from '@/components/UserAvatar';
import { formatDayMonth } from '@/lib/datetime';
import { useAuth } from '@/lib/AuthContext';
import { useToast } from '@/components/ui/use-toast';
import { canManageTask } from '@/lib/taskPermissions';
import { apiErrorMessage } from '@/lib/apiErrors';

const STATUS_STYLES = {
  BACKLOG: { bg: '#374151', text: '#d1d5db', label: 'Backlog' },
  TODO: { bg: '#1e3a5f', text: '#93c5fd', label: 'A Fazer' },
  DOING: { bg: '#78350f', text: '#fcd34d', label: 'Em andamento' },
  VALIDACAO: { bg: '#4c1d95', text: '#c4b5fd', label: 'Validação' },
  DONE: { bg: '#065f46', text: '#6ee7b7', label: 'Concluído' },
  IMPEDIMENTO: { bg: '#7f1d1d', text: '#fca5a5', label: 'Bloqueado' },
};

function wouldCreateCycle(allTasks, currentTaskId, newDepId) {
  if (currentTaskId === newDepId) return true;
  const visited = new Set();
  function dependsOn(id, target) {
    if (id === target) return true;
    if (visited.has(id)) return false;
    visited.add(id);
    const t = allTasks.find(t => t.id === id);
    if (!t || !Array.isArray(t.dependencies)) return false;
    return t.dependencies.some(d => dependsOn(d, target));
  }
  return dependsOn(newDepId, currentTaskId);
}

function DepStatusChip({ status }) {
  const s = STATUS_STYLES[status] || STATUS_STYLES.BACKLOG;
  return <span className="text-[10px] px-1.5 py-0.5 rounded font-medium flex-shrink-0" style={{ background: s.bg, color: s.text }}>{s.label}</span>;
}

function DepLine({ depTask, memberMap, onOpen, onRemove, readOnly, canRemove = true }) {
  const owner = memberMap[depTask.owner_id] || (depTask.owners || []).map(id => memberMap[id]).find(Boolean);
  return (
    <div className="flex items-center gap-2 p-2 rounded-lg bg-[#1e1f23] border border-[#3a3b42] hover:border-[#4a4b53] transition-colors group">
      <DepStatusChip status={depTask.status} />
      <button onClick={() => onOpen?.(depTask)} className={`text-sm flex-1 text-left truncate hover:text-[#4A7BC7] transition-colors ${depTask.status === 'DONE' ? 'text-[#71717a] line-through' : 'text-[#e4e4e7]'}`}>
        {depTask.title}
      </button>
      {depTask.due_date && <span className="text-[10px] text-[#71717a] flex-shrink-0">{formatDayMonth(depTask.due_date)}</span>}
      {owner && <UserAvatar user={owner} size="xs" className="border-0" />}
      {!readOnly && canRemove && (
        <button onClick={() => onRemove(depTask.id)} aria-label="Remover vínculo"
          className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-[#3a3b42] text-[#a1a1aa] hover:text-red-400 transition-all flex-shrink-0">
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

export default function TaskModalDependencies({ form, setForm, allTasks, members, readOnly, onOpenTask, currentTaskId, onLinkChanged }) {
  const [search, setSearch] = useState('');
  const { user } = useAuth();
  const { toast } = useToast();
  const sprintTasks = allTasks.filter(t => t.sprint_id === form.sprint_id && t.id !== currentTaskId);
  const depIds = Array.isArray(form.dependencies) ? form.dependencies : [];
  const depTasks = depIds.map(id => allTasks.find(t => t.id === id)).filter(Boolean);
  const completedDeps = depTasks.filter(t => t.status === 'DONE').length;
  const pendingDeps = depTasks.filter(t => t.status !== 'DONE');
  const blockedTasks = allTasks.filter(t => Array.isArray(t.dependencies) && t.dependencies.includes(currentTaskId));
  const memberMap = Object.fromEntries((members || []).map(m => [m.id, m]));
  const availableToLink = sprintTasks.filter(t => !depIds.includes(t.id) && !wouldCreateCycle(allTasks, currentTaskId, t.id));
  const filteredAvailable = availableToLink.filter(t => !search || (t.title || '').toLowerCase().includes(search.toLowerCase()));

  const addDep = (id) => { setForm(f => ({ ...f, dependencies: [...(f.dependencies || []), id] })); setSearch(''); };
  const removeDep = (id) => { setForm(f => ({ ...f, dependencies: (f.dependencies || []).filter(d => d !== id) })); };

  const removeBlock = async (taskId) => {
    const blockingTask = allTasks.find(t => t.id === taskId);
    if (!blockingTask) return;
    if (!canManageTask(blockingTask, user)) {
      toast({ title: 'Sem permissão', description: 'Apenas membros atribuídos ou administradores podem remover este vínculo.', variant: 'destructive' });
      return;
    }
    const newDeps = (blockingTask.dependencies || []).filter(d => d !== currentTaskId);
    try {
      await db.functions.invoke('saveTask', { action: 'update', id: taskId, patch: { dependencies: newDeps } });
      await onLinkChanged?.();
    } catch (e) {
      toast({ title: 'Não foi possível remover o vínculo', description: apiErrorMessage(e), variant: 'destructive' });
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Link2 className="w-4 h-4 text-[#a1a1aa]" />
          <h3 className="text-base font-semibold text-[#e4e4e7]">Dependências</h3>
        </div>
        {!readOnly && (
          <Popover>
            <PopoverTrigger asChild>
              <button className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs text-[#a1a1aa] hover:text-[#e4e4e7] hover:bg-[#3a3b42] border border-[#4a4b53] transition-colors">
                <Plus className="w-3.5 h-3.5" /> Vincular tarefa
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-72 bg-[#2c2d33] border-[#3a3b42] text-[#e4e4e7]" align="start">
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar tarefa..."
                className="w-full bg-[#1e1f23] border border-[#3a3b42] rounded px-2 py-1.5 text-sm placeholder:text-[#71717a] outline-none mb-2" />
              <div className="max-h-48 overflow-y-auto space-y-0.5">
                {filteredAvailable.length === 0 ? (
                  <p className="text-xs text-[#71717a] text-center py-3">Nenhuma tarefa disponível</p>
                ) : filteredAvailable.map(t => (
                  <button key={t.id} onClick={() => addDep(t.id)}
                    className="flex items-center gap-2 w-full px-2 py-1.5 rounded text-sm hover:bg-[#3a3b42] transition-colors text-left">
                    <DepStatusChip status={t.status} />
                    <span className="truncate">{t.title}</span>
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        )}
      </div>

      {pendingDeps.length > 0 && (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30">
          <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
          <p className="text-sm text-amber-200">
            Esta tarefa só pode ser concluída quando as {pendingDeps.length} dependências pendentes forem concluídas.
          </p>
        </div>
      )}

      {depTasks.length > 0 && (
        <div>
          <p className="text-xs text-[#a1a1aa] mb-2">Depende de · {completedDeps} de {depTasks.length} concluídas</p>
          <div className="space-y-1.5">
            {depTasks.map(t => <DepLine key={t.id} depTask={t} memberMap={memberMap} onOpen={onOpenTask} onRemove={removeDep} readOnly={readOnly} />)}
          </div>
        </div>
      )}

      {blockedTasks.length > 0 && (
        <div>
          <p className="text-xs text-[#a1a1aa] mb-2">Bloqueia · {blockedTasks.length} {blockedTasks.length === 1 ? 'tarefa' : 'tarefas'}</p>
          <div className="space-y-1.5">
            {blockedTasks.map(t => (
              <DepLine key={t.id} depTask={t} memberMap={memberMap} onOpen={onOpenTask} onRemove={removeBlock}
                readOnly={readOnly} canRemove={canManageTask(t, user)} />
            ))}
          </div>
        </div>
      )}

      {depTasks.length === 0 && blockedTasks.length === 0 && (
        <p className="text-sm text-[#71717a]">Esta tarefa depende de outras tarefas para ser concluída.</p>
      )}
    </div>
  );
}