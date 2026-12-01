import React, { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { BACKLOG_TYPE_OPTIONS, BACKLOG_PRIORITY_OPTIONS, BACKLOG_STATUS_OPTIONS } from '@/lib/idis';
import { apiErrorMessage } from '@/lib/apiErrors';

const EMPTY = {
  item_type: 'historia',
  title: '',
  user_story: '',
  priority: 'media',
  estimate: 0,
  status: 'backlog',
  parent_id: '',
  notes: ''
};

export default function BacklogItemDialog({ open, onClose, onSave, item, historias }) {
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    if (item) {
      const { id, created_date, updated_date, created_by_id, project_id, ...rest } = item;
      setForm({ ...EMPTY, ...rest });
    } else {
      setForm(EMPTY);
    }
    setSaveError('');
  }, [item, open]);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const submit = async () => {
    if (!form.title.trim() || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      await onSave({ ...form, title: form.title.trim(), estimate: Number(form.estimate) || 0 });
      onClose();
    } catch (e) {
      setSaveError(apiErrorMessage(e, 'Não foi possível salvar o item do backlog.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{item ? 'Editar item do backlog' : 'Novo item do backlog'}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div>
            <Label className="text-xs">Tipo</Label>
            <Select value={form.item_type} onValueChange={v => set('item_type', v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {BACKLOG_TYPE_OPTIONS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label className="text-xs">Nome *</Label>
            <Input value={form.title} onChange={e => set('title', e.target.value)}
              placeholder="Ex: Cadastrar Pesquisadores" />
          </div>

          {form.item_type === 'epico' && (
            <div>
              <Label className="text-xs">História vinculada</Label>
              <Select value={form.parent_id || 'none'} onValueChange={v => set('parent_id', v === 'none' ? '' : v)}>
                <SelectTrigger><SelectValue placeholder="Sem história" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Sem história</SelectItem>
                  {historias.map(h => <SelectItem key={h.id} value={h.id}>{h.title}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}

          {(form.item_type === 'historia' || form.user_story) && (
            <div>
              <Label className="text-xs">História de usuário</Label>
              <Textarea value={form.user_story} onChange={e => set('user_story', e.target.value)} rows={2}
                placeholder="Como <usuário>, quero <ação> para <benefício>" />
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div>
              <Label className="text-xs">Prioridade</Label>
              <Select value={form.priority} onValueChange={v => set('priority', v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {BACKLOG_PRIORITY_OPTIONS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Estimativa (pontos)</Label>
              <Input type="number" min={0} value={form.estimate}
                onChange={e => set('estimate', e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Status</Label>
              <Select value={form.status} onValueChange={v => set('status', v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {BACKLOG_STATUS_OPTIONS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div>
            <Label className="text-xs">Notas</Label>
            <Textarea value={form.notes} onChange={e => set('notes', e.target.value)} rows={2}
              placeholder="Observações, critérios de teste..." />
          </div>
          {saveError && <p className="mt-3 text-xs text-destructive">{saveError}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={submit} disabled={saving || !form.title.trim()} className="bg-[#4A7BC7] hover:bg-[#2D5FA0]">
            {saving ? 'Salvando...' : 'Salvar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
