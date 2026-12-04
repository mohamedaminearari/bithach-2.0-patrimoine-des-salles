-- =============================================================================
-- R13 — 005 : nouvelles valeurs d'énumérations exigées par le CDC V2.0
--
-- PostgreSQL n'autorise pas l'utilisation d'une valeur d'enum ajoutée dans la
-- même transaction : ces ajouts sont isolés dans leur propre migration et ne
-- sont utilisés qu'à partir de la migration 006.
-- =============================================================================

-- Profils V2.0 : A3 « gestionnaire de salles (faculté) » et A3 « responsable maintenance ».
-- Le rôle existant `ats` devient l'A3 « agent de maintenance » ; `faculty_head` = N2 (doyen / SG).
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'room_manager';
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'maintenance_manager';

-- Fiche salle V2.0 : type « labo » distinct de la salle de TP.
ALTER TYPE room_type ADD VALUE IF NOT EXISTS 'laboratory' AFTER 'teaching_lab';

-- Motifs V2.0 (RE-01) : soutenance et rattrapage.
ALTER TYPE booking_type ADD VALUE IF NOT EXISTS 'defense' BEFORE 'meeting';
ALTER TYPE booking_type ADD VALUE IF NOT EXISTS 'makeup' AFTER 'meeting';
