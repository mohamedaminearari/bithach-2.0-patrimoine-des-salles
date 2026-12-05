-- =============================================================================
-- R13 — 008 : échanges département / faculté
--
-- Canal officiel entre le chef de département (N1) et le doyen (N2) :
--   * le chef de département signale un point (ou confirme qu'il n'y en a pas) ;
--   * la faculté répond officiellement, la réponse reste lisible par le département.
--
-- `faculty_id` est figé à la soumission : le périmètre historique ne change pas si
-- le département est ultérieurement rattaché à une autre faculté.
-- =============================================================================

CREATE TYPE exchange_status AS ENUM ('pending', 'answered');

CREATE TABLE department_exchanges (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id    uuid NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  faculty_id       uuid NOT NULL REFERENCES faculties(id) ON DELETE CASCADE,
  author_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  has_issue        boolean NOT NULL,
  description      text,
  response         text,
  status           exchange_status NOT NULL DEFAULT 'pending',
  submitted_at     timestamptz NOT NULL DEFAULT now(),
  responded_at     timestamptz,
  responded_by_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT department_exchanges_description_chk CHECK (
    (has_issue AND description IS NOT NULL AND length(btrim(description)) > 0)
    OR (NOT has_issue AND description IS NULL)
  ),
  -- `responded_by_id` is nullable once the responder account is deleted (FK SET NULL),
  -- but the answer itself must always exist with its timestamp.
  CONSTRAINT department_exchanges_response_chk CHECK (
    (status = 'pending' AND response IS NULL AND responded_at IS NULL AND responded_by_id IS NULL)
    OR (status = 'answered' AND response IS NOT NULL AND length(btrim(response)) > 0
        AND responded_at IS NOT NULL)
  )
);

CREATE INDEX department_exchanges_department_idx ON department_exchanges(department_id, submitted_at DESC);
CREATE INDEX department_exchanges_faculty_idx ON department_exchanges(faculty_id, submitted_at DESC);
