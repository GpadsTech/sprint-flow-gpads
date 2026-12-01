import { jsPDF } from 'jspdf';
import { STATUS_LABELS, PRIORITY_LABELS, TYPE_LABELS } from './idis';

function downloadFile(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function csvCell(v) {
  const s = v == null ? '' : String(v);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function toCSV(rows) {
  if (!rows.length) return '';
  const headers = Object.keys(rows[0]);
  const lines = [headers.join(',')];
  rows.forEach(r => lines.push(headers.map(h => csvCell(r[h])).join(',')));
  return lines.join('\n');
}

function safeName(name) {
  return (name || 'sprint').replace(/[^a-zA-Z0-9-_]/g, '_');
}

export function exportTasksCSV(tasks, sprintName, memberMap) {
  const rows = tasks.map(t => ({
    Atividade: t.title,
    Projeto: t.project || '',
    Responsavel: (Array.isArray(t.owners) && t.owners.length ? t.owners : (t.owner_id ? [t.owner_id] : [])).map(id => memberMap[id]?.full_name).filter(Boolean).join('; ') || '',
    Status: STATUS_LABELS[t.status] || t.status,
    Tipo: TYPE_LABELS[t.type] || t.type,
    Prioridade: PRIORITY_LABELS[t.priority] || t.priority,
    Complexidade: t.complexity ?? '',
    Estimativa_h: t.estimated_hours ?? 0,
    Real_h: t.real_hours ?? 0,
    Inicio: t.start_date || '',
    Prazo: t.due_date || '',
    Conclusao: t.completed_date || '',
    Teve_Impedimento: t.has_impediment ? 'Sim' : 'Nao',
    Horas_Bloqueadas: t.blocked_hours ?? 0,
    Teve_Retrabalho: t.has_rework ? 'Sim' : 'Nao',
    Horas_Retrabalho: t.rework_hours ?? 0,
    DoD_Atendida: t.dod_met ? 'Sim' : 'Nao',
    Aprovada: t.approved ? 'Sim' : 'Nao'
  }));
  downloadFile('\ufeff' + toCSV(rows), `tarefas-${safeName(sprintName)}.csv`, 'text/csv;charset=utf-8');
}

export function exportMetricsCSV(memberMetrics, sprintMetrics, sprintName) {
  const rows = memberMetrics.map(x => ({
    Integrante: x.member.full_name,
    Tarefas: x.totalTasks,
    Concluidas: x.completedTasks,
    Entrega_pct: Math.round(x.deliveryRate * 100),
    Aderencia_pct: Math.round(x.avgAdherence * 100),
    Qualidade_pct: Math.round(x.qualityRate * 100),
    Horas_Nao_Planejadas: x.unplannedHours,
    Horas_Retrabalho: x.reworkHours,
    Horas_Bloqueadas: x.blockedHours,
    IDIS: x.idis
  }));
  const summary = [
    `# Resumo da Sprint: ${sprintName}`,
    `Total de tarefas,${sprintMetrics.totalTasks}`,
    `Tarefas concluidas,${sprintMetrics.completedTasks}`,
    `Taxa de conclusao (%),${Math.round(sprintMetrics.completionRate * 100)}`,
    `Horas planejadas,${sprintMetrics.totalEstimated}`,
    `Horas executadas,${sprintMetrics.totalReal}`,
    `Horas nao planejadas,${sprintMetrics.unplannedHours}`,
    `Horas bloqueadas,${sprintMetrics.blockedHours}`,
    `Horas de retrabalho,${sprintMetrics.reworkHours}`,
    ''
  ].join('\n');
  downloadFile('\ufeff' + summary + toCSV(rows), `metricas-${safeName(sprintName)}.csv`, 'text/csv;charset=utf-8');
}

export function exportReportPDF(sprint, sprintMetrics, memberMetrics, tasks) {
  const doc = new jsPDF();
  let y = 18;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('Relatorio de Sprint', 14, y);
  y += 8;

  doc.setFontSize(13);
  doc.text(sprint.name, 14, y);
  y += 7;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const info = [
    `Status: ${sprint.status || '-'}`,
    `Periodo: ${sprint.start_date || '-'} a ${sprint.end_date || '-'}`,
    `Objetivo: ${sprint.goal || '-'}`
  ];
  info.forEach(l => { doc.text(l, 14, y); y += 6; });
  y += 2;

  // Summary metrics
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Resumo', 14, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const summary = [
    `Total de tarefas: ${sprintMetrics.totalTasks}`,
    `Tarefas concluidas: ${sprintMetrics.completedTasks} (${Math.round(sprintMetrics.completionRate * 100)}%)`,
    `Horas planejadas: ${sprintMetrics.totalEstimated}h | executadas: ${sprintMetrics.totalReal}h`,
    `Trabalho nao planejado: ${sprintMetrics.unplannedHours}h`,
    `Retrabalho: ${sprintMetrics.reworkHours}h | Bloqueadas: ${sprintMetrics.blockedHours}h`
  ];
  summary.forEach(l => { doc.text(l, 14, y); y += 6; });
  y += 4;

  // Member IDIS table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Desempenho Individual (IDIS)', 14, y);
  y += 6;
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text('Integrante', 14, y);
  doc.text('Entrega', 90, y);
  doc.text('Aderencia', 112, y);
  doc.text('Qualidade', 138, y);
  doc.text('IDIS', 168, y);
  y += 5;
  doc.setFont('helvetica', 'normal');
  memberMetrics.forEach(x => {
    if (y > 280) { doc.addPage(); y = 18; }
    doc.text(String(x.member.full_name || '').slice(0, 28), 14, y);
    doc.text(`${Math.round(x.deliveryRate * 100)}%`, 90, y);
    doc.text(`${Math.round(x.avgAdherence * 100)}%`, 112, y);
    doc.text(`${Math.round(x.qualityRate * 100)}%`, 138, y);
    doc.text(String(x.idis), 168, y);
    y += 5;
  });
  y += 6;

  // Task list
  if (y > 250) { doc.addPage(); y = 18; }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Tarefas', 14, y);
  y += 6;
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text('Atividade', 14, y);
  doc.text('Status', 120, y);
  doc.text('Resp.', 150, y);
  doc.text('IDIS', 180, y);
  y += 5;
  doc.setFont('helvetica', 'normal');
  tasks.forEach(t => {
    if (y > 280) { doc.addPage(); y = 18; }
    doc.text(String(t.title || '').slice(0, 60), 14, y);
    doc.text(STATUS_LABELS[t.status] || t.status || '', 120, y);
    y += 5;
  });

  doc.save(`relatorio-${safeName(sprint.name)}.pdf`);
}