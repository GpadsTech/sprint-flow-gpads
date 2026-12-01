import { db } from '@/api/client';
import React, { useState, useEffect, useRef } from 'react';

import { useAuth } from '@/lib/AuthContext';
import { Trash2, Send, Paperclip, Download, FileIcon, MessageCircle, X } from 'lucide-react';
import UserAvatar from '@/components/UserAvatar';
import { relativeDate } from '@/lib/relativeDate';
import { apiFileUrl } from '@/lib/mediaUrls';
import { useToast } from '@/components/ui/use-toast';
import { canManageTask } from '@/lib/taskPermissions';
import { apiErrorMessage } from '@/lib/apiErrors';

export default function TaskActivityFeed({ task, members, readOnly }) {
  const { user } = useAuth();
  const [comments, setComments] = useState([]);
  const [attachments, setAttachments] = useState(Array.isArray(task?.attachments) ? task.attachments : []);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [sending, setSending] = useState(false);
  const [pendingFile, setPendingFile] = useState(null);
  const [focused, setFocused] = useState(false);
  const fileInputRef = useRef(null);
  const requestRef = useRef(0);
  const { toast } = useToast();
  const memberMap = Object.fromEntries((members || []).map(m => [m.id, m]));
  const canManageAttachments = canManageTask(task, user);
  const canManageComment = (comment) => user?.role === 'admin'
    || comment?.author_id === user?.id
    || comment?.created_by_id === user?.id;

  const load = async () => {
    const requestId = ++requestRef.current;
    if (!task?.id) {
      setComments([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    setComments([]);
    try {
      const c = await db.entities.Comment.filterAll({ task_id: task.id }, '-created_date');
      if (requestId !== requestRef.current) return;
      setComments(c);
    } catch (e) {
      if (requestId !== requestRef.current) return;
      setLoadError(apiErrorMessage(e, 'Não foi possível carregar os comentários.'));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  };
  useEffect(() => { load(); }, [task?.id]);
  useEffect(() => {
    setAttachments(Array.isArray(task?.attachments) ? task.attachments : []);
    setActionError(null);
  }, [task?.id, task?.attachments]);

  const send = async () => {
    if ((!text.trim() && !pendingFile) || sending) return;
    if (pendingFile && !canManageAttachments) {
      const message = 'Apenas membros atribuídos ou administradores podem anexar arquivos.';
      setActionError(message);
      toast({ title: 'Sem permissão para anexar', description: message, variant: 'destructive' });
      return;
    }
    setSending(true);
    setActionError(null);
    try {
      if (pendingFile) {
        const { file_url } = await db.files.upload({ file: pendingFile });
        const newAtt = { name: pendingFile.name, url: file_url, uploaded_by: user.id, uploaded_by_name: user.full_name || user.email };
        const newAttachments = [...attachments, newAtt];
        await db.functions.invoke('saveTask', { action: 'update', id: task.id, patch: { attachments: newAttachments } });
        setAttachments(newAttachments);
        setPendingFile(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
      if (text.trim()) {
        await db.entities.Comment.create({ task_id: task.id, author_id: user.id, author_name: user.full_name || user.email, text: text.trim() });
        setText('');
        setFocused(false);
      }
      await load();
    } catch (e) {
      const message = apiErrorMessage(e, 'Não foi possível enviar a atividade.');
      setActionError(message);
      toast({ title: 'Erro ao enviar', description: message, variant: 'destructive' });
    } finally {
      setSending(false);
    }
  };

  const removeComment = async (c) => {
    if (!canManageComment(c)) return;
    if (!confirm('Excluir comentário?')) return;
    try {
      await db.entities.Comment.delete(c.id);
      await load();
    } catch (e) {
      const message = apiErrorMessage(e, 'Não foi possível excluir o comentário.');
      setActionError(message);
      toast({ title: 'Erro ao excluir comentário', description: message, variant: 'destructive' });
    }
  };

  const removeAttachment = async (idx) => {
    const att = attachments[idx];
    if (!att || !canManageAttachments) return;
    if (!confirm(`Remover "${att.name}"?`)) return;
    const next = attachments.filter((_, i) => i !== idx);
    try {
      await db.functions.invoke('saveTask', { action: 'update', id: task.id, patch: { attachments: next } });
      setAttachments(next);
    } catch (e) {
      const message = apiErrorMessage(e, 'Não foi possível remover o anexo.');
      setActionError(message);
      toast({ title: 'Erro ao remover anexo', description: message, variant: 'destructive' });
    }
  };

  const onFileChange = (e) => { const file = e.target.files?.[0]; if (file) setPendingFile(file); e.target.value = ''; };

  const timeline = [
    ...comments.map(c => ({ type: 'comment', date: new Date(c.created_date), data: c })),
    ...attachments.map((a, i) => ({ type: 'attachment', date: new Date(0), data: a, idx: i })),
  ].sort((a, b) => b.date - a.date);

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-0">
        {loading ? (
          <p className="text-xs text-[#71717a] text-center py-4">Carregando...</p>
        ) : loadError ? (
          <div className="py-6 text-center">
            <p className="text-xs text-red-400 mb-2">{loadError}</p>
            <button type="button" onClick={load} className="text-xs text-[#60a5fa] hover:underline">Tentar novamente</button>
          </div>
        ) : timeline.length === 0 ? (
          <div className="flex flex-col items-center py-8 text-[#71717a]">
            <MessageCircle className="w-6 h-6 mb-2 opacity-40" />
            <p className="text-xs">Nenhuma atividade ainda.</p>
          </div>
        ) : (
          timeline.map((item, i) => {
            if (item.type === 'comment') {
              const c = item.data;
              const author = memberMap[c.author_id];
              return (
                <div key={`c${i}`} className="flex gap-2.5 group">
                  <UserAvatar user={author || { initials: (c.author_name || '?').slice(0, 2).toUpperCase(), color: '#4A7BC7' }} size="sm" className="border-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-[#e4e4e7]">{c.author_name}</span>
                      <span className="text-[11px] text-[#71717a]">{relativeDate(c.created_date)}</span>
                      {canManageComment(c) && (
                        <button onClick={() => removeComment(c)} className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-[#3a3b42] text-[#71717a] hover:text-red-400 transition-all">
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    <p className="text-sm text-[#d1d5db] bg-[#1e1f23] rounded-lg px-3 py-2 mt-1 whitespace-pre-wrap break-words">{c.text}</p>
                  </div>
                </div>
              );
            }
            const att = item.data;
            const fileUrl = apiFileUrl(att.url);
            return (
              <div key={`a${i}`} className="flex items-center gap-3 bg-[#1e1f23] rounded-lg px-3 py-2.5 group">
                <div className="w-8 h-8 rounded-lg bg-[#4A7BC7]/20 flex items-center justify-center flex-shrink-0">
                  <FileIcon className="w-4 h-4 text-[#4A7BC7]" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-[#e4e4e7] truncate">{att.name}</p>
                  {att.uploaded_by_name && <p className="text-[10px] text-[#71717a]">por {att.uploaded_by_name}</p>}
                  {!fileUrl && <p className="text-[10px] text-red-400">Link de arquivo indisponível</p>}
                </div>
                {fileUrl ? (
                  <a href={fileUrl} target="_blank" rel="noopener noreferrer" download className="p-1.5 rounded-lg hover:bg-[#3a3b42] text-[#71717a] hover:text-[#4A7BC7] transition-colors flex-shrink-0">
                    <Download className="w-4 h-4" />
                  </a>
                ) : (
                  <span className="p-1.5 text-[#71717a]/50 flex-shrink-0" aria-label="Link de arquivo indisponível">
                    <Download className="w-4 h-4" />
                  </span>
                )}
                {canManageAttachments && (
                  <button onClick={() => removeAttachment(item.idx)} className="p-1.5 rounded-lg hover:bg-[#3a3b42] text-[#71717a] hover:text-red-400 transition-colors flex-shrink-0">
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      {!readOnly && (
        <div className="flex-shrink-0 p-3 border-t border-[#3a3b42]">
          {pendingFile && (
            <div className="flex items-center gap-2 mb-2 px-2 py-1.5 bg-[#1e1f23] rounded-lg">
              <FileIcon className="w-4 h-4 text-[#4A7BC7]" />
              <span className="text-xs text-[#e4e4e7] truncate flex-1">{pendingFile.name}</span>
              <button onClick={() => setPendingFile(null)} className="p-0.5 rounded hover:bg-[#3a3b42] text-[#71717a] hover:text-red-400">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <textarea value={text} onChange={e => setText(e.target.value)} onFocus={() => setFocused(true)}
            placeholder="Escrever um comentário..." rows={focused ? 3 : 1}
            className="w-full bg-[#1e1f23] border border-[#3a3b42] rounded-lg px-3 py-2 text-sm text-[#e4e4e7] placeholder:text-[#71717a] focus:border-[#4a4b53] outline-none resize-none transition-all" />
          <div className="flex items-center justify-between mt-2">
            {canManageAttachments ? (
              <button onClick={() => fileInputRef.current?.click()} aria-label="Anexar arquivo"
                className="flex items-center gap-1.5 text-xs text-[#71717a] hover:text-[#e4e4e7] px-2 py-1 rounded-lg hover:bg-[#3a3b42] transition-colors">
                <Paperclip className="w-3.5 h-3.5" /> Anexar
              </button>
            ) : <span />}
            {actionError && <p className="mr-3 text-[11px] text-red-400">{actionError}</p>}
            <button onClick={send} disabled={sending || (!text.trim() && !pendingFile)}
              className="px-3 py-1.5 rounded-lg bg-[#4A7BC7] hover:bg-[#2D5FA0] text-white text-xs font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
              <Send className="w-3.5 h-3.5 inline mr-1" /> Salvar
            </button>
          </div>
          {canManageAttachments && <input type="file" ref={fileInputRef} className="hidden" onChange={onFileChange} />}
        </div>
      )}
    </div>
  );
}