import type { SeedFn } from './context';

/** 1 faculty, 4 departments, 3 buildings. */
export const seedBuildings: SeedFn = async (client, ctx) => {
  const faculty = await client.query<{ id: string }>(
    `INSERT INTO faculties (code, name) VALUES ('FSEI', 'Faculté des Sciences Exactes et de l''Informatique') RETURNING id`,
  );
  ctx.facultyId = faculty.rows[0].id;

  const departments: [string, string][] = [
    ['INFO', "Département d'Informatique"],
    ['MATH', 'Département de Mathématiques'],
    ['PHYS', 'Département de Physique'],
    ['CHIM', 'Département de Chimie'],
  ];
  for (const [code, name] of departments) {
    const { rows } = await client.query<{ id: string }>(
      'INSERT INTO departments (faculty_id, code, name) VALUES ($1, $2, $3) RETURNING id',
      [ctx.facultyId, code, name],
    );
    ctx.departments[code] = rows[0].id;
  }

  const buildings: [string, string, string, string, number][] = [
    [
      'A',
      'Bloc A — Pôle des amphithéâtres',
      'Campus El Bahia, allée des Oliviers',
      'Six amphithéâtres, salles de TD du rez-de-chaussée, salle du conseil et salle omnisports.',
      3,
    ],
    [
      'B',
      'Bloc B — Bâtiment pédagogique',
      'Campus El Bahia, allée des Jacarandas',
      'Salles de travaux dirigés réparties sur quatre niveaux, ascenseur côté est.',
      4,
    ],
    [
      'C',
      'Bloc C — Laboratoires et pôle numérique',
      'Campus El Bahia, rue des Sciences',
      'Laboratoires de TP (informatique, physique, chimie), salle de visioconférence et salles de TD.',
      3,
    ],
  ];
  for (const [code, name, address, description, floors] of buildings) {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO buildings (faculty_id, code, name, address, description, floors) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [ctx.facultyId, code, name, address, description, floors],
    );
    ctx.buildings[code] = rows[0].id;
  }
};
