import React, { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { CheckCircle2, Circle, MoreHorizontal, X, Eye, EyeOff, Copy, Trash2, ChevronDown, FileText, Clock, AlertTriangle, Shield } from 'lucide-react';
import TaskModalChips from '@/components/TaskModalChips';
import TaskModalDependencies from '@/components/TaskModalDependencies';
import TaskModalRightPanel from '@/components/TaskModalRightPanel';
import TaskTimeTracking from '@/components/TaskTimeTracking';
import { pendingTaskDependencies } from '@/lib/taskDependencies';
import { createTaskForm } from '@/lib/taskForm';
import { todayInAppTz } from '@/lib/datetime';
import { apiErrorMessage } from '@/lib/apiErrors';

const STATUS_OPTIONS = [
  { value: 'BACKLOG', label: 'Backlog', color: '#94a3b8' },
  { value: 'TODO', label: 'A Fazer', color: '#3b82f6' },
  { value: 'DOING', label: 'Em andamento', color: '#f59e0b' },
  { value: 'VALIDACAO', label: 'Validação', color: '#8b5cf6' },
  { value: 'DONE', label: 'Concluído', color: '#10b981' },
  { value: 'IMPEDIMENTO', label: 'Bloqueado', color: '#ef4444' },
];

function Section({ icon: Icon, title, children, action }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Icon className="w-4 h-4 text-[#a1a1aa]" />
          <h3 className="text-base font-semibold text-[#e4e4e7]">{title}</h3>
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

const inputCls = "w-full bg-[#1e1f23] border border-[#3a3b42] rounded-lg px-3 py-2 text-sm text-[#e4e4e7] placeholder:text-[#71717a] focus:border-[#4a4b53] outline-none transition-colors disabled:opacity-50";

export default function TaskModal({
  open,
  onClose,
  onSave,
  onDelete,
  onDuplicate,
  onOpenTask,
  onLinkChanged,
  readOnly,
  limitedEdit,
  workflowEdit = false,
  canDeleteTask = false,
  task,
  members,
  sprints,
  projects,
  defaultSprintId,
  allTasks,
}) {
  const [form, setForm] = useState(() => createTaskForm({ defaultSprintId, sprints }));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [rightMode, setRightMode] = useState('comments');
  const [showRightPanel, setShowRightPanel] = useState(true);

  useEffect(() => {
    setForm(createTaskForm({ task, defaultSprintId, sprints }));
    setRightMode('comments');
    setSaveError('');
  }, [task, open]);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const pendingDeps = pendingTaskDependencies(form, allTasks);

  const handleStatusChange = (newStatus) => {
    if (newStatus === form.status) return;
    if (newStatus === 'DONE' && pendingDeps.length > 0) {
      const names = pendingDeps.map(dependency => dependency.title || 'tarefa').join(', ');
      alert(`Esta tarefa só pode ser concluída quando as dependências pendentes forem concluídas: ${names}`);
      return;
    }
    set('status', newStatus);
    set('completed_date', newStatus === 'DONE' ? todayInAppTz() : '');
  };

  const handleComplete = () => {
    if (form.status === 'DONE') { handleStatusChange('BACKLOG'); return; }
    if (pendingDeps.length > 0) {
      const names = pendingDeps.map(dependency => dependency.title || 'tarefa').join(', ');
      alert(`Esta tarefa só pode ser concluída quando as dependências pendentes forem concluídas: ${names}`);
      return;
    }
    handleStatusChange('DONE');
  };

  const handleSubmit = async () => {
    if (!form.title.trim() || saving) return;
    if (limitedEdit && !workflowEdit) {
      // Usuários sem atribuição podem registrar horas e comentar, mas não
      // alterar os campos de planejamento da atividade.
      onClose();
      return;
    }
    setSaving(true);
    setSaveError('');
    try {
      if (limitedEdit) {
        const patch = {};
        if (form.status !== task?.status) {
          patch.status = form.status;
          patch.completed_date = form.status === 'DONE'
            ? (form.completed_date || todayInAppTz())
            : '';
        }
        const currentDependencies = Array.isArray(task?.dependencies) ? task.dependencies : [];
        const nextDependencies = Array.isArray(form.dependencies) ? form.dependencies : [];
        if (currentDependencies.length !== nextDependencies.length
          || currentDependencies.some((id, index) => id !== nextDependencies[index])) {
          patch.dependencies = nextDependencies;
        }
        if (Object.keys(patch).length) await onSave(patch);
        onClose();
        return;
      }

      const { attachments, ...payload } = form;
      // O tempo real é sempre a soma dos apontamentos, nunca um valor digitado.
      delete payload.real_hours;
      payload.owners = Array.isArray(form.owners) ? form.owners : [];
      payload.owner_id = payload.owners[0] || '';
      if (task && task.due_date && form.due_date && form.due_date !== task.due_date && !form.original_due_date) {
        payload.original_due_date = task.due_date;
      }
      if (!task && form.due_date) { payload.original_due_date = form.due_date; }
      payload.completed_date = form.status === 'DONE' ? (form.completed_date || todayInAppTz()) : '';
      await onSave(payload);
      onClose();
    } catch (e) {
      setSaveError(apiErrorMessage(e, 'Não foi possível salvar a tarefa.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async () => {
    if (!task || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      await onDuplicate?.(task);
    } catch (e) {
      setSaveError(apiErrorMessage(e, 'Não foi possível duplicar a tarefa.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!task || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      await onDelete?.(task);
    } catch (e) {
      setSaveError(apiErrorMessage(e, 'Não foi possível excluir a tarefa.'));
    } finally {
      setSaving(false);
    }
  };

  const deviation = (form.real_hours || 0) - (form.estimated_hours || 0);
  const showDeviationReason = form.has_impediment || form.has_rework || deviation > 0;
  const statusOpt = STATUS_OPTIONS.find(s => s.value === form.status) || STATUS_OPTIONS[0];

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="flex flex-col max-w-[1100px] max-h-[90vh] w-[95vw] p-0 gap-0 bg-[#25262b] border-[#3a3b42] rounded-lg overflow-hidden [&>button:last-child]:hidden">
        <DialogTitle className="sr-only">{task ? 'Editar atividade' : 'Nova atividade'}</DialogTitle>

        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#3a3b42] flex-shrink-0">
          <Popover>
            <PopoverTrigger asChild>
              <button disabled={readOnly || (limitedEdit && !workflowEdit)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#3a3b42] bg-[#1e1f23] text-[#e4e4e7] text-sm hover:border-[#4a4b53] transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                <span className="w-2 h-2 rounded-full" style={{ background: statusOpt.color }} />
                {statusOpt.label}
                <ChevronDown className="w-3.5 h-3.5 text-[#a1a1aa]" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-48 bg-[#2c2d33] border-[#3a3b42] text-[#e4e4e7]" align="start">
              <div className="space-y-0.5">
                {STATUS_OPTIONS.map(opt => (
                  <button key={opt.value} onClick={() => handleStatusChange(opt.value)}
                    className="flex items-center gap-2 w-full px-2 py-1.5 rounded text-sm hover:bg-[#3a3b42] transition-colors text-left">
                    <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: opt.color }} />
                    {opt.label}
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>

          <div className="flex items-center gap-1">
            <Button variant="ghost" onClick={() => setShowRightPanel(s => !s)}
              className="text-[#a1a1aa] hover:text-[#e4e4e7] hover:bg-[#3a3b42] text-xs h-8">
              {showRightPanel ? <EyeOff className="w-3.5 h-3.5 mr-1" /> : <Eye className="w-3.5 h-3.5 mr-1" />}
              {showRightPanel ? 'Ocultar' : 'Mostrar detalhes'}
            </Button>
            {!readOnly && (!limitedEdit || canDeleteTask) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button aria-label="Mais opções" className="p-2 rounded-lg hover:bg-[#3a3b42] text-[#a1a1aa] hover:text-[#e4e4e7] transition-colors">
                    <MoreHorizontal className="w-4 h-4" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="bg-[#2c2d33] border-[#3a3b42] text-[#e4e4e7]" align="end">
                  {!limitedEdit && (
                    <DropdownMenuItem onClick={handleDuplicate} disabled={saving} className="hover:bg-[#3a3b42] cursor-pointer">
                      <Copy className="w-4 h-4 mr-2" /> Duplicar
                    </DropdownMenuItem>
                  )}
                  {canDeleteTask && (
                    <DropdownMenuItem onClick={handleDelete} disabled={saving} className="text-red-400 hover:bg-[#3a3b42] cursor-pointer">
                      <Trash2 className="w-4 h-4 mr-2" /> Excluir
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <button aria-label="Fechar" onClick={onClose} className="p-2 rounded-lg hover:bg-[#3a3b42] text-[#a1a1aa] hover:text-[#e4e4e7] transition-colors">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex flex-1 overflow-hidden flex-col lg:flex-row min-h-0">
          {/* Left column */}
          <div className={`flex flex-col min-h-0 ${showRightPanel ? 'w-full lg:w-[62%]' : 'w-full'}`}>
            <div className="flex-1 overflow-y-auto p-5 lg:p-6 space-y-6 min-h-0">
              {/* Title */}
              <div className="flex items-start gap-3">
                <button onClick={handleComplete} disabled={readOnly || (limitedEdit && !workflowEdit)} aria-label="Marcar como concluída"
                  className="mt-1 flex-shrink-0 disabled:opacity-50">
                  {form.status === 'DONE'
                    ? <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                    : <Circle className="w-5 h-5 text-[#71717a] hover:text-[#a1a1aa] transition-colors" />}
                </button>
                <input value={form.title} onChange={e => set('title', e.target.value)} disabled={readOnly || limitedEdit}
                  placeholder="Título da atividade"
                  className="w-full bg-transparent border-b border-transparent focus:border-[#4a4b53] text-xl font-semibold text-[#e4e4e7] placeholder:text-[#71717a] outline-none pb-1 transition-colors disabled:opacity-50" />
              </div>

              {/* Chips */}
              <TaskModalChips form={form} set={set} setForm={setForm} members={members} sprints={sprints} projects={projects} readOnly={readOnly || limitedEdit} />

              {limitedEdit && (
                <p className="text-xs text-[#a1a1aa] bg-[#1e1f23] border border-[#3a3b42] rounded-lg px-3 py-2">
                  Você pode <span className="text-[#e4e4e7] font-medium">registrar horas trabalhadas</span> e adicionar comentários ao lado.
                  {workflowEdit && ' Também pode atualizar o status e as dependências desta atividade.'}
                  {' '}A estimativa e os demais campos são definidos pelo administrador.
                </p>
              )}

              {/* Description */}
              <Section icon={FileText} title="Descrição">
                <textarea value={form.observations} onChange={e => set('observations', e.target.value)} disabled={readOnly || limitedEdit}
                  placeholder="Adicione uma descrição mais detalhada..." rows={3}
                  className="w-full bg-[#1e1f23] border border-[#3a3b42] rounded-lg px-3 py-2 text-sm text-[#e4e4e7] placeholder:text-[#71717a] focus:border-[#4a4b53] outline-none transition-colors resize-none disabled:opacity-50" />
              </Section>

              {/* Dependencies */}
              <TaskModalDependencies form={form} set={set} setForm={setForm} allTasks={allTasks}
                members={members} readOnly={readOnly || (limitedEdit && !workflowEdit)} onOpenTask={onOpenTask} currentTaskId={task?.id} onLinkChanged={onLinkChanged} />

              {/* Planning & Execution */}
              <Section icon={Clock} title="Planejamento e execução">
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="text-xs text-[#a1a1aa] mb-1 block">Estimativa (h)</label>
                    <input type="number" min={0} step={0.5} value={form.estimated_hours} disabled={readOnly || limitedEdit}
                      onChange={e => set('estimated_hours', Number(e.target.value))} className={inputCls} />
                    {limitedEdit && <p className="text-[10px] text-[#71717a] mt-1">Definida pelo administrador</p>}
                  </div>
                  <div>
                    <label className="text-xs text-[#a1a1aa] mb-1 block">Tempo realizado (h)</label>
                    <div className="flex items-center px-3 py-2 rounded-lg border border-[#3a3b42] bg-[#1e1f23] text-sm text-[#e4e4e7]">
                      {Math.round((Number(form.real_hours) || 0) * 100) / 100}h
                    </div>
                  </div>
                  <div>
                    <label className="text-xs text-[#a1a1aa] mb-1 block">Desvio</label>
                    <div className={`flex items-center px-3 py-2 rounded-lg border text-sm font-medium ${
                      deviation <= 0 ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                                    : 'bg-amber-500/10 border-amber-500/30 text-amber-400'}`}>
                      {deviation > 0 ? `${deviation}h acima` : deviation < 0 ? `${Math.abs(deviation)}h` : '0h'}
                    </div>
                  </div>
                </div>
                <TaskTimeTracking task={task} readOnly={readOnly} onTotalChange={(total) => set('real_hours', total)} />
              </Section>
              <Section icon={AlertTriangle} title="Problemas">
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-3 rounded-lg bg-[#1e1f23] border border-[#3a3b42]">
                    <span className="text-sm text-[#e4e4e7]">Teve impedimento?</span>
                    <Switch checked={form.has_impediment} onCheckedChange={v => set('has_impediment', v)} disabled={readOnly || limitedEdit}
                      className="data-[state=checked]:bg-[#4A7BC7]" />
                  </div>
                  {form.has_impediment && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs text-[#a1a1aa] mb-1 block">Horas bloqueadas</label>
                        <input type="number" min={0} step={0.5} value={form.blocked_hours} disabled={readOnly || limitedEdit}
                          onChange={e => set('blocked_hours', Number(e.target.value))} className={inputCls} />
                      </div>
                      <div>
                        <label className="text-xs text-[#a1a1aa] mb-1 block">Descrição</label>
                        <input value={form.impediment_desc} disabled={readOnly || limitedEdit}
                          onChange={e => set('impediment_desc', e.target.value)} className={inputCls} />
                      </div>
                    </div>
                  )}
                  <div className="flex items-center justify-between p-3 rounded-lg bg-[#1e1f23] border border-[#3a3b42]">
                    <span className="text-sm text-[#e4e4e7]">Teve retrabalho?</span>
                    <Switch checked={form.has_rework} onCheckedChange={v => set('has_rework', v)} disabled={readOnly || limitedEdit}
                      className="data-[state=checked]:bg-[#4A7BC7]" />
                  </div>
                  {form.has_rework && (
                    <div>
                      <label className="text-xs text-[#a1a1aa] mb-1 block">Horas de retrabalho</label>
                      <input type="number" min={0} step={0.5} value={form.rework_hours} disabled={readOnly || limitedEdit}
                        onChange={e => set('rework_hours', Number(e.target.value))} className={inputCls} />
                    </div>
                  )}
                  {showDeviationReason && (
                    <div>
                      <label className="text-xs text-[#a1a1aa] mb-1 block">Motivo do desvio (estimativa x real)</label>
                      <input value={form.deviation_reason} disabled={readOnly || limitedEdit}
                        onChange={e => set('deviation_reason', e.target.value)}
                        placeholder="Ex: Problema técnico, requisito mudou..." className={inputCls} />
                    </div>
                  )}
                </div>
              </Section>

              {/* Quality */}
              <Section icon={Shield} title="Qualidade">
                <div className="grid grid-cols-2 gap-3">
                  <label className="flex items-center gap-2.5 p-3 rounded-lg bg-[#1e1f23] border border-[#3a3b42] cursor-pointer">
                    <Checkbox checked={form.dod_met} onCheckedChange={v => set('dod_met', v)} disabled={readOnly || limitedEdit}
                      className="data-[state=checked]:bg-[#4A7BC7] data-[state=checked]:border-[#4A7BC7]" />
                    <span className="text-sm text-[#e4e4e7]">Definition of Done atendida</span>
                  </label>
                  <label className="flex items-center gap-2.5 p-3 rounded-lg bg-[#1e1f23] border border-[#3a3b42] cursor-pointer">
                    <Checkbox checked={form.approved} onCheckedChange={v => set('approved', v)} disabled={readOnly || limitedEdit}
                      className="data-[state=checked]:bg-[#4A7BC7] data-[state=checked]:border-[#4A7BC7]" />
                    <span className="text-sm text-[#e4e4e7]">Aprovada</span>
                  </label>
                </div>
              </Section>
            </div>

            {/* Footer */}
            <div className="flex-shrink-0 flex items-center justify-end gap-3 p-4 border-t border-[#3a3b42] bg-[#25262b]">
              {saveError && <p className="mr-auto text-xs text-red-400">{saveError}</p>}
              {limitedEdit && !workflowEdit ? (
                <Button onClick={onClose} className="bg-[#4A7BC7] hover:bg-[#2D5FA0] text-white">Fechar</Button>
              ) : (
                <>
                  <Button variant="ghost" onClick={onClose} className="text-[#a1a1aa] hover:text-[#e4e4e7] hover:bg-[#3a3b42]">Cancelar</Button>
                  <Button onClick={handleSubmit} disabled={saving || !form.title.trim() || readOnly}
                    className="bg-[#4A7BC7] hover:bg-[#2D5FA0] text-white">
                    {saving ? 'Salvando...' : 'Salvar'}
                  </Button>
                </>
              )}
            </div>
          </div>

          {/* Right column */}
          {showRightPanel && (
            <div className="w-full lg:w-[38%] border-t lg:border-t-0 lg:border-l border-[#3a3b42] bg-[#2c2d33] overflow-hidden min-h-0 max-h-[45vh] lg:max-h-none flex">
              {task ? (
                <TaskModalRightPanel task={task} members={members} mode={rightMode} setMode={setRightMode} readOnly={readOnly} />
              ) : (
                <div className="flex items-center justify-center h-full p-8 text-center text-[#71717a] text-sm">
                  Salve a atividade para habilitar comentários e histórico.
                </div>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}