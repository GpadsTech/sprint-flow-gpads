import { db } from '@/api/client';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { TrendingDown, BarChart3, CheckCircle2, Clock, AlertTriangle, RefreshCw, Target } from 'lucide-react';
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Legend, Line, Cell
} from 'recharts';
import {
  computeSprintMetrics, computeMemberMetrics, computeBurndown, idisColor, getOwnerIds
} from '@/lib/idis';
import UserAvatar from '@/components/UserAvatar';
import { exportTasksCSV, exportMetricsCSV, exportReportPDF } from '@/lib/exporters';
import { useAuth } from '@/lib/AuthContext';
import { Download } from 'lucide-react';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { requireFunctionRows } from '@/lib/apiContract';
import { apiErrorMessage } from '@/lib/apiErrors';

export default function Dashboard() {
  const { user: currentUser } = useAuth();
  const isAdmin = currentUser?.role === 'admin';
  const [sprints, setSprints] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [tasksSprintId, setTasksSprintId] = useState('');
  const [members, setMembers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [selectedSprint, setSelectedSprint] = useState('');
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [overviewError, setOverviewError] = useState('');
  const [tasksError, setTasksError] = useState('');
  const overviewRequestRef = useRef(0);
  const tasksRequestRef = useRef(0);
  const { toast } = useToast();

  const loadOverview = useCallback(async () => {
    const requestId = ++overviewRequestRef.current;
    setOverviewLoading(true);
    setOverviewError('');
    try {
      const [s, usersRes, p] = await Promise.all([
        db.entities.Sprint.listAll('-created_date'),
        db.functions.invoke('listUsers', {}),
        db.entities.Project.listAll('-created_date')
      ]);
      if (requestId !== overviewRequestRef.current) return;
      const userRows = requireFunctionRows(usersRes, 'users', 'User');
      setSprints(s);
      setMembers(userRows);
      setProjects(p);
      const urlSprint = new URLSearchParams(window.location.search).get('sprint');
      if (urlSprint && s.some(x => x.id === urlSprint)) setSelectedSprint(urlSprint);
      else if (s.length > 0) setSelectedSprint(s[0].id);
    } catch (e) {
      if (requestId !== overviewRequestRef.current) return;
      const message = apiErrorMessage(e, 'Não foi possível carregar os dados do dashboard.');
      setOverviewError(message);
      toast({ title: 'Erro ao carregar o dashboard', description: message, variant: 'destructive' });
    } finally {
      if (requestId === overviewRequestRef.current) setOverviewLoading(false);
    }
  }, [toast]);

  const loadTasks = useCallback(async ({ notify = true } = {}) => {
    const requestId = ++tasksRequestRef.current;
    if (!selectedSprint) {
      setTasks([]);
      setTasksSprintId('');
      setTasksError('');
      setTasksLoading(false);
      return;
    }
    setTasksLoading(true);
    setTasksError('');
    try {
      const t = await db.entities.Task.filterAll({ sprint_id: selectedSprint }, '-created_date');
      if (requestId !== tasksRequestRef.current) return;
      setTasks(t);
      setTasksSprintId(selectedSprint);
    } catch (e) {
      if (requestId !== tasksRequestRef.current) return;
      const message = apiErrorMessage(e, 'Não foi possível carregar as tarefas da sprint.');
      setTasks([]);
      setTasksSprintId('');
      setTasksError(message);
      if (notify) toast({ title: 'Erro ao carregar as tarefas', description: message, variant: 'destructive' });
    } finally {
      if (requestId === tasksRequestRef.current) setTasksLoading(false);
    }
  }, [selectedSprint, toast]);

  useEffect(() => { loadOverview(); }, [loadOverview]);
  useEffect(() => { loadTasks(); }, [loadTasks]);

  const sprint = sprints.find(s => s.id === selectedSprint);
  const sprintProject = projects.find(p => p.id === sprint?.project_id);
  const sprintTasks = tasksSprintId === selectedSprint ? tasks : [];
  const sprintMetrics = useMemo(() => computeSprintMetrics(sprintTasks), [sprintTasks]);
  const burndown = useMemo(() => computeBurndown(sprintTasks, sprint), [sprintTasks, sprint]);

  const memberMetrics = useMemo(() => {
    return members.map(m => {
      const mtasks = sprintTasks.filter(t => getOwnerIds(t).includes(m.id));
      return { member: m, ...computeMemberMetrics(mtasks) };
    }).filter(x => x.totalTasks > 0);
  }, [sprintTasks, members]);

  const estVsReal = memberMetrics.map(x => ({
    name: (x.member.full_name || '').split(' ')[0],
    Estimado: Math.round(x.totalEstimated),
    Real: Math.round(x.totalReal)
  }));

  if (overviewLoading && sprints.length === 0) {
    return <div className="flex items-center justify-center h-full"><div className="w-8 h-8 border-4 border-slate-200 border-t-[#4A7BC7] rounded-full animate-spin" /></div>;
  }

  if (overviewError && sprints.length === 0) {
    return (
      <div className="p-8 max-w-2xl mx-auto text-center">
        <p className="text-sm text-destructive mb-3">{overviewError}</p>
        <Button variant="outline" onClick={loadOverview}>Tentar novamente</Button>
      </div>
    );
  }

  if (sprints.length === 0) {
    return (
      <div className="p-8">
        <EmptyState text="Crie uma sprint em Sprints para começar a ver as métricas." />
      </div>
    );
  }

  return (
    <div className="p-6 lg:p-8 max-w-[1400px] mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted-foreground mt-0.5 flex items-center gap-1.5">
            Avaliação de desempenho da Sprint
            {sprintProject && (
              <span className="inline-flex items-center gap-1.5 ml-1 text-xs font-medium px-2 py-0.5 rounded-full"
                style={{ backgroundColor: `${sprintProject.color || '#4A7BC7'}15`, color: sprintProject.color || '#4A7BC7' }}>
                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: sprintProject.color || '#4A7BC7' }} />
                {sprintProject.name}
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={selectedSprint} onValueChange={setSelectedSprint}>
            <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
            <SelectContent>
              {sprints.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
            </SelectContent>
          </Select>
          {isAdmin && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="h-9" disabled={!selectedSprint || tasksLoading || tasksError || tasksSprintId !== selectedSprint}>
                  <Download className="w-4 h-4 mr-1" /> Exportar
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => exportTasksCSV(sprintTasks, sprint?.name, Object.fromEntries(members.map(m => [m.id, m])))}>
                  Tarefas (CSV)
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => exportMetricsCSV(memberMetrics, sprintMetrics, sprint?.name)}>
                  Metricas / IDIS (CSV)
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => exportReportPDF(sprint, sprintMetrics, memberMetrics, sprintTasks)}>
                  Relatorio completo (PDF)
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {(overviewError || tasksError) && (
        <div className="mb-6 flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          <span>{overviewError || tasksError}</span>
          <Button type="button" variant="outline" size="sm" onClick={overviewError ? loadOverview : loadTasks}>
            Tentar novamente
          </Button>
        </div>
      )}

      {tasksLoading && (
        <p className="mb-4 text-xs text-muted-foreground text-center">Carregando tarefas da sprint…</p>
      )}

      {sprint?.goal && (
        <div className="mb-6 p-4 rounded-xl bg-gradient-to-r from-[#4A7BC7]/10 to-transparent border border-[#4A7BC7]/20">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#2D5FA0] uppercase tracking-wide mb-1">
            <Target className="w-3.5 h-3.5" /> Sprint Goal
          </div>
          <p className="text-sm text-foreground">{sprint.goal}</p>
        </div>
      )}

      {tasksError && (
        <div className="mb-6 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          As métricas e os relatórios desta sprint foram ocultados porque os dados de tarefas não puderam ser carregados.
        </div>
      )}

      {!tasksError && !tasksLoading && tasksSprintId === selectedSprint && (
        <>
      {/* Metric cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <MetricCard icon={CheckCircle2} label="Taxa de conclusão"
          value={`${Math.round(sprintMetrics.completionRate * 100)}%`}
          sub={`${sprintMetrics.completedTasks}/${sprintMetrics.totalTasks} tarefas`} color="emerald" />
        <MetricCard icon={Clock} label="Horas planejadas"
          value={`${sprintMetrics.totalEstimated}h`} sub={`${sprintMetrics.totalReal}h executadas`} color="blue" />
        <MetricCard icon={AlertTriangle} label="Trabalho não planejado"
          value={`${sprintMetrics.unplannedHours}h`} sub="horas não planejadas" color="amber" />
        <MetricCard icon={RefreshCw} label="Retrabalho"
          value={`${sprintMetrics.reworkHours}h`} sub={`${sprintMetrics.blockedHours}h bloqueadas`} color="red" />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
        <Card className="border-border shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <TrendingDown className="w-4 h-4 text-[#4A7BC7]" /> Gráfico Burndown
            </CardTitle>
            <p className="text-xs text-muted-foreground">dias da sprint / horas planejadas</p>
          </CardHeader>
          <CardContent>
            {burndown.length > 0 ? (
              <ResponsiveContainer width="100%" height={240}>
                <AreaChart data={burndown} margin={{ top: 5, right: 10, left: -15, bottom: 0 }}>
                  <defs>
                    <linearGradient id="burnGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#4A7BC7" stopOpacity={0.3} />
                      <stop offset="100%" stopColor="#4A7BC7" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                  <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#6B7280' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#6B7280' }} />
                  <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12, border: '1px solid #E5E7EB' }} />
                  <Area type="monotone" dataKey="real" stroke="#4A7BC7" strokeWidth={2} fill="url(#burnGrad)" name="Real" />
                  <Line type="monotone" dataKey="ideal" stroke="#9CA3AF" strokeWidth={1.5} strokeDasharray="5 5" dot={false} name="Ideal" />
                </AreaChart>
              </ResponsiveContainer>
            ) : <EmptyChart text="Defina datas da sprint e estimativas para ver o burndown." />}
          </CardContent>
        </Card>

        <Card className="border-border shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#4A7BC7]" /> Estimativa × Real
            </CardTitle>
            <p className="text-xs text-muted-foreground">horas por integrante</p>
          </CardHeader>
          <CardContent>
            {estVsReal.length > 0 ? (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={estVsReal} margin={{ top: 5, right: 10, left: -15, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#6B7280' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#6B7280' }} />
                  <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12, border: '1px solid #E5E7EB' }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="Estimado" fill="#B4C6E7" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Real" fill="#4A7BC7" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : <EmptyChart text="Atribua tarefas aos integrantes para ver o gráfico." />}
          </CardContent>
        </Card>
      </div>

      {/* Individual performance */}
      <Card className="border-border shadow-sm mb-6">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold">Desempenho Individual — IDIS</CardTitle>
          <p className="text-xs text-muted-foreground">Índice de Desempenho Individual da Sprint (0-100)</p>
        </CardHeader>
        <CardContent>
          {memberMetrics.length > 0 ? (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={memberMetrics.map(x => ({
                name: (x.member.full_name || '').split(' ')[0],
                IDIS: x.idis
              }))} margin={{ top: 5, right: 10, left: -15, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#6B7280' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#6B7280' }} />
                <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12, border: '1px solid #E5E7EB' }} />
                <Bar dataKey="IDIS" radius={[4, 4, 0, 0]}>
                  {memberMetrics.map((x, i) => <Cell key={i} fill={x.idis >= 90 ? '#10B981' : x.idis >= 75 ? '#4A7BC7' : x.idis >= 60 ? '#F59E0B' : '#EF4444'} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : <EmptyChart text="Atribua tarefas para calcular o IDIS." />}
        </CardContent>
      </Card>

      {/* Detailed table */}
      <Card className="border-border shadow-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold">Detalhamento por integrante</CardTitle>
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
                    <th className="text-center font-medium py-2 px-2">IDIS</th>
                  </tr>
                </thead>
                <tbody>
                  {memberMetrics.map(x => (
                    <tr key={x.member.id} className="border-b border-border/50 hover:bg-muted/30">
                      <td className="py-2.5 px-2">
                        <div className="flex items-center gap-2">
                        <UserAvatar user={x.member} size="sm" className="border-0" />
                        <span className="font-medium">{x.member.full_name}</span>
                        </div>
                      </td>
                      <td className="text-center py-2.5 px-2">{Math.round(x.deliveryRate * 100)}%</td>
                      <td className="text-center py-2.5 px-2">{Math.round(x.avgAdherence * 100)}%</td>
                      <td className="text-center py-2.5 px-2">{Math.round(x.qualityRate * 100)}%</td>
                      <td className="text-center py-2.5 px-2">{x.unplannedHours}h</td>
                      <td className="text-center py-2.5 px-2">{x.reworkHours}h</td>
                      <td className="text-center py-2.5 px-2">
                        <span className={`inline-flex items-center justify-center min-w-[44px] px-2 py-1 rounded-lg text-xs font-bold text-white ${idisColor(x.idis).bg}`}>
                          {x.idis}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="text-sm text-muted-foreground py-4 text-center">Nenhuma tarefa atribuída ainda.</p>}
        </CardContent>
      </Card>
        </>
      )}
    </div>
  );
}

function MetricCard({ icon: Icon, label, value, sub, color }) {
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

function EmptyChart({ text }) {
  return <div className="h-[240px] flex items-center justify-center text-sm text-muted-foreground text-center px-6">{text}</div>;
}
function EmptyState({ text }) {
  return <div className="flex flex-col items-center justify-center py-20 text-center text-muted-foreground"><p>{text}</p></div>;
}