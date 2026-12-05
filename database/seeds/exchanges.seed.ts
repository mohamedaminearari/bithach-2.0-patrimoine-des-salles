import type { Client } from 'pg';
import type { SeedContext } from './context';

/**
 * A few department ↔ faculty exchanges so the demo accounts have something to read on
 * first login. Idempotent: nothing is inserted when the table is already populated.
 */
export async function seedExchanges(client: Client, ctx: SeedContext): Promise<void> {
  await client.query(
    `INSERT INTO department_exchanges
       (department_id, faculty_id, author_id, has_issue, description, response, status,
        submitted_at, responded_at, responded_by_id)
     SELECT v.department_id::uuid, v.faculty_id::uuid, v.author_id::uuid, v.has_issue,
            v.description, v.response, v.status::exchange_status,
            v.submitted_at, v.responded_at, v.responded_by_id::uuid
       FROM (VALUES
         ($1, $3, $5, true, $7, NULL, 'pending', now() - interval '1 day', NULL, NULL),
         ($2, $3, $6, false, NULL, $9, 'answered', now() - interval '3 day', now() - interval '2 day', $4),
         ($1, $3, $5, true, $8, $10, 'answered', now() - interval '2 day', now() - interval '1 day', $4)
       ) AS v(department_id, faculty_id, author_id, has_issue, description, response, status,
              submitted_at, responded_at, responded_by_id)
      WHERE NOT EXISTS (SELECT 1 FROM department_exchanges)`,
    [
      ctx.departments.INFO,
      ctx.departments.MATH,
      ctx.facultyId,
      ctx.users.dean,
      ctx.users.deptHead,
      ctx.users.headMath,
      'Le réseau du laboratoire informatique est instable pendant les séances de TP.',
      'Plusieurs équipements du laboratoire nécessitent une maintenance avant les prochaines évaluations pratiques.',
      'Merci pour votre retour. Aucune action supplémentaire n’est requise à ce stade.',
      'La demande a été transmise au service concerné. Une intervention sera planifiée prochainement.',
    ],
  );
}
