import { db } from '@/api/client';
import React, { useState, useEffect, useRef } from 'react';

import { useAuth } from '@/lib/AuthContext';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Trash2, Send, MessageCircle } from 'lucide-react';
import { formatTimestamp } from '@/lib/datetime';
import { apiErrorMessage } from '@/lib/apiErrors';

export default function TaskComments({ taskId }) {
  const { user } = useAuth();
  const [comments, setComments] = useState([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [sending, setSending] = useState(false);
  const requestRef = useRef(0);
  const canManageComment = (comment) => user?.role === 'admin'
    || comment?.author_id === user?.id
    || comment?.created_by_id === user?.id;

  const load = async () => {
    const requestId = ++requestRef.current;
    if (!taskId) {
      setComments([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    setComments([]);
    try {
      const c = await db.entities.Comment.filterAll({ task_id: taskId }, '-created_date');
      if (requestId !== requestRef.current) return;
      setComments(c);
    } catch (e) {
      if (requestId !== requestRef.current) return;
      setLoadError(apiErrorMessage(e, 'Não foi possível carregar os comentários.'));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  };
  useEffect(() => {
    setActionError(null);
    load();
  }, [taskId]);

  const add = async () => {
    if (!text.trim()) return;
    setSending(true);
    try {
      await db.entities.Comment.create({
        task_id: taskId,
        author_id: user.id,
        author_name: user.full_name || user.email,
        text: text.trim(),
      });
      setText('');
      await load();
    } catch (e) {
      setActionError(apiErrorMessage(e, 'Não foi possível enviar o comentário.'));
    } finally {
      setSending(false);
    }
  };

  const remove = async (c) => {
    if (!canManageComment(c)) return;
    if (!confirm('Excluir comentário?')) return;
    try {
      await db.entities.Comment.delete(c.id);
      await load();
    } catch (e) {
      setActionError(apiErrorMessage(e, 'Não foi possível excluir o comentário.'));
    }
  };

  return (
    <div className="space-y-3 py-2">
      <div className="space-y-3 max-h-[320px] overflow-y-auto pr-1">
        {loading ? (
          <p className="text-xs text-muted-foreground text-center py-4">Carregando...</p>
        ) : loadError ? (
          <div className="py-6 text-center">
            <p className="text-xs text-destructive mb-2">{loadError}</p>
            <button type="button" onClick={load} className="text-xs text-[#4A7BC7] hover:underline">Tentar novamente</button>
          </div>
        ) : comments.length === 0 ? (
          <div className="flex flex-col items-center py-8 text-muted-foreground">
            <MessageCircle className="w-6 h-6 mb-2 opacity-40" />
            <p className="text-xs">Nenhum comentário ainda.</p>
          </div>
        ) : (
          comments.map(c => (
            <div key={c.id} className="flex gap-2.5 group">
              <div className="w-7 h-7 rounded-full bg-[#4A7BC7] flex items-center justify-center text-[10px] font-semibold text-white flex-shrink-0">
                {(c.author_name || '?').slice(0, 2).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-foreground">{c.author_name}</span>
                  <span className="text-[10px] text-muted-foreground">
                    {formatTimestamp(c.created_date)}
                  </span>
                  {canManageComment(c) && (
                    <button onClick={() => remove(c)} className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 rounded hover:bg-red-50 text-muted-foreground hover:text-red-600">
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <p className="text-sm text-foreground bg-muted/40 rounded-lg px-3 py-2 mt-1 whitespace-pre-wrap break-words">{c.text}</p>
              </div>
            </div>
          ))
        )}
      </div>
      {actionError && <p className="text-xs text-destructive">{actionError}</p>}
      <div className="flex gap-2 items-end">
        <Textarea value={text} onChange={e => setText(e.target.value)} rows={2} placeholder="Escreva um comentário... (Ctrl+Enter para enviar)"
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); } }}
          className="resize-none" />
        <Button onClick={add} disabled={sending || !text.trim()} size="icon" className="bg-[#4A7BC7] hover:bg-[#2D5FA0] h-9 w-9">
          <Send className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}