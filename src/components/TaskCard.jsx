import React from 'react';
import { Clock, AlertTriangle, RefreshCw, Calendar, AlertCircle, CheckCircle2, Link2 } from 'lucide-react';
import { PRIORITY_COLORS, PRIORITY_LABELS } from '@/lib/idis';
import UserAvatar from '@/components/UserAvatar';
import { formatDayMonth, todayInAppTz } from '@/lib/datetime';

export default function TaskCard({ task, owners, onClick, dependenciesCount }) {
  const ownerList = Array.isArray(owners) ? owners : [];
  const todayStr = todayInAppTz();
  const isDelayed = task.due_date && task.status !== 'DONE' && task.due_date < todayStr;
  const isToday = task.due_date && task.status !== 'DONE' && task.due_date === todayStr;
  const isDone = task.status === 'DONE';
  const isValidation = task.status === 'VALIDACAO';
  const isBlocked = task.status === 'IMPEDIMENTO';

  return (
    <div onClick={onClick}
      className={`rounded-lg border p-2.5 cursor-pointer transition-all group ${
        isDone
          ? 'bg-slate-50 border-slate-200 opacity-60 hover:opacity-100'
          : isBlocked
          ? 'bg-red-50/50 border-red-200/60 hover:border-red-300'
          : isValidation
          ? 'bg-violet-50/30 border-violet-200/60 hover:border-violet-300'
          : 'bg-white border-border hover:shadow-sm hover:border-[#4A7BC7]/30'
      }`}>
      {/* Title + priority */}
      <div className="flex items-start gap-1.5 mb-1.5">
        <span className={`text-[10px] px-1 py-0.5 rounded font-medium flex-shrink-0 ${PRIORITY_COLORS[task.priority] || PRIORITY_COLORS.media}`}>
          {PRIORITY_LABELS[task.priority]?.[0] || ''}
        </span>
        <h4 className={`text-sm font-medium leading-snug flex-1 ${
          isDone ? 'text-muted-foreground line-through' : 'text-foreground'
        }`}>
          {task.title}
        </h4>
      </div>

      {/* Indicators row */}
      <div className="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground mb-2">
        {task.estimated_hours > 0 && (
          <span className="flex items-center gap-0.5">
            <Clock className="w-3 h-3" />{task.estimated_hours}h
          </span>
        )}
        {task.real_hours > 0 && (
          <span className="text-emerald-600">{task.real_hours}h</span>
        )}
        {task.type === 'nao_planejada' && (
          <span className="text-purple-600 font-medium">N. plan.</span>
        )}
        {task.has_impediment && <AlertTriangle className="w-3 h-3 text-red-500" />}
        {task.has_rework && <RefreshCw className="w-3 h-3 text-orange-500" />}
        {dependenciesCount > 0 && (
          <span className="flex items-center gap-0.5 text-blue-500">
            <Link2 className="w-3 h-3" />{dependenciesCount}
          </span>
        )}
      </div>

      {/* Footer: owners + due date */}
      <div className="flex items-center justify-between">
        {ownerList.length > 0 ? (
          <div className="flex -space-x-1.5">
            {ownerList.slice(0, 3).map(o => (
              <UserAvatar key={o.id} user={o} size="xs" />
            ))}
            {ownerList.length > 3 && (
              <div className="w-6 h-6 rounded-full bg-slate-200 flex items-center justify-center text-[9px] font-semibold text-slate-600 border border-white">
                +{ownerList.length - 3}
              </div>
            )}
          </div>
        ) : <span className="text-[10px] text-muted-foreground">Sem resp.</span>}
        <div className="flex items-center gap-1">
          {isDelayed && (
            <span className="flex items-center gap-0.5 text-[10px] text-red-600 font-medium">
              <AlertCircle className="w-3 h-3" /> Atrasada
            </span>
          )}
          {isToday && (
            <span className="flex items-center gap-0.5 text-[10px] text-blue-600 font-medium">
              <Calendar className="w-3 h-3" /> Hoje
            </span>
          )}
          {!isDelayed && !isToday && task.due_date && !isDone && (
            <span className="text-[10px] text-muted-foreground">
              {formatDayMonth(task.due_date)}
            </span>
          )}
          {isDone && task.completed_date && (
            <span className="flex items-center gap-0.5 text-[10px] text-emerald-600 font-medium">
              <CheckCircle2 className="w-3 h-3" />
            </span>
          )}
        </div>
      </div>
    </div>
  );
}