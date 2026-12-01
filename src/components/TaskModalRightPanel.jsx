import React from 'react';
import { MessageSquare } from 'lucide-react';
import TaskActivityFeed from '@/components/TaskActivityFeed';
import TaskActivityLog from '@/components/TaskActivityLog';

export default function TaskModalRightPanel({ task, members, mode, setMode, readOnly }) {
  return (
    <div className="flex flex-col h-full w-full">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-[#3a3b42] flex-shrink-0">
        <MessageSquare className="w-4 h-4 text-[#a1a1aa]" />
        <h3 className="text-sm font-semibold text-[#e4e4e7]">Comentários e atividade</h3>
      </div>
      <div className="flex gap-1 p-2 flex-shrink-0">
        <button onClick={() => setMode('comments')}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${mode === 'comments' ? 'bg-[#3a3b42] text-[#e4e4e7]' : 'text-[#a1a1aa] hover:text-[#e4e4e7]'}`}>
          Comentários
        </button>
        <button onClick={() => setMode('history')}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${mode === 'history' ? 'bg-[#3a3b42] text-[#e4e4e7]' : 'text-[#a1a1aa] hover:text-[#e4e4e7]'}`}>
          Histórico
        </button>
      </div>
      <div className="flex-1 overflow-hidden min-h-0">
        {mode === 'comments' ? (
          <TaskActivityFeed task={task} members={members} readOnly={readOnly} />
        ) : (
          <div className="h-full overflow-y-auto px-4 py-3">
            <TaskActivityLog taskId={task.id} />
          </div>
        )}
      </div>
    </div>
  );
}