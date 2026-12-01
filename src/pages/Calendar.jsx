import { db } from '@/api/client';
import React, { useState, useEffect, useMemo, useRef } from 'react';

import { useAuth } from '@/lib/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Calendar as CalIcon, Plus, ChevronLeft, ChevronRight, Trash2, MapPin, Clock, Loader2 } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { useToast } from '@/components/ui/use-toast';
import { fromDateTimeInput, toDateTimeInput, formatTime, formatWeekdayDate, appDateKey, localDateKey } from '@/lib/datetime';
import { meetingInviteQueueNotice, readEmailQueueResult } from '@/lib/emailQueue';
import { requireFunctionRows } from '@/lib/apiContract';
import { apiErrorMessage } from '@/lib/apiErrors';

const TYPE_LABELS = {
  reuniao: 'Reunião', cerimonia: 'Cerimônia', teste: 'Teste',
  entrega: 'Entrega', campo: 'Campo', outro: 'Outro'
};
const TYPE_COLORS = {
  reuniao: 'bg-blue-500', cerimonia: 'bg-violet-500', teste: 'bg-amber-500',
  entrega: 'bg-emerald-500', campo: 'bg-orange-500', outro: 'bg-slate-500'
};

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export default function Calendar() {
  const { user } = useAuth();
  const [meetings, setMeetings] = useState([]);
  const [projects, setProjects] = useState([]);
  const [users, setUsers] = useState([]);
  const [current, setCurrent] = useState(new Date());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({
    title: '', description: '', start_datetime: '', end_datetime: '',
    type: 'reuniao', project_id: '', location: '', attendees: []
  });
  const requestRef = useRef(0);
  const { toast } = useToast();

  const load = async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    try {
      const [m, p, usersRes] = await Promise.all([
        db.entities.Meeting.listAll('-created_date'),
        db.entities.Project.listAll('-created_date'),
        db.functions.invoke('listUsers', {})
      ]);
      if (requestId !== requestRef.current) return;
      const userRows = requireFunctionRows(usersRes, 'users', 'User');
      setMeetings(m);
      setProjects(p);
      setUsers(userRows);
      setLoadError(null);
    } catch (e) {
      if (requestId !== requestRef.current) return;
      const message = apiErrorMessage(e, 'Não foi possível carregar a agenda.');
      setLoadError(message);
      toast({ title: 'Erro ao carregar', description: message, variant: 'destructive' });
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const year = current.getFullYear();
  const month = current.getMonth();
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const startWeekday = firstDay.getDay();
  const daysInMonth = lastDay.getDate();

  const days = useMemo(() => {
    const arr = [];
    for (let i = 0; i < startWeekday; i++) arr.push(null);
    for (let d = 1; d <= daysInMonth; d++) arr.push(new Date(year, month, d));
    return arr;
  }, [year, month, startWeekday, daysInMonth]);

  const meetingsByDay = useMemo(() => {
    const map = {};
    meetings.forEach(m => {
      if (!m.start_datetime) return;
      const key = appDateKey(m.start_datetime);
      if (!key) return;
      if (!map[key]) map[key] = [];
      map[key].push(m);
    });
    return map;
  }, [meetings]);

  const today = new Date();
  const isToday = (d) => d && d.getDate() === today.getDate() && d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear();

  const openNew = (date) => {
    const d = date || new Date();
    const dt = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T09:00`;
    setEditing(null);
    setForm({ title: '', description: '', start_datetime: dt, end_datetime: '', type: 'reuniao', project_id: '', location: '', attendees: [] });
    setModalOpen(true);
  };

  const canManageMeeting = (meeting) => user?.role === 'admin' || meeting?.created_by_id === user?.id;

  const openEdit = (m) => {
    setEditing(m);
    setForm({
      title: m.title || '', description: m.description || '',
      start_datetime: toDateTimeInput(m.start_datetime),
      end_datetime: toDateTimeInput(m.end_datetime),
      type: m.type || 'reuniao', project_id: m.project_id || '', location: m.location || '',
      attendees: m.attendees || []
    });
    setModalOpen(true);
  };

  const save = async () => {
    if (!form.title.trim() || !form.start_datetime || saving) return;
    if (editing && !canManageMeeting(editing)) {
      toast({ title: 'Sem permissão', description: 'Apenas o criador da reunião ou um administrador pode editá-la.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        start_datetime: fromDateTimeInput(form.start_datetime),
        end_datetime: form.end_datetime ? fromDateTimeInput(form.end_datetime) : null,
        created_by_name: user.full_name || user.email,
      };
      const savedMeeting = editing
        ? await db.entities.Meeting.update(editing.id, payload)
        : await db.entities.Meeting.create(payload);
      if (!savedMeeting?.id) {
        throw new Error('A API não confirmou o identificador da reunião salva.');
      }
      if (form.attendees && form.attendees.length > 0) {
        try {
          const notificationResult = await db.functions.invoke('notifyMeetingAttendees', {
            meeting_id: savedMeeting.id,
          });
          const queue = readEmailQueueResult(notificationResult);
          toast(meetingInviteQueueNotice(queue));
        } catch (e) {
          toast({
            title: 'Reunião salva; convites não enfileirados',
            description: apiErrorMessage(e, 'Não foi possível notificar os participantes.'),
            variant: 'destructive',
          });
        }
      }
      setModalOpen(false);
      await load();
    } catch (e) {
      toast({ title: 'Erro ao salvar', description: apiErrorMessage(e, 'Não foi possível salvar a reunião.'), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (m) => {
    if (!m || !canManageMeeting(m)) {
      toast({ title: 'Sem permissão', description: 'Apenas o criador da reunião ou um administrador pode excluí-la.', variant: 'destructive' });
      return;
    }
    if (!confirm(`Excluir "${m.title}"?`)) return;
    try {
      await db.entities.Meeting.delete(m.id);
      setModalOpen(false);
      await load();
    } catch (e) {
      toast({ title: 'Erro ao excluir', description: apiErrorMessage(e, 'Não foi possível excluir a reunião.'), variant: 'destructive' });
    }
  };

  const monthName = current.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

  // Upcoming meetings (next 7 days)
  const upcoming = meetings
    .filter(m => m.start_datetime && new Date(m.start_datetime) >= new Date(today.getFullYear(), today.getMonth(), today.getDate()))
    .sort((a, b) => new Date(a.start_datetime) - new Date(b.start_datetime))
    .slice(0, 8);
  const meetingReadOnly = Boolean(editing && !canManageMeeting(editing));

  return (
    <div className="p-6 lg:p-8 max-w-[1200px] mx-auto">
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight">Agenda</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Reuniões, cerimônias, testes e atividades de campo</p>
        </div>
        {user?.role === 'admin' && <Button onClick={() => openNew()} className="bg-[#4A7BC7] hover:bg-[#2D5FA0]">
          <Plus className="w-4 h-4 mr-1" /> Novo evento
        </Button>}
      </div>

      {loading && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-border bg-white px-4 py-3 text-sm text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" /> Carregando a agenda…
        </div>
      )}
      {!loading && loadError && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          <span>Não foi possível carregar a agenda: {loadError}</span>
          <Button type="button" variant="outline" size="sm" onClick={load}>Tentar novamente</Button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Calendar grid */}
        <div className="lg:col-span-2 bg-white rounded-xl border border-border p-4">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-foreground capitalize">{monthName}</h2>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon" onClick={() => setCurrent(new Date(year, month - 1, 1))}>
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setCurrent(new Date())}>Hoje</Button>
              <Button variant="ghost" size="icon" onClick={() => setCurrent(new Date(year, month + 1, 1))}>
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1 mb-1">
            {WEEKDAYS.map(d => (
              <div key={d} className="text-center text-[11px] font-medium text-muted-foreground py-1">{d}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {days.map((d, i) => {
              if (!d) return <div key={i} />;
              const dayMeetings = meetingsByDay[localDateKey(d)] || [];
              return (
                <div key={i} onClick={() => openNew(d)}
                  className={`min-h-[64px] p-1 rounded-lg border cursor-pointer hover:bg-muted/40 transition-colors ${
                    isToday(d) ? 'bg-[#4A7BC7]/5 border-[#4A7BC7]/30' : 'border-transparent'
                  }`}>
                  <div className={`text-xs mb-1 ${isToday(d) ? 'font-bold text-[#4A7BC7]' : 'text-muted-foreground'}`}>
                    {d.getDate()}
                  </div>
                  <div className="space-y-0.5">
                    {dayMeetings.slice(0, 3).map(m => (
                      <div key={m.id} onClick={(e) => { e.stopPropagation(); openEdit(m); }}
                        className={`text-[10px] text-white px-1 py-0.5 rounded truncate ${TYPE_COLORS[m.type] || 'bg-slate-500'}`}>
                        {formatTime(m.start_datetime)} {m.title}
                      </div>
                    ))}
                    {dayMeetings.length > 3 && (
                      <div className="text-[10px] text-muted-foreground px-1">+{dayMeetings.length - 3} mais</div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Upcoming list */}
        <div className="bg-white rounded-xl border border-border p-4">
          <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#4A7BC7]" /> Próximos eventos
          </h2>
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" /> Carregando eventos…
            </div>
          ) : loadError ? (
            <p className="text-xs text-destructive text-center py-8">Os eventos não puderam ser carregados.</p>
          ) : upcoming.length === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-8">Nenhum evento próximo.</p>
          ) : (
            <div className="space-y-2 max-h-[500px] overflow-y-auto">
              {upcoming.map(m => {
                const proj = projects.find(p => p.id === m.project_id);
                return (
                  <div key={m.id} className="p-3 rounded-lg border border-border hover:shadow-sm transition-shadow group">
                    <div className="flex items-start gap-2">
                      <div className={`w-2 h-2 rounded-full mt-1.5 flex-shrink-0 ${TYPE_COLORS[m.type] || 'bg-slate-500'}`} />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-foreground truncate">{m.title}</p>
                        <p className="text-[11px] text-muted-foreground mt-0.5">
                          {formatWeekdayDate(m.start_datetime)} às {formatTime(m.start_datetime)}
                        </p>
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          <span className="text-[10px] text-muted-foreground">{TYPE_LABELS[m.type]}</span>
                          {proj && <span className="text-[10px] px-1.5 py-0.5 rounded-full" style={{ backgroundColor: `${proj.color || '#4A7BC7'}15`, color: proj.color || '#4A7BC7' }}>{proj.name}</span>}
                        </div>
                        {m.location && (
                          <p className="text-[11px] text-muted-foreground mt-1 flex items-center gap-1">
                            <MapPin className="w-3 h-3" /> {m.location}
                          </p>
                        )}
                      </div>
                      <button onClick={() => openEdit(m)} className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-muted text-muted-foreground transition-opacity">
                        <CalIcon className="w-3.5 h-3.5" />
                      </button>
                      {canManageMeeting(m) && (
                        <button onClick={() => remove(m)} className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-red-50 text-muted-foreground hover:text-red-600 transition-opacity">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="grid-cols-1 max-w-xl w-[95vw] max-h-[92vh] p-5 gap-3 overflow-hidden">
          <DialogHeader><DialogTitle>{editing ? 'Editar evento' : 'Novo evento'}</DialogTitle></DialogHeader>
          <div className="space-y-2 py-0.5 min-w-0">
            <div className="min-w-0">
              <Label className="text-xs mb-1 block">Título *</Label>
              <Input value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} placeholder="Ex: Reunião de planejamento" className="h-8 text-sm" disabled={meetingReadOnly} />
            </div>
            <div className="grid grid-cols-2 gap-2.5 min-w-0">
              <div className="min-w-0">
                <Label className="text-xs mb-1 block">Início *</Label>
                <Input type="datetime-local" value={form.start_datetime} onChange={e => setForm(f => ({ ...f, start_datetime: e.target.value }))} className="h-8 text-sm px-2 min-w-0" disabled={meetingReadOnly} />
              </div>
              <div className="min-w-0">
                <Label className="text-xs mb-1 block">Fim</Label>
                <Input type="datetime-local" value={form.end_datetime} onChange={e => setForm(f => ({ ...f, end_datetime: e.target.value }))} className="h-8 text-sm px-2 min-w-0" disabled={meetingReadOnly} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5 min-w-0">
              <div className="min-w-0">
                <Label className="text-xs mb-1 block">Tipo</Label>
                <Select value={form.type} onValueChange={v => setForm(f => ({ ...f, type: v }))} disabled={meetingReadOnly}>
                  <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(TYPE_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0">
                <Label className="text-xs mb-1 block">Projeto</Label>
                <Select value={form.project_id || 'none'} onValueChange={v => setForm(f => ({ ...f, project_id: v === 'none' ? '' : v }))} disabled={meetingReadOnly}>
                  <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="Sem projeto" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Sem projeto</SelectItem>
                    {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="min-w-0">
              <Label className="text-xs mb-1 block">Local / Link</Label>
              <Input value={form.location} onChange={e => setForm(f => ({ ...f, location: e.target.value }))} placeholder="Ex: Sala 3, Meet, Zoom..." className="h-8 text-sm" disabled={meetingReadOnly} />
            </div>
            <div className="min-w-0">
              <Label className="text-xs mb-1 block">Descrição</Label>
              <Textarea value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} rows={1} className="text-sm min-h-[34px]" disabled={meetingReadOnly} />
            </div>
            <div className="min-w-0">
              <Label className="text-xs mb-1 block">Convidados</Label>
              <p className="text-[11px] text-muted-foreground mb-1">Ao salvar, os convites das pessoas selecionadas entram na fila de envio por e-mail.</p>
              <div className="max-h-[88px] overflow-y-auto border border-border rounded-lg p-1.5 space-y-0">
                {users.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-2 text-center">Nenhum membro disponível.</p>
                ) : users.map(u => (
                  <label key={u.id} className="flex items-center gap-2 py-0.5 px-1 rounded hover:bg-muted cursor-pointer">
                    <Checkbox
                      checked={form.attendees.includes(u.id)}
                      onCheckedChange={v => setForm(f => ({ ...f, attendees: v ? [...f.attendees, u.id] : f.attendees.filter(id => id !== u.id) }))}
                      disabled={meetingReadOnly}
                    />
                    <div className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-semibold text-white flex-shrink-0" style={{ backgroundColor: u.color || '#4A7BC7' }}>
                      {u.initials || (u.full_name || u.email || '?').slice(0, 2).toUpperCase()}
                    </div>
                    <span className="text-sm text-foreground truncate">{u.full_name || u.email}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter>
            {editing && canManageMeeting(editing) && <Button variant="destructive" onClick={() => remove(editing)} className="mr-auto"><Trash2 className="w-4 h-4 mr-1" /> Excluir</Button>}
            <Button variant="outline" onClick={() => setModalOpen(false)}>{meetingReadOnly ? 'Fechar' : 'Cancelar'}</Button>
            {!meetingReadOnly && (
              <Button onClick={save} disabled={saving || !form.title.trim() || !form.start_datetime} className="bg-[#4A7BC7] hover:bg-[#2D5FA0]">
                {saving && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}
                {saving ? 'Salvando…' : 'Salvar'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
