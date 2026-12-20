import { useState, type FormEvent } from 'react';
import { api, type Session } from '../api';
import type { Role } from '../types';

export default function AuthPage({ onSignIn }: { onSignIn: (session: Session) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'FREELANCER' as Role });
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      const body = mode === 'login' ? { email: form.email, password: form.password } : form;
      onSignIn(await api<Session>(`/auth/${mode}`, { method: 'POST', body }));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <form className="card narrow" onSubmit={submit}>
      <h2>{mode === 'login' ? 'Sign in' : 'Create an account'}</h2>
      {error && <div className="error">{error}</div>}
      {mode === 'register' && (
        <>
          <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
          <label>I want to
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
              <option value="FREELANCER">bid on projects (freelancer)</option>
              <option value="SELLER">post projects (business)</option>
            </select>
          </label>
        </>
      )}
      <label>Email<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
      <label>Password<input type="password" minLength={8} value={form.password}
                            onChange={(e) => setForm({ ...form, password: e.target.value })} required /></label>
      <button type="submit">{mode === 'login' ? 'Sign in' : 'Create account'}</button>
      <button type="button" className="link" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
        {mode === 'login' ? 'New here? Create an account' : 'Have an account? Sign in'}
      </button>
    </form>
  );
}
