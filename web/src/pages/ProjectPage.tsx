import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { api, type Session } from '../api';
import { useNow } from '../components/useNow';
import { useProjectUpdates } from '../components/useProjectUpdates';
import { localTime, money, timeLeft, toCents } from '../format';
import type { Bid, Project, ProjectSummary } from '../types';

interface BidResult {
  bid: Bid;
  project: ProjectSummary;
}

export default function ProjectPage({ session }: { session: Session | null }) {
  const { id } = useParams();
  const [project, setProject] = useState<Project | null>(null);
  const [allBids, setAllBids] = useState<Bid[] | null>(null);
  const [amount, setAmount] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const now = useNow();
  const isOwner = session?.user.role === 'SELLER' && project?.sellerId === session.user.id;

  const loadBids = useCallback(() => {
    if (isOwner) api<Bid[]>(`/projects/${id}/bids`).then(setAllBids).catch(() => setAllBids(null));
  }, [id, isOwner]);

  useEffect(() => {
    api<Project>(`/projects/${id}`).then(setProject).catch((e: Error) => setError(e.message));
  }, [id]);
  useEffect(loadBids, [loadBids]);

  const applySummary = useCallback((summary: ProjectSummary) => {
    setProject((current) => current && {
      ...current, ...summary, biddingOpen: summary.status === 'OPEN' && new Date(summary.deadline).getTime() > Date.now(),
    });
    setFlash(true);
    setTimeout(() => setFlash(false), 600);
    loadBids();
  }, [loadBids]);
  useProjectUpdates(id, applySummary);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      const body = { amountCents: toCents(amount), message };
      const result = project?.myBid
        ? await api<BidResult>(`/bids/${project.myBid.id}`, { method: 'PATCH', body })
        : await api<BidResult>('/bids', {
          method: 'POST',
          body: { ...body, projectId: id },
          headers: { 'Idempotency-Key': crypto.randomUUID() },
        });
      setProject((current) => current && { ...current, ...result.project, myBid: result.bid });
      setAmount('');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!project) return error ? <div className="error">{error}</div> : <p className="muted">Loading…</p>;
  const open = project.status === 'OPEN' && new Date(project.deadline).getTime() > now;
  const canBid = session?.user.role === 'FREELANCER' && open;
  const iWon = project.winner && project.myBid && project.winner.bidId === project.myBid.id;

  return (
    <section className="project-page">
      <h2>{project.title}</h2>
      <p className="muted">Budget {money(project.budgetMinCents)} – {money(project.budgetMaxCents)} · deadline {localTime(project.deadline)}</p>
      <p className="requirements">{project.requirements}</p>

      <div className={`live card ${flash ? 'flash' : ''}`}>
        <div><span className="muted">Lowest bid</span><strong>{money(project.lowestBidCents)}</strong></div>
        <div><span className="muted">Bids</span><strong>{project.bidCount}</strong></div>
        <div><span className="muted">Status</span><strong>{open ? timeLeft(project.deadline, now) : 'Closed'}</strong></div>
      </div>

      {project.status === 'CLOSED' && (
        <div className="card winner">
          {project.winner
            ? <>Winning bid: <strong>{money(project.winner.amountCents)}</strong>{iWon && ' (that is you!)'}</>
            : 'Closed with no bids.'}
        </div>
      )}
      {project.status === 'OPEN' && !open && <div className="card muted">Bidding has ended; announcing the winner…</div>}

      {project.myBid && <p>Your bid: <strong>{money(project.myBid.amountCents)}</strong> {project.myBid.message && `· "${project.myBid.message}"`}</p>}
      {canBid && (
        <form className="card row" onSubmit={submit}>
          <input type="number" step="0.01" min="0.01" placeholder="Your price ($)" value={amount} required
                 onChange={(e) => setAmount(e.target.value)} />
          <input placeholder="Message to the seller" value={message} onChange={(e) => setMessage(e.target.value)} />
          <button type="submit">{project.myBid ? 'Update bid' : 'Place bid'}</button>
        </form>
      )}
      {!session && open && <p className="muted">Sign in as a freelancer to bid.</p>}
      {error && <div className="error">{error}</div>}

      {isOwner && allBids && (
        <div className="card">
          <h3>All bids (visible to you only)</h3>
          {allBids.length === 0 ? <p className="muted">No bids yet.</p> : (
            <table>
              <thead><tr><th>Amount</th><th>Message</th><th>Amount set at</th></tr></thead>
              <tbody>
                {allBids.map((b) => (
                  <tr key={b.id} className={project.winner?.bidId === b.id ? 'won' : ''}>
                    <td>{money(b.amountCents)}</td><td>{b.message}</td><td>{localTime(b.amountSetAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
