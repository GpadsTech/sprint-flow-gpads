import { useEffect, useState, useRef } from 'react';
import { db } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { useToast } from '@/components/ui/use-toast';
import { apiErrorMessage } from '@/lib/apiErrors';

const emptyForm = { name: '', project_id: '', start_date: '', end_date: '', goal: '', status: 'planejamento' };

export default function Sprints() {
  const [sprints, setSprints] = useState([]);
  const [projects, setProjects] = useState([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const requestRef = useRef(0);
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const { toast } = useToast();
  const load = async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const [sprintRows, projectRows] = await Promise.all([db.entities.Sprint.listAll('-created_date'), db.entities.Project.listAll('-created_date')]);
      if (requestId !== requestRef.current) return;
      setSprints(sprintRows); setProjects(projectRows);
    } catch (e) {
      if (requestId !== requestRef.current) return;
      const message = apiErrorMessage(e, 'Não foi possível carregar as sprints.');
      setLoadError(message);
      toast({ title: 'Erro ao carregar as sprints', description: message, variant: 'destructive' });
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);
  const edit = (sprint) => { setEditing(sprint); setForm({ ...emptyForm, ...sprint }); setOpen(true); };
  const save = async () => {
    if (!form.name.trim()) return;
    try {
      if (editing) await db.entities.Sprint.update(editing.id, form); else await db.entities.Sprint.create(form);
      setOpen(false); setEditing(null); setForm(emptyForm); await load();
    } catch (e) {
      toast({ title: 'Não foi possível salvar a sprint', description: apiErrorMessage(e), variant: 'destructive' });
    }
  };
  const remove = async (sprint) => {
    if (!confirm(`Excluir a sprint "${sprint.name}"?`)) return;
    try {
      await db.entities.Sprint.delete(sprint.id);
      await load();
    } catch (e) {
      toast({ title: 'Não foi possível excluir a sprint', description: apiErrorMessage(e), variant: 'destructive' });
    }
  };
  return (
    <div className="p-6 lg:p-8 max-w-5xl mx-auto">
      <div className="flex items-center justify-between mb-6"><div><h1 className="text-2xl font-bold">Sprints</h1><p className="text-sm text-muted-foreground">Planejamento e acompanhamento das sprints</p></div>{isAdmin && <Button onClick={() => { setEditing(null); setForm(emptyForm); setOpen(true); }}><Plus className="w-4 h-4 mr-1" />Nova sprint</Button>}</div>
      {loading ? (
        <div className="flex items-center justify-center py-20"><div className="w-8 h-8 border-4 border-slate-200 border-t-[#4A7BC7] rounded-full animate-spin" /></div>
      ) : loadError ? (
        <div className="flex flex-col items-center justify-center py-20 text-center"><p className="text-sm text-destructive mb-3">{loadError}</p><Button variant="outline" onClick={load}>Tentar novamente</Button></div>
      ) : sprints.length === 0 ? (
        <div className="py-20 text-center text-sm text-muted-foreground">Nenhuma sprint criada.</div>
      ) : (
        <div className="grid gap-3">
          {sprints.map((sprint) => <div key={sprint.id} className="bg-card border rounded-xl p-4 flex items-center justify-between"><div><h2 className="font-semibold">{sprint.name}</h2><p className="text-xs text-muted-foreground">{projects.find((project) => project.id === sprint.project_id)?.name || 'Sem projeto'} · {sprint.start_date || '—'} a {sprint.end_date || '—'}</p></div>{isAdmin && <div className="flex gap-1"><Button variant="ghost" size="icon" onClick={() => edit(sprint)} aria-label={`Editar ${sprint.name}`}><Pencil className="w-4 h-4" /></Button><Button variant="ghost" size="icon" onClick={() => remove(sprint)} aria-label={`Excluir ${sprint.name}`}><Trash2 className="w-4 h-4" /></Button></div>}</div>)}
        </div>
      )}
      <Dialog open={open} onOpenChange={setOpen}><DialogContent><DialogHeader><DialogTitle>{editing ? 'Editar sprint' : 'Nova sprint'}</DialogTitle></DialogHeader><div className="space-y-3"><Input placeholder="Nome" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /><select className="w-full border rounded-md p-2 bg-background" value={form.project_id} onChange={(e) => setForm({ ...form, project_id: e.target.value })}><option value="">Sem projeto</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select><div className="grid grid-cols-2 gap-3"><Input type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} /><Input type="date" value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} /></div><Textarea placeholder="Objetivo" value={form.goal} onChange={(e) => setForm({ ...form, goal: e.target.value })} /></div><DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Cancelar</Button><Button onClick={save}>Salvar</Button></DialogFooter></DialogContent></Dialog>
    </div>
  );
}
