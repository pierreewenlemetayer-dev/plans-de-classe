# Plans de classe

Vos plans de classe en quelques clics.

**Gratuit · Hors connexion · Sans inscription**

Application de bureau pour les enseignants, en développement. Tauri 2, Svelte, TypeScript, Rust et SQLite. Toutes les données pédagogiques restent locales. Aucun compte, serveur ou télémétrie.

## Version 0.14.0 — Ergonomie et prévention des pertes de saisie

La navigation et l’état du stockage restent visibles pendant le défilement. Les listes de classes et de salles deviennent horizontales dans les petites fenêtres ; le tableau des élèves garde la colonne des noms fixe lors du défilement latéral. Les libellés longs restent contenus dans leur rubrique. Les deux thèmes conservent les repères Ardoise.

Le changement de classe, l’abandon d’un nom non enregistré et la fermeture normale de la fenêtre utilisent les gardes de saisie ; la navigation et la fermeture sont bloquées durant un export ou une récupération en cours. L’éditeur de plan se présente automatiquement à l’ouverture pour faciliter le glisser-déposer. Les vues élèves/professeur s’orientent selon le tableau, y compris si celui-ci est latéral, avec la même géométrie que les documents. Le panneau d’export reçoit le focus à l’ouverture et le rend à la commande à la fermeture.

Les tests d’interface simulent les commandes natives et couvrent des fenêtres de 640 × 480 et de 1000 × 700, les deux thèmes, 20 classes, 32 élèves, des noms longs, une salle avec tableau latéral et une demande de fermeture normale. La fermeture native, la boîte de dialogue du système et le rendu WebView doivent encore être confirmés sur de vrais ordinateurs ; une fermeture forcée n’est pas interceptable par ce mécanisme.

## Version 0.13.0 — Récupération d’urgence

Au démarrage, le logiciel vérifie le schéma, l’intégrité et les références de la base avant d’ouvrir les rubriques ou de migrer les données. Une base absente alors que des sauvegardes existent, vide, illisible ou endommagée mène à un écran de récupération ; aucune création vide ni restauration automatique. Si une autre instance détient le verrou, les droits empêchent l’accès ou la base vient d’une version plus récente, le remplacement est bloqué et l’utilisateur peut réessayer après résolution du problème.

En récupération, choisir une copie interne ou un fichier externe, examiner le contenu vérifié, puis confirmer. Le logiciel prépare et contrôle une nouvelle base, conserve une copie brute des fichiers d’origine présents (base et éventuels journal, WAL et SHM) sous `sauvegardes/recovery-original-…`, puis remplace la base. Un marqueur durable empêche un démarrage normal après une interruption pendant le remplacement. Une nouvelle base vide est possible uniquement sur confirmation distincte (VIDE). Les sauvegardes existantes ne sont pas remplacées par cette opération. Les copies brutes ne sont pas des sauvegardes vérifiées et ne sont pas proposées à la restauration directe ; elles figurent dans les copies de sécurité et participent à la purge des données. Une panne physique, une absence de sauvegarde cohérente ou un défaut d’écriture peuvent toujours empêcher une récupération.

## Version 0.12.0 — Changement d’année scolaire

Une seule année scolaire active, dont l’intitulé est facultatif et modifiable sans toucher aux données. Une migration du schéma 7 au schéma 8 préserve les classes, salles, plans et critères ; elle ne devine jamais l’année des données existantes. Pour commencer une année : Paramètres → Année scolaire, choisir l’année suivante, consulter les effectifs concernés, créer éventuellement une sauvegarde externe, puis saisir SUPPRIMER. Aucun déclenchement automatique lié à la date. Le report n’effectue aucune modification. La transaction supprime les élèves actifs et retirés, les classes, groupes, relations, plans validés et brouillons ; les salles et préférences sont conservées. Les anciennes copies internes sont purgées avant validation et une nouvelle copie du nouvel état est créée. Une réinitialisation complète distincte (confirmation EFFACER) supprime aussi salles et réglages. Les PDF, PNG et sauvegardes externes ne sont jamais effacés automatiquement. Il ne s’agit pas d’un effacement physique garanti. La suppression de données ou la restauration invalide aussi l’ancienne projection.

## Version 0.11.0 — Impression, PDF, PNG et projection

Les sorties sont produites localement à partir d’un dessin indépendant, nominatif par défaut. Aperçu, A5/A4/A3, orientation et vue configurables, impression groupée (1/2/4 plans par feuille), PDF vectoriel avec texte et PNG. Projection distincte et actualisation explicite. Les sorties confidentielles nécessitent un choix et une confirmation. Les routines et l’interface sont testées avec des données fictives ; impression physique et projection sur écran étendu restent à valider sur macOS. Le PDF direct bloque explicitement les caractères absents de la police embarquée, pour lesquels le PNG ou le PDF du système sont à privilégier.

## Version 0.10.0 — Historique, renouvellement et plan de référence

Version de test : accueil, thème clair/sombre mémorisé, création et renommage de 20 classes au maximum, liste des élèves, saisie manuelle ou import CSV/TSV avec prévisualisation, tri et recherche, sexe, placement, bavardage et placement seul, retrait et réintégration. Groupes avec appartenance multiple et sans duplication des fiches ; fiches individuelles et relations réciproques, avec avertissement de contradiction. La base SQLite est migrée avec sauvegarde préalable ; chaque modification actualise la sauvegarde du jour (sept copies quotidiennes maximum).

Les paramètres permettent de consulter les copies quotidiennes et les copies de sécurité, créer un fichier portable .plcbackup, examiner une sauvegarde avant de la restaurer et confirmer le remplacement intégral. Chaque restauration exige une copie de sécurité préalable. Les sauvegardes de schémas antérieurs reconnus sont migrées dans une copie en mémoire sans modifier le fichier sélectionné. Les fichiers ne sont pas chiffrés. L'import vérifie la signature de l'application (quand disponible), la structure, les contraintes d'intégrité et les références ; limite provisoire de 256 Mio par fichier. Les exports n'écrasent jamais un fichier existant.

Ne pas saisir de données réelles tant que les tests natifs et les essais sur les systèmes cibles, notamment les interruptions de récupération, n’ont pas été validés.

- [Cahier des charges](docs/cahier-des-charges.md)
- [Compilations macOS](../../actions) : les installateurs de test sont dans les artefacts des exécutions réussies.
- [Licence GPL v3](LICENSE)

## Développement

Prérequis : Node.js 22, Rust stable et les [dépendances de Tauri 2](https://v2.tauri.app/start/prerequisites/). Depuis la racine :

```sh
npm ci
npm run icons
npm run check
npm test
npm run build
npx playwright install chromium
npm run test:ui
cargo test --manifest-path tests/storage/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri dev
```

Les tests Playwright utilisent uniquement des noms fictifs et une interface de stockage simulée. Les tests Rust exécutent les modules SQLite réels, indépendamment de l’interface.

Sous macOS : `npm run tauri build -- --bundles dmg`. Les installateurs de test sont signés ad hoc, non notariés par Apple. Aucune signature payante. Le logiciel n'est pas encore validé sur les systèmes cibles.

### Cycle de vie des élèves et des classes

Depuis la fiche individuelle, transfert vers une autre classe sans changer l’identité, les caractéristiques ou le statut de retrait. Les anciennes appartenances aux groupes et les relations sont retirées. La suppression définitive d’un élève ou d’une classe exige une confirmation explicite ; elle élimine les données et références, purge toutes les copies internes anciennes avant validation et actualise la sauvegarde du jour. Les exports externes et les sauvegardes du système ne sont pas touchés ; il ne s’agit pas d’un effacement physique garanti. La base est verrouillée contre une seconde instance du logiciel à partir de cette version.

### Éditeur de salles

Salles indépendantes des classes, création libre ou à partir de rangées, U et îlots ; déplacement magnétique, rotation, sélection multiple et duplication de mobilier, places bloquées et zones de placement modifiables. Sauvegarde automatique après chaque action terminée. Les identifiants de mobilier restent stables. La détection automatique des zones et la géométrie des voisinages restent à affiner sur des salles réelles ; le moteur de placement est accessible dans Mes plans de classe.

### Géométrie et annulation

Les zones automatiques correspondent désormais aux deux premières bandes de places (tolérance d’une case), avec correction manuelle. Le voisinage symétrique différencie même table, immédiat (écarts par axe ≤5 et distance ≤6,5), plus distant (≤7,5) et suffisant au-delà. Les seuils restent à confronter à des salles réelles. Deux tables individuelles jointives, alignées et orientées de même façon forment un binôme uniquement si le rapprochement est non ambigu. Le panneau de place permet de visualiser son voisinage. Annulation/rétablissement des 50 dernières modifications géométriques par salle durant la session, y compris suppression de mobilier ; les identifiants restaurés ne peuvent pas être réattribués à un autre mobilier. La restauration d’une sauvegarde efface cet historique de session.

### Moteur de placement

Moteur TypeScript autonome, capable d’analyser et de générer un plan à partir de la salle, des élèves actifs, des critères et des verrous. Le calcul peut fonctionner dans un Web Worker annulable. L’interface de génération et l’enregistrement local sont intégrés. Voir [le fonctionnement et les limites du moteur](docs/moteur-placement.md).

### Éditeur de plans

Sélection de la classe ou du groupe et de la salle, création d’un brouillon numéroté, calcul dans le worker, déplacements et échanges par glisser-déposer ou deux clics, banc de touche, verrous, annulation/rétablissement et bilan après chaque modification. Les brouillons sont enregistrés après chaque action réussie. La validation pédagogique, distincte de l’enregistrement, demande confirmation des écarts impératifs ou des élèves non placés. Un plan validé conserve sa géométrie, n’est pas éditable directement et peut être dupliqué. Les brouillons devenus obsolètes sont actualisables explicitement ; le logiciel conserve les places encore valides. Une salle ou un groupe utilisé dans des plans ne peut pas être supprimé avant suppression des plans associés. La suppression définitive des élèves efface leurs affectations dans la base et dans les anciennes copies internes. La correction directe d’un plan validé reste à développer.

### Historique pédagogique

Les plans validés de la classe (classe entière ou groupes, toutes salles) alimentent le moteur sans compter les brouillons ni les élèves non placés. En mode standard, le renouvellement et l’équité sont activés par défaut et désactivables dès qu’un plan pertinent existe. Les préférences et impératifs actuels sont prioritaires. Le mode temporaire « S’inspirer de… » privilégie les binômes, voisinages et positions relatives d’un plan choisi, sans modifier la préférence mémorisée de renouvellement. L’historique consultable indique le groupe, la salle, la date et les placements, avec un historique individuel et un bilan de comparaison. Le classement par année scolaire et le suivi après transfert vers une autre classe ne sont pas encore automatisés. Les pondérations sont documentées et restent à confronter à l’usage.

### Documents et projection

Les documents sont construits à partir d'une liste de primitives graphiques et de libellés, sans copie des fiches élèves, des relations, des verrous ni du banc dans le rendu public. Les préférences non nominatives d'impression sont mémorisées dans le stockage local de la WebView ; les données des plans restent exclusivement dans SQLite. Le PDF utilise pdf-lib et fontkit (MIT) ainsi qu'une police Plan Sans, version réduite et renommée de Noto Sans (SIL OFL, licence dans `src/assets/PlanSans-LICENSE.txt`). La police incluse couvre principalement les écritures latine, grecque et cyrillique. Le contrôle des glyphes empêche une exportation PDF directe qui altérerait un nom. Le PNG et l'impression système utilisent les polices de la machine. L'export PNG est limité à une feuille ; le PDF et l'impression prennent en charge plusieurs feuilles. Les exports n'écrasent pas un fichier existant. La projection utilise un instantané nominatif indépendant, mis à jour uniquement par le bouton de projection, et tente d'utiliser le premier autre écran détecté. Sur un seul écran elle couvre la fenêtre de travail jusqu'à Échap.
