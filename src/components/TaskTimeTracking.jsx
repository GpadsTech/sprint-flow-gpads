import { db } from '@/api/client';
import React, { useState, useEffect, useRef } from 'react';

import { useAuth } from '@/lib/AuthContext';
import { Plus, Trash2, Clock } from 'lucide-react';
import { formatDateOnly, todayInAppTz } from '@/lib/datetime';
import { summarizeTaskTime } from '@/lib/taskTimeSummary';
import { apiErrorMessage } from '@/lib/apiErrors';

const inputCls = "w-full bg-[#1e1f23] border border-[#3a3b42] rounded-lg px-2.5 py-1.5 text-sm text-[#e4e4e7] placeholder:text-[#71717a] focus:border-[#4a4b53] outline-none transition-colors";

export default function TaskTimeTracking({ task, readOnly, onTotalChange }) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [hours, setHours] = useState('');
  const [entryDate, setEntryDate] = useState(todayInAppTz());
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const requestRef = useRef(0);

  const load = async () => {
    const requestId = ++requestRef.current;
    if (!task?.id) {
      setEntries([]);
      setLoadError('');
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError('');
    setError('');
    setEntries([]);
    try {
      const items = await db.entities.TimeEntry.filterAll({ task_id: task.id }, '-entry_date');
      if (requestId !== requestRef.current) return;
      setEntries(items);
    } catch (e) {
      if (requestId !== requestRef.current) return;
      setLoadError(apiErrorMessage(e, 'Não foi possível carregar os apontamentos.'));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  };

  useEffect(() => { load(); }, [task?.id]);

  const { logged, legacy } = summarizeTaskTime({
    taskTotal: task?.real_hours,
    entries,
    includeLegacy: isAdmin,
  });

  const log = async () => {
    const value = Number(hours);
    if (!Number.isFinite(value) || value <= 0) { setError('Informe as horas trabalhadas.'); return; }
    setSaving(true);
    setError('');
    try {
      const res = await db.functions.invoke('logTaskTime', {
        action: 'log', task_id: task.id, hours: value, entry_date: entryDate || todayInAppTz(), note,
      });
      setHours('');
      setNote('');
      await load();
      onTotalChange?.(res.data.real_hours);
    } catch (e) {
      setError(apiErrorMessage(e, 'Não foi possível registrar as horas.'));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (entry) => {
    if (!confirm(`Remover o apontamento de ${entry.hours}h?`)) return;
    setSaving(true);
    setError('');
    try {
      const res = await db.functions.invoke('logTaskTime', { action: 'delete', entry_id: entry.id });
      await load();
      onTotalChange?.(res.data.real_hours);
    } catch (e) {
      setError(apiErrorMessage(e, 'Não foi possível remover o apontamento.'));
    } finally {
      setSaving(false);
    }
  };

  if (!task?.id) {
    return <p className="text-xs text-[#71717a]">Salve a atividade para registrar horas.</p>;
  }

  return (
    <div className="rounded-lg bg-[#1e1f23] border border-[#3a3b42]">
      <div className="flex items-center justify-between px-3 py-2 border-b border-[#3a3b42]">
        <span className="flex items-center gap-1.5 text-xs font-medium text-[#e4e4e7]">
          <Clock className="w-3.5 h-3.5 text-[#a1a1aa]" /> Apontamentos de tempo
        </span>
        <span className="text-xs text-[#a1a1aa]">{logged}h registradas</span>
      </div>

      <div className="px-3 py-2 space-y-1.5 max-h-40 overflow-y-auto">
        {loading ? (
          <p className="text-xs text-[#71717a] py-2 text-center">Carregando...</p>
        ) : loadError ? (
          <div className="py-2 text-center">
            <p className="text-[11px] text-red-400">{loadError}</p>
            <button type="button" onClick={load} className="text-[11px] text-[#60a5fa] hover:underline">Tentar novamente</button>
          </div>
        ) : entries.length === 0 ? (
          <p className="text-xs text-[#71717a] py-2 text-center">Nenhum apontamento registrado.</p>
        ) : (
          entries.map((entry) => (
            <div key={entry.id} className="flex items-center gap-2 text-xs group">
              <span className="text-[#e4e4e7] font-medium truncate flex-1">{entry.user_name || 'Membro'}</span>
              <span className="text-[#a1a1aa] flex-shrink-0">{formatDateOnly(entry.entry_date)}</span>
              <span className="text-[#e4e4e7] font-semibold flex-shrink-0">{entry.hours}h</span>
              {!readOnly && (isAdmin || entry.user_id === user?.id) && (
                <button onClick={() => remove(entry)} aria-label="Remover apontamento"
                  className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-[#3a3b42] text-[#a1a1aa] hover:text-red-400 transition-all flex-shrink-0">
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          ))
        )}
        {isAdmin && !loadError && logged === 0 && legacy > 0 && (
          <p className="text-[10px] text-[#71717a] pt-1 border-t border-[#3a3b42]">
            {legacy}h lançadas antes do controle por apontamento.
          </p>
        )}
      </div>

      {!readOnly && (
        <div className="px-3 py-2 border-t border-[#3a3b42] space-y-1.5">
          <div className="grid grid-cols-[80px_1fr] gap-1.5">
            <input type="number" min={0} step={0.5} value={hours} onChange={(e) => setHours(e.target.value)}
              placeholder="Horas" className={inputCls} />
            <input type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} className={inputCls} />
          </div>
          <div className="grid grid-cols-[1fr_auto] gap-1.5">
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Observação (opcional)" className={inputCls} />
            <button onClick={log} disabled={saving || !hours}
              className="inline-flex items-center gap-1 px-2.5 rounded-lg bg-[#4A7BC7] hover:bg-[#2D5FA0] text-white text-xs font-medium disabled:opacity-50 transition-colors">
              <Plus className="w-3.5 h-3.5" /> Registrar
            </button>
          </div>
        </div>
      )}

      {error && <p className="px-3 pb-2 text-[11px] text-red-400">{error}</p>}
    </div>
  );
}