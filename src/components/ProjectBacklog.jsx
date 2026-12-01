import { db } from '@/api/client';
import React, { useState, useEffect, useMemo, useRef } from 'react';

import { Button } from '@/components/ui/button';
import { Plus, Pencil, Trash2, Inbox } from 'lucide-react';
import {
  BACKLOG_PRIORITY_LABELS, BACKLOG_PRIORITY_COLORS, BACKLOG_PRIORITY_ORDER,
  BACKLOG_STATUS_LABELS, BACKLOG_STATUS_COLORS, BACKLOG_TYPE_COLORS
} from '@/lib/idis';
import { useAuth } from '@/lib/AuthContext';
import BacklogItemDialog from '@/components/BacklogItemDialog';
import { useToast } from '@/components/ui/use-toast';
import { apiErrorMessage } from '@/lib/apiErrors';

function PriorityBadge({ value }) {
  return (
    <span className={`inline-block text-[11px] px-2 py-0.5 rounded-full font-medium ${BACKLOG_PRIORITY_COLORS[value] || BACKLOG_PRIORITY_COLORS.media}`}>
      {BACKLOG_PRIORITY_LABELS[value] || 'Média'}
    </span>
  );
}

function StatusBadge({ value }) {
  return (
    <span className={`inline-block text-[11px] px-2 py-0.5 rounded-full font-medium ${BACKLOG_STATUS_COLORS[value] || BACKLOG_STATUS_COLORS.backlog}`}>
      {BACKLOG_STATUS_LABELS[value] || 'Backlog'}
    </span>
  );
}

export default function ProjectBacklog({ projectId }) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const requestRef = useRef(0);
  const { toast } = useToast();

  const load = async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setLoadError(null);
    setItems([]);
    try {
      const data = await db.entities.BacklogItem.filterAll({ project_id: projectId }, 'created_date');
      if (requestId !== requestRef.current) return;
      setItems(data);
    } catch (e) {
      if (requestId !== requestRef.current) return;
      setLoadError(apiErrorMessage(e, 'Não foi possível carregar o backlog do projeto.'));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  };
  useEffect(() => {
    setEditing(null);
    setDialogOpen(false);
    load();
  }, [projectId]);

  const byPriority = (a, b) =>
    (BACKLOG_PRIORITY_ORDER[a.priority] ?? 9) - (BACKLOG_PRIORITY_ORDER[b.priority] ?? 9);

  const historias = useMemo(() => items.filter(i => i.item_type !== 'epico').sort(byPriority), [items]);
  const epicos = useMemo(() => items.filter(i => i.item_type === 'epico'), [items]);

  const epicosOf = useMemo(() => {
    const map = {};
    epicos.forEach(e => {
      const key = e.parent_id || '__none__';
      (map[key] = map[key] || []).push(e);
    });
    Object.values(map).forEach(list => list.sort(byPriority));
    return map;
  }, [epicos]);

  const orphans = useMemo(
    () => (epicosOf.__none__ || []).filter(e => !historias.some(h => h.id === e.parent_id)),
    [epicosOf, historias]
  );

  const epicoNumber = useMemo(() => {
    const map = {};
    let n = 0;
    historias.forEach(h => (epicosOf[h.id] || []).forEach(e => { map[e.id] = ++n; }));
    orphans.forEach(e => { map[e.id] = ++n; });
    return map;
  }, [historias, orphans, epicosOf]);

  const openNew = () => { setEditing(null); setDialogOpen(true); };
  const openEdit = (item) => { setEditing(item); setDialogOpen(true); };

  const handleSave = async (payload) => {
    const { created_by, created_by_id, created_date, updated_date, id, ...editable } = payload;
    if (editing) await db.entities.BacklogItem.update(editing.id, editable);
    else await db.entities.BacklogItem.create({ ...editable, project_id: projectId });
    await load();
  };

  const handleDelete = async (item) => {
    if (!confirm(`Excluir "${item.title}"?`)) return;
    try {
      await db.entities.BacklogItem.delete(item.id);
      await load();
    } catch (e) {
      toast({ title: 'Não foi possível excluir o item', description: apiErrorMessage(e), variant: 'destructive' });
    }
  };

  const colCount = isAdmin ? 6 : 5;

  const actions = (item) => isAdmin && (
    <td className="py-2 px-3 text-right whitespace-nowrap align-top">
      <button onClick={() => openEdit(item)} aria-label="Editar item"
        className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors">
        <Pencil className="w-3.5 h-3.5" />
      </button>
      <button onClick={() => handleDelete(item)} aria-label="Excluir item"
        className="p-1.5 rounded-lg hover:bg-red-50 text-muted-foreground hover:text-red-600 transition-colors">
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </td>
  );

  const row = (item, num, indented) => (
    <tr key={item.id} className={indented ? 'border-b border-border/50 bg-muted/20' : 'border-b border-border bg-white'}>
      <td className="py-2.5 px-3 text-xs text-muted-foreground align-top">#{num}</td>
      <td className={`py-2.5 px-3 align-top ${indented ? 'pl-8' : ''}`}>
        <div className="flex items-start gap-2">
          <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium flex-shrink-0 mt-0.5 ${BACKLOG_TYPE_COLORS[item.item_type] || BACKLOG_TYPE_COLORS.historia}`}>
            {item.item_type === 'epico' ? 'Épico' : 'História'}
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">{item.title}</p>
            {item.user_story && <p className="text-xs text-muted-foreground mt-0.5">{item.user_story}</p>}
            {item.notes && <p className="text-xs text-muted-foreground mt-0.5">{item.notes}</p>}
          </div>
        </div>
      </td>
      <td className="py-2.5 px-3 align-top"><PriorityBadge value={item.priority} /></td>
      <td className="py-2.5 px-3 align-top text-xs text-foreground">{item.estimate ? `${item.estimate} pts` : '—'}</td>
      <td className="py-2.5 px-3 align-top"><StatusBadge value={item.status} /></td>
      {actions(item)}
    </tr>
  );

  return (
    <div className="mb-6">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
          <Inbox className="w-4 h-4 text-[#4A7BC7]" /> Backlog do Projeto
          <span className="text-xs text-muted-foreground font-normal">({items.length})</span>
        </h2>
        {isAdmin && (
          <Button onClick={openNew} size="sm" className="h-8 bg-[#4A7BC7] hover:bg-[#2D5FA0]">
            <Plus className="w-3.5 h-3.5 mr-1" /> Novo item
          </Button>
        )}
      </div>

      {loading ? (
        <p className="text-sm text-muted-foreground py-6 text-center">Carregando...</p>
      ) : loadError ? (
        <div className="bg-destructive/5 border border-destructive/30 rounded-xl py-8 px-4 text-center">
          <p className="text-sm text-destructive mb-3">{loadError}</p>
          <Button type="button" variant="outline" size="sm" onClick={load}>Tentar novamente</Button>
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white rounded-xl border border-border py-10 text-center">
          <Inbox className="w-8 h-8 mx-auto mb-2 text-muted-foreground/40" />
          <p className="text-sm text-muted-foreground">Nenhum item no backlog deste projeto.</p>
          {isAdmin && <p className="text-xs text-muted-foreground mt-1">Use "Novo item" para adicionar histórias de usuário e seus épicos.</p>}
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-border overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-muted/60">
                  <th className="text-left text-xs font-semibold text-muted-foreground py-2.5 px-3 w-14">ID</th>
                  <th className="text-left text-xs font-semibold text-muted-foreground py-2.5 px-3">Item</th>
                  <th className="text-left text-xs font-semibold text-muted-foreground py-2.5 px-3 w-32">Prioridade</th>
                  <th className="text-left text-xs font-semibold text-muted-foreground py-2.5 px-3 w-24">Estimativa</th>
                  <th className="text-left text-xs font-semibold text-muted-foreground py-2.5 px-3 w-28">Status</th>
                  {isAdmin && <th className="w-20"></th>}
                </tr>
              </thead>
              <tbody>
                {historias.map((h, idx) => (
                  <React.Fragment key={h.id}>
                    {row(h, idx + 1, false)}
                    {(epicosOf[h.id] || []).map(e => row(e, epicoNumber[e.id], true))}
                  </React.Fragment>
                ))}
                {orphans.length > 0 && (
                  <React.Fragment>
                    <tr className="bg-muted/40">
                      <td colSpan={colCount} className="py-2 px-3 text-xs font-semibold text-muted-foreground">
                        Épicos sem história vinculada
                      </td>
                    </tr>
                    {orphans.map(e => row(e, epicoNumber[e.id], true))}
                  </React.Fragment>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {isAdmin && (
        <BacklogItemDialog
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          onSave={handleSave}
          item={editing}
          historias={historias}
        />
      )}
    </div>
  );
}
