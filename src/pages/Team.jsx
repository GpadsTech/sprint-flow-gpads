import { db } from '@/api/client';
import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '@/lib/AuthContext';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Pencil, Trash2, User, Mail, Crown, UserCog, Search, Camera } from 'lucide-react';
import { getOwnerIds } from '@/lib/idis';
import { readEmailQueueResult } from '@/lib/emailQueue';
import { apiFileUrl } from '@/lib/mediaUrls';
import { Image } from '@/components/ui/image';
import { useToast } from '@/components/ui/use-toast';
import { requireFunctionRows } from '@/lib/apiContract';
import { apiErrorMessage } from '@/lib/apiErrors';

const COLORS = ['#4A7BC7', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#06B6D4', '#84CC16'];

export default function Team() {
  const { user: currentUser } = useAuth();
  const isAdmin = currentUser?.role === 'admin';
  const [users, setUsers] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [invite, setInvite] = useState({ email: '', role: 'user', initials: '', color: COLORS[0], role_title: '', cells: '' });
  const [profile, setProfile] = useState({ initials: '', color: COLORS[0], role_title: '', role: 'user', cells: '', photo_url: '' });
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useState('');
  const requestRef = useRef(0);
  const { toast } = useToast();

  const load = async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    try {
      const [usersRes, t] = await Promise.all([
        db.functions.invoke('listUsers', {}),
        db.entities.Task.listAll('-created_date')
      ]);
      if (requestId !== requestRef.current) return;
      const userRows = requireFunctionRows(usersRes, 'users', 'User');
      setUsers(userRows);
      setTasks(t);
      setLoadError(null);
    } catch (e) {
      if (requestId !== requestRef.current) return;
      const message = apiErrorMessage(e, 'Não foi possível carregar a equipe.');
      setLoadError(message);
      toast({ title: 'Erro ao carregar', description: message, variant: 'destructive' });
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const openInvite = () => {
    setInvite({ email: '', role: 'user', initials: '', color: COLORS[users.length % COLORS.length], role_title: '', cells: '' });
    setInviteOpen(true);
  };

  const openEdit = (u) => {
    setEditing(u);
    setProfile({
      initials: u.initials || '',
      color: u.color || COLORS[0],
      role_title: u.role_title || '',
      role: u.role || 'user',
      cells: (u.cells || []).join(', '),
      photo_url: u.photo_url || ''
    });
    setEditOpen(true);
  };

  const doInvite = async () => {
    if (!invite.email.trim()) return;
    setSubmitting(true);
    try {
      const inviteResult = await db.functions.invoke('inviteTeamMember', {
        email: invite.email.trim(),
        role: invite.role,
        initials: invite.initials,
        color: invite.color,
        role_title: invite.role_title,
        cells: (invite.cells || '').split(',').map(s => s.trim()).filter(Boolean)
      });
      const queue = readEmailQueueResult(inviteResult);
      if (queue.queued === 0) {
        toast({ title: 'Nenhum convite enfileirado', description: 'O e-mail não foi adicionado à fila de envio.' });
      } else if (queue.queued === null) {
        toast({ title: 'Estado da fila indisponível', description: 'A API não informou se o convite foi enfileirado.' });
      } else {
        toast({ title: 'Convite enfileirado', description: `O convite para ${invite.email} foi adicionado à fila de envio.` });
      }
      setInviteOpen(false);
      await load();
    } catch (e) {
      toast({ title: 'Erro ao convidar', description: apiErrorMessage(e, 'Erro desconhecido'), variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  const saveProfile = async () => {
    const admins = users.filter(x => x.role === 'admin');
    if (editing.role === 'admin' && profile.role === 'user' && admins.length <= 1) {
      alert('Não é possível remover o único administrador. Promova outro usuário primeiro.');
      return;
    }
    const photoUrl = apiFileUrl(profile.photo_url);
    if (profile.photo_url && !photoUrl) {
      toast({ title: 'Foto inválida', description: 'Envie a foto pela API para gerar um link de arquivo válido.', variant: 'destructive' });
      return;
    }
    try {
      await db.functions.invoke('updateUser', {
        userId: editing.id,
        data: {
          initials: profile.initials || (editing.full_name || editing.email || '?').slice(0, 2).toUpperCase(),
          color: profile.color,
          role_title: profile.role_title,
          role: profile.role,
          cells: profile.cells.split(',').map(s => s.trim()).filter(Boolean),
          photo_url: photoUrl || ''
        }
      });
      toast({ title: 'Perfil atualizado' });
      setEditOpen(false);
      await load();
    } catch (e) {
      toast({ title: 'Erro', description: apiErrorMessage(e), variant: 'destructive' });
    }
  };

  const removeUser = async (u) => {
    if (u.id === currentUser.id) { alert('Você não pode remover a si mesmo.'); return; }
    const admins = users.filter(x => x.role === 'admin');
    if (u.role === 'admin' && admins.length <= 1) { alert('Não é possível remover o único administrador.'); return; }
    const count = tasks.filter(t => getOwnerIds(t).includes(u.id)).length;
    if (count > 0) { alert('Este usuário possui tarefas atribuídas. Reatribua as tarefas antes de remover.'); return; }
    if (!confirm(`Remover ${u.full_name || u.email} do app?`)) return;
    try {
      await db.entities.User.delete(u.id);
      await load();
    } catch (e) {
      toast({ title: 'Erro', description: apiErrorMessage(e), variant: 'destructive' });
    }
  };

  const profilePhotoUrl = apiFileUrl(profile.photo_url);

  return (
    <div className="p-6 lg:p-8 max-w-[1000px] mx-auto">
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight">Equipe</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Pessoas com acesso ao app — cada uma tem login e pode receber tarefas</p>
        </div>
        {isAdmin && (
          <Button onClick={openInvite} className="bg-[#4A7BC7] hover:bg-[#2D5FA0]">
            <Mail className="w-4 h-4 mr-1" /> Convidar
          </Button>
        )}
      </div>

      <div className="relative mb-5 max-w-sm">
        <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
        <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar por nome..." className="pl-9" />
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20"><div className="w-8 h-8 border-4 border-slate-200 border-t-[#4A7BC7] rounded-full animate-spin" /></div>
      ) : loadError ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <p className="text-sm text-destructive mb-3">{loadError}</p>
          <Button variant="outline" onClick={load}>Tentar novamente</Button>
        </div>
      ) : users.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center text-muted-foreground">
          <User className="w-10 h-10 mb-3 opacity-40" />
          <p>Nenhum usuário. Convide alguém para a equipe.</p>
        </div>
      ) : users.filter(u => (u.full_name || u.email || '').toLowerCase().includes(search.toLowerCase())).length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center text-muted-foreground">
          <Search className="w-10 h-10 mb-3 opacity-40" />
          <p>Nenhum membro encontrado para "{search}".</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {users.filter(u => (u.full_name || u.email || '').toLowerCase().includes(search.toLowerCase())).map(u => {
            const utasks = tasks.filter(t => getOwnerIds(t).includes(u.id));
            const done = utasks.filter(t => t.status === 'DONE').length;
            const photoUrl = apiFileUrl(u.photo_url);
            return (
              <div key={u.id} className="bg-white rounded-xl border border-border p-5 hover:shadow-md transition-shadow">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    {photoUrl ? (
                      <Image src={photoUrl} alt="" className="w-12 h-12 rounded-full object-cover" />
                    ) : (
                      <div className="w-12 h-12 rounded-full flex items-center justify-center text-sm font-bold text-white"
                        style={{ backgroundColor: u.color || '#4A7BC7' }}>
                        {u.initials || (u.full_name || u.email || '?').slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div>
                      <h3 className="font-semibold text-foreground">{u.full_name || '(sem nome)'}</h3>
                      <p className="text-xs text-muted-foreground">{u.email}</p>
                      <div className="flex items-center gap-1.5 mt-1">
                        {u.role === 'admin' ? (
                          <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-[#4A7BC7]/10 text-[#2D5FA0] font-medium">
                            <Crown className="w-2.5 h-2.5" /> Admin
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                            <UserCog className="w-2.5 h-2.5" /> Membro
                          </span>
                        )}
                        {u.role_title && <span className="text-[10px] text-muted-foreground">{u.role_title}</span>}
                        {(u.cells || []).map(cell => (
                          <span key={cell} className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#4A7BC7]/10 text-[#2D5FA0] font-medium">{cell}</span>
                        ))}
                      </div>
                    </div>
                  </div>
                  {isAdmin && (
                    <div className="flex gap-1">
                      <button onClick={() => openEdit(u)} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors">
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button onClick={() => removeUser(u)} className="p-1.5 rounded-lg hover:bg-red-50 text-muted-foreground hover:text-red-600 transition-colors">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
                <div className="mt-4 flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">{utasks.length} tarefas atribuídas</span>
                  <span className="text-emerald-600 font-medium">{done} concluídas</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Convidar para a equipe</DialogTitle></DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label className="text-xs">E-mail *</Label>
              <Input type="email" value={invite.email} onChange={e => setInvite(f => ({ ...f, email: e.target.value }))} placeholder="nome@email.com" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Iniciais</Label>
                <Input value={invite.initials} onChange={e => setInvite(f => ({ ...f, initials: e.target.value.toUpperCase() }))} placeholder="JS" maxLength={3} />
              </div>
              <div>
                <Label className="text-xs">Função</Label>
                <Input value={invite.role_title} onChange={e => setInvite(f => ({ ...f, role_title: e.target.value }))} placeholder="Ex: Desenvolvedor" />
              </div>
            </div>
            <div>
              <Label className="text-xs">Cor do avatar</Label>
              <div className="flex gap-2 flex-wrap mt-1">
                {COLORS.map(c => (
                  <button key={c} onClick={() => setInvite(f => ({ ...f, color: c }))}
                    className={`w-8 h-8 rounded-full transition-transform ${invite.color === c ? 'ring-2 ring-offset-2 ring-foreground scale-110' : ''}`}
                    style={{ backgroundColor: c }} />
                ))}
              </div>
            </div>
            <div>
              <Label className="text-xs">Papel no app</Label>
              <Select value={invite.role} onValueChange={v => setInvite(f => ({ ...f, role: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">Administrador — pode editar tudo</SelectItem>
                  <SelectItem value="user">Membro — somente visualização</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Células / Squads</Label>
              <Input value={invite.cells} onChange={e => setInvite(f => ({ ...f, cells: e.target.value }))} placeholder="Ex: Gestão, Backend (separe por vírgula)" />
              <p className="text-[11px] text-muted-foreground mt-1">Um membro pode pertencer a mais de uma célula.</p>
            </div>
            <p className="text-xs text-muted-foreground">O convite por e-mail para criar a senha e acessar o app entrará na fila de envio.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setInviteOpen(false)}>Cancelar</Button>
            <Button onClick={doInvite} disabled={submitting || !invite.email.trim()} className="bg-[#4A7BC7] hover:bg-[#2D5FA0]">
              {submitting ? 'Enfileirando...' : 'Enfileirar convite'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Editar perfil</DialogTitle></DialogHeader>
          <div className="space-y-3 py-2">
            <div className="flex items-center gap-3">
              <div className="relative">
                {profilePhotoUrl ? (
                  <Image src={profilePhotoUrl} alt="" className="w-12 h-12 rounded-full object-cover" />
                ) : (
                  <div className="w-12 h-12 rounded-full flex items-center justify-center text-sm font-bold text-white"
                    style={{ backgroundColor: profile.color }}>
                    {profile.initials || (editing?.full_name || editing?.email || '?').slice(0, 2).toUpperCase()}
                  </div>
                )}
                <label className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-[#4A7BC7] flex items-center justify-center cursor-pointer hover:bg-[#2D5FA0] transition-colors">
                  <Camera className="w-3 h-3 text-white" />
                  <input type="file" accept="image/*" className="hidden" onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setUploadingPhoto(true);
                    try {
                      const { file_url } = await db.files.upload({ file });
                      setProfile(f => ({ ...f, photo_url: file_url }));
                    } catch (err) {
                      toast({ title: 'Erro ao enviar foto', description: apiErrorMessage(err), variant: 'destructive' });
                    } finally {
                      setUploadingPhoto(false);
                    }
                    e.target.value = '';
                  }} />
                </label>
                {uploadingPhoto && <div className="absolute inset-0 rounded-full bg-black/30 flex items-center justify-center"><div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /></div>}
              </div>
              <div>
                <p className="font-medium text-sm">{editing?.full_name || '(sem nome)'}</p>
                <p className="text-xs text-muted-foreground">{editing?.email}</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Iniciais</Label>
                <Input value={profile.initials} onChange={e => setProfile(f => ({ ...f, initials: e.target.value.toUpperCase() }))} placeholder="JS" maxLength={3} />
              </div>
              <div>
                <Label className="text-xs">Função</Label>
                <Input value={profile.role_title} onChange={e => setProfile(f => ({ ...f, role_title: e.target.value }))} placeholder="Ex: Desenvolvedor" />
              </div>
            </div>
            <div>
              <Label className="text-xs">Cor do avatar</Label>
              <div className="flex gap-2 flex-wrap mt-1">
                {COLORS.map(c => (
                  <button key={c} onClick={() => setProfile(f => ({ ...f, color: c }))}
                    className={`w-8 h-8 rounded-full transition-transform ${profile.color === c ? 'ring-2 ring-offset-2 ring-foreground scale-110' : ''}`}
                    style={{ backgroundColor: c }} />
                ))}
              </div>
            </div>
            <div>
              <Label className="text-xs">Papel no app</Label>
              <Select value={profile.role} onValueChange={v => setProfile(f => ({ ...f, role: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">Administrador — pode editar tudo</SelectItem>
                  <SelectItem value="user">Membro — somente visualização</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Células / Squads</Label>
              <Input value={profile.cells} onChange={e => setProfile(f => ({ ...f, cells: e.target.value }))} placeholder="Ex: Gestão, Backend (separe por vírgula)" />
              <p className="text-[11px] text-muted-foreground mt-1">Um membro pode pertencer a mais de uma célula.</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOpen(false)}>Cancelar</Button>
            <Button onClick={saveProfile} className="bg-[#4A7BC7] hover:bg-[#2D5FA0]">Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}