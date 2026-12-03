-- =============================================================================
-- R13 — 003 : séries de réservations récurrentes (intégration R2 → R13 → N1)
--
-- Un module externe (R2) soumet une série hebdomadaire ; chaque occurrence passe
-- par le moteur de réservation habituel (règles, conflits, arbitrage). Les
-- occurrences non réservées restent « à résoudre » et un client autorisé (N1)
-- les résout en choisissant une autre salle ou un autre créneau.
--
-- Le statut d'une occurrence n'est pas stocké : il est dérivé de la réservation
-- liée (confirmée, en attente, en arbitrage, refusée/annulée ⇒ à résoudre), ce
-- qui reste cohérent après un arbitrage, une annulation ou un déplacement.
-- =============================================================================

-- Droits complémentaires des clients API (ex. 'series:resolve' pour N1).
ALTER TABLE api_clients ADD COLUMN scopes text[] NOT NULL DEFAULT '{}';

CREATE TABLE booking_series (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  api_client_id       uuid NOT NULL REFERENCES api_clients(id) ON DELETE CASCADE,
  series_ref          text NOT NULL,
  -- Empreinte de la définition : un rejeu identique est idempotent, une définition
  -- différente sous la même référence est refusée.
  definition_hash     text NOT NULL,
  -- Compte au nom duquel toutes les occurrences sont réservées (compte de service du client).
  requester_id        uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  room_id             uuid NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  title               text NOT NULL,
  reason              text,
  booking_type        booking_type NOT NULL,
  headcount           integer NOT NULL CHECK (headcount > 0),
  required_equipment  text[] NOT NULL DEFAULT '{}',
  first_starts_at     timestamptz NOT NULL,
  first_ends_at       timestamptz NOT NULL,
  until_date          date NOT NULL,
  interval_weeks      smallint NOT NULL DEFAULT 1 CHECK (interval_weeks BETWEEN 1 AND 4),
  exclude_dates       date[] NOT NULL DEFAULT '{}',
  -- Dates non générées : [{ "localDate": "2027-03-21", "reason": "EXCLUDED" | "PAST" }]
  skipped             jsonb NOT NULL DEFAULT '[]',
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_series_time_chk CHECK (first_ends_at > first_starts_at),
  CONSTRAINT booking_series_ref_uq UNIQUE (api_client_id, series_ref)
);
CREATE INDEX booking_series_room_idx ON booking_series(room_id);
CREATE TRIGGER booking_series_updated_at BEFORE UPDATE ON booking_series FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE booking_series_occurrences (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  series_id              uuid NOT NULL REFERENCES booking_series(id) ON DELETE CASCADE,
  -- Rang de la semaine dans la série (1 = première date) ; les dates sautées gardent leur rang.
  occurrence_index       smallint NOT NULL CHECK (occurrence_index >= 1),
  local_date             date NOT NULL,
  -- Créneau prévu par la série (la réservation effective peut avoir été déplacée).
  starts_at              timestamptz NOT NULL,
  ends_at                timestamptz NOT NULL,
  booking_id             uuid REFERENCES bookings(id) ON DELETE SET NULL,
  attempts               integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error             jsonb,
  resolved_by_client_id  uuid REFERENCES api_clients(id) ON DELETE SET NULL,
  resolved_at            timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_series_occurrences_time_chk CHECK (ends_at > starts_at),
  CONSTRAINT booking_series_occurrences_index_uq UNIQUE (series_id, occurrence_index),
  -- Une réservation appartient au plus à une occurrence.
  CONSTRAINT booking_series_occurrences_booking_uq UNIQUE (booking_id)
);
CREATE TRIGGER booking_series_occurrences_updated_at BEFORE UPDATE ON booking_series_occurrences
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
