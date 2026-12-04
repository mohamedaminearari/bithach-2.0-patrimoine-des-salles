import type { Client } from 'pg';

/**
 * Demo data for the M8/M9 modules (property registry, condition assessments, preventive contracts).
 *
 * Self-contained: it looks rooms/buildings/users up by their demo codes and e-mails, so it can run
 * after the main seed (fresh install) or on an already seeded database (`npm run db:seed:extras`).
 * Idempotent: does nothing if a campus already exists.
 *
 * The campus coordinates are those of the Sidi Amar campus in OpenStreetMap; building metadata
 * (construction years, areas) and the inspection/contract contents are DEMO values.
 */
export async function seedPropertyExtras(client: Client, log: (m: string) => void = () => undefined): Promise<boolean> {
  const existing = await client.query('SELECT 1 FROM campuses LIMIT 1');
  if (existing.rowCount) {
    log('• property demo data already present — skipped');
    return false;
  }
  const buildings = await client.query<{ id: string; code: string }>(`SELECT id, code FROM buildings WHERE code IN ('A', 'B', 'C')`);
  if (buildings.rowCount !== 3) {
    log('• demo buildings A/B/C not found — property demo data skipped');
    return false;
  }
  const b = Object.fromEntries(buildings.rows.map((r) => [r.code, r.id])) as Record<'A' | 'B' | 'C', string>;
  const user = async (email: string) => (await client.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])).rows[0]?.id ?? null;
  const ats = await user('ats@univ-r13.test');
  const rector = await user('rectorat@univ-r13.test');
  const room = async (code: string) => (await client.query<{ id: string }>('SELECT id FROM rooms WHERE code = $1', [code])).rows[0]?.id ?? null;
  const year = new Date().getFullYear();

  // ---- Hierarchy: University → Campus → Buildings
  const campus = await client.query<{ id: string }>(
    `INSERT INTO campuses (code, name, city, address, description, latitude, longitude)
     VALUES ('SIDI-AMAR', 'Campus de Sidi Amar', 'Annaba', 'BP 12, Sidi Amar 23200 Annaba',
             'Campus principal : rectorat, faculté des sciences, faculté des sciences de l''ingéniorat.', 36.8133, 7.7172)
     RETURNING id`,
  );
  await client.query(
    `INSERT INTO campuses (code, name, city, description, latitude, longitude) VALUES
       ('EL-BOUNI', 'Pôle Ahmed El-Bouni', 'El Bouni', 'Pôle universitaire d''El Bouni.', 36.8611, 7.728),
       ('SIDI-ACHOUR', 'Pôle Abdelhamid Ben Badis', 'Annaba', 'Pôle universitaire de Sidi Achour.', 36.8694, 7.7178)`,
  );
  const meta: [string, number, number][] = [
    [b.A, 1987, 6200],
    [b.B, 1994, 4800],
    [b.C, 2009, 5300],
  ];
  for (const [id, built, area] of meta) {
    await client.query('UPDATE buildings SET campus_id = $1, construction_year = $2, gross_area_m2 = $3 WHERE id = $4', [campus.rows[0].id, built, area, id]);
  }
  await client.query(
    `INSERT INTO building_floors (building_id, level, label, notes) VALUES
       ($1, 0, 'Rez-de-chaussée — amphithéâtres et salle omnisports', 'Accès PMR par l''entrée principale.'),
       ($2, 3, '3e étage — sciences physiques et chimie', NULL),
       ($3, 0, 'Rez-de-chaussée — laboratoires humides', 'Douches de sécurité et sorbonnes.')`,
    [b.A, b.B, b.C],
  );

  // ---- Condition assessments: last year (completed) for Bloc A, this year (draft) for Bloc B
  const last = await client.query<{ id: string }>(
    `INSERT INTO building_assessments (building_id, year, inspection_date, inspector_id, inspector_name, overall_rating, summary, status, completed_at, created_by_id)
     VALUES ($1, $2::int, make_date($2::int, 4, 14), $3, 'Samir Boudiaf (agent ATS) avec le bureau de contrôle technique', 'fair',
             'Structure saine. Étanchéité de toiture et sonorisation des amphithéâtres à reprendre.', 'completed', make_date($2::int, 4, 20), $3)
     RETURNING id`,
    [b.A, year - 1, ats],
  );
  const amphi5 = await room('A-AMPHI5');
  const sonoTicket = (await client.query<{ id: string }>(`SELECT id FROM maintenance_tickets WHERE title = 'Sonorisation hors service' LIMIT 1`)).rows[0]?.id ?? null;
  await client.query(
    `INSERT INTO building_assessment_findings (assessment_id, room_id, floor_level, category, rating, risk, description, recommended_action, estimated_cost, ticket_id)
     VALUES ($1, $2, 1, 'audiovisual', 'poor', 'high', 'Sonorisation de l''amphithéâtre instable, coupures fréquentes.', 'Remplacer l''amplificateur et le câblage.', 380000, $3),
            ($1, NULL, NULL, 'safety', 'fair', 'medium', 'Signalétique d''évacuation partiellement effacée au rez-de-chaussée.', 'Remplacer les panneaux photoluminescents.', 45000, NULL),
            ($1, NULL, 2, 'plumbing', 'poor', 'high', 'Traces d''infiltration sous la toiture terrasse (aile nord).', 'Reprise de l''étanchéité avant l''hiver.', 1200000, NULL)`,
    [last.rows[0].id, amphi5, sonoTicket],
  );
  const current = await client.query<{ id: string }>(
    `INSERT INTO building_assessments (building_id, year, inspection_date, inspector_id, inspector_name, overall_rating, summary, created_by_id)
     VALUES ($1, $2::int, LEAST(current_date, make_date($2::int, 12, 31)), $3, 'Samir Boudiaf (agent ATS)', 'good', 'Inspection en cours de saisie.', $3)
     RETURNING id`,
    [b.B, year, ats],
  );
  await client.query(
    `INSERT INTO building_assessment_findings (assessment_id, room_id, floor_level, category, rating, risk, description, recommended_action, estimated_cost)
     VALUES ($1, $2, 3, 'furniture', 'fair', 'low', 'Tables abîmées (8 sur 24).', 'Remplacement progressif.', 96000)`,
    [current.rows[0].id, await room('B-303')],
  );

  // ---- Preventive contract (quarterly HVAC servicing on the three buildings)
  const contract = await client.query<{ id: string }>(
    `INSERT INTO maintenance_contracts (reference, title, provider_name, provider_contact, description, category, covered_assets,
                                        starts_on, ends_on, frequency, annual_amount, status, created_by_id)
     VALUES ('CTR-CLIM-' || $1::int::text, 'Entretien des climatiseurs', 'Froid Industriel Annaba', '038 00 00 00 — contact@exemple.dz',
             'Visite trimestrielle : nettoyage des filtres, contrôle des fluides, rapport d''intervention.', 'hvac',
             'Climatiseurs muraux et centrales de traitement d''air', make_date($1::int, 1, 1), make_date($1::int + 1, 12, 31), 'quarterly', 480000, 'active', $2)
     RETURNING id`,
    [year, rector],
  );
  const contractId = contract.rows[0].id;
  await client.query(
    `INSERT INTO maintenance_contract_buildings (contract_id, building_id) VALUES ($1, $2), ($1, $3), ($1, $4)`,
    [contractId, b.A, b.B, b.C],
  );
  // Quarterly visits: past ones are history (done), upcoming ones are planned.
  await client.query(
    `INSERT INTO preventive_tasks (contract_id, building_id, due_on, title, status, completed_at, completed_by_id, notes)
     SELECT c.id, cb.building_id, d::date, c.title || ' — ' || bl.code,
            CASE WHEN d::date < current_date THEN 'done' ELSE 'planned' END::preventive_task_status,
            CASE WHEN d::date < current_date THEN d + interval '10 hours' END,
            CASE WHEN d::date < current_date THEN $2::uuid END,
            CASE WHEN d::date < current_date THEN 'Filtres nettoyés, pas d''anomalie.' END
       FROM maintenance_contracts c
       JOIN maintenance_contract_buildings cb ON cb.contract_id = c.id
       JOIN buildings bl ON bl.id = cb.building_id
       CROSS JOIN LATERAL generate_series(c.starts_on, c.ends_on, interval '3 months') AS d
      WHERE c.id = $1`,
    [contractId, ats],
  );
  // Recorded expenses: quarterly fee for each past quarter.
  await client.query(
    `INSERT INTO maintenance_expenses (building_id, contract_id, category, kind, amount, incurred_on, description, invoice_reference, recorded_by_id)
     SELECT cb.building_id, c.id, 'hvac', 'contract_fee', 40000, d::date + 14,
            'Redevance trimestrielle — ' || to_char(d, 'YYYY') || ' T' || extract(quarter FROM d), 'FA-' || to_char(d, 'YYYYMM') || '-' || bl.code, $2
       FROM maintenance_contracts c
       JOIN maintenance_contract_buildings cb ON cb.contract_id = c.id
       JOIN buildings bl ON bl.id = cb.building_id
       CROSS JOIN LATERAL generate_series(c.starts_on, c.ends_on, interval '3 months') AS d
      WHERE c.id = $1 AND d::date + 14 < current_date`,
    [contractId, ats],
  );
  // One past visit was not performed: it shows up as overdue.
  await client.query(
    `UPDATE preventive_tasks SET status = 'planned', completed_at = NULL, completed_by_id = NULL, notes = NULL
      WHERE id = (SELECT id FROM preventive_tasks WHERE contract_id = $1 AND building_id = $2 AND due_on < current_date
                   ORDER BY due_on DESC LIMIT 1)`,
    [contractId, b.C],
  );

  // A second, annual contract ending soon (fire extinguisher checks).
  const fire = await client.query<{ id: string }>(
    `INSERT INTO maintenance_contracts (reference, title, provider_name, description, category, covered_assets,
                                        starts_on, ends_on, frequency, annual_amount, status, created_by_id)
     VALUES ('CTR-SECU-' || $1::int::text, 'Vérification annuelle des extincteurs', 'Sécurité Incendie Est',
             'Contrôle réglementaire annuel et remplacement des extincteurs périmés.', 'safety', 'Extincteurs, RIA',
             make_date($1::int, 1, 15), (current_date + 30), 'annual', 150000, 'active', $2)
     RETURNING id`,
    [year, rector],
  );
  await client.query(`INSERT INTO maintenance_contract_buildings (contract_id, building_id) VALUES ($1, $2), ($1, $3)`, [fire.rows[0].id, b.A, b.B]);
  await client.query(
    `INSERT INTO preventive_tasks (contract_id, building_id, due_on, title, status, completed_at, completed_by_id, notes)
     SELECT $1, cb.building_id, make_date($2::int, 1, 15), 'Vérification annuelle des extincteurs — ' || bl.code, 'done',
            make_date($2::int, 1, 15) + interval '11 hours', $3, '42 extincteurs contrôlés, 3 remplacés.'
       FROM maintenance_contract_buildings cb JOIN buildings bl ON bl.id = cb.building_id
      WHERE cb.contract_id = $1 AND make_date($2::int, 1, 15) < current_date`,
    [fire.rows[0].id, year, ats],
  );
  await client.query(
    `INSERT INTO maintenance_expenses (building_id, contract_id, category, kind, amount, incurred_on, description, invoice_reference, recorded_by_id)
     SELECT cb.building_id, $1, 'safety', 'contract_fee', 75000, make_date($2::int, 1, 31), 'Contrôle annuel des extincteurs', 'FA-SECU-' || bl.code, $3
       FROM maintenance_contract_buildings cb JOIN buildings bl ON bl.id = cb.building_id
      WHERE cb.contract_id = $1 AND make_date($2::int, 1, 31) < current_date`,
    [fire.rows[0].id, year, ats],
  );
  log('✓ property demo data seeded: 3 campuses, building metadata, 2 assessments, 2 preventive contracts');
  return true;
}
