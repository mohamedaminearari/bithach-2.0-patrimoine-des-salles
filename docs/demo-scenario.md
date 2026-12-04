# Scénario de démonstration (CDC V2.0 — 12 minutes)

Le scénario suit, dans l’ordre, les neuf étapes imposées par le cahier des charges V2.0 (§9), sur les
données du kit (`database/kit/`).

**Préparation** (avant la démo) :

```bash
docker compose up --build          # ou : npm run dev + npm run db:reset
```

- Mot de passe de tous les comptes : **`Demo-2026!`** — la page de connexion propose chaque compte en un clic.
- Ouvrir **deux navigateurs** côte à côte (fenêtre normale + fenêtre privée) : **A** pour les actions,
  **B** sur le calendrier.
- Ouvrir **Mailpit** (http://localhost:8025) dans un onglet pour l’étape 7, et un **terminal** pour l’étape 2.
- Les données de démonstration comprennent déjà l’attribution publiée du semestre en cours (S1), le
  calendrier 2026-2027 (vacances d’hiver, Yennayer, Aïd el-Fitr, Ramadan, périodes d’examens), 300 biens
  d’inventaire, 2 pannes ce mois-ci sur **A-AMPHI1**, un ticket en retard sur **B-301**, un arbitrage
  inter-départements en attente et 20 séances R2 passées sans appel ouvert.

| # | Étape du CDC | Compte | Où / action | Résultat attendu | Règles |
|---|---|---|---|---|---|
| 1 | Le doyen copie l’attribution du semestre précédent, partage un amphi par créneaux et publie | `doyen@` | *Attribution des salles* → semestre **S2 2026-2027** → *Copier l’attribution de S1* (brouillon) → ligne **A-AMPHI1** (amphi partagé, copié avec ses créneaux) : ajouter un créneau MATH qui chevauche un créneau INFO → refusé (AT-02) ; ajuster puis *Enregistrer* → *Valider et publier* | Plan publié (version 1), chronologie W1 complète ; cloche des **deux chefs de département** : « Attribution des salles publiée » ; export PDF/CSV D-05 | W1, RG-02, AT-02…AT-04 |
| 2 | Le client R2 interroge l’API : un chef ne reçoit que ses salles ; série hebdomadaire (fériés sautés, conflits renvoyés) ; EMD en capacité d’examen | terminal | `npm run demo:r2` (puis `npm run demo:series` pour la résolution par N1) | INFO reçoit ses 16 salles (amphi partagé : ses seuls créneaux), MATH les siennes, aucune salle entière commune ; la série saute vacances et Yennayer **avec leur libellé** (et applique la grille Ramadan en S2), renvoie les conflits avec 3 alternatives ; rejeu idempotent ; EMD trop nombreux → `CAPACITY_EXCEEDED (RG-07)`, puis accepté à la capacité d’examen | AP-01…AP-03, W4, RG-02, RG-04, RG-07 |
| 3 | Un enseignant cherche une salle de 40 places avec vidéoprojecteur et la réserve ; un étudiant ne peut pas réserver ; vendredi ou jour férié refusé | `enseignant@` (A), `etudiant@` | *Annuaire des salles* : capacité ≥ 40, *Vidéoprojecteur*, *Vérifier la disponibilité* → *Réserver*, usage *TD* → la demande part **en validation** (RG-09). L’étudiant n’a pas d’entrée *Réserver* (et l’API répond 403). Choisir un **vendredi** puis le **12 janvier** | Demande « En attente de validation » ; refus « Horaires d’ouverture… (RG-05) » et « Jour férié : Yennayer (RG-04) » | RG-04, RG-05, RG-06, RG-09, RG-10 |
| 4 | Un second enseignant demande le même créneau → 3 alternatives ; un examen sur le créneau d’une réunion déclenche l’arbitrage | `enseignant2@`, `chef.departement@`, `enseignant@` | *Réserver une salle* sur la même salle et le même créneau → message de conflit et **au moins 3 alternatives** réservables en un clic. Puis `chef.departement@` réserve une *Réunion* en **C-REUNION** (confirmée : elle gère la salle) et `enseignant@` demande un *Examen* (5 étudiants) sur ce créneau | Conflit + alternatives (salles du périmètre en premier) ; l’examen passe « En arbitrage » (la réunion n’est jamais écrasée) ; la cheffe INFO tranche dans *Arbitrages* (intra-département ; entre départements : doyen / rectorat) | RG-06, RG-08 |
| 5 | Le chef de département valide une réservation en attente ; deux navigateurs montrent le calendrier à jour | `chef.departement@` (A), n’importe quel compte (B) sur *Calendrier* | *Gestion des demandes* → demande de l’étape 3 → *Valider* (chronologie W2 sur la fiche) | Le créneau apparaît **sans rafraîchir** dans B ; le demandeur est notifié | RG-03, W2, M4 |
| 6 | Panne de climatisation avec photo dans un local qui en a déjà eu 2 ce mois → « panne récurrente » ; intervention bloquante, séances signalées | `enseignant@` (téléphone ~360 px possible), puis `resp.maintenance@` | *Maintenance → Signaler une panne* : **A-AMPHI1**, *Climatisation*, urgence *Important*, **photo**. Puis le responsable : *Panne bloquante* → *Qualifier* → *Planifier l’intervention* (salle bloquée) | Ticket « Panne récurrente » ; alerte au responsable maintenance et au doyen (cloche + e-mail dans Mailpit) ; salle indisponible sur la période (`ROOM_BLOCKED` + alternatives) ; réservations impactées listées avec relogement | RG-12, RG-13, RG-14, W3 |
| 7 | Horloge avancée : le ticket en retard escalade au responsable maintenance puis au SG | `doyen@` ou `rectorat@` | *Calendrier & horloge* → *Avancer l’horloge* (ex. 72 h, puis encore 72 h) | 1ᵉʳ dépassement → niveau 1 (responsable maintenance) ; délai doublé → niveau 2 (+ doyen / SG) ; badges « Escalade » sur les tickets, e-mails dans **Mailpit**, chronologie et journal d’audit | RG-12, RG-13, N-02 |
| 8 | Un bien d’inventaire est déplacé d’un local à un autre | `gestionnaire.salles@` | *Inventaire* → local **A-AMPHI1** → un bien → *Déplacer* vers **B-101** avec un motif | Le bien apparaît dans B-101 avec son historique ; fiche salle et export D-03 à jour ; entrée « inventory.moved » au journal | RG-15, RG-16 |
| 9 | Éditions (fiche salle, plan d’occupation, rapport mensuel réservé vs réel) ; tableaux de bord | `chef.departement@`, `resp.maintenance@`, `doyen@`, `rectorat@` | Fiche salle : *Fiche (PDF)* (D-01), *Planning hebdo (PDF)* (D-02) ; *Tableaux de bord* : rapport mensuel PDF / CSV (D-04) ; chaque profil montre son tableau de bord | Taux réservé vs taux réel (RG-11 : séances R2 sans appel = non utilisées) ; vues département, maintenance (retards, coûts), faculté, rectorat (facultés + salles centrales) | M8, M9, RG-11 |

## Comptes de démonstration

| Profil | E-mail (`@univ-r13.test`) |
|---|---|
| A1 Étudiante | `etudiant` |
| A2 Enseignants | `enseignant`, `enseignant2` |
| A3 Gestionnaire de salles | `gestionnaire.salles` |
| A3 Responsable maintenance | `resp.maintenance` |
| A3 Agent de maintenance | `ats` |
| N1 Chefs de département | `chef.departement` (INFO), `chef.math` (MATH) |
| N2 Doyen / SG | `doyen` |
| N3 Rectorat | `rectorat` |
| N4 Directeur de laboratoire | `directeur.labo` |

Clés API des clients de test : voir le [README](../README.md#comptes-de-démonstration).

## Points à montrer en réponse aux questions

- **Concurrence** : deux demandes simultanées sur le même créneau → une seule confirmée (verrou de ligne
  + contrainte d’exclusion PostgreSQL), test `concurrency.test.ts`.
- **Idempotence** : un rejeu R2 (même `Idempotency-Key`) ne crée ni réservation ni notification en double.
- **Droits** : `rbac-matrix.test.ts` vérifie la matrice du CDC (22 opérations × 9 profils) et les tentatives
  hors périmètre par changement d’identifiant.
- **Journal** : *Administration → Journal d’audit* (doyen, rectorat) — chaque décision avec avant / après et motif.

## Réinitialiser entre deux démonstrations

```bash
npm run db:reset                                      # hors conteneur
docker compose down -v && docker compose up --build   # conteneurs : repart d'une base vide
```

L’horloge de démonstration est remise à l’heure réelle par `db:reset` (ou *Réinitialiser* dans l’écran
*Calendrier & horloge*).
