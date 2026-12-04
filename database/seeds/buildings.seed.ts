import { readKit, type KitReferentiel, type SeedFn } from './context';

const minute = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
};

/**
 * Kit « référentiel » (database/kit/referentiel.json): the 8 faculties of the university, the two
 * departments of the demo faculty, its three buildings and the rectorate building (central rooms).
 */
export const seedBuildings: SeedFn = async (client, ctx) => {
  const kit = readKit<KitReferentiel>('referentiel.json');
  for (const f of kit.faculties) {
    const { rows } = await client.query<{ id: string }>('INSERT INTO faculties (code, name) VALUES ($1, $2) RETURNING id', [f.code, f.name]);
    ctx.faculties[f.code] = rows[0].id;
  }
  ctx.facultyId = ctx.faculties.FSEI;

  for (const d of kit.departments) {
    const { rows } = await client.query<{ id: string }>(
      'INSERT INTO departments (faculty_id, code, name) VALUES ($1, $2, $3) RETURNING id',
      [ctx.faculties[d.faculty], d.code, d.name],
    );
    ctx.departments[d.code] = rows[0].id;
  }

  for (const b of kit.buildings) {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO buildings (faculty_id, code, name, address, description, floors, construction_year, gross_area_m2)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [b.faculty ? ctx.faculties[b.faculty] : null, b.code, b.name, b.address, b.description ?? null, b.floors, b.constructionYear ?? null, b.grossAreaM2 ?? null],
    );
    ctx.buildings[b.code] = rows[0].id;
    // RG-05: buildings without explicit hours follow the rectorate default (Sun–Thu 07:30–18:30).
    for (const h of b.openingHours ?? []) {
      await client.query('INSERT INTO building_opening_hours (building_id, weekday, open_minute, close_minute) VALUES ($1, $2, $3, $4)', [
        rows[0].id,
        h.weekday,
        minute(h.open),
        minute(h.close),
      ]);
    }
  }
};
