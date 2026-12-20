import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useNow } from '../components/useNow';
import { localTime, money, timeLeft, toCents } from '../format';
import type { Page, Project } from '../types';

const LIMIT = 10;

export default function BrowsePage() {
  const [filters, setFilters] = useState({ min: '', max: '', sort: 'deadline' });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page<Project> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = useNow();

  useEffect(() => {
    const params = new URLSearchParams({ sort: filters.sort, page: String(page), limit: String(LIMIT) });
    if (filters.min) params.set('minBudgetCents', String(toCents(filters.min)));
    if (filters.max) params.set('maxBudgetCents', String(toCents(filters.max)));
    api<Page<Project>>(`/projects?${params}`).then(setData).catch((e: Error) => setError(e.message));
  }, [filters, page]);

  const update = (patch: Partial<typeof filters>) => {
    setFilters({ ...filters, ...patch });
    setPage(1);
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / LIMIT)) : 1;

  return (
    <section>
      <h2>Open projects</h2>
      <div className="filters">
        <label>Budget from ($)<input type="number" min="0" value={filters.min} onChange={(e) => update({ min: e.target.value })} /></label>
        <label>Budget up to ($)<input type="number" min="0" value={filters.max} onChange={(e) => update({ max: e.target.value })} /></label>
        <label>Sort
          <select value={filters.sort} onChange={(e) => update({ sort: e.target.value })}>
            <option value="deadline">Deadline soonest</option>
            <option value="newest">Newest</option>
            <option value="budget">Highest budget</option>
          </select>
        </label>
      </div>
      {error && <div className="error">{error}</div>}
      <div className="grid">
        {data?.items.map((p) => (
          <Link to={`/projects/${p.projectId}`} key={p.projectId} className="card project">
            <h3>{p.title}</h3>
            <p className="muted">{money(p.budgetMinCents)} – {money(p.budgetMaxCents)}</p>
            <p>{p.bidCount} bid{p.bidCount === 1 ? '' : 's'} · lowest {money(p.lowestBidCents)}</p>
            <p className="small" title={localTime(p.deadline)}>{timeLeft(p.deadline, now)}</p>
          </Link>
        ))}
      </div>
      {data && data.items.length === 0 && <p className="muted">No open projects match.</p>}
      {pages > 1 && (
        <div className="pager">
          <button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page} of {pages}</span>
          <button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </section>
  );
}
