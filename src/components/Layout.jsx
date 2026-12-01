import { db } from '@/api/client';
import { Suspense, useRef, useState } from 'react';
import { Outlet, NavLink, useNavigate } from 'react-router-dom';
import { LayoutDashboard, KanbanSquare, Repeat, Users, LogOut, Activity, FolderKanban, Upload, KeyRound, Database, Menu, X, CalendarDays } from 'lucide-react';

import { useAuth } from '@/lib/AuthContext';
import UserAvatar from '@/components/UserAvatar';

export default function Layout() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const menuButtonRef = useRef(null);
  const closeMobileMenu = () => {
    setSidebarOpen(false);
    menuButtonRef.current?.focus();
  };
  const handleLogout = async () => {
    await logout();
  };
  const handleBackup = async () => {
    try {
      const res = await db.functions.invoke('backupData', {});
      const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `backup-sprintflow-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      alert('Erro ao gerar backup: ' + (e.message || e));
    }
  };

  const navItems = [
    { to: '/projects', label: 'Projetos', icon: FolderKanban },
    { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/board', label: 'Quadro', icon: KanbanSquare },
    { to: '/sprints', label: 'Sprints', icon: Repeat },
    { to: '/team', label: 'Equipe', icon: Users },
    { to: '/calendar', label: 'Agenda', icon: CalendarDays },
    ...(isAdmin ? [
      { to: '/import', label: 'Importar', icon: Upload },
    ] : []),
  ];

  return (
    <div className="flex h-screen bg-[#F9FAFB]">
      <header className="lg:hidden fixed top-0 left-0 right-0 z-30 bg-white border-b border-border flex items-center justify-between px-4 h-14">
        <button ref={menuButtonRef} type="button" aria-label="Abrir menu de navegação" aria-expanded={sidebarOpen} aria-controls="app-sidebar"
          onClick={() => setSidebarOpen(true)} className="p-1.5 -ml-1.5 rounded-lg hover:bg-muted">
          <Menu className="w-5 h-5 text-foreground" />
        </button>
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#4A7BC7] to-[#2D5FA0] flex items-center justify-center">
            <Activity className="w-4 h-4 text-white" />
          </div>
          <span className="font-semibold text-sm text-foreground">Sprint IDIS</span>
        </div>
      </header>

      {sidebarOpen && <div className="lg:hidden fixed inset-0 bg-black/40 z-40" onClick={closeMobileMenu} />}

      <aside id="app-sidebar" className={`w-60 bg-white border-r border-border flex flex-col flex-shrink-0 fixed lg:static inset-y-0 left-0 z-50 transform transition-transform duration-200 ${sidebarOpen ? 'translate-x-0' : 'invisible -translate-x-full lg:visible lg:translate-x-0'}`}>
        <div className="px-6 py-5 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#4A7BC7] to-[#2D5FA0] flex items-center justify-center shadow-sm">
              <Activity className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="font-semibold text-foreground text-sm leading-tight">Sprint IDIS</div>
              <div className="text-[11px] text-muted-foreground">Gestão & Avaliação</div>
            </div>
          </div>
          <button type="button" aria-label="Fechar menu de navegação" onClick={closeMobileMenu} className="lg:hidden p-1.5 rounded-lg hover:bg-muted">
            <X className="w-4 h-4 text-muted-foreground" />
          </button>
        </div>
        <nav className="flex-1 px-3 py-4 space-y-1">
          {navItems.map(item => (
            <NavLink key={item.to} to={item.to} end={item.end} onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-[#4A7BC7]/10 text-[#2D5FA0]'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`
              }>
              <item.icon className="w-4 h-4" />
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="px-3 py-4 border-t border-border">
          {user && (
            <div className="flex items-center gap-2.5 px-3 py-2 mb-2 rounded-lg bg-muted/40">
              <UserAvatar user={user} size="md" className="border-0" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-foreground truncate">{user.full_name || user.email}</p>
                <p className="text-[10px] text-muted-foreground">{isAdmin ? 'Administrador' : 'Membro'}</p>
              </div>
            </div>
          )}
          {isAdmin && (
            <button onClick={handleBackup}
              className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground w-full transition-colors">
              <Database className="w-4 h-4" />
              Backup de dados
            </button>
          )}
          <button onClick={() => { setSidebarOpen(false); navigate('/forgot-password'); }}
            className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground w-full transition-colors">
            <KeyRound className="w-4 h-4" />
            Alterar senha
          </button>
          <button onClick={handleLogout}
            className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground w-full transition-colors">
            <LogOut className="w-4 h-4" />
            Sair
          </button>
        </div>
      </aside>
      <main className="flex-1 overflow-auto pt-14 lg:pt-0">
        <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">Carregando página...</p>}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
