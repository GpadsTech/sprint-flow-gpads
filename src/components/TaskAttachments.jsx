import { db } from '@/api/client';
import React, { useState, useEffect } from 'react';

import { useAuth } from '@/lib/AuthContext';
import { apiFileUrl } from '@/lib/mediaUrls';
import { Paperclip, Trash2, Download, Upload, FileIcon } from 'lucide-react';
import { useToast } from '@/components/ui/use-toast';
import { canManageTask } from '@/lib/taskPermissions';
import { apiErrorMessage } from '@/lib/apiErrors';

export default function TaskAttachments({ task }) {
  const { user } = useAuth();
  const [items, setItems] = useState(Array.isArray(task?.attachments) ? task.attachments : []);
  const [uploading, setUploading] = useState(false);
  const { toast } = useToast();
  const canManageAttachments = canManageTask(task, user);

  useEffect(() => {
    setItems(Array.isArray(task?.attachments) ? task.attachments : []);
  }, [task?.id, task?.attachments]);

  const upload = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !task || !canManageAttachments) return;
    setUploading(true);
    try {
      const { file_url } = await db.files.upload({ file });
      const newAtt = {
        name: file.name,
        url: file_url,
        uploaded_by: user.id,
        uploaded_by_name: user.full_name || user.email,
      };
      const next = [...items, newAtt];
      await db.functions.invoke('saveTask', { action: 'update', id: task.id, patch: { attachments: next } });
      setItems(next);
    } catch (err) {
      toast({ title: 'Erro ao anexar arquivo', description: apiErrorMessage(err), variant: 'destructive' });
    } finally {
      setUploading(false);
    }
    e.target.value = '';
  };

  const remove = async (idx) => {
    const att = items[idx];
    if (!att || !canManageAttachments) return;
    if (!confirm(`Remover "${att.name}"?`)) return;
    const next = items.filter((_, i) => i !== idx);
    try {
      await db.functions.invoke('saveTask', { action: 'update', id: task.id, patch: { attachments: next } });
      setItems(next);
    } catch (err) {
      toast({ title: 'Erro ao remover anexo', description: apiErrorMessage(err), variant: 'destructive' });
    }
  };

  return (
    <div className="space-y-3 py-2">
      <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
        {items.length === 0 ? (
          <div className="flex flex-col items-center py-8 text-muted-foreground">
            <Paperclip className="w-6 h-6 mb-2 opacity-40" />
            <p className="text-xs">Nenhum anexo ainda.</p>
          </div>
        ) : (
          items.map((att, idx) => {
            const fileUrl = apiFileUrl(att.url);
            return (
              <div key={idx} className="flex items-center gap-3 bg-muted/40 rounded-lg px-3 py-2.5 group">
                <div className="w-8 h-8 rounded-lg bg-[#4A7BC7]/10 flex items-center justify-center flex-shrink-0">
                  <FileIcon className="w-4 h-4 text-[#4A7BC7]" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-foreground truncate">{att.name}</p>
                  {att.uploaded_by_name && <p className="text-[10px] text-muted-foreground">por {att.uploaded_by_name}</p>}
                  {!fileUrl && <p className="text-[10px] text-destructive">Link de arquivo indisponível</p>}
                </div>
                {fileUrl ? (
                  <a href={fileUrl} target="_blank" rel="noopener noreferrer" download
                    className="p-1.5 rounded-lg hover:bg-white text-muted-foreground hover:text-[#4A7BC7] transition-colors flex-shrink-0">
                    <Download className="w-4 h-4" />
                  </a>
                ) : (
                  <span className="p-1.5 text-muted-foreground/50 flex-shrink-0" aria-label="Link de arquivo indisponível">
                    <Download className="w-4 h-4" />
                  </span>
                )}
                {canManageAttachments && (
                  <button onClick={() => remove(idx)} className="p-1.5 rounded-lg hover:bg-white text-muted-foreground hover:text-red-600 transition-colors flex-shrink-0">
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
      {canManageAttachments && (
        <label className="flex items-center justify-center gap-2 border-2 border-dashed border-border rounded-lg py-4 cursor-pointer hover:bg-muted/30 transition-colors text-sm text-muted-foreground hover:text-foreground">
          {uploading ? (
            <><div className="w-4 h-4 border-2 border-slate-200 border-t-[#4A7BC7] rounded-full animate-spin" /> Enviando...</>
          ) : (
            <><Upload className="w-4 h-4" /> Anexar arquivo</>
          )}
          <input type="file" className="hidden" onChange={upload} disabled={uploading} />
        </label>
      )}
    </div>
  );
}
