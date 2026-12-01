import {
  computeSprintMetrics, computeMemberMetrics,
  STATUS_LABELS, PRIORITY_LABELS, TYPE_LABELS, getOwnerIds
} from './idis';
import { apiFileUrl } from './mediaUrls.js';

export function generateProjectMarkdown({ project, sprints, tasks, members, comments, notes }) {
  const memberMap = Object.fromEntries(members.map(m => [m.id, m]));
  let md = '';

  // ===== Header =====
  md += `# ${project.name}\n\n`;
  if (project.description) md += `> ${project.description}\n\n`;
  md += `**Período:** ${project.start_date || '—'} a ${project.end_date || '—'}  \n`;
  md += `**Gerado em:** ${new Date().toLocaleString('pt-BR')}\n\n`;
  md += `---\n\n`;

  // ===== Resumo =====
  const projMetrics = computeSprintMetrics(tasks);
  md += `## 📊 Resumo do Projeto\n\n`;
  md += `| Métrica | Valor |\n|---|---|\n`;
  md += `| Total de tarefas | ${projMetrics.totalTasks} |\n`;
  md += `| Tarefas concluídas | ${projMetrics.completedTasks} (${Math.round(projMetrics.completionRate * 100)}%) |\n`;
  md += `| Tarefas planejadas | ${projMetrics.plannedTasks} |\n`;
  md += `| Horas planejadas | ${projMetrics.totalEstimated}h |\n`;
  md += `| Horas executadas | ${projMetrics.totalReal}h |\n`;
  md += `| Trabalho não planejado | ${projMetrics.unplannedHours}h |\n`;
  md += `| Horas bloqueadas | ${projMetrics.blockedHours}h |\n`;
  md += `| Horas de retrabalho | ${projMetrics.reworkHours}h |\n\n`;

  // ===== Membros =====
  md += `## 👥 Membros do Projeto\n\n`;
  const projectMemberIds = new Set([
    ...(project.members || []),
    ...tasks.flatMap(t => getOwnerIds(t))
  ]);
  const projectMembers = members.filter(m => projectMemberIds.has(m.id));
  if (projectMembers.length > 0) {
    md += `| Integrante | Função | Células |\n|---|---|---|\n`;
    projectMembers.forEach(m => {
      md += `| ${m.full_name || m.email} | ${m.role_title || '—'} | ${(m.cells || []).join(', ') || '—'} |\n`;
    });
    md += `\n`;
  } else {
    md += `_Nenhum membro vinculado._\n\n`;
  }

  // ===== Desempenho Individual (IDIS) =====
  md += `## 🏆 Desempenho Individual — IDIS (agregado do projeto)\n\n`;
  const memberMetrics = members.map(m => {
    const mtasks = tasks.filter(t => getOwnerIds(t).includes(m.id));
    return { member: m, ...computeMemberMetrics(mtasks) };
  }).filter(x => x.totalTasks > 0);

  if (memberMetrics.length > 0) {
    md += `| Integrante | Tarefas | Concluídas | Entrega | Aderência | Qualidade | NP (h) | Retrab. (h) | Impacto NP | IDIS |\n`;
    md += `|---|---|---|---|---|---|---|---|---|---|\n`;
    memberMetrics.forEach(x => {
      md += `| ${x.member.full_name || x.member.email} | ${x.totalTasks} | ${x.completedTasks} | ${Math.round(x.deliveryRate * 100)}% | ${Math.round(x.avgAdherence * 100)}% | ${Math.round(x.qualityRate * 100)}% | ${x.unplannedHours} | ${x.reworkHours} | −${x.unplannedImpact} | **${x.idis}** |\n`;
    });
    md += `\n`;
  } else {
    md += `_Nenhuma tarefa atribuída ainda._\n\n`;
  }

  // ===== Sprints =====
  md += `## 📅 Sprints\n\n`;
  if (sprints.length === 0) {
    md += `_Nenhuma sprint vinculada a este projeto._\n\n`;
  }
  sprints.forEach(s => {
    const sprintTasks = tasks.filter(t => t.sprint_id === s.id);
    const sprintMetrics = computeSprintMetrics(sprintTasks);
    md += `### ${s.name}\n\n`;
    md += `- **Status:** ${s.status || '—'}\n`;
    md += `- **Período:** ${s.start_date || '—'} a ${s.end_date || '—'}\n`;
    if (s.goal) md += `- **Objetivo:** ${s.goal}\n`;
    md += `- **Tarefas:** ${sprintMetrics.totalTasks} | **Concluídas:** ${sprintMetrics.completedTasks} (${Math.round(sprintMetrics.completionRate * 100)}%)\n`;
    md += `- **Horas:** ${sprintMetrics.totalEstimated}h planejadas | ${sprintMetrics.totalReal}h executadas\n\n`;

    // IDIS por membro na sprint
    const sprintMemberMetrics = members.map(m => {
      const mtasks = sprintTasks.filter(t => getOwnerIds(t).includes(m.id));
      return { member: m, ...computeMemberMetrics(mtasks) };
    }).filter(x => x.totalTasks > 0);
    if (sprintMemberMetrics.length > 0) {
      md += `#### Desempenho Individual na Sprint\n\n`;
      md += `| Integrante | Tarefas | Entrega | Aderência | Qualidade | IDIS |\n|---|---|---|---|---|---|\n`;
      sprintMemberMetrics.forEach(x => {
        md += `| ${x.member.full_name || x.member.email} | ${x.totalTasks} | ${Math.round(x.deliveryRate * 100)}% | ${Math.round(x.avgAdherence * 100)}% | ${Math.round(x.qualityRate * 100)}% | **${x.idis}** |\n`;
      });
      md += `\n`;
    }

    // Tarefas detalhadas
    if (sprintTasks.length > 0) {
      md += `#### Tarefas\n\n`;
      sprintTasks.forEach((t, idx) => {
        md += `##### ${idx + 1}. ${t.title}\n\n`;
        const owners = getOwnerIds(t).map(id => memberMap[id]?.full_name).filter(Boolean).join(', ');
        md += `- **Status:** ${STATUS_LABELS[t.status] || t.status} | **Tipo:** ${TYPE_LABELS[t.type] || t.type} | **Prioridade:** ${PRIORITY_LABELS[t.priority] || t.priority}\n`;
        md += `- **Complexidade:** ${t.complexity || '—'} | **Estimativa:** ${t.estimated_hours || 0}h | **Real:** ${t.real_hours || 0}h\n`;
        md += `- **Responsáveis:** ${owners || '—'}\n`;
        if (t.start_date || t.due_date || t.completed_date) {
          md += `- **Início:** ${t.start_date || '—'} | **Prazo:** ${t.due_date || '—'}${t.completed_date ? ` | **Conclusão:** ${t.completed_date}` : ''}\n`;
        }
        if (t.has_impediment) md += `- **⚠️ Impedimento:** ${t.impediment_desc || 'Sim'} (${t.blocked_hours || 0}h bloqueadas)\n`;
        if (t.has_rework) md += `- **🔄 Retrabalho:** ${t.rework_hours || 0}h\n`;
        if (t.dod_met) md += `- **✅ Definition of Done atendida**\n`;
        if (t.approved) md += `- **✅ Aprovada**\n`;
        if (t.deviation_reason) md += `- **Motivo do desvio:** ${t.deviation_reason}\n`;
        if (t.description) md += `- **Descrição:** ${t.description}\n`;
        if (t.observations) md += `- **Observações:** ${t.observations}\n`;

        // Anexos
        if (t.attachments && t.attachments.length > 0) {
          md += `- **Anexos:**\n`;
          t.attachments.forEach(a => {
            const fileUrl = apiFileUrl(a.url);
            const attachment = fileUrl
              ? `[${a.name || 'arquivo'}](${fileUrl})`
              : `${a.name || 'arquivo'} (link indisponível)`;
            md += `  - ${attachment}${a.uploaded_by_name ? ` _(enviado por ${a.uploaded_by_name})_` : ''}\n`;
          });
        }

        // Comentários
        const taskComments = comments.filter(c => c.task_id === t.id);
        if (taskComments.length > 0) {
          md += `- **Comentários:**\n`;
          taskComments.forEach(c => {
            md += `  - **${c.author_name || 'Anônimo'}:** ${c.text}\n`;
          });
        }
        md += `\n`;
      });
    }
  });

  // ===== Notas =====
  if (notes && notes.length > 0) {
    md += `## 📝 Notas do Projeto\n\n`;
    notes.forEach(n => {
      md += `### ${n.title}\n\n`;
      if (n.author_name) md += `*Por ${n.author_name}*\n\n`;
      md += `${n.content || '—'}\n\n`;
    });
  }

  // ===== Anexos consolidados =====
  const allAttachments = tasks.flatMap(t => (t.attachments || []).map(a => ({ ...a, task: t.title })));
  if (allAttachments.length > 0) {
    md += `## 📎 Anexos Consolidados\n\n`;
    md += `| Arquivo | Atividade | Enviado por |\n|---|---|---|\n`;
    allAttachments.forEach(a => {
      const fileUrl = apiFileUrl(a.url);
      const attachment = fileUrl
        ? `[${a.name || 'arquivo'}](${fileUrl})`
        : `${a.name || 'arquivo'} (link indisponível)`;
      md += `| ${attachment} | ${a.task} | ${a.uploaded_by_name || '—'} |\n`;
    });
    md += `\n`;
  }

  md += `---\n*Documento gerado automaticamente pelo SprintFlow IDIS em ${new Date().toLocaleString('pt-BR')}*\n`;

  return md;
}