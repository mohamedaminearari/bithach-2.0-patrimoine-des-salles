import type { SeedFn } from './context';

type RoomType = 'lecture_hall' | 'tutorial_room' | 'teaching_lab' | 'meeting_room' | 'videoconference_room' | 'sports_facility';

interface RoomDef {
  code: string;
  name: string;
  building: 'A' | 'B' | 'C';
  type: RoomType;
  floor: number;
  capacity: number;
  maxCapacity: number;
  department: string | null;
  responsible?: string;
  equipment: string[];
  area?: number;
  description?: string;
}

const P = 'projector';
const W = 'interactive_whiteboard';
const AC = 'air_conditioning';
const N = 'network';
const PMR = 'wheelchair_access';

/** 40 rooms across the 3 buildings (two of them are put under maintenance by the maintenance seed). */
export const ROOMS: RoomDef[] = [
  // ---- Bloc A : amphithéâtres & salles du rez-de-chaussée (13)
  { code: 'A-AMPHI1', name: 'Amphithéâtre Ibn Khaldoun', building: 'A', type: 'lecture_hall', floor: 0, capacity: 300, maxCapacity: 320, department: null, equipment: [P, AC, N, PMR], area: 410, description: 'Grand amphithéâtre gradiné, sonorisation et double vidéoprojection.' },
  { code: 'A-AMPHI2', name: 'Amphithéâtre Al-Khwarizmi', building: 'A', type: 'lecture_hall', floor: 0, capacity: 250, maxCapacity: 270, department: null, equipment: [P, AC, N, PMR], area: 350 },
  { code: 'A-AMPHI3', name: 'Amphithéâtre Ibn Sina', building: 'A', type: 'lecture_hall', floor: 1, capacity: 180, maxCapacity: 200, department: null, equipment: [P, N, PMR], area: 260 },
  { code: 'A-AMPHI4', name: "Amphithéâtre Fatma N'Soumer", building: 'A', type: 'lecture_hall', floor: 1, capacity: 150, maxCapacity: 160, department: null, equipment: [P, AC, N], area: 220 },
  { code: 'A-AMPHI5', name: 'Amphithéâtre Mohammed Dib', building: 'A', type: 'lecture_hall', floor: 1, capacity: 120, maxCapacity: 130, department: null, equipment: [P, N], area: 180 },
  { code: 'A-AMPHI6', name: 'Petit amphithéâtre Malek Bennabi', building: 'A', type: 'lecture_hall', floor: 2, capacity: 90, maxCapacity: 100, department: null, equipment: [P, AC, N], area: 130 },
  { code: 'A-001', name: 'Salle A.001', building: 'A', type: 'tutorial_room', floor: 0, capacity: 40, maxCapacity: 45, department: 'MATH', equipment: [P, N, PMR], area: 62 },
  { code: 'A-002', name: 'Salle A.002', building: 'A', type: 'tutorial_room', floor: 0, capacity: 40, maxCapacity: 42, department: 'MATH', equipment: [P, W], area: 60 },
  { code: 'A-011', name: 'Salle A.011', building: 'A', type: 'tutorial_room', floor: 1, capacity: 36, maxCapacity: 40, department: 'MATH', equipment: [W], area: 55 },
  { code: 'A-012', name: 'Salle A.012', building: 'A', type: 'tutorial_room', floor: 1, capacity: 30, maxCapacity: 32, department: 'MATH', equipment: [P], area: 48 },
  { code: 'A-CONSEIL', name: 'Salle du Conseil scientifique', building: 'A', type: 'meeting_room', floor: 2, capacity: 24, maxCapacity: 28, department: null, equipment: [P, AC, N, PMR], area: 70, description: 'Table de réunion en U, visioconférence mobile sur demande.' },
  { code: 'A-VISIO', name: 'Salle de visioconférence Djurdjura', building: 'A', type: 'videoconference_room', floor: 2, capacity: 16, maxCapacity: 18, department: null, equipment: [P, W, AC, N], area: 45 },
  { code: 'A-SPORT', name: 'Salle omnisports', building: 'A', type: 'sports_facility', floor: 0, capacity: 60, maxCapacity: 80, department: null, equipment: [PMR], area: 900, description: 'Terrain multisports (handball, volley, basket), vestiaires attenants.' },

  // ---- Bloc B : bâtiment pédagogique (15)
  { code: 'B-101', name: 'Salle B.101', building: 'B', type: 'tutorial_room', floor: 1, capacity: 40, maxCapacity: 44, department: 'INFO', equipment: [P, AC, N], area: 64 },
  { code: 'B-102', name: 'Salle B.102', building: 'B', type: 'tutorial_room', floor: 1, capacity: 40, maxCapacity: 42, department: 'INFO', equipment: [P, N], area: 62 },
  { code: 'B-103', name: 'Salle B.103', building: 'B', type: 'tutorial_room', floor: 1, capacity: 32, maxCapacity: 36, department: 'INFO', equipment: [W], area: 52 },
  { code: 'B-104', name: 'Salle B.104', building: 'B', type: 'tutorial_room', floor: 1, capacity: 40, maxCapacity: 45, department: 'INFO', equipment: [P, W, AC], area: 64 },
  { code: 'B-201', name: 'Salle B.201', building: 'B', type: 'tutorial_room', floor: 2, capacity: 48, maxCapacity: 50, department: 'MATH', equipment: [P, AC, N, PMR], area: 72 },
  { code: 'B-202', name: 'Salle B.202', building: 'B', type: 'tutorial_room', floor: 2, capacity: 40, maxCapacity: 42, department: 'MATH', equipment: [P, N], area: 62 },
  { code: 'B-203', name: 'Salle B.203', building: 'B', type: 'tutorial_room', floor: 2, capacity: 36, maxCapacity: 40, department: 'MATH', equipment: [P], area: 56 },
  { code: 'B-204', name: 'Salle B.204', building: 'B', type: 'tutorial_room', floor: 2, capacity: 28, maxCapacity: 30, department: 'MATH', equipment: [W, N], area: 46 },
  { code: 'B-301', name: 'Salle B.301', building: 'B', type: 'tutorial_room', floor: 3, capacity: 40, maxCapacity: 42, department: 'PHYS', equipment: [P, AC], area: 62 },
  { code: 'B-302', name: 'Salle B.302', building: 'B', type: 'tutorial_room', floor: 3, capacity: 40, maxCapacity: 44, department: 'PHYS', equipment: [P, AC, N], area: 64 },
  { code: 'B-303', name: 'Salle B.303', building: 'B', type: 'tutorial_room', floor: 3, capacity: 30, maxCapacity: 32, department: 'CHIM', equipment: [], area: 48 },
  { code: 'B-304', name: 'Salle B.304', building: 'B', type: 'tutorial_room', floor: 3, capacity: 24, maxCapacity: 26, department: 'CHIM', equipment: [W], area: 40 },
  { code: 'B-305', name: 'Salle B.305', building: 'B', type: 'tutorial_room', floor: 3, capacity: 45, maxCapacity: 48, department: 'PHYS', equipment: [P, W, N], area: 70 },
  { code: 'B-306', name: 'Salle B.306', building: 'B', type: 'tutorial_room', floor: 3, capacity: 32, maxCapacity: 35, department: 'CHIM', equipment: [P], area: 50 },
  { code: 'B-010', name: 'Salle de réunion B.010', building: 'B', type: 'meeting_room', floor: 0, capacity: 14, maxCapacity: 16, department: null, equipment: [P, AC, N], area: 32 },

  // ---- Bloc C : laboratoires & pôle numérique (12)
  { code: 'C-INFO1', name: 'Laboratoire TP Informatique 1', building: 'C', type: 'teaching_lab', floor: 1, capacity: 30, maxCapacity: 32, department: 'INFO', responsible: 'labDirector', equipment: [P, AC, N], area: 75, description: '30 postes Linux/Windows, switch dédié.' },
  { code: 'C-INFO2', name: 'Laboratoire TP Informatique 2', building: 'C', type: 'teaching_lab', floor: 1, capacity: 30, maxCapacity: 32, department: 'INFO', equipment: [P, AC, N], area: 75 },
  { code: 'C-INFO3', name: 'Laboratoire TP Informatique 3', building: 'C', type: 'teaching_lab', floor: 1, capacity: 24, maxCapacity: 24, department: 'INFO', equipment: [P, N], area: 60 },
  { code: 'C-RESEAUX', name: 'Laboratoire Réseaux & Systèmes', building: 'C', type: 'teaching_lab', floor: 2, capacity: 20, maxCapacity: 22, department: 'INFO', responsible: 'labDirector', equipment: [P, AC, N], area: 55, description: 'Baies Cisco, maquettes réseau, serveurs de virtualisation.' },
  { code: 'C-PHY1', name: 'Laboratoire de Physique générale', building: 'C', type: 'teaching_lab', floor: 0, capacity: 24, maxCapacity: 26, department: 'PHYS', responsible: 'labPhys', equipment: [P], area: 80 },
  { code: 'C-ELEC', name: "Laboratoire d'Électronique", building: 'C', type: 'teaching_lab', floor: 0, capacity: 20, maxCapacity: 24, department: 'PHYS', responsible: 'labPhys', equipment: [P, N], area: 70 },
  { code: 'C-CHIM1', name: 'Laboratoire de Chimie organique', building: 'C', type: 'teaching_lab', floor: 0, capacity: 20, maxCapacity: 22, department: 'CHIM', equipment: [AC], area: 85, description: 'Six sorbonnes, douche de sécurité.' },
  { code: 'C-CHIM2', name: 'Laboratoire de Chimie analytique', building: 'C', type: 'teaching_lab', floor: 0, capacity: 18, maxCapacity: 20, department: 'CHIM', equipment: [], area: 70 },
  { code: 'C-011', name: 'Salle C.011', building: 'C', type: 'tutorial_room', floor: 1, capacity: 40, maxCapacity: 42, department: 'INFO', equipment: [P, N, PMR], area: 62 },
  { code: 'C-012', name: 'Salle C.012', building: 'C', type: 'tutorial_room', floor: 1, capacity: 36, maxCapacity: 40, department: 'INFO', equipment: [P], area: 56 },
  { code: 'C-VISIO', name: 'Salle de visioconférence Tassili', building: 'C', type: 'videoconference_room', floor: 2, capacity: 20, maxCapacity: 24, department: null, equipment: [P, W, AC, N], area: 50 },
  { code: 'C-REUNION', name: 'Salle de réunion du laboratoire LRIA', building: 'C', type: 'meeting_room', floor: 2, capacity: 12, maxCapacity: 14, department: 'INFO', equipment: [P, N], area: 30 },
];

export const seedRooms: SeedFn = async (client, ctx) => {
  const equipment = await client.query<{ id: string; code: string }>('SELECT id, code FROM equipment');
  const eqId = new Map(equipment.rows.map((e) => [e.code, e.id]));

  for (const r of ROOMS) {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO rooms (building_id, department_id, responsible_user_id, code, name, type, floor, capacity, max_capacity, status, description, area_m2)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'available', $10, $11) RETURNING id`,
      [
        ctx.buildings[r.building],
        r.department ? ctx.departments[r.department] : null,
        r.responsible ? ctx.users[r.responsible] : null,
        r.code,
        r.name,
        r.type,
        r.floor,
        r.capacity,
        r.maxCapacity,
        r.description ?? null,
        r.area ?? null,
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
      buildingCode: r.building,
      departmentCode: r.department,
      equipment: r.equipment,
      status: 'available',
    };
  }
};
