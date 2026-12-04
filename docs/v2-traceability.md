# Traçabilité CDC V2.0 — état final

État après la mise à niveau incrémentale (base : [`v2-audit-baseline.md`](v2-audit-baseline.md), 85 tests
au départ). Vérifications du 2026-12-04 : `npm run typecheck` ✓, `npm run lint` ✓, `npm run build` ✓
(API + 34 pages Next.js), migrations 001 → 007 appliquées sur une base vide puis rejouées sans effet,
`npm test` : **393 tests verts dans 21 fichiers** (PostgreSQL réel).

Statuts : **IMPLEMENTED** (fait et prouvé par un test ou une vérification), **PARTIAL**, **MISSING**,
**UNVERIFIED** (fait ou existant, mais non mesuré / non testé).

## Règles métier

| ID | Statut | Implémentation | Preuve (tests) |
|---|---|---|---|
| RG-01 | IMPLEMENTED | Propriétaire dérivé du bâtiment (`RoomOwner`, `PropertyTree.owners`) ; bâtiment du rectorat et 2 salles centrales au kit | `v2-rules` (salle centrale validée par N3), `property` (arbre par propriétaire), `seed-kit` |
| RG-02 | IMPLEMENTED | `semesters`, `room_assignment_plans/assignments/slots` + exclusion `room_assignment_slots_no_overlap` ; EDT limité aux salles attribuées (`checkBookingRules`) | `assignments` (W1, chevauchement 409, AP-01), `w4-series` (amphi partagé, salle d’un autre département, salle centrale) |
| RG-03 | IMPLEMENTED | `room_assignment_at()` à la date de la réservation ; `canValidateBooking`, rôle `room_manager` ; fiche salle « attribution en vigueur » | `v2-rules` (gestionnaire selon l’attribution), `assignments` (fiche salle), `rbac-matrix` (validation hors périmètre refusée) |
| RG-04 | IMPLEMENTED | `calendar_periods`, `calendar_derogations` (N2/N3), import du calendrier, saut des fériés/vacances, grille Ramadan | `v2-rules` (refus + dérogation, import), `w4-series` (fériés/vacances avec libellé, Ramadan), `unit-rules` (fichier du kit) |
| RG-05 | IMPLEMENTED | `building_opening_hours` + défaut réglable ; contrôle bloquant ; écran *Horaires d’ouverture* sur la fiche bâtiment | `v2-rules` (vendredi, avant 07:30, après 18:30, horaires par bâtiment et droits), `w4-series` (AP-02 `closed`) |
| RG-06 | IMPLEMENTED | `sessionKind` cm/td/tp/visio, `typeCompatible` ; chevauchement : exclusion GiST + verrou | `v2-rules`, `unit-rules` (matrice), `concurrency` |
| RG-07 | IMPLEMENTED | `rooms.exam_capacity` / `effective_exam_capacity()` (ratio réglable) ; filtre `minExamCapacity` | `v2-rules`, `w4-series` (EMD), `seed-kit` |
| RG-08 | IMPLEMENTED | `exam_period_priority` ; arbitrage intra-département par le gestionnaire, inter-départements par N2/N3 | `v2-rules` (inversion en période d’examens, arbitrage intra), `arbitration`, `unit-rules` |
| RG-09 | IMPLEMENTED | Étudiants refusés (`STUDENT_CANNOT_BOOK`), validation de toute demande hors EDT sauf si le demandeur gère la salle ; UI sans bouton « Réserver » pour A1 | `bookings`, `rbac-matrix`, vérification navigateur |
| RG-10 | IMPLEMENTED | ≥ 24 h, ≤ 90 j (hors EDT / R6) ; relance à 48 h via l’horloge | `v2-rules` (délais, relance unique) |
| RG-11 | IMPLEMENTED | `r2_call_events` (`/external/attendance`, import fichier), `usage_status` + déclaration ; taux réel distinct | `v2-rules`, `seed-kit` (20 séances sans appel), `dashboards-exports` |
| RG-12 | IMPLEMENTED | Urgences urgent/important/normal, `due_at` par déclencheur (délais réglables) | `maintenance`, `maintenance-v2` |
| RG-13 | IMPLEMENTED | Escalade niveau 1 (responsable maintenance) puis 2 (SG), récurrence 3 pannes / 30 j, e-mails | `maintenance-v2` (horloge, SMTP réel, aucun doublon), `seed-kit` (3ᵉ panne A-AMPHI1) |
| RG-14 | IMPLEMENTED | Intervention bloquante ⇒ blocage, réservations signalées avec alternatives, chef de département notifié | `maintenance`, `maintenance-v2` |
| RG-15 | IMPLEMENTED | `inventory_assets` (n° R7 MGx), `inventory_movements`, écrans inventaire et fiche salle | `maintenance-v2` (création, droits, déplacement + historique + audit), `seed-kit` |
| RG-16 | IMPLEMENTED | `audit_logs.reason / before_state / after_state` sur attribution, validation, arbitrage, tickets, inventaire, horaires, horloge | `assignments`, `maintenance-v2`, `w4-series` |

## Modules

| ID | Statut | Implémentation / preuve |
|---|---|---|
| SA-01 | IMPLEMENTED | Arbre université → faculté / rectorat → bâtiment → niveau → salle (vue « Par propriétaire », vue « Par campus » conservée) ; horaires sur la fiche bâtiment — `property` test, vérification navigateur |
| SA-02 | IMPLEMENTED | Type `laboratory`, équipement `videoconference`, capacité d’examen ; écriture gestionnaire de salles / N2 / N3, lecture tous — `auth`, `rbac-matrix` |
| SA-03 | IMPLEMENTED | Module `inventory` + écran — `maintenance-v2` |
| SA-04 | IMPLEMENTED | Filtre capacité d’examen ; médiane < 300 ms sur les données du kit — `seed-kit` (N-01) |
| AT-01…04 | IMPLEMENTED | Écrans `/assignments`, copie AT-03, partage par créneaux, publication N2 notifiée et versionnée — `assignments` |
| RE-01 | IMPLEMENTED | Usage de la séance (`sessionKind`) dans le formulaire ; étudiant refusé |
| RE-02 | IMPLEMENTED | Ordre des contrôles documenté (architecture) ; `details.rule` dans chaque refus — `v2-rules` |
| RE-03 | IMPLEMENTED | ≥ 3 alternatives filtrées par les règles, salles du périmètre en premier (`inRequesterScope`) — `bookings`, `w4-series` |
| RE-04 | IMPLEMENTED | Examen sur une réunion ⇒ arbitrage — `arbitration`, vérifié sur l’API de démo |
| RE-05 | IMPLEMENTED | Validation, relance 48 h, statut dérivé « déplacée », chronologie W2 sur la fiche réservation |
| RE-06 | IMPLEMENTED | Inchangé — `bookings` |
| CA-01 | IMPLEMENTED | Filtre département attributaire (attribution du semestre) |
| CA-02 | IMPLEMENTED | Socket.IO — `realtime` |
| CA-03 | IMPLEMENTED | Légende complète (soutenance, rattrapage, statuts, maintenance) ; origine EDT et utilisation dans la fiche d’événement |
| CA-04 | IMPLEMENTED | Moteur `computeOccupancy` unique — `dashboards-exports`, `w4-series` (externe = interne) |
| MA-01 | IMPLEMENTED | Bien d’inventaire du local, échéance, accusé (n° ticket) — `maintenance-v2` |
| MA-02 | IMPLEMENTED | Rôle `maintenance_manager` : qualification (bloquante), planification, assignation, réception — `maintenance-v2` |
| MA-03 | IMPLEMENTED | Agent : démarrage, avancement, fin ; chronologie W3 visible du déclarant |
| MA-04 | IMPLEMENTED | Escalades par l’horloge de démonstration — `maintenance-v2` |
| MA-05 | IMPLEMENTED | Récurrence — `maintenance-v2`, `seed-kit` |
| MA-06 | IMPLEMENTED | Voir RG-14 |
| MA-07 | IMPLEMENTED | `final_cost`, coût cumulé sur la fiche salle et dans D-01 / tableau de bord maintenance |
| AP-01 | IMPLEMENTED | `GET /external/rooms` (département, faculté, salles centrales) — `assignments` |
| AP-02 | IMPLEMENTED | `status` + `rule` + `message` — `availability`, `w4-series` |
| AP-03 | IMPLEMENTED | Création / annulation idempotentes (`Idempotency-Key`), séries W4 — `w4-series`, `series` |
| N-01 | IMPLEMENTED | Routage par événement (M7) ; destinataires vérifiés par test pour : panne déclarée, séance touchée par une intervention (titulaire + chef de département), attribution publiée, relance 48 h, escalades 1 et 2, panne récurrente, arbitrage. « Intervention planifiée / clôturée » sont implémentés sans assertion dédiée sur les destinataires |
| N-02 | IMPLEMENTED | `email_outbox` + nodemailer ; Mailpit dans Docker Compose — `maintenance-v2` (serveur SMTP de test en mémoire) |
| D-01…05 | IMPLEMENTED | PDF (pdfkit) et CSV (BOM, « ; ») côté serveur — `dashboards-exports` |
| TB-01…04 | IMPLEMENTED | Tableaux de bord par profil et périmètre, totaux rectorat = facultés + centrales — `dashboards-exports` |

## Workflows

| ID | Statut | Preuve |
|---|---|---|
| W1 | IMPLEMENTED | `assignments` (22 + 1 tests), écran avec chronologie, étape 1 de la démo |
| W2 | IMPLEMENTED | `bookings`, `v2-rules` ; chronologie et déclaration d’utilisation sur la fiche réservation |
| W3 | IMPLEMENTED | `maintenance`, `maintenance-v2` ; chronologie sur la fiche ticket |
| W4 | IMPLEMENTED | `w4-series`, `series`, client `npm run demo:r2` / `demo:series` exécutés sur une API réelle. La résolution des conflits reste dans R2 / N1 via l’API (pas d’écran d’arbitrage propre à R13, conformément au CDC) |

## Droits (RBAC)

| Point | Statut | Preuve |
|---|---|---|
| Matrice du CDC (22 opérations × 9 profils) | IMPLEMENTED | `rbac-matrix` (198 cas) |
| A1 ne réserve pas | IMPLEMENTED | API 403 + UI sans entrée de réservation |
| A3 gestionnaire de salles / responsable maintenance / agent distincts | IMPLEMENTED | `maintenance-v2`, `rbac-matrix` |
| N1 : ses salles attribuées, lecture de l’attribution publiée | IMPLEMENTED | `assignments`, `dashboards-exports` |
| N2 : attribution, arbitrage inter-départements, dérogations, horloge | IMPLEMENTED | `assignments`, `v2-rules`, `rbac-matrix` |
| N4 : réserve, ne valide pas, ne gère pas la maintenance | IMPLEMENTED | `rbac-matrix` |
| Aucun accès hors périmètre par changement d’identifiant | IMPLEMENTED | `rbac-matrix` (salle, plan, validation, dérogation, inventaire d’une autre faculté), `dashboards-exports` |

## Exigences non fonctionnelles

| Thème | Statut | Remarque |
|---|---|---|
| Aucune double réservation, même concurrente | IMPLEMENTED | `concurrency` (web et R2) |
| Recherche et disponibilité < 300 ms | IMPLEMENTED | `seed-kit` (médiane de 5 mesures sur le jeu du kit, environnement de test local) |
| Premier affichage < 1,5 s | UNVERIFIED | Non mesuré |
| Panne avec photo dès 360 px | UNVERIFIED | Mise en page responsive existante, non revérifiée à 360 px pendant cette mise à niveau |
| Clavier / contrastes (WCAG 2.1 AA) | UNVERIFIED | Pas d’audit d’accessibilité ; PMR = critère de recherche (équipement) |
| Français | IMPLEMENTED | — |
| Arabe (RTL) / anglais | MISSING | Bonus non réalisé |
| API OpenAPI versionnée et idempotente | IMPLEMENTED | `/api/v1/openapi.json` (v2.0.0, généré depuis les schémas Zod) — `availability` |
| Horloge de démonstration | IMPLEMENTED | Désactivée par défaut en production (`DEMO_CLOCK_ENABLED`) |

## Écarts restants

- **Kit officiel** : absent du poste ; des fichiers au format du kit sont fournis dans `database/kit/`.
  `npm run kit:import -- --dir <dossier>` importe le kit officiel (calendrier, inventaire, attribution,
  appels R2) dans une seule transaction ; la conformité exacte aux fichiers officiels n’a pas pu être vérifiée.
- **Grilles horaires des départements** : modifiables par l’API (`PUT /university/departments/:id/timetable-grids`)
  mais sans écran dédié (elles viennent du kit).
- **Mesures UX** non faites : premier affichage, 360 px, accessibilité (voir ci-dessus).
