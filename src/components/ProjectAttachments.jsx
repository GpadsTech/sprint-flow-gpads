import React, { useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Paperclip, Download, FileIcon } from 'lucide-react';
import { apiFileUrl } from '@/lib/mediaUrls';

export default function ProjectAttachments({ tasks }) {
  const attachments = useMemo(() => {
    return tasks.flatMap(t => (Array.isArray(t.attachments) ? t.attachments : []).map(a => ({
      ...a, taskTitle: t.title, taskId: t.id
    })));
  }, [tasks]);

  return (
    <Card className="border-border shadow-sm mb-6">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <Paperclip className="w-4 h-4 text-[#4A7BC7]" /> Anexos do projeto ({attachments.length})
        </CardTitle>
        <p className="text-xs text-muted-foreground">Todos os arquivos anexados nas atividades das sprints deste projeto</p>
      </CardHeader>
      <CardContent>
        {attachments.length === 0 ? (
          <p className="text-sm text-muted-foreground py-6 text-center">Nenhum anexo neste projeto ainda.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {attachments.map((att, i) => {
              const fileUrl = apiFileUrl(att.url);
              return (
                <div key={i} className="flex items-center gap-3 bg-muted/40 rounded-lg px-3 py-2.5">
                  <div className="w-8 h-8 rounded-lg bg-[#4A7BC7]/10 flex items-center justify-center flex-shrink-0">
                    <FileIcon className="w-4 h-4 text-[#4A7BC7]" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">{att.name}</p>
                    <p className="text-[10px] text-muted-foreground truncate">em: {att.taskTitle}</p>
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
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}