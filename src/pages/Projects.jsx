import { db } from '@/api/client';
import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Plus, Pencil, Trash2, FolderKanban, ChevronRight, Calendar } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/lib/AuthContext';
import { formatDateOnly } from '@/lib/datetime';
import { useToast } from '@/components/ui/use-toast';
import { requireFunctionRows } from '@/lib/apiContract';
import { apiErrorMessage } from '@/lib/apiErrors';

const COLORS = ['#4A7BC7', '#10B981', '#F59E0B', '#EC4899', '#8B5CF6', '#06B6D4', '#EF4444'];

export default function Projects() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [projects, setProjects] = useState([]);
  const [sprints, setSprints] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [users, setUsers] = useState([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ name: '', description: '', color: '#4A7BC7', start_date: '', end_date: '', members: [] });
  const [cellFilter, setCellFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const requestRef = useRef(0);
  const { toast } = useToast();

  const load = async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const [p, s, t, usersRes] = await Promise.all([
        db.entities.Project.listAll('-created_date'),
        db.entities.Sprint.listAll('-created_date'),
        db.entities.Task.listAll('-created_date'),
        db.functions.invoke('listUsers', {})
      ]);
      if (requestId !== requestRef.current) return;
      const userRows = requireFunctionRows(usersRes, 'users', 'User');
      setProjects(p);
      setSprints(s);
      setTasks(t);
      setUsers(userRows);
    } catch (e) {
      if (requestId !== requestRef.current) return;
      const message = apiErrorMessage(e, 'Não foi possível carregar os projetos.');
      setLoadError(message);
      toast({ title: 'Erro ao carregar os projetos', description: message, variant: 'destructive' });
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const openNew = () => { setEditing(null); setForm({ name: '', description: '', color: '#4A7BC7', start_date: '', end_date: '', members: [] }); setModalOpen(true); };
  const openEdit = (p) => { setEditing(p); setForm({ name: p.name, description: p.description || '', color: p.color || '#4A7BC7', start_date: p.start_date || '', end_date: p.end_date || '', members: p.members || [] }); setModalOpen(true); };

  const save = async () => {
    if (!form.name.trim()) return;
    try {
      if (editing) await db.entities.Project.update(editing.id, form);
      else await db.entities.Project.create(form);
      setModalOpen(false);
      await load();
    } catch (e) {
      toast({ title: 'Não foi possível salvar o projeto', description: apiErrorMessage(e), variant: 'destructive' });
    }
  };

  const remove = async (p) => {
    const hasSprints = sprints.some(s => s.project_id === p.id);
    if (hasSprints) { alert('Este projeto possui sprints vinculadas. Mova ou exclua as sprints primeiro.'); return; }
    if (!confirm(`Excluir o projeto "${p.name}"?`)) return;
    try {
      await db.entities.Project.delete(p.id);
      await load();
    } catch (e) {
      toast({ title: 'Não foi possível excluir o projeto', description: apiErrorMessage(e), variant: 'destructive' });
    }
  };

  const allCells = [...new Set(users.flatMap(u => u.cells || []))].sort();
  const filteredProjects = cellFilter === 'all' ? projects : projects.filter(p => {
    const memberIds = p.members || [];
    return memberIds.some(mid => {
      const mu = users.find(u => u.id === mid);
      return mu && (mu.cells || []).includes(cellFilter);
    });
  });

  return (
    <div className="p-6 lg:p-8 max-w-[1200px] mx-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight">Projetos</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Agrupe sprints por projeto e acompanhe o desempenho</p>
        </div>
        {isAdmin && (
          <Button onClick={openNew} className="bg-[#4A7BC7] hover:bg-[#2D5FA0]">
            <Plus className="w-4 h-4 mr-1" /> Novo Projeto
          </Button>
        )}
      </div>

      {allCells.length > 0 && (
        <div className="flex items-center gap-2 mb-4">
          <span className="text-xs text-muted-foreground">Filtrar por célula:</span>
          <Select value={cellFilter} onValueChange={setCellFilter}>
            <SelectTrigger className="w-48 h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas as células</SelectItem>
              {allCells.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}
      {loading ? (
        <div className="flex items-center justify-center py-20"><div className="w-8 h-8 border-4 border-slate-200 border-t-[#4A7BC7] rounded-full animate-spin" /></div>
      ) : loadError ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <p className="text-sm text-destructive mb-3">{loadError}</p>
          <Button variant="outline" onClick={load}>Tentar novamente</Button>
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center text-muted-foreground">
          <FolderKanban className="w-10 h-10 mb-3 opacity-40" />
          {projects.length > 0 ? (
            <><p>Nenhum projeto nesta célula.</p><p className="text-xs mt-1">Selecione “Todas as células” para ver os demais projetos.</p></>
          ) : (
            <><p>{isAdmin ? 'Nenhum projeto criado ainda.' : 'Você ainda não foi adicionado a nenhum projeto.'}</p><p className="text-xs mt-1">{isAdmin ? 'Crie um projeto e vincule sprints a ele.' : 'Solicite acesso ao administrador.'}</p></>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredProjects.map(p => {
            const projSprints = sprints.filter(s => s.project_id === p.id);
            const sprintIds = new Set(projSprints.map(s => s.id));
            const projTasks = tasks.filter(t => sprintIds.has(t.sprint_id));
            const done = projTasks.filter(t => t.status === 'DONE').length;
            const progress = projTasks.length > 0 ? Math.round((done / projTasks.length) * 100) : 0;
            return (
              <div key={p.id} className="relative bg-white rounded-xl border border-border p-5 hover:shadow-md transition-shadow group">
                <div className="flex items-start justify-between mb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ backgroundColor: (p.color || '#4A7BC7') + '22' }}>
                      <FolderKanban className="w-5 h-5" style={{ color: p.color || '#4A7BC7' }} />
                    </div>
                    <div>
                      <h3 className="font-semibold text-foreground group-hover:text-[#2D5FA0] transition-colors">{p.name}</h3>
                      {p.start_date && (
                        <span className="flex items-center gap-1 text-[11px] text-muted-foreground mt-0.5">
                          <Calendar className="w-3 h-3" />{formatDateOnly(p.start_date)}
                        </span>
                      )}
                    </div>
                  </div>
                  {isAdmin && (
                    <div className="relative z-10 flex gap-1">
                      <button type="button" aria-label={`Editar projeto ${p.name}`} onClick={() => openEdit(p)} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors">
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" aria-label={`Excluir projeto ${p.name}`} onClick={() => remove(p)} className="p-1.5 rounded-lg hover:bg-red-50 text-muted-foreground hover:text-red-600 transition-colors">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
                {p.description && <p className="text-xs text-muted-foreground mb-3 line-clamp-2">{p.description}</p>}
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="text-muted-foreground">{projSprints.length} sprints · {projTasks.length} tarefas</span>
                  <span className="text-emerald-600 font-medium">{progress}% concluído</span>
                </div>
                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden mb-3">
                  <div className="h-full rounded-full" style={{ width: `${progress}%`, backgroundColor: p.color || '#4A7BC7' }} />
                </div>
                <Link to={`/projects/${p.id}`} aria-label={`Ver detalhes de ${p.name}`}
                  className="flex items-center justify-end text-xs text-[#4A7BC7] font-medium after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
                  Ver detalhes <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{editing ? 'Editar projeto' : 'Novo projeto'}</DialogTitle></DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label className="text-xs">Nome *</Label>
              <Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="Ex: Mekhos" />
            </div>
            <div>
              <Label className="text-xs">Descrição</Label>
              <Textarea value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} rows={2} placeholder="Breve descrição do projeto" />
            </div>
            <div>
              <Label className="text-xs">Cor</Label>
              <div className="flex gap-2 flex-wrap">
                {COLORS.map(c => (
                  <button key={c} type="button" onClick={() => setForm(f => ({ ...f, color: c }))}
                    className={`w-7 h-7 rounded-full transition-transform ${form.color === c ? 'ring-2 ring-offset-2 ring-foreground scale-110' : ''}`}
                    style={{ backgroundColor: c }} />
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Data de início</Label>
                <Input type="date" value={form.start_date} onChange={e => setForm(f => ({ ...f, start_date: e.target.value }))} />
              </div>
              <div>
                <Label className="text-xs">Data de fim</Label>
                <Input type="date" value={form.end_date} onChange={e => setForm(f => ({ ...f, end_date: e.target.value }))} />
              </div>
            </div>
            <div>
              <Label className="text-xs">Membros do projeto</Label>
              <p className="text-[11px] text-muted-foreground mb-2">Membros selecionados verão este projeto</p>
              <div className="max-h-40 overflow-y-auto border border-border rounded-lg p-2 space-y-0.5">
                {users.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-2 text-center">Nenhum membro disponível.</p>
                ) : users.map(u => (
                  <label key={u.id} className="flex items-center gap-2 py-1 px-1 rounded hover:bg-muted cursor-pointer">
                    <Checkbox
                      checked={form.members.includes(u.id)}
                      onCheckedChange={v => setForm(f => ({ ...f, members: v ? [...f.members, u.id] : f.members.filter(id => id !== u.id) }))}
                    />
                    <div className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-semibold text-white" style={{ backgroundColor: u.color || '#4A7BC7' }}>
                      {u.initials || (u.full_name || u.email || '?').slice(0, 2).toUpperCase()}
                    </div>
                    <span className="text-sm text-foreground">{u.full_name || u.email}</span>
                    {u.role === 'admin' && <span className="text-[10px] text-[#4A7BC7] font-medium">admin</span>}
                  </label>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancelar</Button>
            <Button onClick={save} disabled={!form.name.trim()} className="bg-[#4A7BC7] hover:bg-[#2D5FA0]">Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
