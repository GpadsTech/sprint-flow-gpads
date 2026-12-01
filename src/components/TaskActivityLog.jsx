import { db } from '@/api/client';
import React, { useState, useEffect, useRef } from 'react';

import { History, ArrowRight } from 'lucide-react';
import { relativeDate } from '@/lib/relativeDate';
import { apiErrorMessage } from '@/lib/apiErrors';

const STATUS_LABELS = {
  BACKLOG: 'Backlog', TODO: 'A Fazer', DOING: 'Em andamento',
  VALIDACAO: 'Validação', DONE: 'Concluído', IMPEDIMENTO: 'Bloqueado'
};

export default function TaskActivityLog({ taskId }) {
  const [activities, setActivities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const requestRef = useRef(0);

  const load = async () => {
    const requestId = ++requestRef.current;
    if (!taskId) {
      setActivities([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    setActivities([]);
    try {
      const a = await db.entities.TaskActivity.filterAll({ task_id: taskId }, '-created_date');
      if (requestId !== requestRef.current) return;
      setActivities(a);
    } catch (e) {
      if (requestId !== requestRef.current) return;
      setLoadError(apiErrorMessage(e, 'Não foi possível carregar o histórico da tarefa.'));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  };
  useEffect(() => { load(); }, [taskId]);

  if (loading) return <p className="text-xs text-[#71717a] text-center py-4">Carregando histórico...</p>;
  if (loadError) {
    return (
      <div className="py-6 text-center">
        <p className="text-xs text-red-400 mb-2">{loadError}</p>
        <button type="button" onClick={load} className="text-xs text-[#60a5fa] hover:underline">Tentar novamente</button>
      </div>
    );
  }
  if (activities.length === 0) {
    return (
      <div className="flex flex-col items-center py-8 text-[#71717a]">
        <History className="w-6 h-6 mb-2 opacity-40" />
        <p className="text-xs">Nenhuma movimentação registrada.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {activities.map((a, i) => (
        <div key={a.id || i} className="flex gap-2.5">
          <div className="w-7 h-7 rounded-full bg-[#3a3b42] flex items-center justify-center flex-shrink-0 text-[10px] font-semibold text-[#a1a1aa]">
            {(a.user_name || '?').slice(0, 2).toUpperCase()}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm text-[#d1d5db]">
              <span className="font-semibold text-[#e4e4e7]">{a.user_name || 'Alguém'}</span>{' '}
              {a.action === 'moved' && a.from_status && a.to_status ? (
                <>
                  moveu de <span className="font-medium text-[#e4e4e7]">{STATUS_LABELS[a.from_status] || a.from_status}</span>{' '}
                  <ArrowRight className="w-3 h-3 inline" />{' '}
                  <span className="font-medium text-[#e4e4e7]">{STATUS_LABELS[a.to_status] || a.to_status}</span>
                </>
              ) : a.action === 'created' ? (
                <>adicionou este cartão a <span className="font-medium text-[#e4e4e7]">Backlog</span></>
              ) : a.action === 'updated' ? (
                <>{a.details || 'atualizou a tarefa'}</>
              ) : a.details || a.action}
            </p>
            <p className="text-[11px] text-[#60a5fa] mt-0.5">{relativeDate(a.created_date)}</p>
          </div>
        </div>
      ))}
    </div>
  );
}