import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { localTime, money } from '../format';
import type { Bid, ProjectSummary } from '../types';

interface MyBid {
  project: ProjectSummary & { title: string };
  bid: Bid;
}

export default function MyBidsPage() {
  const [bids, setBids] = useState<MyBid[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<MyBid[]>('/bids/mine').then(setBids).catch((e: Error) => setError(e.message));
  }, []);

  const outcome = ({ project, bid }: MyBid) => {
    if (project.status === 'OPEN') return project.lowestBidCents === bid.amountCents ? 'Leading' : 'Open';
    return project.winner?.bidId === bid.id ? 'Won' : 'Lost';
  };

  return (
    <section>
      <h2>My bids</h2>
      {error && <div className="error">{error}</div>}
      {bids && bids.length === 0 && <p className="muted">You have not bid on anything yet.</p>}
      {bids && bids.length > 0 && (
        <table>
          <thead><tr><th>Project</th><th>My bid</th><th>Lowest</th><th>Deadline</th><th>Result</th></tr></thead>
          <tbody>
            {bids.map((entry) => (
              <tr key={entry.bid.id}>
                <td><Link to={`/projects/${entry.project.projectId}`}>{entry.project.title}</Link></td>
                <td>{money(entry.bid.amountCents)}</td>
                <td>{money(entry.project.lowestBidCents)}</td>
                <td>{localTime(entry.project.deadline)}</td>
                <td><span className={`badge ${outcome(entry).toLowerCase()}`}>{outcome(entry)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
