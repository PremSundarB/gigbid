import request from 'supertest';
import { Project } from '../../src/models/project.model';
import { AuctionService } from '../../src/services/auction.service';
import {
  buildApp, connectTestDb, createProject, disconnectTestDb, placeBid, registerUser, sleep, TestUser,
} from '../support/test-app';

const { app, events } = buildApp();
const auctions = new AuctionService(events);
let seller: TestUser;
let freelancers: TestUser[];

beforeAll(async () => {
  await connectTestDb();
  seller = await registerUser(app, 'SELLER');
  freelancers = await Promise.all(Array.from({ length: 40 }, () => registerUser(app, 'FREELANCER')));
});
afterAll(disconnectTestDb);

describe('closing auctions', () => {
  it('picks the lowest bid, breaking ties by the earliest time the amount was set', async () => {
    const projectId = await createProject(app, seller, 800);
    const [a, b, c] = freelancers;
    await placeBid(app, a, projectId, 70_000);
    await sleep(5);
    const tieFirst = (await placeBid(app, b, projectId, 60_000)).body.bid;
    await sleep(5);
    await placeBid(app, c, projectId, 60_000);
    await sleep(850);

    const closed = await auctions.closeDueProjects();

    const summary = closed.find((s) => s.projectId === projectId)!;
    expect(summary.status).toBe('CLOSED');
    expect(summary.winner).toEqual({ bidId: tieFirst.id, freelancerId: b.id, amountCents: 60_000 });
    expect(events.closed.find((e) => e.projectId === projectId)?.winner?.bidId).toBe(tieFirst.id);
  });

  it('a bid lowered later loses a tie to one that set the same amount earlier', async () => {
    const projectId = await createProject(app, seller, 800);
    const [a, b] = freelancers.slice(3);
    const early = (await placeBid(app, a, projectId, 50_000)).body.bid;
    const later = (await placeBid(app, b, projectId, 90_000)).body.bid;
    await sleep(5);
    await request(app).patch(`/api/bids/${later.id}`).set('Authorization', `Bearer ${b.token}`).send({ amountCents: 50_000 });
    await sleep(850);

    const summary = (await auctions.closeDueProjects()).find((s) => s.projectId === projectId)!;

    expect(summary.winner?.bidId).toBe(early.id);
  });

  it('closes a project with no bids without a winner, exactly once', async () => {
    const projectId = await createProject(app, seller, 300);
    await sleep(400);

    const first = await auctions.closeDueProjects();
    const second = await auctions.closeDueProjects();

    expect(first.find((s) => s.projectId === projectId)).toMatchObject({ status: 'CLOSED', winner: null });
    expect(second.find((s) => s.projectId === projectId)).toBeUndefined();
  });

  it('never closes a project before its deadline', async () => {
    const projectId = await createProject(app, seller, 60 * 60 * 1000);
    await auctions.closeDueProjects();
    expect((await Project.findById(projectId).lean())!.status).toBe('OPEN');
  });

  it('under a burst of bids straddling the deadline, no accepted bid is late and the winner is the true minimum', async () => {
    const deadlineIn = 1000;
    const projectId = await createProject(app, seller, deadlineIn);
    const deadline = (await Project.findById(projectId).lean())!.deadline.getTime();
    const burst = freelancers.slice(6).map((freelancer, i) =>
      sleep(Math.max(0, deadline - Date.now() - 150 + (i % 10) * 30))
        .then(() => placeBid(app, freelancer, projectId, 100_000 - i * 100)));
    const closer = sleep(deadline - Date.now() + 5).then(() => auctions.closeDueProjects());

    const responses = await Promise.all(burst);
    await closer;
    await sleep(Math.max(0, deadline - Date.now() + 10));
    await auctions.closeDueProjects();

    const project = (await Project.findById(projectId).lean())!;
    const accepted = responses.filter((r) => r.status === 201);
    const rejected = responses.filter((r) => r.status === 409);
    expect(accepted.length + rejected.length).toBe(responses.length);
    expect(rejected.every((r) => r.body.error.code === 'BIDDING_CLOSED')).toBe(true);
    expect(project.bids).toHaveLength(accepted.length);
    expect(project.bids.every((bid) => bid.updatedAt.getTime() < deadline)).toBe(true);
    const lowest = [...project.bids].sort((x, y) => x.amountCents - y.amountCents)[0];
    expect(project.status).toBe('CLOSED');
    expect(project.winner?.amountCents ?? null).toBe(lowest?.amountCents ?? null);
  });
});
