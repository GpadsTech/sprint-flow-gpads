import { db } from '@/api/client';
import React, { useState, useEffect, useCallback, useRef } from 'react';

import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import { Plus, Search, Loader2 } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import TaskCard from '@/components/TaskCard';
import TaskModal from '@/components/TaskModal';
import { STATUS_COLUMNS, STATUS_LABELS, STATUS_COLORS, getOwnerIds, CELL_OPTIONS } from '@/lib/idis';
import { useAuth } from '@/lib/AuthContext';
import { useToast } from '@/components/ui/use-toast';
import { todayInAppTz } from '@/lib/datetime';
import { requireFunctionRows } from '@/lib/apiContract';
import { pendingTaskDependencies } from '@/lib/taskDependencies';
import { canDeleteTask, canManageTask } from '@/lib/taskPermissions';
import { apiErrorMessage } from '@/lib/apiErrors';

export default function Board() {
  const [sprints, setSprints] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [tasksSprintId, setTasksSprintId] = useState('');
  const [members, setMembers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [selectedSprint, setSelectedSprint] = useState('');
  const [search, setSearch] = useState('');
  const [cellFilter, setCellFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState(null);
  const [limitedEdit, setLimitedEdit] = useState(false);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [overviewError, setOverviewError] = useState(null);
  const [tasksError, setTasksError] = useState(null);
  const overviewRequestRef = useRef(0);
  const tasksRequestRef = useRef(0);
  const selectedSprintRef = useRef(selectedSprint);
  selectedSprintRef.current = selectedSprint;
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const { toast } = useToast();

  const loadBoard = useCallback(async () => {
    const requestId = ++overviewRequestRef.current;
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const [s, usersRes, p] = await Promise.all([
        db.entities.Sprint.listAll('-created_date'),
        db.functions.invoke('listUsers', {}),
        db.entities.Project.listAll('-created_date')
      ]);
      if (requestId !== overviewRequestRef.current) return;
      const userRows = requireFunctionRows(usersRes, 'users', 'User');
      setSprints(s);
      setMembers(userRows);
      setProjects(p);
      const urlSprint = new URLSearchParams(window.location.search).get('sprint');
      if (urlSprint && s.some(x => x.id === urlSprint)) setSelectedSprint(urlSprint);
      else if (s.length > 0) setSelectedSprint(s[0].id);
    } catch (e) {
      if (requestId !== overviewRequestRef.current) return;
      const message = apiErrorMessage(e, 'Não foi possível carregar o quadro.');
      setOverviewError(message);
      toast({ title: 'Erro ao carregar o quadro', description: message, variant: 'destructive' });
    } finally {
      if (requestId === overviewRequestRef.current) setOverviewLoading(false);
    }
  }, [toast]);

  useEffect(() => { loadBoard(); }, [loadBoard]);

  const loadTasks = useCallback(async ({ notify = true, sprintId = selectedSprint } = {}) => {
    const requestId = ++tasksRequestRef.current;
    if (!sprintId) {
      setTasks([]);
      setTasksSprintId('');
      setTasksError(null);
      setTasksLoading(false);
      return;
    }
    setTasksLoading(true);
    setTasksError(null);
    try {
      const t = await db.entities.Task.filterAll({ sprint_id: sprintId }, '-created_date');
      if (requestId !== tasksRequestRef.current) return;
      setTasks(t);
      setTasksSprintId(sprintId);
    } catch (e) {
      if (requestId !== tasksRequestRef.current) return;
      const message = apiErrorMessage(e, 'Não foi possível carregar as tarefas.');
      setTasksError(message);
      if (notify) toast({ title: 'Erro ao carregar as tarefas', description: message, variant: 'destructive' });
    } finally {
      if (requestId === tasksRequestRef.current) setTasksLoading(false);
    }
  }, [selectedSprint, toast]);

  useEffect(() => { loadTasks(); }, [loadTasks]);

  const canChangeTask = (task) => canManageTask(task, user);

  const onDragEnd = async (result) => {
    const { destination, source, draggableId } = result;
    if (!destination || destination.droppableId === source.droppableId) return;
    const task = tasks.find(t => t.id === draggableId);
    if (!task) return;
    const newStatus = destination.droppableId;
    if (!canChangeTask(task)) {
      toast({ title: 'Sem permissão para mover esta tarefa', description: 'Apenas membros atribuídos ou administradores podem alterar o status.', variant: 'destructive' });
      return;
    }
    const pendingDependencies = pendingTaskDependencies(task, tasks);
    if (newStatus === 'DONE' && pendingDependencies.length > 0) {
      const names = pendingDependencies.map((dependency) => dependency.title || 'tarefa').join(', ');
      toast({
        title: 'Dependências pendentes',
        description: `Conclua primeiro: ${names}`,
        variant: 'destructive',
      });
      return;
    }
    const previousTask = task;
    const completedDate = newStatus === 'DONE' ? todayInAppTz() : '';
    setTasks(ts => ts.map(t => t.id === task.id ? { ...t, status: newStatus, completed_date: completedDate } : t));
    const payload = { status: newStatus, completed_date: completedDate };
    try {
      const response = await db.functions.invoke('saveTask', { action: 'update', id: task.id, patch: payload });
      const savedTask = response?.data?.task;
      if (savedTask?.id) {
        setTasks(ts => ts.map(t => t.id === savedTask.id ? { ...t, ...savedTask } : t));
      }
      // Invalida imediatamente respostas GET anteriores. A reconciliação pode
      // ser concluída antes do registro de atividade sem permitir que uma
      // carga antiga reverta o status já persistido.
      const reconciliation = loadTasks({ notify: false, sprintId: selectedSprintRef.current });
      try {
        await db.entities.TaskActivity.create({
          task_id: task.id, task_title: task.title,
          user_id: user.id, user_name: user.full_name || user.email,
          action: 'moved', from_status: source.droppableId, to_status: newStatus,
        });
      } catch (e) {
        toast({
          title: 'Tarefa movida; atividade não registrada',
          description: e?.message || 'Não foi possível salvar o histórico da tarefa.',
          variant: 'destructive',
        });
      }
      await reconciliation;
    } catch (e) {
      setTasks(ts => ts.map(t => t.id === task.id ? previousTask : t));
      toast({
        title: 'Não foi possível mover a tarefa',
        description: e?.message || 'O status anterior foi restaurado.',
        variant: 'destructive',
      });
      await loadTasks({ notify: false, sprintId: selectedSprintRef.current });
    }
  };

  const handleSave = async (payload) => {
    if (editingTask) {
      const response = await db.functions.invoke('saveTask', { action: 'update', id: editingTask.id, patch: payload });
      const savedTask = response?.data?.task;
      if (savedTask?.id) {
        setTasks(ts => ts.map(t => t.id === savedTask.id ? { ...t, ...savedTask } : t));
      }
      const reconciliation = loadTasks({ notify: false, sprintId: selectedSprintRef.current });
      if (payload.status && payload.status !== editingTask.status) {
        try {
          await db.entities.TaskActivity.create({
            task_id: editingTask.id, task_title: payload.title || editingTask.title,
            user_id: user.id, user_name: user.full_name || user.email,
            action: 'moved', from_status: editingTask.status, to_status: payload.status,
          });
        } catch (e) {
          toast({
            title: 'Tarefa salva; atividade não registrada',
            description: e?.message || 'Não foi possível salvar o histórico da tarefa.',
            variant: 'destructive',
          });
        }
      }
      await reconciliation;
    } else {
      const res = await db.functions.invoke('saveTask', { action: 'create', data: payload });
      const created = res?.data?.task;
      if (!created?.id) throw new Error('A API não confirmou o identificador da tarefa criada.');
      const reconciliation = loadTasks({ notify: false, sprintId: selectedSprintRef.current });
      try {
        await db.entities.TaskActivity.create({
          task_id: created.id, task_title: payload.title,
          user_id: user.id, user_name: user.full_name || user.email,
          action: 'created',
        });
      } catch (e) {
        toast({
          title: 'Tarefa criada; atividade não registrada',
          description: e?.message || 'Não foi possível salvar o histórico da tarefa.',
          variant: 'destructive',
        });
      }
      await reconciliation;
    }
  };

  const handleDelete = async (task) => {
    try {
      await db.entities.Task.delete(task.id);
      setModalOpen(false);
      await loadTasks();
    } catch (e) {
      toast({ title: 'Não foi possível excluir a tarefa', description: apiErrorMessage(e), variant: 'destructive' });
      throw e;
    }
  };

  const handleDuplicate = async (task) => {
    if (!task) return;
    try {
      const { id, created_date, updated_date, created_by_id, attachments, ...rest } = task;
      await db.functions.invoke('saveTask', { action: 'create', data: { ...rest, title: `${task.title} (cópia)`, status: 'BACKLOG', completed_date: '' } });
      setModalOpen(false);
      await loadTasks();
    } catch (e) {
      toast({ title: 'Não foi possível duplicar a tarefa', description: apiErrorMessage(e), variant: 'destructive' });
      throw e;
    }
  };

  const openNew = () => { setEditingTask(null); setLimitedEdit(false); setModalOpen(true); };
  const openEdit = (task) => { setEditingTask(task); setLimitedEdit(!isAdmin); setModalOpen(true); };

  const visibleTasks = tasksSprintId === selectedSprint ? tasks : [];
  const filtered = visibleTasks.filter(t => {
    const title = String(t.title || '').toLowerCase();
    if (search && !title.includes(search.toLowerCase()) && !(t.project || '').toLowerCase().includes(search.toLowerCase())) return false;
    if (cellFilter !== 'all' && t.cell !== cellFilter) return false;
    return true;
  });

  const byStatus = (status) => filtered.filter(t => t.status === status);
  const memberMap = Object.fromEntries(members.map(m => [m.id, m]));

  if (overviewLoading && sprints.length === 0) {
    return <div className="flex items-center justify-center h-full"><div className="w-8 h-8 border-4 border-slate-200 border-t-[#4A7BC7] rounded-full animate-spin" /></div>;
  }

  if (overviewError && sprints.length === 0) {
    return (
      <div className="p-8 max-w-2xl mx-auto text-center">
        <p className="text-sm text-destructive mb-3">{overviewError}</p>
        <Button variant="outline" onClick={loadBoard}>Tentar novamente</Button>
      </div>
    );
  }

  if (sprints.length === 0) {
    return (
      <div className="p-8 flex flex-col items-center justify-center h-full text-center text-muted-foreground">
        <p className="mb-2">Você precisa criar uma sprint primeiro.</p>
        {isAdmin && <Button onClick={() => window.location.href = '/sprints'}>Ir para Sprints</Button>}
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="px-6 lg:px-8 py-4 bg-white border-b border-border flex-shrink-0">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-xl font-bold text-foreground tracking-tight">Quadro da Sprint</h1>
            <p className="text-xs text-muted-foreground mt-0.5">Arraste cartões entre as colunas para mudar o status</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <Search className="w-4 h-4 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar..."
                className="pl-8 w-44 h-9" />
            </div>
            <Select value={selectedSprint} onValueChange={setSelectedSprint}>
              <SelectTrigger className="w-48 h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                {sprints.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={cellFilter} onValueChange={setCellFilter}>
              <SelectTrigger className="w-44 h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas as células</SelectItem>
                {CELL_OPTIONS.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
              </SelectContent>
            </Select>
            {isAdmin && (
              <Button onClick={openNew} className="h-9 bg-[#4A7BC7] hover:bg-[#2D5FA0]">
                <Plus className="w-4 h-4 mr-1" /> Nova
              </Button>
            )}
          </div>
        </div>
      </div>

      {(overviewError || tasksError) && (
        <div className="px-6 lg:px-8 py-3 border-b border-destructive/30 bg-destructive/5 flex items-center justify-between gap-3 text-sm text-destructive">
          <span>{overviewError || tasksError}</span>
          <Button type="button" variant="outline" size="sm" onClick={overviewError ? loadBoard : loadTasks}>
            Tentar novamente
          </Button>
        </div>
      )}

      {tasksLoading && (
        <div className="px-6 lg:px-8 py-2 bg-white border-b border-border flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Carregando tarefas…
        </div>
      )}

      {/* Board */}
      <div className="flex-1 overflow-x-auto p-6 bg-[#F9FAFB]">
        <DragDropContext onDragEnd={onDragEnd}>
          <div className="flex gap-4 min-w-max h-full">
            {STATUS_COLUMNS.map(status => {
              const col = STATUS_COLORS[status];
              const items = byStatus(status);
              return (
                <div key={status} className="w-72 flex-shrink-0 flex flex-col">
                  <div className="flex items-center justify-between px-1 mb-3">
                    <div className="flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full ${col.dot}`} />
                      <span className="text-sm font-semibold text-foreground">{STATUS_LABELS[status]}</span>
                    </div>
                    <span className="text-xs text-muted-foreground bg-white px-2 py-0.5 rounded-full border border-border">{items.length}</span>
                  </div>
                  <Droppable droppableId={status}>
                    {(provided, snapshot) => (
                      <div ref={provided.innerRef} {...provided.droppableProps}
                        className={`flex-1 rounded-xl p-2 space-y-2.5 transition-colors ${snapshot.isDraggingOver ? 'bg-[#4A7BC7]/5' : 'bg-slate-100/50'}`}>
                        {items.map((task, idx) => (
                          <Draggable key={task.id} draggableId={task.id} index={idx} isDragDisabled={!canChangeTask(task)}>
                            {(p, s) => (
                              <div ref={p.innerRef} {...p.draggableProps} {...p.dragHandleProps}
                                style={{ ...p.draggableProps.style }}>
                                <TaskCard task={task} owners={getOwnerIds(task).map(id => memberMap[id]).filter(Boolean)} onClick={() => openEdit(task)} dependenciesCount={Array.isArray(task.dependencies) ? task.dependencies.length : 0} />
                              </div>
                            )}
                          </Draggable>
                        ))}
                        {provided.placeholder}
                        {items.length === 0 && !tasksError && (
                          <div className="text-center text-xs text-muted-foreground py-6">Solte tarefas aqui</div>
                        )}
                      </div>
                    )}
                  </Droppable>
                </div>
              );
            })}
          </div>
        </DragDropContext>
      </div>

      <TaskModal open={modalOpen} onClose={() => setModalOpen(false)} onSave={handleSave} onDelete={handleDelete}
        onDuplicate={handleDuplicate} onOpenTask={(t) => openEdit(t)} onLinkChanged={loadTasks}
        limitedEdit={limitedEdit}
        workflowEdit={Boolean(editingTask && !isAdmin && canChangeTask(editingTask))}
        canDeleteTask={canDeleteTask(editingTask, user)}
        task={editingTask} members={members} sprints={sprints} projects={projects} defaultSprintId={selectedSprint}
        allTasks={visibleTasks} />
    </div>
  );
}