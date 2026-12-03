import { db } from '@/api/client';
import React, { useState, useEffect, useCallback, useRef } from 'react';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Upload, FileSpreadsheet, CheckCircle2, ArrowRight, AlertCircle, FileText, Sparkles } from 'lucide-react';
import { useToast } from '@/components/ui/use-toast';
import { useAuth } from '@/lib/AuthContext';
import { buildCsvTaskPayloads } from '@/lib/csvTaskImport';
import { ENTITY_BULK_LIMIT } from '../../server/lib/entity-limits.js';
import { apiErrorMessage } from '@/lib/apiErrors';

function parseCSV(text) {
  const out = [];
  let cur = '', row = [], inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
      else cur += ch;
    } else {
      if (ch === '"') inQ = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n') { row.push(cur); out.push(row); row = []; cur = ''; }
      else if (ch === '\r') { /* skip */ }
      else cur += ch;
    }
  }
  if (inQ) throw new Error('CSV contém um campo entre aspas sem fechamento.');
  if (cur !== '' || row.length) { row.push(cur); out.push(row); }
  return out.filter(r => r.some(c => c.trim() !== ''));
}

const FIELDS = [
  { key: 'title', label: 'Título *' },
  { key: 'assignee', label: 'Responsável (nome)' },
  { key: 'due_date', label: 'Prazo' },
  { key: 'start_date', label: 'Início' },
  { key: 'completed', label: 'Concluída (sim/não)' },
  { key: 'description', label: 'Descrição' },
  { key: 'observations', label: 'Observações' },
  { key: 'project', label: 'Projeto (texto)' },
  { key: 'priority', label: 'Prioridade' },
];

const AUTO = {
  'name': 'title', 'nome': 'title', 'tarefa': 'title', 'task': 'title', 'atividade': 'title',
  'assignee': 'assignee', 'responsavel': 'assignee', 'responsável': 'assignee', 'atribuido': 'assignee', 'atribuído': 'assignee', 'owner': 'assignee',
  'due date': 'due_date', 'prazo': 'due_date', 'data de vencimento': 'due_date', 'vencimento': 'due_date', 'due': 'due_date', 'deadline': 'due_date',
  'start date': 'start_date', 'inicio': 'start_date', 'início': 'start_date', 'start': 'start_date', 'data de inicio': 'start_date',
  'completed': 'completed', 'concluida': 'completed', 'concluída': 'completed', 'completo': 'completed', 'done': 'completed',
  'notes': 'description', 'descricao': 'description', 'descrição': 'description', 'detalhes': 'description',
  'observations': 'observations', 'observacoes': 'observations', 'observações': 'observations', 'comentarios': 'observations', 'comentários': 'observations',
  'projects': 'project', 'projeto': 'project', 'project': 'project',
  'priority': 'priority', 'prioridade': 'priority',
};

const MD_TEMPLATE = `# Sprint: Nome da Sprint
- **Período:** 2026-01-01 a 2026-01-15
- **Objetivo:** Objetivo da sprint

## Tarefas

### Título da Tarefa 1
- **Responsável:** Nome do Membro (igual ao cadastro)
- **Prioridade:** alta
- **Complexidade:** 5
- **Estimativa:** 8h
- **Prazo:** 2026-01-10
- **Tipo:** planejada
- **Descrição:** Descrição opcional da tarefa

### Título da Tarefa 2
- **Prioridade:** media
- **Estimativa:** 4h`;

export default function Import() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [sprints, setSprints] = useState([]);
  const [members, setMembers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [sprintId, setSprintId] = useState('');
  const [headers, setHeaders] = useState([]);
  const [rows, setRows] = useState([]);
  const [mapping, setMapping] = useState({});
  const [fileName, setFileName] = useState('');
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const requestRef = useRef(0);
  const { toast } = useToast();

  // Markdown import state
  const [mdProjectId, setMdProjectId] = useState('');
  const [mdText, setMdText] = useState('');
  const [mdImporting, setMdImporting] = useState(false);
  const [mdResult, setMdResult] = useState(null);

  const loadOptions = useCallback(async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const [s, p, m] = await Promise.all([
        db.entities.Sprint.listAll('-created_date'),
        db.entities.Project.listAll('-created_date'),
        db.entities.User.listAll('-created_date')
      ]);
      if (requestId !== requestRef.current) return;
      setSprints(s);
      setProjects(p);
      setMembers(m);
      setSprintId(current => s.some(sprint => sprint.id === current) ? current : (s[0]?.id || ''));
      setMdProjectId(current => p.some(project => project.id === current) ? current : (p[0]?.id || ''));
    } catch (e) {
      if (requestId !== requestRef.current) return;
      const message = apiErrorMessage(e, 'Não foi possível carregar os dados de importação.');
      setLoadError(message);
      toast({ title: 'Erro ao carregar', description: message, variant: 'destructive' });
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (isAdmin) loadOptions();
    else {
      requestRef.current += 1;
      setLoading(false);
      setLoadError(null);
    }
  }, [isAdmin, loadOptions]);

  const doMarkdownImport = async () => {
    if (!mdProjectId) { toast({ title: 'Selecione um projeto', variant: 'destructive' }); return; }
    if (!mdText.trim()) { toast({ title: 'Cole o markdown', variant: 'destructive' }); return; }
    setMdImporting(true);
    setMdResult(null);
    try {
      const res = await db.functions.invoke('importMarkdown', { markdown: mdText, project_id: mdProjectId });
      const result = res?.data;
      if (!result || !Number.isInteger(result.sprints) || !Number.isInteger(result.tasks)) {
        throw new Error('A API não confirmou o resumo da importação.');
      }
      setMdResult(result);
      toast({ title: 'Importação concluída', description: `${result.sprints} sprint(s) e ${result.tasks} tarefa(s) criadas.` });
      setMdText('');
      await loadOptions();
    } catch (e) {
      toast({ title: 'Erro na importação', description: apiErrorMessage(e, 'Não foi possível importar o markdown.'), variant: 'destructive' });
    } finally {
      setMdImporting(false);
    }
  };

  const handleFile = (e) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setFileName(file.name);
    setImported(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseCSV(String(reader.result || ''));
        if (parsed.length < 2) throw new Error('O arquivo não tem dados.');
        const hdr = parsed[0].map(h => h.trim());
        setHeaders(hdr);
        setRows(parsed.slice(1));
        const auto = {};
        FIELDS.forEach(f => { auto[f.key] = ''; });
        hdr.forEach((h, i) => {
          const key = h.toLowerCase();
          if (AUTO[key] && !auto[AUTO[key]]) auto[AUTO[key]] = String(i);
        });
        if (!auto.title && hdr.length > 0) auto.title = '0';
        setMapping(auto);
      } catch (error) {
        setHeaders([]);
        setRows([]);
        setMapping({});
        setFileName('');
        toast({ title: 'CSV inválido', description: error.message || 'Não foi possível interpretar o arquivo.', variant: 'destructive' });
      }
    };
    reader.onerror = () => {
      setHeaders([]);
      setRows([]);
      setMapping({});
      setFileName('');
      toast({ title: 'Erro ao ler CSV', description: 'Não foi possível abrir o arquivo selecionado.', variant: 'destructive' });
    };
    reader.readAsText(file, 'UTF-8');
  };

  const csvTasks = buildCsvTaskPayloads({
    rows,
    mapping,
    members,
    sprintId,
  });
  const exceedsCsvLimit = csvTasks.length > ENTITY_BULK_LIMIT;

  const doImport = async () => {
    if (!sprintId) { toast({ title: 'Selecione uma sprint', variant: 'destructive' }); return; }
    if (mapping.title == null || mapping.title === '') { toast({ title: 'Mapeie a coluna de Título', variant: 'destructive' }); return; }
    if (!csvTasks.length || exceedsCsvLimit) return;
    setImporting(true);
    try {
      const created = await db.entities.Task.bulkCreate(csvTasks);
      const importedCount = created.length;
      setImported(importedCount);
      setRows([]); setHeaders([]); setFileName('');
    } catch (e) {
      toast({ title: 'Erro na importação', description: apiErrorMessage(e, 'Não foi possível importar o CSV.'), variant: 'destructive' });
    } finally {
      setImporting(false);
    }
  };

  const preview = csvTasks.slice(0, 5);

  if (!isAdmin) {
    return (
      <div className="p-6 lg:p-8 max-w-[1000px] mx-auto">
        <h1 className="text-2xl font-bold text-foreground tracking-tight">Importar Dados</h1>
        <div className="mt-6 rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-sm text-destructive">
          Somente administradores podem importar tarefas e dados no SprintFlow.
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 lg:p-8 max-w-[1000px] mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-foreground tracking-tight">Importar Dados</h1>
        <p className="text-sm text-muted-foreground mt-0.5">Importe tarefas via CSV do Asana ou via Markdown</p>
      </div>

      {loading && (
        <div className="mb-4 rounded-lg border border-border bg-white px-4 py-3 text-sm text-muted-foreground">
          Carregando sprints, projetos e responsáveis…
        </div>
      )}

      {loadError && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          <span>{loadError}</span>
          <Button type="button" variant="outline" size="sm" onClick={loadOptions}>Tentar novamente</Button>
        </div>
      )}

      <Tabs defaultValue="csv">
        <TabsList className="mb-6">
          <TabsTrigger value="csv"><FileSpreadsheet className="w-4 h-4 mr-1.5" /> CSV (Asana)</TabsTrigger>
          <TabsTrigger value="markdown"><FileText className="w-4 h-4 mr-1.5" /> Markdown</TabsTrigger>
        </TabsList>

        <TabsContent value="markdown">
          <Card className="border-border shadow-sm mb-6">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#4A7BC7]" /> 1. Selecione o projeto de destino
              </CardTitle>
              <p className="text-xs text-muted-foreground">As sprints e tarefas do markdown serão criadas neste projeto</p>
            </CardHeader>
            <CardContent>
              {projects.length === 0 ? (
                <p className="text-sm text-muted-foreground">{loadError ? 'Os projetos não puderam ser carregados.' : 'Crie um projeto antes de importar.'}</p>
              ) : (
                <Select value={mdProjectId} onValueChange={setMdProjectId}>
                  <SelectTrigger className="w-72"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            </CardContent>
          </Card>

          <Card className="border-border shadow-sm mb-6">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#4A7BC7]" /> 2. Cole o Markdown
              </CardTitle>
              <p className="text-xs text-muted-foreground">Siga o padrão abaixo — a IA interpreta e cria sprints e tarefas automaticamente</p>
            </CardHeader>
            <CardContent>
              <details className="mb-3">
                <summary className="text-xs font-medium text-[#4A7BC7] cursor-pointer hover:underline">Ver modelo de exemplo</summary>
                <pre className="mt-2 text-[11px] bg-muted rounded-lg p-3 overflow-x-auto text-muted-foreground whitespace-pre-wrap">{MD_TEMPLATE}</pre>
              </details>
              <Textarea
                value={mdText}
                onChange={e => setMdText(e.target.value)}
                rows={14}
                placeholder={MD_TEMPLATE}
                className="font-mono text-xs"
              />
            </CardContent>
          </Card>

          {mdResult && (
            <div className="flex items-start gap-2 p-4 rounded-xl bg-emerald-50 border border-emerald-200 mb-6">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm text-emerald-800 font-medium">{mdResult.sprints} sprint(s) e {mdResult.tasks} tarefa(s) criadas!</p>
                {mdResult.unmatchedAssignees && mdResult.unmatchedAssignees.length > 0 && (
                  <p className="text-xs text-amber-700 mt-1">Responsáveis não encontrados: {mdResult.unmatchedAssignees.join(', ')}</p>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center gap-3 flex-wrap">
            <Button onClick={doMarkdownImport} disabled={loading || mdImporting || !mdProjectId || !mdText.trim()} className="bg-[#4A7BC7] hover:bg-[#2D5FA0]">
              {mdImporting ? 'Importando...' : 'Importar Markdown'}
            </Button>
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <AlertCircle className="w-3.5 h-3.5" /> As tarefas são criadas no status Backlog. Responsáveis são vinculados por nome exato.
            </p>
          </div>
        </TabsContent>

        <TabsContent value="csv">
          <Card className="border-border shadow-sm mb-6">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-[#4A7BC7]" /> 1. Selecione a sprint de destino
              </CardTitle>
            </CardHeader>
            <CardContent>
              {sprints.length === 0 ? (
                <p className="text-sm text-muted-foreground">{loadError ? 'As sprints não puderam ser carregadas.' : 'Crie uma sprint antes de importar.'}</p>
              ) : (
                <Select value={sprintId} onValueChange={setSprintId}>
                  <SelectTrigger className="w-72"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {sprints.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            </CardContent>
          </Card>

          <Card className="border-border shadow-sm mb-6">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Upload className="w-4 h-4 text-[#4A7BC7]" /> 2. Carregue o arquivo CSV
              </CardTitle>
            </CardHeader>
            <CardContent>
              <label className="flex flex-col items-center justify-center border-2 border-dashed border-border rounded-xl py-10 cursor-pointer hover:bg-muted/30 transition-colors">
                <Upload className="w-8 h-8 text-muted-foreground mb-2" />
                <span className="text-sm font-medium text-foreground">{fileName || 'Clique para selecionar o CSV'}</span>
                <span className="text-xs text-muted-foreground mt-1">Exportação do Asana (formato CSV)</span>
                <input type="file" accept=".csv,text/csv" className="hidden" onChange={handleFile} />
              </label>
              {headers.length > 0 && (
                <p className="text-xs text-muted-foreground mt-3 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> {rows.length} tarefas encontradas · {headers.length} colunas
                </p>
              )}
            </CardContent>
          </Card>

          {imported != null && (
            <div role="status" className="flex items-center gap-2 p-4 rounded-xl bg-emerald-50 border border-emerald-200 mb-6">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              <p className="text-sm text-emerald-800 font-medium">{imported} tarefas importadas com sucesso!</p>
            </div>
          )}

          {headers.length > 0 && (
            <>
              <Card className="border-border shadow-sm mb-6">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <ArrowRight className="w-4 h-4 text-[#4A7BC7]" /> 3. Mapeamento de colunas
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">Confirme se cada campo está ligado à coluna correta do CSV</p>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {FIELDS.map(f => (
                      <div key={f.key}>
                        <Label className="text-xs">{f.label}</Label>
                        <Select value={mapping[f.key] ?? 'none'} onValueChange={v => setMapping(m => ({ ...m, [f.key]: v === 'none' ? '' : v }))}>
                          <SelectTrigger className="h-9"><SelectValue placeholder="— não mapear —" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">— não mapear —</SelectItem>
                            {headers.map((h, i) => <SelectItem key={i} value={String(i)}>{h}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>

              {preview.length > 0 && (
                <Card className="border-border shadow-sm mb-6">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm font-semibold">Pré-visualização (5 primeiras)</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border text-muted-foreground">
                            <th className="text-left py-2 px-2">Título</th>
                            <th className="text-left py-2 px-2">Resp.</th>
                            <th className="text-left py-2 px-2">Prazo</th>
                            <th className="text-center py-2 px-2">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {preview.map((t, i) => (
                            <tr key={i} className="border-b border-border/40">
                              <td className="py-2 px-2 max-w-[260px] truncate">{t.title}</td>
                              <td className="py-2 px-2 text-muted-foreground">{t.owner_id ? '✓' : '—'}</td>
                              <td className="py-2 px-2 text-muted-foreground">{t.due_date || '—'}</td>
                              <td className="py-2 px-2 text-center">{t.status === 'DONE' ? 'Concluído' : 'A Fazer'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              )}

              {exceedsCsvLimit && (
                <p role="alert" className="mb-3 text-sm text-destructive">
                  Divida o CSV em arquivos de até {ENTITY_BULK_LIMIT.toLocaleString('pt-BR')} tarefas.
                </p>
              )}
              {!csvTasks.length && (
                <p className="mb-3 text-sm text-muted-foreground">
                  Nenhuma tarefa válida. Confira o mapeamento da coluna Título.
                </p>
              )}
              <div className="flex items-center gap-3 flex-wrap">
                <Button onClick={doImport} disabled={loading || importing || !sprintId || !csvTasks.length || exceedsCsvLimit} className="bg-[#4A7BC7] hover:bg-[#2D5FA0]">
                  {importing ? 'Importando...' : `Importar ${csvTasks.length} tarefas`}
                </Button>
                <p className="text-xs text-muted-foreground flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" /> Responsáveis são vinculados por nome exato (igual ao cadastro da Equipe).
                </p>
              </div>
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
