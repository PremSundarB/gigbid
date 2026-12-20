import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { toCents } from '../format';
import type { Project } from '../types';

export default function NewProjectPage() {
  const [form, setForm] = useState({ title: '', requirements: '', min: '', max: '', deadline: '' });
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      const project = await api<Project>('/projects', {
        method: 'POST',
        body: {
          title: form.title,
          requirements: form.requirements,
          budgetMinCents: toCents(form.min),
          budgetMaxCents: toCents(form.max),
          // datetime-local is the seller's local time; toISOString sends the same instant in UTC.
          deadline: new Date(form.deadline).toISOString(),
        },
      });
      navigate(`/projects/${project.projectId}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <form className="card narrow" onSubmit={submit}>
      <h2>Post a project</h2>
      {error && <div className="error">{error}</div>}
      <label>Title<input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required /></label>
      <label>Requirements<textarea rows={5} value={form.requirements}
                                   onChange={(e) => setForm({ ...form, requirements: e.target.value })} required /></label>
      <div className="row">
        <label>Budget from ($)<input type="number" step="0.01" min="0.01" value={form.min} onChange={(e) => setForm({ ...form, min: e.target.value })} required /></label>
        <label>Budget up to ($)<input type="number" step="0.01" min="0.01" value={form.max} onChange={(e) => setForm({ ...form, max: e.target.value })} required /></label>
      </div>
      <label>Bid deadline (your local time)
        <input type="datetime-local" value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} required />
      </label>
      <button type="submit">Post project</button>
    </form>
  );
}
