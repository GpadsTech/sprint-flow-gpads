import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, ShieldCheck } from 'lucide-react';
import { db } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import AuthLayout from '@/components/AuthLayout';
import { apiErrorMessage } from '@/lib/apiErrors';

export default function FirstAdminSetup() {
  const [required, setRequired] = useState(null);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    db.auth.firstAdminSetupStatus()
      .then(({ required: setupRequired }) => setRequired(setupRequired))
      .catch((err) => {
        setRequired(false);
        setError(apiErrorMessage(err, 'Não foi possível verificar a configuração inicial.'));
      });
  }, []);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (password !== confirmPassword) {
      setError('As senhas não coincidem.');
      return;
    }
    setLoading(true);
    try {
      await db.auth.createFirstAdmin({ full_name: fullName, email, password });
      window.location.assign('/');
    } catch (err) {
      setError(apiErrorMessage(err, 'Não foi possível criar o administrador inicial.'));
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      icon={ShieldCheck}
      title="Configuração inicial"
      subtitle="Crie a conta de administrador deste ambiente local."
      footer={<Link to="/login" className="text-primary hover:underline">Voltar para entrar</Link>}
    >
      {required === null ? (
        <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Verificando configuração…
        </div>
      ) : !required ? (
        <div className="space-y-4 text-sm text-muted-foreground">
          <p>A configuração inicial não está disponível neste ambiente ou já foi concluída.</p>
          {error && <p className="text-destructive">{error}</p>}
        </div>
      ) : (
        <>
          <p className="mb-5 text-sm text-muted-foreground">
            Esta tela só funciona localmente e desaparece depois que a primeira conta é criada.
          </p>
          {error && <div role="alert" className="mb-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="full-name">Nome</Label>
              <Input id="full-name" autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="email">E-mail</Label>
              <Input id="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Senha</Label>
              <Input id="password" type="password" autoComplete="new-password" minLength={10} maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)} />
              <p className="text-xs text-muted-foreground">Use pelo menos 10 caracteres.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirm-password">Confirme a senha</Label>
              <Input id="confirm-password" type="password" autoComplete="new-password" minLength={10} maxLength={128} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
            </div>
            <Button type="submit" className="h-11 w-full" disabled={loading}>
              {loading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Criando conta…</> : 'Criar administrador'}
            </Button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}
