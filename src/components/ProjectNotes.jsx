import { db } from '@/api/client';
import React, { useState, useEffect, useRef } from 'react';

import { useAuth } from '@/lib/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { StickyNote, Plus, Pencil, Trash2 } from 'lucide-react';
import { useToast } from '@/components/ui/use-toast';
import { formatTimestamp } from '@/lib/datetime';
import { apiErrorMessage } from '@/lib/apiErrors';

export default function ProjectNotes({ projectId }) {
  const { user } = useAuth();
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ title: '', content: '' });
  const [saving, setSaving] = useState(false);
  const requestRef = useRef(0);
  const { toast } = useToast();

  const load = async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setLoadError(null);
    setNotes([]);
    setEditing(null);
    try {
      const n = await db.entities.Note.filterAll({ project_id: projectId }, '-created_date');
      if (requestId !== requestRef.current) return;
      setNotes(n);
    } catch (e) {
      if (requestId !== requestRef.current) return;
      setLoadError(apiErrorMessage(e, 'Não foi possível carregar as notas do projeto.'));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  };
  useEffect(() => { load(); }, [projectId]);

  const startNew = () => { setEditing('new'); setForm({ title: '', content: '' }); };
  const startEdit = (n) => { setEditing(n.id); setForm({ title: n.title, content: n.content || '' }); };
  const cancel = () => { setEditing(null); };

  const save = async () => {
    if (!form.title.trim()) return;
    setSaving(true);
    try {
      if (editing === 'new') {
        await db.entities.Note.create({
          project_id: projectId,
          title: form.title.trim(),
          content: form.content,
          author_id: user.id,
          author_name: user.full_name || user.email,
        });
      } else {
        await db.entities.Note.update(editing, { title: form.title.trim(), content: form.content });
      }
      setEditing(null);
      await load();
    } catch (e) {
      toast({ title: 'Erro', description: apiErrorMessage(e, 'Não foi possível salvar a nota.'), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const canManageNote = (note) => user.role === 'admin' || note.author_id === user.id || note.created_by_id === user.id;

  const remove = async (n) => {
    if (!canManageNote(n)) return;
    if (!confirm('Excluir esta nota?')) return;
    try {
      await db.entities.Note.delete(n.id);
      await load();
    } catch (e) {
      toast({ title: 'Não foi possível excluir a nota', description: apiErrorMessage(e), variant: 'destructive' });
    }
  };

  return (
    <Card className="border-border shadow-sm mb-6">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <StickyNote className="w-4 h-4 text-[#4A7BC7]" /> Notas do projeto ({notes.length})
          </CardTitle>
          {editing === null && (
            <Button onClick={startNew} size="sm" variant="outline" className="h-7 text-xs">
              <Plus className="w-3 h-3 mr-1" /> Nova nota
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">Anotações gerais e atas de reuniões do projeto</p>
      </CardHeader>
      <CardContent>
        {editing !== null ? (
          <div className="space-y-3 bg-muted/30 rounded-lg p-4">
            <div>
              <Label className="text-xs">Título *</Label>
              <Input value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} placeholder="Ex: Reunião de planejamento" />
            </div>
            <div>
              <Label className="text-xs">Conteúdo</Label>
              <Textarea value={form.content} onChange={e => setForm(f => ({ ...f, content: e.target.value }))} rows={5} placeholder="Anotações da reunião..." />
            </div>
            <div className="flex gap-2 justify-end">
              <Button variant="outline" size="sm" onClick={cancel}>Cancelar</Button>
              <Button size="sm" onClick={save} disabled={saving || !form.title.trim()} className="bg-[#4A7BC7] hover:bg-[#2D5FA0]">
                {saving ? 'Salvando...' : 'Salvar'}
              </Button>
            </div>
          </div>
        ) : loading ? (
          <p className="text-sm text-muted-foreground text-center py-6">Carregando...</p>
        ) : loadError ? (
          <div className="py-6 text-center">
            <p className="text-sm text-destructive mb-3">{loadError}</p>
            <Button type="button" variant="outline" size="sm" onClick={load}>Tentar novamente</Button>
          </div>
        ) : notes.length === 0 ? (
          <p className="text-sm text-muted-foreground py-6 text-center">Nenhuma nota ainda. Clique em "Nova nota".</p>
        ) : (
          <div className="space-y-3">
            {notes.map(n => (
              <div key={n.id} className="border border-border rounded-lg p-4 bg-white">
                <div className="flex items-start justify-between gap-2 mb-1.5">
                  <h4 className="text-sm font-semibold text-foreground">{n.title}</h4>
                  <div className="flex gap-1 flex-shrink-0">
                    {canManageNote(n) && (
                      <button onClick={() => startEdit(n)} className="p-1 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors">
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canManageNote(n) && (
                      <button onClick={() => remove(n)} className="p-1 rounded-lg hover:bg-red-50 text-muted-foreground hover:text-red-600 transition-colors">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                {n.content && <p className="text-sm text-muted-foreground whitespace-pre-wrap">{n.content}</p>}
                <p className="text-[10px] text-muted-foreground mt-2">
                  {n.author_name} · {formatTimestamp(n.created_date)}
                </p>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}