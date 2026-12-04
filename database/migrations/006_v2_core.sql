-- =============================================================================
-- R13 — 006 : mise à niveau CDC V2.0 (schéma)
--
-- Toutes les modifications sont additives ou converties sans perte :
--   * réglages chiffrés réglables par le rectorat (RG-04/05/07/10/12/13) ;
--   * horloge de démonstration (relances 48 h et escalades) ;
--   * horaires d'ouverture par bâtiment (RG-05) ;
--   * capacité en examen (RG-07) ;
--   * calendrier universitaire, dérogations N2, grilles Ramadan (RG-04) ;
--   * semestres et attribution des salles aux départements (RG-02 / RG-03, M2) ;
--   * réservations : type de séance, EDT, usage réel, déplacement, relance (RG-06/09/10/11) ;
--   * appels R2 (RG-11) ;
--   * maintenance : échelle d'urgence V2, échéance, escalade, récurrence, bien concerné, coût (RG-12/13/14) ;
--   * inventaire du mobilier et mouvements (RG-15) ;
--   * journal : motif, état avant / après (RG-16) ;
--   * e-mails sortants (N-02) ;
--   * séries R2 : portée département, semestre, métadonnées de cours (W4).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Réglages chiffrés (valeurs par défaut du CDC, réglables par le rectorat)
-- Pas de clé étrangère vers users : la table de référence survit aux remises à zéro.
-- -----------------------------------------------------------------------------
CREATE TABLE rule_settings (
  key            text PRIMARY KEY,
  value          jsonb NOT NULL,
  description    text NOT NULL,
  updated_by_id  uuid,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- Horloge applicative (démonstration) : décalage appliqué aux relances et escalades.
-- -----------------------------------------------------------------------------
CREATE TABLE app_clock (
  id              boolean PRIMARY KEY DEFAULT true CHECK (id),
  offset_seconds  bigint NOT NULL DEFAULT 0 CHECK (offset_seconds >= 0),
  updated_by_id   uuid,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
INSERT INTO app_clock (id) VALUES (true) ON CONFLICT DO NOTHING;

CREATE FUNCTION app_now() RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT now() + COALESCE((SELECT offset_seconds FROM app_clock WHERE id), 0) * interval '1 second'
$$;

-- Minutes depuis minuit (heure locale) d'un instant.
CREATE FUNCTION local_minute(ts timestamptz, tz text) RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT (extract(hour FROM ts AT TIME ZONE tz) * 60 + extract(minute FROM ts AT TIME ZONE tz))::int
$$;

-- -----------------------------------------------------------------------------
-- RG-05 : horaires d'ouverture par bâtiment (minutes depuis minuit, heure locale).
-- Un bâtiment sans ligne suit l'horaire par défaut (réglage `opening_hours.default`) ;
-- un bâtiment avec des lignes est fermé les jours absents.
-- -----------------------------------------------------------------------------
CREATE TABLE building_opening_hours (
  building_id   uuid NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
  weekday       smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  open_minute   smallint NOT NULL CHECK (open_minute BETWEEN 0 AND 1440),
  close_minute  smallint NOT NULL CHECK (close_minute BETWEEN 0 AND 1440),
  PRIMARY KEY (building_id, weekday),
  CONSTRAINT building_opening_hours_order_chk CHECK (close_minute > open_minute)
);

-- -----------------------------------------------------------------------------
-- RG-07 : capacité en examen (NULL = ratio par défaut de la capacité nominale)
-- -----------------------------------------------------------------------------
ALTER TABLE rooms ADD COLUMN exam_capacity integer;
ALTER TABLE rooms ADD CONSTRAINT rooms_exam_capacity_chk
  CHECK (exam_capacity IS NULL OR (exam_capacity > 0 AND exam_capacity <= max_capacity));

CREATE FUNCTION effective_exam_capacity(p_exam integer, p_capacity integer) RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    p_exam,
    GREATEST(1, floor(p_capacity * COALESCE(
      (SELECT (value #>> '{}')::numeric FROM rule_settings WHERE key = 'rooms.exam_capacity_ratio'), 0.5)))::int)
$$;

-- -----------------------------------------------------------------------------
-- RG-04 : calendrier universitaire (référentiel du rectorat, commun avec R2)
-- -----------------------------------------------------------------------------
CREATE TYPE calendar_period_kind AS ENUM ('holiday', 'vacation', 'exam_period', 'ramadan');

CREATE TABLE calendar_periods (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind           calendar_period_kind NOT NULL,
  label          text NOT NULL CHECK (char_length(label) BETWEEN 2 AND 160),
  starts_on      date NOT NULL,
  ends_on        date NOT NULL,
  academic_year  text,
  source         text NOT NULL DEFAULT 'manual' CHECK (source IN ('kit', 'import', 'manual')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT calendar_periods_dates_chk CHECK (ends_on >= starts_on),
  CONSTRAINT calendar_periods_uq UNIQUE (kind, starts_on, ends_on)
);
CREATE INDEX calendar_periods_range_gist ON calendar_periods USING gist (daterange(starts_on, ends_on, '[]'));

-- Dérogation accordée par N2 (faculté) ou N3 (salles centrales) pour une date fermée.
CREATE TABLE calendar_derogations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  faculty_id     uuid REFERENCES faculties(id) ON DELETE CASCADE,
  room_id        uuid REFERENCES rooms(id) ON DELETE CASCADE,
  on_date        date NOT NULL,
  reason         text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 500),
  granted_by_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX calendar_derogations_date_idx ON calendar_derogations(on_date);

-- Grilles horaires des départements (normale / Ramadan) : pendant le Ramadan, les séances EDT
-- suivent la grille Ramadan du département (même rang de créneau).
CREATE TYPE timetable_grid AS ENUM ('normal', 'ramadan');
CREATE TABLE department_timetable_slots (
  department_id  uuid NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  grid           timetable_grid NOT NULL,
  slot_index     smallint NOT NULL CHECK (slot_index BETWEEN 1 AND 20),
  start_minute   smallint NOT NULL CHECK (start_minute BETWEEN 0 AND 1440),
  end_minute     smallint NOT NULL CHECK (end_minute BETWEEN 0 AND 1440),
  PRIMARY KEY (department_id, grid, slot_index),
  CONSTRAINT department_timetable_slots_order_chk CHECK (end_minute > start_minute)
);

-- -----------------------------------------------------------------------------
-- RG-02 / M2 : semestres et attribution des salles de faculté aux départements
-- -----------------------------------------------------------------------------
CREATE TABLE semesters (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code           text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9_-]{2,30}$'),
  label          text NOT NULL,
  academic_year  text NOT NULL,
  starts_on      date NOT NULL,
  ends_on        date NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT semesters_dates_chk CHECK (ends_on > starts_on),
  CONSTRAINT semesters_no_overlap EXCLUDE USING gist (daterange(starts_on, ends_on, '[]') WITH &&)
);

CREATE TYPE assignment_plan_status AS ENUM ('draft', 'published');
CREATE TABLE room_assignment_plans (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  faculty_id           uuid NOT NULL REFERENCES faculties(id) ON DELETE CASCADE,
  semester_id          uuid NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
  status               assignment_plan_status NOT NULL DEFAULT 'draft',
  -- Incrémentée à chaque publication et à chaque modification après publication.
  version              integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  copied_from_plan_id  uuid REFERENCES room_assignment_plans(id) ON DELETE SET NULL,
  created_by_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  published_by_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  published_at         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT room_assignment_plans_uq UNIQUE (faculty_id, semester_id),
  CONSTRAINT room_assignment_plans_published_chk CHECK ((status = 'published') = (published_at IS NOT NULL))
);
CREATE TRIGGER room_assignment_plans_updated_at BEFORE UPDATE ON room_assignment_plans
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- department : salle attribuée à un département ; faculty : gardée par la faculté ;
-- shared : amphi partagé par créneaux hebdomadaires (room_assignment_slots).
CREATE TYPE room_assignment_mode AS ENUM ('department', 'faculty', 'shared');
CREATE TABLE room_assignments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id        uuid NOT NULL REFERENCES room_assignment_plans(id) ON DELETE CASCADE,
  room_id        uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  mode           room_assignment_mode NOT NULL,
  department_id  uuid REFERENCES departments(id) ON DELETE RESTRICT,
  note           text,
  updated_by_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT room_assignments_uq UNIQUE (plan_id, room_id),
  CONSTRAINT room_assignments_department_chk CHECK ((mode = 'department') = (department_id IS NOT NULL))
);
CREATE INDEX room_assignments_room_idx ON room_assignments(room_id);
CREATE INDEX room_assignments_department_idx ON room_assignments(department_id) WHERE department_id IS NOT NULL;

CREATE TABLE room_assignment_slots (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id  uuid NOT NULL REFERENCES room_assignments(id) ON DELETE CASCADE,
  department_id  uuid NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  weekday        smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_minute   smallint NOT NULL CHECK (start_minute BETWEEN 0 AND 1440),
  end_minute     smallint NOT NULL CHECK (end_minute BETWEEN 0 AND 1440),
  CONSTRAINT room_assignment_slots_order_chk CHECK (end_minute > start_minute),
  -- AT-02 : deux départements ne peuvent pas recevoir le même créneau d'un amphi partagé.
  CONSTRAINT room_assignment_slots_no_overlap EXCLUDE USING gist (
    assignment_id WITH =, weekday WITH =, int4range(start_minute::int, end_minute::int) WITH &&)
);
CREATE INDEX room_assignment_slots_department_idx ON room_assignment_slots(department_id);

/**
 * Attribution effective d'une salle sur un créneau : plan publié de la faculté propriétaire
 * pour le semestre couvrant la date locale du début. `department_id` est le département
 * attributaire (salle attribuée, ou créneau partagé qui contient entièrement l'intervalle),
 * NULL si la salle est gardée par la faculté sur ce créneau. Aucune ligne : pas de plan publié.
 */
CREATE FUNCTION room_assignment_at(p_room uuid, p_start timestamptz, p_end timestamptz, p_tz text)
RETURNS TABLE (plan_id uuid, semester_id uuid, mode room_assignment_mode, department_id uuid)
LANGUAGE sql STABLE AS $$
  SELECT p.id, s.id, COALESCE(a.mode, 'faculty'::room_assignment_mode),
         CASE a.mode
           WHEN 'department' THEN a.department_id
           WHEN 'shared' THEN (
             SELECT sl.department_id FROM room_assignment_slots sl
              WHERE sl.assignment_id = a.id
                AND sl.weekday = extract(dow FROM p_start AT TIME ZONE p_tz)::int
                AND (p_start AT TIME ZONE p_tz)::date = (p_end AT TIME ZONE p_tz)::date
                AND sl.start_minute <= local_minute(p_start, p_tz)
                AND sl.end_minute >= local_minute(p_end, p_tz)
              LIMIT 1)
           ELSE NULL
         END
    FROM rooms r
    JOIN buildings b ON b.id = r.building_id
    JOIN semesters s ON (p_start AT TIME ZONE p_tz)::date BETWEEN s.starts_on AND s.ends_on
    JOIN room_assignment_plans p ON p.semester_id = s.id AND p.faculty_id = b.faculty_id AND p.status = 'published'
    LEFT JOIN room_assignments a ON a.plan_id = p.id AND a.room_id = r.id
   WHERE r.id = p_room
$$;

/** Départements ayant une attribution (salle entière ou créneau partagé) sur la salle à une date. */
CREATE FUNCTION room_departments_on(p_room uuid, p_day date) RETURNS uuid[] LANGUAGE sql STABLE AS $$
  SELECT COALESCE(array_agg(DISTINCT x.d), '{}')
    FROM (
      SELECT CASE WHEN a.mode = 'department' THEN a.department_id ELSE sl.department_id END AS d
        FROM rooms r
        JOIN buildings b ON b.id = r.building_id
        JOIN semesters s ON p_day BETWEEN s.starts_on AND s.ends_on
        JOIN room_assignment_plans p ON p.semester_id = s.id AND p.faculty_id = b.faculty_id AND p.status = 'published'
        JOIN room_assignments a ON a.plan_id = p.id AND a.room_id = r.id
        LEFT JOIN room_assignment_slots sl ON sl.assignment_id = a.id AND a.mode = 'shared'
       WHERE r.id = p_room
    ) x
   WHERE x.d IS NOT NULL
$$;

-- -----------------------------------------------------------------------------
-- Clients API : canal (EDT R2, manifestations R6, autre) et périmètre de facultés
-- -----------------------------------------------------------------------------
ALTER TABLE api_clients ADD COLUMN channel text NOT NULL DEFAULT 'other'
  CHECK (channel IN ('edt', 'events', 'other'));
-- Vide = toutes les facultés.
ALTER TABLE api_clients ADD COLUMN allowed_faculty_ids uuid[] NOT NULL DEFAULT '{}';
UPDATE api_clients SET channel = 'edt' WHERE code = 'R2';
UPDATE api_clients SET channel = 'events' WHERE code = 'R6';

-- -----------------------------------------------------------------------------
-- Réservations
-- -----------------------------------------------------------------------------
CREATE TYPE session_kind AS ENUM ('cm', 'td', 'tp', 'visio');
CREATE TYPE booking_usage AS ENUM ('unknown', 'used', 'not_used');

ALTER TABLE bookings
  -- RG-06 : usage de la séance (CM, TD, TP, visio) pour la compatibilité du type de salle.
  ADD COLUMN session_kind session_kind,
  -- RG-09/10/11 : séance de l'emploi du temps (R2), exemptée de validation et de délais.
  ADD COLUMN is_edt boolean NOT NULL DEFAULT false,
  -- RG-11 : usage déclaré par le réservant (hors EDT).
  ADD COLUMN usage_status booking_usage NOT NULL DEFAULT 'unknown',
  ADD COLUMN usage_declared_at timestamptz,
  ADD COLUMN usage_declared_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  -- Statut « déplacée » : réservation confirmée déplacée vers une autre salle (arbitrage, maintenance).
  ADD COLUMN moved_at timestamptz,
  ADD COLUMN moved_from_room_id uuid REFERENCES rooms(id) ON DELETE SET NULL,
  -- RG-10 : relance automatique du gestionnaire à 48 h.
  ADD COLUMN reminder_sent_at timestamptz,
  -- RG-04 : dérogation N2 utilisée pour une date fermée.
  ADD COLUMN calendar_derogation_id uuid REFERENCES calendar_derogations(id) ON DELETE SET NULL;
CREATE INDEX bookings_requested_idx ON bookings(created_at) WHERE status = 'requested';
CREATE INDEX bookings_edt_idx ON bookings(starts_at) WHERE is_edt;

-- -----------------------------------------------------------------------------
-- RG-11 : ouverture des appels R2 (une séance R2 est « utilisée » si son appel a été ouvert)
-- -----------------------------------------------------------------------------
CREATE TABLE r2_call_events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id     uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  api_client_id  uuid REFERENCES api_clients(id) ON DELETE SET NULL,
  external_ref   text,
  opened_at      timestamptz NOT NULL,
  source         text NOT NULL DEFAULT 'api' CHECK (source IN ('api', 'file')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT r2_call_events_booking_uq UNIQUE (booking_id)
);

-- -----------------------------------------------------------------------------
-- RG-15 : inventaire du mobilier (numéro commun avec R7 MGx) et mouvements tracés
-- -----------------------------------------------------------------------------
CREATE TYPE asset_condition AS ENUM ('new', 'good', 'fair', 'poor', 'out_of_service');
CREATE TABLE inventory_assets (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inventory_number  text NOT NULL UNIQUE CHECK (inventory_number ~ '^[A-Z0-9]+(-[A-Z0-9]+)+$'),
  designation       text NOT NULL CHECK (char_length(designation) BETWEEN 2 AND 160),
  category          text NOT NULL DEFAULT 'mobilier' CHECK (char_length(category) BETWEEN 2 AND 60),
  condition         asset_condition NOT NULL DEFAULT 'good',
  entry_date        date NOT NULL,
  room_id           uuid NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  unit_value        numeric(12, 2) CHECK (unit_value IS NULL OR unit_value >= 0),
  notes             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inventory_assets_room_idx ON inventory_assets(room_id);
CREATE TRIGGER inventory_assets_updated_at BEFORE UPDATE ON inventory_assets FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE inventory_movements (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id      uuid NOT NULL REFERENCES inventory_assets(id) ON DELETE CASCADE,
  -- NULL : entrée dans l'inventaire.
  from_room_id  uuid REFERENCES rooms(id) ON DELETE SET NULL,
  to_room_id    uuid NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  moved_at      timestamptz NOT NULL DEFAULT now(),
  moved_by_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  reason        text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 500),
  CONSTRAINT inventory_movements_rooms_chk CHECK (from_room_id IS DISTINCT FROM to_room_id)
);
CREATE INDEX inventory_movements_asset_idx ON inventory_movements(asset_id, moved_at);
CREATE INDEX inventory_movements_rooms_idx ON inventory_movements(to_room_id, from_room_id);

-- -----------------------------------------------------------------------------
-- Maintenance : échelle d'urgence V2 (urgent / important / normal), échéance (RG-12),
-- escalade (RG-13), récurrence, bien d'inventaire concerné, caractère bloquant, coût final.
--
-- L'ancienne échelle (low / medium / high / critical) reste utilisée pour le niveau de
-- risque des constats d'état des lieux : le type est renommé `risk_level`.
-- -----------------------------------------------------------------------------
ALTER TYPE maintenance_urgency RENAME TO risk_level;
CREATE TYPE maintenance_urgency AS ENUM ('urgent', 'important', 'normal');
ALTER TABLE maintenance_tickets ALTER COLUMN urgency DROP DEFAULT;
ALTER TABLE maintenance_tickets ALTER COLUMN urgency TYPE maintenance_urgency USING (
  CASE urgency::text WHEN 'critical' THEN 'urgent' WHEN 'high' THEN 'important' ELSE 'normal' END
)::maintenance_urgency;
ALTER TABLE maintenance_tickets ALTER COLUMN urgency SET DEFAULT 'normal';

ALTER TABLE maintenance_tickets
  ADD COLUMN due_at timestamptz,
  ADD COLUMN escalation_level smallint NOT NULL DEFAULT 0 CHECK (escalation_level BETWEEN 0 AND 2),
  ADD COLUMN escalated_at timestamptz,
  ADD COLUMN is_recurrent boolean NOT NULL DEFAULT false,
  ADD COLUMN is_blocking boolean NOT NULL DEFAULT false,
  ADD COLUMN final_cost numeric(12, 2) CHECK (final_cost IS NULL OR final_cost >= 0),
  ADD COLUMN inventory_asset_id uuid REFERENCES inventory_assets(id) ON DELETE SET NULL;
CREATE INDEX maintenance_tickets_due_idx ON maintenance_tickets(due_at) WHERE status IN ('reported', 'qualified', 'planned', 'in_progress');

/** RG-12 : délai d'intervention (heures) d'une urgence, réglable par le rectorat. */
CREATE FUNCTION maintenance_deadline_hours(u maintenance_urgency) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT (value ->> u::text)::numeric FROM rule_settings WHERE key = 'maintenance.deadline_hours'),
    CASE u WHEN 'urgent' THEN 24 WHEN 'important' THEN 72 ELSE 168 END)
$$;

/** Échéance calculée à la déclaration, recalculée si la qualification change l'urgence. */
CREATE FUNCTION maintenance_tickets_set_due() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.due_at IS NULL OR (TG_OP = 'UPDATE' AND NEW.urgency IS DISTINCT FROM OLD.urgency) THEN
    NEW.due_at := NEW.created_at + maintenance_deadline_hours(NEW.urgency) * interval '1 hour';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER maintenance_tickets_due BEFORE INSERT OR UPDATE OF urgency, due_at ON maintenance_tickets
  FOR EACH ROW EXECUTE FUNCTION maintenance_tickets_set_due();

UPDATE maintenance_tickets SET due_at = NULL;  -- déclenche le calcul pour les tickets existants
ALTER TABLE maintenance_tickets ALTER COLUMN due_at SET NOT NULL;

-- -----------------------------------------------------------------------------
-- RG-16 : motif et états avant / après dans le journal
-- -----------------------------------------------------------------------------
ALTER TABLE audit_logs
  ADD COLUMN reason text,
  ADD COLUMN before_state jsonb,
  ADD COLUMN after_state jsonb;

-- -----------------------------------------------------------------------------
-- N-02 : e-mails sortants (outbox) — insérés dans la transaction métier, envoyés après
-- validation : un échec SMTP ne peut jamais annuler la réservation ou le ticket.
-- -----------------------------------------------------------------------------
CREATE TABLE email_outbox (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  to_user_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  to_address   text NOT NULL,
  subject      text NOT NULL,
  body         text NOT NULL,
  event_type   text NOT NULL,
  dedupe_key   text NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts     integer NOT NULL DEFAULT 0,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  sent_at      timestamptz,
  CONSTRAINT email_outbox_dedupe_uq UNIQUE (to_address, dedupe_key)
);
CREATE INDEX email_outbox_pending_idx ON email_outbox(created_at) WHERE status = 'pending';

-- -----------------------------------------------------------------------------
-- W4 : séries R2 rattachées à un département et à un semestre, métadonnées du cours
-- -----------------------------------------------------------------------------
ALTER TABLE booking_series
  ADD COLUMN department_id uuid REFERENCES departments(id) ON DELETE RESTRICT,
  ADD COLUMN semester_id uuid REFERENCES semesters(id) ON DELETE RESTRICT,
  ADD COLUMN session_kind session_kind,
  ADD COLUMN course jsonb NOT NULL DEFAULT '{}'::jsonb;
-- Occurrence décalée sur la grille Ramadan du département (RG-04).
ALTER TABLE booking_series_occurrences ADD COLUMN adjustment text;

-- -----------------------------------------------------------------------------
-- RG-08 : rang de priorité en période d'examens (NULL = même rang que hors examens)
-- -----------------------------------------------------------------------------
ALTER TABLE priority_rules ADD COLUMN exam_period_priority smallint
  CHECK (exam_period_priority IS NULL OR exam_period_priority BETWEEN 1 AND 99);
