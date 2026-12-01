import { db } from '@/api/client';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  ArrowLeft, Calendar, CheckCircle2, Clock, AlertTriangle, RefreshCw,
  BarChart3, FolderKanban, TrendingDown, FileText
} from 'lucide-react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  Legend, Cell
} from 'recharts';
import { computeSprintMetrics, computeMemberMetrics, idisColor, getOwnerIds, CELL_OPTIONS } from '@/lib/idis';
import ProjectAttachments from '@/components/ProjectAttachments';
import ProjectNotes from '@/components/ProjectNotes';
import ProjectBacklog from '@/components/ProjectBacklog';
import { generateProjectMarkdown } from '@/lib/projectMarkdown';
import { requireFunctionRows } from '@/lib/apiContract';
import { apiErrorMessage } from '@/lib/apiErrors';

const SPRINT_STATUS_LABELS = { planejamento: 'Planejamento', ativa: 'Ativa', encerrada: 'Encerrada' };
const SPRINT_STATUS_COLORS = {
  planejamento: 'bg-slate-100 text-slate-600',
  ativa: 'bg-emerald-100 text-emerald-700',
  encerrada: 'bg-blue-100 text-blue-700'
};

export default function ProjectDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [project, setProject] = useState(null);
  const [sprints, setSprints] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [cellFilter, setCellFilter] = useState('all');
  const requestSequence = useRef(0);

  const loadData = useCallback(async () => {
    const requestId = ++requestSequence.current;
    setLoading(true);
    setLoadError(null);
    setProject(null);
    setSprints([]);
    setTasks([]);
    setMembers([]);

    try {
      const loadedProject = await db.entities.Project.get(id, { allowNotFound: true });
      if (requestId !== requestSequence.current) return;
      if (!loadedProject) {
        setProject(null);
        return;
      }

      const [allSprints, usersRes, allTasks] = await Promise.all([
        db.entities.Sprint.listAll('-created_date'),
        db.functions.invoke('listUsers', {}),
        db.entities.Task.listAll('-created_date')
      ]);
      if (requestId !== requestSequence.current) return;

      const userRows = requireFunctionRows(usersRes, 'users', 'User');
      const projectSprints = allSprints.filter(s => s.project_id === id);
      const sprintIds = new Set(projectSprints.map(s => s.id));
      setProject(loadedProject);
      setMembers(userRows);
      setSprints(projectSprints);
      setTasks(allTasks.filter(t => sprintIds.has(t.sprint_id)));
    } catch (e) {
      if (requestId !== requestSequence.current) return;
      setLoadError(apiErrorMessage(e, 'Não foi possível carregar o projeto.'));
    } finally {
      if (requestId === requestSequence.current) setLoading(false);
    }
  }, [id]);

  useEffect(() => { loadData(); }, [loadData]);

  const filteredTasks = useMemo(() => {
    if (cellFilter === 'all') return tasks;
    return tasks.filter(t => t.cell === cellFilter);
  }, [tasks, cellFilter]);

  // Apenas itens alocados em sprints entram nas métricas do projeto
  const sprintTasks = useMemo(() => filteredTasks.filter(t => t.sprint_id), [filteredTasks]);

  const filteredSprints = useMemo(() => {
    if (cellFilter === 'all') return sprints;
    const sprintIdsWithCell = new Set(sprintTasks.map(t => t.sprint_id));
    return sprints.filter(s => sprintIdsWithCell.has(s.id));
  }, [sprints, sprintTasks, cellFilter]);

  const projectMetrics = useMemo(() => computeSprintMetrics(sprintTasks), [sprintTasks]);

  const memberMetrics = useMemo(() => {
    return members.map(m => {
      const mtasks = sprintTasks.filter(t => getOwnerIds(t).includes(m.id));
      return { member: m, ...computeMemberMetrics(mtasks) };
    }).filter(x => x.totalTasks > 0);
  }, [sprintTasks, members]);

  // Histórico: IDIS por integrante em cada sprint (matriz)
  const historyMatrix = useMemo(() => {
    return filteredSprints.map(s => {
      const sTasks = sprintTasks.filter(t => t.sprint_id === s.id);
      const perMember = members.map(m => {
        const mtasks = sTasks.filter(t => getOwnerIds(t).includes(m.id));
        if (mtasks.length === 0) return { memberId: m.id, idis: null };
        return { memberId: m.id, idis: computeMemberMetrics(mtasks).idis };
      });
      return { sprint: s, perMember };
    });
  }, [filteredSprints, sprintTasks, members]);

  const unplannedImpactData = memberMetrics.map(x => ({
    name: (x.member.full_name || '').split(' ')[0],
    Atual: x.idis,
    'Sem não planejadas': x.idisWithoutUnplanned
  }));

  const avgUnplannedImpact = memberMetrics.length > 0
    ? Math.round(memberMetrics.reduce((s, x) => s + x.unplannedImpact, 0) / memberMetrics.length)
    : 0;

  const exportMarkdown = async () => {
    try {
      const [allComments, allNotes] = await Promise.all([
        db.entities.Comment.listAll('-created_date'),
        db.entities.Note.listAll('-created_date')
      ]);
      const taskIds = new Set(tasks.map(t => t.id));
      const comments = allComments.filter(c => taskIds.has(c.task_id));
      const notes = allNotes.filter(n => n.project_id === id);
      const md = generateProjectMarkdown({ project, sprints, tasks, members, comments, notes });
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(project.name || 'projeto').replace(/[^a-zA-Z0-9-_]/g, '_')}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      alert('Erro ao gerar markdown: ' + e.message);
    }
  };

  if (loading) {
    return <div className="flex items-center justify-center h-full"><div className="w-8 h-8 border-4 border-slate-200 border-t-[#4A7BC7] rounded-full animate-spin" /></div>;
  }
  if (loadError) {
    return (
      <div className="p-8 max-w-2xl mx-auto text-center">
        <p className="text-sm text-destructive mb-3">{loadError}</p>
        <Button variant="outline" onClick={loadData}>Tentar novamente</Button>
      </div>
    );
  }
  if (!project) {
    return <div className="p-8 text-center text-muted-foreground">Projeto não encontrado ou sem acesso.</div>;
  }

  return (
    <div className="p-6 lg:p-8 max-w-[1400px] mx-auto">
      <Button variant="ghost" onClick={() => navigate('/projects')} className="mb-4 -ml-2 text-muted-foreground">
        <ArrowLeft className="w-4 h-4 mr-1" /> Projetos
      </Button>

      {/* Header */}
      <div className="flex items-center justify-between gap-3 mb-6 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl flex items-center justify-center" style={{ backgroundColor: (project.color || '#4A7BC7') + '22' }}>
            <FolderKanban className="w-6 h-6" style={{ color: project.color || '#4A7BC7' }} />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-foreground tracking-tight">{project.name}</h1>
            {project.description && <p className="text-sm text-muted-foreground mt-0.5">{project.description}</p>}
          </div>
        </div>
        <Button variant="outline" onClick={exportMarkdown} className="gap-1.5">
          <FileText className="w-4 h-4" /> Exportar Markdown
        </Button>
      </div>

      {/* KPI cards (agregado do projeto) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <KpiCard icon={CheckCircle2} label="Taxa de conclusão" value={`${Math.round(projectMetrics.completionRate * 100)}%`} sub={`${projectMetrics.completedTasks}/${projectMetrics.totalTasks} tarefas`} color="emerald" />
        <KpiCard icon={Clock} label="Horas planejadas" value={`${projectMetrics.totalEstimated}h`} sub={`${projectMetrics.totalReal}h executadas`} color="blue" />
        <KpiCard icon={AlertTriangle} label="Trabalho não planejado" value={`${projectMetrics.unplannedHours}h`} sub={`${projectMetrics.plannedTasks} planejadas · ${projectMetrics.totalTasks - projectMetrics.plannedTasks} não planejadas`} color="amber" />
        <KpiCard icon={RefreshCw} label="Retrabalho" value={`${projectMetrics.reworkHours}h`} sub={`${projectMetrics.blockedHours}h bloqueadas`} color="red" />
      </div>

      {/* Sprints do projeto (histórico) */}
      <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
        <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
          <Calendar className="w-4 h-4 text-[#4A7BC7]" /> Sprints do projeto ({filteredSprints.length})
        </h2>
        <Select value={cellFilter} onValueChange={setCellFilter}>
          <SelectTrigger className="w-48 h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas as células</SelectItem>
            {CELL_OPTIONS.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      {filteredSprints.length === 0 ? (
        <p className="text-sm text-muted-foreground mb-6">Nenhuma sprint vinculada. Vincule sprints a este projeto na página de Sprints.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 mb-8">
          {filteredSprints.map(s => {
            const sTasks = sprintTasks.filter(t => t.sprint_id === s.id);
            const done = sTasks.filter(t => t.status === 'DONE').length;
            const progress = sTasks.length > 0 ? Math.round((done / sTasks.length) * 100) : 0;
            return (
              <Link key={s.id} to={`/?sprint=${s.id}`}
                className="bg-white rounded-xl border border-border p-4 hover:shadow-md hover:border-[#4A7BC7]/40 transition-all">
                <div className="flex items-start justify-between mb-2">
                  <h3 className="font-medium text-foreground text-sm">{s.name}</h3>
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${SPRINT_STATUS_COLORS[s.status] || SPRINT_STATUS_COLORS.planejamento}`}>
                    {SPRINT_STATUS_LABELS[s.status] || 'Planejamento'}
                  </span>
                </div>
                {s.goal && <p className="text-xs text-muted-foreground line-clamp-1 mb-2">{s.goal}</p>}
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-muted-foreground">{sTasks.length} tarefas</span>
                  <span className="text-emerald-600 font-medium">{progress}%</span>
                </div>
                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${progress}%` }} />
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {/* Backlog do projeto */}
      <ProjectBacklog projectId={id} />

      {/* Anexos do projeto */}
      <ProjectAttachments tasks={filteredTasks} />

      {/* Notas do projeto */}
      <ProjectNotes projectId={id} />

      {/* Desempenho individual agregado do projeto */}
      <Card className="border-border shadow-sm mb-6">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#4A7BC7]" /> Desempenho Individual no Projeto — IDIS
          </CardTitle>
          <p className="text-xs text-muted-foreground">Índice agregado de todas as sprints do projeto (0-100)</p>
        </CardHeader>
        <CardContent>
          {memberMetrics.length > 0 ? (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={memberMetrics.map(x => ({ name: (x.member.full_name || '').split(' ')[0], IDIS: x.idis }))} margin={{ top: 5, right: 10, left: -15, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#6B7280' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#6B7280' }} />
                <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12, border: '1px solid #E5E7EB' }} />
                <Bar dataKey="IDIS" radius={[4, 4, 0, 0]}>
                  {memberMetrics.map((x, i) => <Cell key={i} fill={x.idis >= 90 ? '#10B981' : x.idis >= 75 ? '#4A7BC7' : x.idis >= 60 ? '#F59E0B' : '#EF4444'} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : <p className="text-sm text-muted-foreground py-8 text-center">Nenhuma tarefa atribuída ainda.</p>}
        </CardContent>
      </Card>

      {/* Impacto do trabalho não planejado */}
      <Card className="border-border shadow-sm mb-6">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <TrendingDown className="w-4 h-4 text-amber-500" /> Impacto do Trabalho Não Planejado no IDIS
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            O trabalho não planejado tem peso de 10% no IDIS. Comparação do IDIS atual com o valor caso não houvesse penalidade por horas não planejadas.
          </p>
        </CardHeader>
        <CardContent>
          {unplannedImpactData.length > 0 ? (
            <>
              <div className="flex items-center gap-2 mb-3 text-xs">
                <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 font-medium">
                  Impacto médio: −{avgUnplannedImpact} pts no IDIS
                </span>
              </div>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={unplannedImpactData} margin={{ top: 5, right: 10, left: -15, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#6B7280' }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#6B7280' }} />
                  <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12, border: '1px solid #E5E7EB' }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="Atual" fill="#4A7BC7" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Sem não planejadas" fill="#10B981" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </>
          ) : <p className="text-sm text-muted-foreground py-8 text-center">Sem dados para comparar.</p>}
        </CardContent>
      </Card>

      {/* Histórico: matriz integrante × sprint */}
      {sprints.length > 0 && memberMetrics.length > 0 && (
        <Card className="border-border shadow-sm mb-6">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">Histórico de desempenho por Sprint</CardTitle>
            <p className="text-xs text-muted-foreground">IDIS de cada integrante em cada sprint do projeto</p>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="text-left font-medium py-2 px-2 sticky left-0 bg-white">Integrante</th>
                    {historyMatrix.map(h => (
                      <th key={h.sprint.id} className="text-center font-medium py-2 px-2 min-w-[90px]">{h.sprint.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {memberMetrics.map(x => (
                    <tr key={x.member.id} className="border-b border-border/50 hover:bg-muted/30">
                      <td className="py-2.5 px-2 sticky left-0 bg-white">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-semibold text-white" style={{ backgroundColor: x.member.color || '#4A7BC7' }}>
                            {x.member.initials || x.member.full_name.slice(0, 2).toUpperCase()}
                          </div>
                          <span className="font-medium">{x.member.full_name}</span>
                        </div>
                      </td>
                      {historyMatrix.map(h => {
                        const cell = h.perMember.find(c => c.memberId === x.member.id);
                        const val = cell?.idis;
                        return (
                          <td key={h.sprint.id} className="text-center py-2.5 px-2">
                            {val == null ? (
                              <span className="text-muted-foreground/40">—</span>
                            ) : (
                              <span className={`inline-flex items-center justify-center min-w-[40px] px-2 py-1 rounded-lg text-xs font-bold text-white ${idisColor(val).bg}`}>{val}</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Tabela detalhada agregada */}
      <Card className="border-border shadow-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold">Detalhamento por integrante (projeto)</CardTitle>
        </CardHeader>
        <CardContent>
          {memberMetrics.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="text-left font-medium py-2 px-2">Integrante</th>
                    <th className="text-center font-medium py-2 px-2">Entrega</th>
                    <th className="text-center font-medium py-2 px-2">Aderência</th>
                    <th className="text-center font-medium py-2 px-2">Qualidade</th>
                    <th className="text-center font-medium py-2 px-2">Não planej.</th>
                    <th className="text-center font-medium py-2 px-2">Retrabalho</th>
                    <th className="text-center font-medium py-2 px-2">Impacto NP</th>
                    <th className="text-center font-medium py-2 px-2">IDIS</th>
                  </tr>
                </thead>
                <tbody>
                  {memberMetrics.map(x => (
                    <tr key={x.member.id} className="border-b border-border/50 hover:bg-muted/30">
                      <td className="py-2.5 px-2">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-semibold text-white" style={{ backgroundColor: x.member.color || '#4A7BC7' }}>
                            {x.member.initials || x.member.full_name.slice(0, 2).toUpperCase()}
                          </div>
                          <span className="font-medium">{x.member.full_name}</span>
                        </div>
                      </td>
                      <td className="text-center py-2.5 px-2">{Math.round(x.deliveryRate * 100)}%</td>
                      <td className="text-center py-2.5 px-2">{Math.round(x.avgAdherence * 100)}%</td>
                      <td className="text-center py-2.5 px-2">{Math.round(x.qualityRate * 100)}%</td>
                      <td className="text-center py-2.5 px-2">{x.unplannedHours}h</td>
                      <td className="text-center py-2.5 px-2">{x.reworkHours}h</td>
                      <td className="text-center py-2.5 px-2 text-amber-600 font-medium">−{x.unplannedImpact}</td>
                      <td className="text-center py-2.5 px-2">
                        <span className={`inline-flex items-center justify-center min-w-[44px] px-2 py-1 rounded-lg text-xs font-bold text-white ${idisColor(x.idis).bg}`}>{x.idis}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="text-sm text-muted-foreground py-4 text-center">Nenhuma tarefa atribuída ainda.</p>}
        </CardContent>
      </Card>
    </div>
  );
}

function KpiCard({ icon: Icon, label, value, sub, color }) {
  const colors = {
    emerald: 'bg-emerald-50 text-emerald-600',
    blue: 'bg-blue-50 text-blue-600',
    amber: 'bg-amber-50 text-amber-600',
    red: 'bg-red-50 text-red-600'
  };
  return (
    <Card className="border-border shadow-sm">
      <CardContent className="pt-4">
        <div className="flex items-center gap-3">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${colors[color]}`}>
            <Icon className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="text-xl font-bold text-foreground leading-tight">{value}</div>
            <div className="text-[11px] text-muted-foreground">{sub}</div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}