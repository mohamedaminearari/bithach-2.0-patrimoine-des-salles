import { readKit, type KitReferentiel, type SeedFn } from './context';

/** Kit rooms: 40 rooms of the demo faculty (2 shareable amphitheatres, 2 visio rooms…) + 2 central rooms. */
export const seedRooms: SeedFn = async (client, ctx) => {
  const kit = readKit<KitReferentiel>('referentiel.json');
  const equipment = await client.query<{ id: string; code: string }>('SELECT id, code FROM equipment');
  const eqId = new Map(equipment.rows.map((e) => [e.code, e.id]));

  for (const r of kit.rooms) {
    const { rows } = await client.query<{ id: string; examCapacity: number }>(
      `INSERT INTO rooms (building_id, department_id, responsible_user_id, code, name, type, floor, capacity, max_capacity, exam_capacity,
                          status, description, area_m2)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'available', $11, $12)
       RETURNING id, effective_exam_capacity(exam_capacity, capacity) AS "examCapacity"`,
      [
        ctx.buildings[r.building],
        r.homeDepartment ? ctx.departments[r.homeDepartment] : null,
        r.responsible ? ctx.users[r.responsible] : null,
        r.code,
        r.name,
        r.type,
        r.floor,
        r.capacity,
        r.maxCapacity,
        r.examCapacity ?? null,
        r.description ?? null,
        r.areaM2 ?? null,
      ],
    );
    for (const code of r.equipment) {
      await client.query('INSERT INTO room_equipment (room_id, equipment_id, quantity) VALUES ($1, $2, $3)', [
        rows[0].id,
        eqId.get(code),
        code === 'projector' && r.capacity >= 200 ? 2 : 1,
      ]);
    }
    ctx.rooms[r.code] = {
      id: rows[0].id,
      code: r.code,
      type: r.type,
      capacity: r.capacity,
      maxCapacity: r.maxCapacity,
      examCapacity: rows[0].examCapacity,
      buildingCode: r.building,
      departmentCode: r.homeDepartment,
      equipment: r.equipment,
      status: 'available',
    };
  }
};
