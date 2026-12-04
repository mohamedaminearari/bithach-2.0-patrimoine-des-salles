import type { Client } from 'pg';
import { addDays, localDate, zoned, type SeedContext, type SeedFn } from './context';

type Status = 'reported' | 'qualified' | 'planned' | 'in_progress' | 'completed' | 'accepted' | 'cancelled';

interface TicketDef {
  room: string;
  reporter: string;
  assignedTo?: string;
  title: string;
  description: string;
  category: string;
  urgency: 'low' | 'medium' | 'high' | 'critical';
  equipment?: string;
  status: Status;
  createdAt: Date;
  provider?: { name: string; contact?: string; quote?: number; reference?: string; approved?: boolean | null };
  intervention?: { start: Date; end: Date; technician?: string; blocksRoom: boolean; notes?: string };
  progress?: number;
  resolution?: string;
  cancellation?: string;
  /** Timeline: [status reached, date, actor key, message] */
  timeline: [Status | 'comment' | 'progress', Date, string, string][];
}

/** RG-12 scale (legacy kit values mapped: low/medium → normal, high → important, critical → urgent). */
const URGENCY = { low: 'normal', medium: 'normal', high: 'important', critical: 'urgent' } as const;
/** MA-02: qualification, planning, acceptance and cancellation are decided by the maintenance manager. */
const SUPERVISOR_STEPS = new Set(['qualified', 'planned', 'accepted', 'cancelled']);

async function insertTicket(client: Client, ctx: SeedContext, t: TicketDef): Promise<string> {
  t.timeline = t.timeline.map(([step, at, actor, message]) => [step, at, SUPERVISOR_STEPS.has(step) && actor.startsWith('ats') ? 'maintManager' : actor, message]);
  const ts = (s: Status) => t.timeline.find(([st]) => st === s)?.[1] ?? null;
  const { rows } = await client.query<{ id: string; ticket_number: string }>(
    `INSERT INTO maintenance_tickets
       (room_id, reporter_id, assigned_to_id, equipment_id, title, description, category, urgency, status,
        provider_name, provider_contact, quote_amount, quote_reference, quote_approved, progress_percent,
        resolution_notes, cancellation_reason, qualified_at, planned_at, started_at, completed_at, accepted_at,
        accepted_by_id, cancelled_at, created_at, updated_at, is_blocking, final_cost)
     VALUES ($1, $2, $3, (SELECT id FROM equipment WHERE code = $4), $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
             $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28)
     RETURNING id, ticket_number`,
    [
      ctx.rooms[t.room].id,
      ctx.users[t.reporter],
      t.assignedTo ? ctx.users[t.assignedTo] : null,
      t.equipment ?? null,
      t.title,
      t.description,
      t.category,
      URGENCY[t.urgency],
      t.status,
      t.provider?.name ?? null,
      t.provider?.contact ?? null,
      t.provider?.quote ?? null,
      t.provider?.reference ?? null,
      t.provider?.approved ?? null,
      t.progress ?? (t.status === 'completed' || t.status === 'accepted' ? 100 : 0),
      t.resolution ?? null,
      t.cancellation ?? null,
      ts('qualified'),
      ts('planned'),
      ts('in_progress'),
      ts('completed'),
      ts('accepted'),
      t.status === 'accepted' ? ctx.users[t.timeline.find(([s]) => s === 'accepted')![2]] : null,
      ts('cancelled'),
      t.createdAt,
      t.timeline[t.timeline.length - 1]?.[1] ?? t.createdAt,
      !!t.intervention?.blocksRoom,
      t.status === 'accepted' ? (t.provider?.quote ?? 0) : null,
    ],
  );
  const ticketId = rows[0].id;

  let previous: Status | null = null;
  for (const [step, at, actor, message] of t.timeline) {
    const isStatus = step !== 'comment' && step !== 'progress';
    await client.query(
      `INSERT INTO maintenance_ticket_events (ticket_id, actor_id, event_type, from_status, to_status, message, data, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        ticketId,
        ctx.users[actor],
        isStatus ? 'status_change' : step,
        isStatus ? previous : null,
        isStatus ? step : null,
        message,
        JSON.stringify(step === 'progress' ? { progressPercent: t.progress } : {}),
        at,
      ],
    );
    if (isStatus) previous = step as Status;
  }

  if (t.intervention) {
    const i = t.intervention;
    const interventionStatus =
      t.status === 'planned' ? 'scheduled' : t.status === 'in_progress' ? 'in_progress' : t.status === 'cancelled' ? 'cancelled' : 'completed';
    const { rows: iv } = await client.query<{ id: string }>(
      `INSERT INTO interventions (ticket_id, status, scheduled_start, scheduled_end, actual_start, actual_end, provider_name,
                                  technician_name, notes, blocks_room, created_by_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [
        ticketId,
        interventionStatus,
        i.start,
        i.end,
        ['in_progress', 'completed'].includes(interventionStatus) ? i.start : null,
        interventionStatus === 'completed' ? ts('completed') : null,
        t.provider?.name ?? null,
        i.technician ?? null,
        i.notes ?? null,
        i.blocksRoom,
        ctx.users.maintManager,
        ts('planned') ?? t.createdAt,
      ],
    );
    if (i.blocksRoom) {
      const released = t.status === 'accepted' ? ts('accepted') : t.status === 'cancelled' ? ts('cancelled') : null;
      await client.query(
        `INSERT INTO room_blocks (room_id, ticket_id, intervention_id, reason, starts_at, ends_at, released_at, created_by_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          ctx.rooms[t.room].id,
          ticketId,
          iv[0].id,
          `Intervention ${rows[0].ticket_number} : ${t.title}`,
          i.start,
          i.end,
          released,
          ctx.users.maintManager,
          ts('planned') ?? t.createdAt,
        ],
      );
      if (!released) {
        (ctx.roomUnavailable[t.room] ??= []).push({ from: i.start, to: i.end, ticketId });
      }
    }
  }

  if (t.status === 'in_progress') {
    await client.query(`UPDATE rooms SET status = 'maintenance' WHERE id = $1`, [ctx.rooms[t.room].id]);
    ctx.rooms[t.room].status = 'maintenance';
  }
  return ticketId;
}

/** Next open day (RG-05: Friday and Saturday closed) at or after the given offset. */
function workingDayOffset(ctx: SeedContext, offset: number): number {
  const today = localDate(ctx.tz, new Date());
  let o = offset;
  while (addDays(today, o).dow === 5 || addDays(today, o).dow === 6) o += 1;
  return o;
}

export const seedMaintenance: SeedFn = async (client, ctx) => {
  const today = localDate(ctx.tz, new Date());
  const at = (dayOffset: number, hh: number, mm = 0) => {
    const d = addDays(today, dayOffset);
    return zoned(ctx.tz, d.y, d.m, d.d, hh, mm);
  };
  const now = new Date();
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600 * 1000);

  const b301Day = workingDayOffset(ctx, 3);
  const info2Day = workingDayOffset(ctx, 6);

  const tickets: TicketDef[] = [
    {
      room: 'A-AMPHI1',
      reporter: 't1',
      assignedTo: 'ats',
      title: 'Vidéoprojecteur principal ne s’allume plus',
      description: "Le vidéoprojecteur gauche de l'amphithéâtre reste en veille (voyant orange clignotant). Le cours de 8 h a dû se faire au tableau.",
      category: 'audiovisual',
      urgency: 'high',
      equipment: 'projector',
      status: 'accepted',
      createdAt: at(-12, 8, 40),
      provider: { name: 'Sono Pro Services', contact: '041 33 22 10', quote: 45000, reference: 'DV-2026-118', approved: true },
      intervention: { start: at(-10, 13, 0), end: at(-10, 17, 0), technician: 'Redouane Belhadj', blocksRoom: true, notes: 'Remplacement de la lampe et du filtre.' },
      resolution: 'Lampe et filtre à air remplacés, calibrage effectué. Fonctionnement vérifié avec l’enseignante.',
      timeline: [
        ['reported', at(-12, 8, 40), 't1', 'Signalement créé'],
        ['qualified', at(-12, 10, 15), 'ats', 'Panne confirmée : lampe en fin de vie'],
        ['planned', at(-11, 9, 0), 'ats', 'Intervention planifiée avec le prestataire'],
        ['in_progress', at(-10, 13, 5), 'ats', 'Intervention démarrée'],
        ['completed', at(-10, 16, 30), 'ats', 'Travaux terminés'],
        ['accepted', at(-9, 9, 0), 'ats', 'Travaux réceptionnés'],
      ],
    },
    {
      room: 'B-202',
      reporter: 's2',
      title: 'Fuite au niveau du radiateur',
      description: 'De l’eau coule sous le radiateur près de la fenêtre, le sol est glissant.',
      category: 'plumbing',
      urgency: 'medium',
      status: 'cancelled',
      createdAt: at(-6, 10, 5),
      cancellation: 'Doublon : fuite déjà prise en charge par l’équipe plomberie lors de la tournée du matin.',
      timeline: [
        ['reported', at(-6, 10, 5), 's2', 'Signalement créé'],
        ['cancelled', at(-5, 8, 30), 'ats', 'Ticket annulé : doublon, réparation déjà effectuée'],
      ],
    },
    {
      room: 'A-AMPHI5',
      reporter: 't5',
      assignedTo: 'ats',
      title: 'Sonorisation hors service',
      description: 'Aucun son dans les enceintes, micros HF muets. Le rack audio affiche une erreur d’alimentation.',
      category: 'audiovisual',
      urgency: 'high',
      status: 'in_progress',
      createdAt: at(-2, 9, 20),
      provider: { name: 'Électro-Acoustique Ouest', contact: 'contact@eao-oran.test', quote: 185000, reference: 'EAO-2026-044', approved: true },
      intervention: { start: at(-1, 8, 0), end: at(3, 18, 0), technician: 'Équipe EAO (2 techniciens)', blocksRoom: true, notes: 'Remplacement de l’amplificateur et recâblage du rack.' },
      progress: 60,
      timeline: [
        ['reported', at(-2, 9, 20), 't5', 'Signalement créé'],
        ['qualified', at(-2, 11, 0), 'ats', 'Amplificateur défectueux, devis demandé'],
        ['planned', at(-2, 15, 30), 'ats', 'Intervention planifiée — salle bloquée'],
        ['in_progress', at(-1, 8, 10), 'ats', 'Intervention démarrée — A-AMPHI5 passe en maintenance'],
        ['progress', hoursAgo(4), 'ats', 'Amplificateur remplacé, recâblage en cours (60 %)'],
      ],
    },
    {
      room: 'B-104',
      reporter: 'teacher',
      assignedTo: 'ats',
      title: 'Infiltration d’eau au plafond',
      description: 'Tache d’humidité qui s’étend au-dessus du tableau, gouttes sur le bureau. Faux plafond gonflé.',
      category: 'plumbing',
      urgency: 'critical',
      status: 'in_progress',
      createdAt: hoursAgo(9),
      intervention: { start: hoursAgo(6), end: at(4, 17, 0), technician: 'Équipe technique du campus', blocksRoom: true, notes: 'Recherche de fuite sur la terrasse, remplacement des dalles.' },
      progress: 30,
      timeline: [
        ['reported', hoursAgo(9), 'teacher', 'Signalement créé'],
        ['qualified', hoursAgo(8), 'ats', 'Urgence confirmée : risque électrique, salle fermée'],
        ['planned', hoursAgo(7), 'ats', 'Intervention planifiée — salle bloquée'],
        ['in_progress', hoursAgo(6), 'ats', 'Intervention démarrée — B-104 passe en maintenance'],
        ['progress', hoursAgo(3), 'ats', 'Fuite localisée sur la terrasse (30 %)'],
      ],
    },
    {
      room: 'B-301',
      reporter: 't2',
      assignedTo: 'ats',
      title: 'Climatisation bruyante et inefficace',
      description: 'Le climatiseur fait un bruit de claquement et ne refroidit plus. Température > 30 °C en fin de journée.',
      category: 'hvac',
      // Kit: ticket en retard (important = 72 h, déclaré il y a 4 jours → escalade niveau 1 ; niveau 2 après 6 jours).
      urgency: 'high',
      equipment: 'air_conditioning',
      status: 'planned',
      createdAt: at(-4, 15, 45),
      provider: { name: 'Froid Industriel Benamar', contact: '0550 12 34 56', quote: 62000, reference: 'FIB-0911', approved: null },
      intervention: { start: at(b301Day, 8, 0), end: at(b301Day, 12, 50), technician: 'M. Benamar', blocksRoom: true },
      timeline: [
        ['reported', at(-4, 15, 45), 't2', 'Signalement créé'],
        ['qualified', at(-3, 10, 0), 'ats', 'Compresseur à vérifier, devis en attente de validation'],
        ['planned', at(-3, 10, 30), 'ats', 'Intervention planifiée — salle bloquée la matinée'],
      ],
    },
    {
      room: 'C-INFO2',
      reporter: 't6',
      assignedTo: 'ats2',
      title: 'Six postes informatiques ne démarrent plus',
      description: 'Postes 7 à 12 : écran noir au démarrage, ventilateurs qui tournent. Probablement l’onduleur de la rangée 2.',
      category: 'it_network',
      urgency: 'high',
      status: 'planned',
      createdAt: at(-1, 11, 10),
      provider: { name: 'InfoServ Oran', contact: 'support@infoserv.test' },
      intervention: { start: at(info2Day, 8, 0), end: at(info2Day, 17, 0), technician: 'Yacine Merabet', blocksRoom: true, notes: 'Remplacement onduleur + vérification des alimentations.' },
      timeline: [
        ['reported', at(-1, 11, 10), 't6', 'Signalement créé'],
        ['qualified', at(-1, 14, 0), 'ats2', 'Onduleur de la rangée 2 hors service'],
        ['planned', hoursAgo(5), 'ats2', 'Intervention planifiée — salle bloquée toute la journée'],
      ],
    },
    {
      room: 'A-011',
      reporter: 's2',
      assignedTo: 'ats',
      title: 'Tableau blanc détérioré',
      description: 'Le tableau blanc est rayé et ne s’efface plus correctement sur la partie droite.',
      category: 'furniture',
      urgency: 'low',
      status: 'qualified',
      createdAt: at(-4, 13, 30),
      timeline: [
        ['reported', at(-4, 13, 30), 's2', 'Signalement créé'],
        ['qualified', at(-1, 9, 30), 'ats', 'Remplacement à prévoir lors de la prochaine commande de mobilier'],
      ],
    },
    {
      room: 'C-012',
      reporter: 's4',
      title: 'Prise électrique arrachée près du bureau',
      description: 'La prise murale à côté du bureau enseignant pend hors du mur, fils visibles. Danger.',
      category: 'electrical',
      urgency: 'high',
      status: 'reported',
      createdAt: hoursAgo(2),
      timeline: [['reported', hoursAgo(2), 's4', 'Signalement créé']],
    },
    {
      room: 'B-305',
      reporter: 'student',
      title: 'Le tableau interactif ne répond plus au stylet',
      description: 'Le tableau s’allume mais ne détecte plus le stylet ni le toucher depuis hier après-midi.',
      category: 'audiovisual',
      urgency: 'medium',
      equipment: 'interactive_whiteboard',
      status: 'reported',
      createdAt: at(-1, 16, 40),
      timeline: [['reported', at(-1, 16, 40), 'student', 'Signalement créé']],
    },
    {
      // Kit: second breakdown of A-AMPHI1 this month — a third report triggers the « panne récurrente » alert.
      room: 'A-AMPHI1',
      reporter: 'dean',
      assignedTo: 'ats',
      title: 'Store occultant de l’amphithéâtre bloqué',
      description: 'Le store motorisé de la baie vitrée est bloqué à mi-hauteur, impossible de projeter correctement.',
      category: 'furniture',
      urgency: 'low',
      status: 'completed',
      createdAt: at(-5, 10, 0),
      intervention: { start: at(-3, 15, 0), end: at(-3, 16, 0), technician: 'Équipe technique du campus', blocksRoom: false },
      resolution: 'Moteur du store débloqué et fin de course réglée.',
      timeline: [
        ['reported', at(-5, 10, 0), 'dean', 'Signalement créé'],
        ['qualified', at(-5, 11, 0), 'ats', 'Moteur de store à contrôler'],
        ['planned', at(-4, 9, 0), 'ats', 'Intervention planifiée sans blocage de salle'],
        ['in_progress', at(-3, 15, 0), 'ats', 'Intervention démarrée'],
        ['completed', at(-3, 15, 50), 'ats', 'Travaux terminés — en attente de réception'],
      ],
    },
  ];

  for (const t of tickets) {
    const id = await insertTicket(client, ctx, t);
    // M7 « Intervention planifiée, clôturée » → déclarant.
    const type = t.status === 'planned' || t.status === 'in_progress' ? 'maintenance_planned' : t.status === 'accepted' || t.status === 'cancelled' ? 'maintenance_closed' : null;
    if (type) {
      const last = t.timeline[t.timeline.length - 1];
      await client.query(
        `INSERT INTO notifications (user_id, type, title, body, link, data, created_at, read_at)
         SELECT $1, $8, $2, $3, $4, $5, $6::timestamptz, CASE WHEN $7::boolean THEN $6::timestamptz ELSE NULL END`,
        [
          ctx.users[t.reporter],
          type === 'maintenance_planned' ? 'Intervention planifiée' : 'Intervention clôturée',
          `« ${t.title} » (${t.room}) : ${last[3]}.`,
          `/maintenance/${id}`,
          JSON.stringify({ ticketId: id, status: t.status }),
          last[1],
          t.status === 'accepted' || t.status === 'cancelled',
          type,
        ],
      );
    }
  }

  // RG-13: tickets already past their deadline at seed time are escalated (level 1 = maintenance manager).
  const overdue = await client.query<{ id: string; ticket_number: string; title: string; level: number }>(
    `UPDATE maintenance_tickets SET escalation_level = CASE WHEN now() > created_at + 2 * (due_at - created_at) THEN 2 ELSE 1 END,
            escalated_at = due_at
      WHERE status IN ('reported', 'qualified', 'planned', 'in_progress') AND now() > due_at
      RETURNING id, ticket_number, title, escalation_level AS level`,
  );
  for (const t of overdue.rows) {
    await client.query(
      `INSERT INTO maintenance_ticket_events (ticket_id, event_type, message, data, created_at)
       SELECT id, 'escalation', 'Escalade niveau 1 : délai dépassé, responsable maintenance alerté', '{"level":1}', due_at FROM maintenance_tickets WHERE id = $1`,
      [t.id],
    );
    await client.query(
      `INSERT INTO notifications (user_id, type, title, body, link, data, created_at)
       SELECT $1, 'maintenance_escalated', $2, $3, $4, $5, due_at FROM maintenance_tickets WHERE id = $6`,
      [
        ctx.users.maintManager,
        `Délai dépassé — ${t.ticket_number}`,
        `Le ticket « ${t.title} » a dépassé son délai d'intervention (RG-13).`,
        `/maintenance/${t.id}`,
        JSON.stringify({ ticketId: t.id, level: 1, dedupeKey: `escalation:${t.id}:1` }),
        t.id,
      ],
    );
  }
};
