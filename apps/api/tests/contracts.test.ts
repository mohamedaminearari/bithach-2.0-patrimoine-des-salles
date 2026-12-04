import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { as, resetDatabase, type Fixture } from './helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await resetDatabase();
});

/** First day of the month `delta` months from now (UTC calendar). */
function monthStart(delta: number): string {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + delta);
  return d.toISOString().slice(0, 10);
}
const today = () => new Date().toISOString().slice(0, 10);

const contractBody = (extra: Record<string, unknown> = {}) => ({
  reference: 'CTR-CLIM-2027',
  title: 'Entretien des climatiseurs',
  providerName: 'Froid Industriel Annaba',
  providerContact: '038 00 00 00',
  category: 'hvac',
  coveredAssets: 'Climatiseurs muraux et centrales',
  startsOn: monthStart(1),
  endsOn: monthStart(6),
  frequency: 'monthly',
  annualAmount: 240000,
  buildingIds: [fx.buildings.a, fx.buildings.b],
  ...extra,
});

describe('preventive maintenance contracts', () => {
  it('generates the recurring schedule and keeps it consistent when the contract changes', async () => {
    const ats = await as(fx.users.ats.email);
    const res = await ats.post('/api/v1/maintenance-contracts', contractBody());
    expect(res.status).toBe(201);
    const contract = res.body.data;
    expect(contract).toMatchObject({ reference: 'CTR-CLIM-2027', state: 'upcoming', plannedTasks: 12, overdueTasks: 0, canManage: true });
    expect(contract.nextDueOn).toBe(monthStart(1));
    expect(new Set(contract.tasks.map((t: { dueOn: string }) => t.dueOn)).size).toBe(6);
    expect((await ats.post('/api/v1/maintenance-contracts', contractBody())).status).toBe(409);

    // Quarterly: monthly visits that no longer fit are cancelled, history is kept.
    const quarterly = await ats.patch(`/api/v1/maintenance-contracts/${contract.id}`, { frequency: 'quarterly' });
    expect(quarterly.status).toBe(200);
    expect(quarterly.body.data.plannedTasks).toBe(4);
    expect(quarterly.body.data.tasks.filter((t: { status: string }) => t.status === 'cancelled').length).toBe(8);

    // Suspension cancels upcoming visits; resuming plans them again.
    const suspended = await ats.patch(`/api/v1/maintenance-contracts/${contract.id}`, { status: 'suspended' });
    expect(suspended.body.data).toMatchObject({ state: 'suspended', plannedTasks: 0 });
    const resumed = await ats.patch(`/api/v1/maintenance-contracts/${contract.id}`, { status: 'active' });
    expect(resumed.body.data.plannedTasks).toBe(4);

    // Removing a building cancels its upcoming visits only.
    const onlyA = await ats.patch(`/api/v1/maintenance-contracts/${contract.id}`, { buildingIds: [fx.buildings.a] });
    expect(onlyA.body.data.plannedTasks).toBe(2);
    expect(onlyA.body.data.buildings.map((b: { code: string }) => b.code)).toEqual(['A']);

    const scheduleAgain = await ats.post(`/api/v1/maintenance-contracts/${contract.id}/schedule`);
    expect(scheduleAgain.body.data.generated).toBe(0);
  });

  it('reports overdue visits and turns a visit into a regular maintenance ticket', async () => {
    const ats = await as(fx.users.ats.email);
    const contract = (await ats.post('/api/v1/maintenance-contracts', contractBody({ startsOn: today(), endsOn: monthStart(4) }))).body.data;
    expect(contract.state).toMatch(/active|expiring/);
    await pool.query(
      `INSERT INTO preventive_tasks (contract_id, building_id, due_on, title) VALUES ($1, $2, current_date - 3, 'Visite en retard')`,
      [contract.id, fx.buildings.a],
    );
    const overdue = await ats.get('/api/v1/maintenance-contracts/tasks?state=overdue');
    expect(overdue.body.data).toHaveLength(1);
    expect(overdue.body.data[0]).toMatchObject({ state: 'overdue', status: 'planned', building: { code: 'A' } });
    const list = (await ats.get('/api/v1/maintenance-contracts')).body.data;
    expect(list[0].overdueTasks).toBe(1);

    const task = overdue.body.data[0];
    expect((await ats.post(`/api/v1/maintenance-contracts/tasks/${task.id}/ticket`, { roomId: fx.rooms.td4 })).status).toBe(400);
    const ticketed = await ats.post(`/api/v1/maintenance-contracts/tasks/${task.id}/ticket`, { roomId: fx.rooms.td1, urgency: 'medium' });
    expect(ticketed.status).toBe(200);
    expect(ticketed.body.data.ticket).toMatchObject({ status: 'reported' });
    const { rows } = await pool.query(`SELECT category, title FROM maintenance_tickets WHERE id = $1`, [ticketed.body.data.ticket.id]);
    expect(rows[0]).toMatchObject({ category: 'hvac', title: 'Maintenance préventive — Entretien des climatiseurs' });

    const done = await ats.post(`/api/v1/maintenance-contracts/tasks/${task.id}/complete`, { notes: 'Filtres changés', amount: 12000, invoiceReference: 'FA-2027-118' });
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({ status: 'done', state: 'done' });
    expect((await ats.post(`/api/v1/maintenance-contracts/tasks/${task.id}/complete`, {})).status).toBe(409);
    const detail = (await ats.get(`/api/v1/maintenance-contracts/${contract.id}`)).body.data;
    expect(detail.expenses).toHaveLength(1);
    expect(detail.expenses[0]).toMatchObject({ amount: 12000, kind: 'intervention', ticket: { id: ticketed.body.data.ticket.id }, invoiceReference: 'FA-2027-118' });
    expect(detail.spentTotal).toBe(12000);
  });

  it('aggregates cost history without double counting tickets', async () => {
    const ats = await as(fx.users.ats.email);
    const contract = (await ats.post('/api/v1/maintenance-contracts', contractBody({ startsOn: today(), endsOn: monthStart(4) }))).body.data;
    const task = contract.tasks[0];
    const ticketed = await ats.post(`/api/v1/maintenance-contracts/tasks/${task.id}/ticket`, { roomId: task.building.code === 'A' ? fx.rooms.td1 : fx.rooms.td4 });
    const ticketId = ticketed.body.data.ticket.id;
    await ats.post(`/api/v1/maintenance-contracts/tasks/${task.id}/complete`, { amount: 12000 });
    // The same ticket also has an approved quote: the recorded expense wins (counted once).
    await pool.query(`UPDATE maintenance_tickets SET status = 'completed', completed_at = now(), quote_amount = 15000, quote_approved = true WHERE id = $1`, [ticketId]);

    // A corrective ticket with an approved quote and no recorded expense counts on its quote.
    const teacher = await as(fx.users.teacher.email);
    const corrective = await teacher.post('/api/v1/maintenance/tickets', { roomId: fx.rooms.td5, title: 'Fuite lavabo', description: 'Fuite importante sous le lavabo', category: 'plumbing' });
    expect(corrective.status).toBe(201);
    await pool.query(`UPDATE maintenance_tickets SET status = 'accepted', completed_at = now(), accepted_at = now(), quote_amount = 50000, quote_approved = true WHERE id = $1`, [corrective.body.data.id]);

    const expense = await ats.post('/api/v1/maintenance-contracts/expenses', {
      buildingId: fx.buildings.b, category: 'furniture', kind: 'parts', amount: 3000, incurredOn: today(), description: 'Chaises de remplacement',
    });
    expect(expense.status).toBe(201);
    // An expense cannot point to a contract that does not cover the building.
    const other = (await ats.post('/api/v1/maintenance-contracts', contractBody({ reference: 'CTR-A-ONLY', buildingIds: [fx.buildings.a] }))).body.data;
    expect((await ats.post('/api/v1/maintenance-contracts/expenses', {
      buildingId: fx.buildings.b, contractId: other.id, amount: 10, incurredOn: today(), description: 'Incohérent',
    })).status).toBe(400);

    const year = Number(today().slice(0, 4));
    const summary = await ats.get(`/api/v1/maintenance-contracts/costs?from=${year - 1}-01-01&to=${year + 1}-12-31`);
    expect(summary.status).toBe(200);
    const s = summary.body.data;
    expect(s).toMatchObject({ total: 65000, expenseTotal: 15000, quoteBasedTotal: 50000 });
    expect(s.byContract).toEqual([{ contractId: contract.id, reference: 'CTR-CLIM-2027', title: 'Entretien des climatiseurs', amount: 12000, annualAmount: 240000 }]);
    const byCategory = Object.fromEntries(s.byCategory.map((c: { category: string; amount: number }) => [c.category, c.amount]));
    expect(byCategory).toEqual({ plumbing: 50000, hvac: 12000, furniture: 3000 });
    const byBuilding = Object.fromEntries(s.byBuilding.map((b: { code: string; amount: number }) => [b.code, b.amount]));
    expect(byBuilding.B).toBe(53000 + (task.building.code === 'B' ? 12000 : 0));
    expect(s.byMonth.length).toBe(36);
    expect(s.entries.filter((e: { source: string }) => e.source === 'ticket_quote')).toHaveLength(1);

    const filtered = await ats.get(`/api/v1/maintenance-contracts/costs?from=${year - 1}-01-01&to=${year + 1}-12-31&contractId=${contract.id}`);
    expect(filtered.body.data.total).toBe(12000);
  });

  it('is restricted to building-level roles within their scope', async () => {
    const teacher = await as(fx.users.teacher.email);
    expect((await teacher.get('/api/v1/maintenance-contracts')).status).toBe(403);
    const headInfo = await as(fx.users.headInfo.email);
    expect((await headInfo.get('/api/v1/maintenance-contracts')).status).toBe(403);

    const atsB = await as(fx.users.atsB.email);
    expect((await atsB.post('/api/v1/maintenance-contracts', contractBody())).status).toBe(403);
    expect((await atsB.post('/api/v1/maintenance-contracts', contractBody({ reference: 'CTR-B', buildingIds: [fx.buildings.b] }))).status).toBe(201);
    const rector = await as(fx.users.rector.email);
    const both = (await rector.post('/api/v1/maintenance-contracts', contractBody())).body.data;

    const seenByB = (await atsB.get('/api/v1/maintenance-contracts')).body.data.map((c: { reference: string }) => c.reference).sort();
    expect(seenByB).toEqual(['CTR-B', 'CTR-CLIM-2027']);
    // atsB sees the shared contract but cannot change it (it also covers Bloc A).
    const detail = (await atsB.get(`/api/v1/maintenance-contracts/${both.id}`)).body.data;
    expect(detail.canManage).toBe(false);
    expect((await atsB.patch(`/api/v1/maintenance-contracts/${both.id}`, { title: 'Modifié' })).status).toBe(403);
    expect((await atsB.post('/api/v1/maintenance-contracts/expenses', {
      buildingId: fx.buildings.a, amount: 100, incurredOn: today(), description: 'Hors périmètre',
    })).status).toBe(403);
  });
});
