# Plans de classe

**Cahier des charges fonctionnel — version 1.0 — 17 décembre 2026**

Vos plans de classe en quelques clics

Gratuit · Hors connexion · Sans inscription

Ce document consolide les décisions fonctionnelles prises au cours de la conception. Il décrit le produit attendu, non un logiciel déjà réalisé. Les choix techniques encore à vérifier sont recensés au chapitre 12.

## 1. Principes généraux et architecture

### 1.1. Finalité
Permettre à un enseignant de configurer ses salles, renseigner ses classes, générer des placements adaptés aux besoins pédagogiques, les retoucher librement et conserver leur historique pendant l’année scolaire. Le logiciel propose ; le professeur décide. La simplicité d’utilisation prime sur la multiplication des critères.

### 1.2. Architecture et budget
- Application de bureau autonome pour Windows, macOS et Linux ; interface HTML/CSS/JavaScript avec Tauri, stockage SQLite local, calcul de placement local. L’architecture détaillée reste à établir.
- Aucun compte, serveur de données, abonnement, publicité, télémétrie, API payante ou synchronisation distante. Fonctionnement hors connexion après installation et éventuelles dépendances système.
- Budget impératif de 0 € pour le projet et les utilisateurs de la version officielle. Toute dépendance payante doit être remplacée ou la fonctionnalité revue.
- Code public sur GitHub, licence GPL v3 ; aucune donnée réelle d’élève dans le dépôt, les tests ou les démonstrations.

## 2. Création et configuration des salles

### 2.1. Gestion et modèles
Les salles sont indépendantes des classes. Nombre non limité artificiellement ; nom libre, création, modification, duplication et suppression. Création rapide à partir de modèles : rangées de tables doubles ou individuelles, U, îlots ; chaque modèle reste modifiable. Création libre depuis une salle vide également possible.

### 2.2. Éditeur spatial
- Mobilier : tables rectangulaires à une ou deux places, tableau, bureau du professeur, obstacles (pilier, armoire). Pas de modélisation architecturale détaillée.
- Déplacement à la souris, rotation par quarts de tour, duplication, suppression, grille magnétique, sélection multiple pour déplacer ou dupliquer plusieurs tables.
- Identifiants distincts et stables pour tables et places. Une place peut être occupée, libre ou bloquée ; une place bloquée est exclue du placement.
- Détection des zones : premier rang, avant (incluant le premier rang), reste de la salle. Correction manuelle possible, notamment pour les U et îlots. Repères de zones visibles dans l’éditeur, pas en projection.

### 2.3. Voisinage et contrôles
Le voisinage est déduit de la géométrie des places : même table, proximité immédiate, proximité plus distante, éloignement suffisant. Les voisins de part et d’autre d’une allée et certaines diagonales peuvent être immédiats. La relation est symétrique. Une place séparée par une place intermédiaire et une rangée peut être suffisamment éloignée ; les seuils exacts devront être testés sur les configurations validées. Aucun paramétrage manuel de toutes les relations n’est demandé.

Signaler les chevauchements, l’absence de tableau, de places ou de premier rang, ainsi que l’insuffisance de capacité au moment de la génération. Objectif ergonomique : configurer une salle courante en une à deux minutes, à vérifier en pratique.

## 3. Création et gestion des classes

### 3.1. Classes et groupes
Jusqu’à 20 classes simultanément, noms libres, sans plafond artificiel d’effectif. Chaque classe possède sa liste, ses caractéristiques, ses salles associées, ses paramètres et son historique. Une salle principale peut être définie, avec des salles secondaires ; changement possible à tout moment. Une association avec une salle de capacité insuffisante est autorisée (demi-groupes, par exemple).

Créer des groupes en sélectionnant les élèves d’une classe existante. Les fiches individuelles sont partagées, sans duplication des données ; les groupes ont leurs propres salles, paramètres et historiques.

### 3.2. Saisie et identité
Saisie manuelle, collage de listes (lignes, tabulations et séparateurs usuels) ou import CSV. Prévisualisation et correction avant validation, prise en compte des noms et prénoms composés. Pas d’intégration directe à Pronote ou aux ENT.

Identité limitée au nom et au prénom ; identifiant interne invisible et stable, y compris pour les homonymes et les corrections orthographiques. Aucun numéro scolaire, photographie, adresse ou date de naissance.

### 3.3. Tableau de gestion
Tableau éditable : nom, prénom, sexe, placement, bavardage, placement seul, nombre de relations. Les quatre caractéristiques sont modifiables directement ; navigation clavier, recherche et tri alphabétique ou par caractéristique. Cliquer sur le nom ou les relations ouvre la fiche détaillée. Le tableau est le mode principal de saisie ; la fiche sert aux cas particuliers.

### 3.4. Évolution des effectifs
Ajouter, corriger, retirer, transférer et réintégrer un élève. Le retrait conserve l’historique ; la suppression définitive efface les données et références. Un nouvel élève peut être placé dans le plan actuel sans déplacer les autres si une place convient ; sinon il rejoint les élèves à placer.

### 3.5. Affichage des noms
Quatre modes : prénom seul (défaut), prénom + initiale du nom, prénom + nom, nom + prénom. Ajouter automatiquement une initiale en cas de prénoms identiques ; prévoir une désambiguïsation supplémentaire si nécessaire.

## 4. Caractéristiques individuelles

### 4.1. Critères simples et facultatifs
- Sexe : garçon, fille, non renseigné (défaut). Jamais déduit du prénom.
- Placement : libre (défaut), avant souhaitable, avant impératif, premier rang souhaitable, premier rang impératif.
- Bavardage : faible ou ordinaire (défaut), important, très important.
- Placement seul : libre (défaut), souhaitable, impératif. Satisfait par une table individuelle ou une table double sans voisin.

### 4.2. Relations entre élèves
Relations automatiquement réciproques. Séparation : ne pas placer en binôme ou ne pas placer à proximité ; chacune souhaitable ou impérative. Rapprochement : placer en binôme, souhaitable ou impératif. La proximité inclut les tables individuelles voisines. Un binôme désigne deux élèves partageant une table, sous réserve de la définition technique des configurations individuelles équivalentes.

### 4.3. Périmètre et modifications
Pas de niveau scolaire, motivation, autonomie, diagnostic, PAP, commentaire libre ou critère supplémentaire de placement près d’une allée ou du bureau. Les cas précis sont traités manuellement avec verrouillage si nécessaire. Les caractéristiques sont réutilisées d’un plan à l’autre et modifiables à tout moment ; les changements n’altèrent pas les placements historiques.

## 5. Contraintes et algorithme de placement

### 5.1. Priorités
1. Contraintes matérielles inviolables : une place par élève, une personne par place, places bloquées exclues, capacité, verrouillages pendant la génération.
2. Contraintes pédagogiques impératives : placement avant/premier rang, séparation, rapprochement, placement seul.
3. Préférences pédagogiques : mêmes critères au niveau souhaitable et répartition des bavardages.
4. Optimisation générale : mixité, renouvellement, équité, occupation de l’espace ou ressemblance avec un plan de référence.

Ne jamais sacrifier une contrainte impérative pour une préférence. En cas de conflit entre impératifs, aucune hiérarchie pédagogique arbitraire : rechercher le meilleur compromis et le signaler. Les poids précis restent à calibrer.

### 5.2. Répartition et occupation
Répartir les élèves bavards en tenant compte des niveaux et de la proximité, avec pénalité plus forte pour un binôme que pour des voisins éloignés. Ne pas systématiquement placer les bavards à l’avant ni imposer toujours les mêmes voisins calmes. Les séparations recherchent une distance suffisante, pas maximale.

Favoriser les binômes mixtes si l’option est active ; la répartition générale des sexes sert de critère secondaire. Les sexes non renseignés ne sont pas pénalisés.

Deux modes d’occupation : privilégier l’avant de la salle ou utiliser tout l’espace disponible (défaut proposé). Les places libres servent aussi à satisfaire le placement seul et les séparations. En cas de saturation de l’avant, placer les élèves concernés aussi près que possible de la zone demandée (par exemple troisième rang plutôt que dernier), tout en signalant les impératifs non satisfaits.

### 5.3. Paramètres de génération
Réglages mémorisés par classe ou groupe : mode d’occupation, répartition des bavards, binômes mixtes, renouvellement des placements. Le renouvellement combine changement de binôme, de place, de voisins et si possible de zone ; il n’apparaît qu’après un premier plan validé. Réglages accessibles depuis l’espace de création, avec réinitialisation aux valeurs par défaut.

### 5.4. Résultats et impossibilités
Si la capacité est insuffisante, avertir et permettre un plan partiel avec élèves non placés. Si des impératifs pédagogiques sont incompatibles, proposer le meilleur compromis trouvé, détailler les écarts et laisser le professeur décider. Distinguer une impossibilité démontrée d’une solution non trouvée par la recherche. Aucun relâchement silencieux.

Bilan synthétique : contraintes impératives respectées ou avertissement, effectif placé, places libres ; détail consultable des contraintes et préférences non satisfaites. Pas de note globale sur 100.

### 5.5. Calcul
Recherche de faisabilité et optimisation locale (méthode exacte ou heuristique à choisir ; recuit simulé envisagé). Calcul non bloquant, annulable, conservation du meilleur résultat trouvé. Message d’attente indiquant que le calcul peut prendre quelques secondes ; pas de pourcentage fictif. La qualité et la fiabilité priment sur un délai arbitraire de trois secondes. Une nouvelle proposition doit rechercher une disposition différente de qualité comparable lorsque cela est possible.

## 6. Génération et modification des plans

### 6.1. Espace de travail
Sélecteurs classe/groupe, salle et plan ; plan central, commandes de génération et validation, bilan, panneau rétractable et élèves à placer. Choisir la classe et la salle, générer, examiner les contraintes, retoucher puis valider. Les paramètres précédents sont réutilisés.

### 6.2. Manipulations
Glisser-déposer un élève vers une place libre ou échanger automatiquement avec l’occupant ; échange au sein d’une table possible. Alternative par deux clics successifs. Dépôt invalide annulé. Le banc de touche permanent « Élèves à placer » permet de retirer temporairement un nombre quelconque d’élèves puis de les replacer, même lorsque toutes les places sont occupées. Il ne fait pas partie de la géométrie de la salle et ne signifie ni absence ni suppression.

### 6.3. Verrouillage et historique des actions
Verrouiller une place occupée par menu contextuel ou icône ; déverrouillage individuel ou global. Un verrou empêche les déplacements automatiques et manuels accidentels ; déverrouiller avant de déplacer. Les verrous sont propres au plan en cours et ne sont pas reconduits dans un nouveau plan.

Une seule commande « Nouvelle proposition » : elle conserve les verrous et peut déplacer les autres élèves. Pas de commande distincte d’amélioration. Annuler/rétablir les déplacements, échanges, verrous et générations pendant la session, sans limite artificiellement basse ; raccourcis et boutons.

### 6.4. Affichages et édition
Modes exclusifs : noms seuls (défaut), bavardage, garçons/filles, contraintes de placement. Double-clic sur un élève pour ouvrir sa fiche. Sélection : élève en bleu, relations à séparer en rouge, à rapprocher en vert, avec indications non exclusivement colorées. Zoom, déplacement de la vue, ajustement à la fenêtre sans modifier la géométrie réelle.

### 6.5. Validation
Recalculer le bilan après chaque manipulation. Le professeur peut enfreindre volontairement un impératif pédagogique ; avertissement non bloquant pendant l’édition, confirmation explicite à la validation. Les contraintes matérielles restent inviolables. Si des élèves restent sur le banc, afficher leurs noms et permettre de valider malgré tout (demi-groupe, séance particulière). Les préférences non satisfaites ne déclenchent pas de confirmation.

Enregistrer automatiquement le brouillon, y compris le banc et les verrous. Seuls les plans validés alimentent l’historique pédagogique ; les propositions intermédiaires ne comptent pas.

## 7. Gestion et historique des plans

### 7.1. Organisation
Aucune notion imposée de période. L’année scolaire est le cadre temporel ; les plans s’accumulent au rythme choisi par le professeur. Vue hiérarchique dépliable : classe ou groupe > salle > plans. Numérotation P1, P2… indépendante pour chaque association classe/groupe–salle, noms modifiables, dates de création et validation, statut brouillon/validé. Nombre de plans non limité artificiellement ; défilement si nécessaire.

### 7.2. Réutilisation
Dupliquer un plan sauvegardé dans la même salle : original intact, nouveau brouillon numéroté, élèves encore présents conservés, élèves partis retirés, nouveaux élèves sur le banc, contraintes actuelles recalculées, aucun verrou reconduit. Signaler les modifications de configuration de la salle. Les anciens plans sont consultables sans modification par défaut.

Distinguer la correction du plan actuel (sans nouvelle occurrence dans l’historique pédagogique) de la création d’un nouveau plan (historique préservé). Conserver une représentation de la salle avec chaque plan validé afin que les modifications ultérieures ne changent pas les anciens plans.

### 7.3. Historique individuel et collectif
Historique individuel : date, plan, salle, rang/zone, binôme, représentation du placement ; nombre de plans, de binômes et de places distinctes. Historique collectif par classe/groupe et salle. Seuls les plans validés comptent. Les identifiants stables préservent l’historique après correction d’un nom ou réintégration ; les nouveaux élèves ne sont pas pénalisés.

### 7.4. Renouvellement et équité
Tenir compte de tous les plans validés de l’année. La répétition du plan immédiatement précédent est plus pénalisante que celle d’un plan ancien ; combiner récence et fréquence, sans transformer l’historique en contraintes impératives. Changer les binômes, places, voisins et zones lorsque possible. Priorité à l’historique de la même salle ; les autres salles contribuent notamment pour les binômes, voisins et zones, pas pour l’identité exacte des places. Exploiter les historiques pertinents des groupes et de leur classe sans double comptage.

Éviter que les mêmes élèves soient systématiquement au fond, dans la même zone, seuls sans nécessité ou voisins des élèves très bavards. Les besoins individuels restent prioritaires. Bilan détaillé facultatif des changements de place, binôme, zone et voisins par rapport au plan précédent, sans objectif artificiel de 100 %.

### 7.5. Plan de référence
Lors d’une génération, proposer le mode standard ou « S’inspirer d’un plan existant », avec menu des plans validés de la même classe ou du même groupe, salle et nom du plan (date si nécessaire). Permettre l’adaptation à une autre salle, ou à la même salle. Le renouvellement est temporairement désactivé dans ce mode, sans modifier la préférence mémorisée. Les contraintes actuelles priment ; la ressemblance devient ensuite l’objectif principal.

Hiérarchie proposée : conserver les binômes, les voisins immédiats, la position relative avant/arrière, gauche/droite, puis le côté au sein du binôme. Bilan des binômes conservés, zones et voisins communs, contraintes impératives. Cette hiérarchie et ses mesures seront calibrées techniquement.

## 8. Impression, export et projection

### 8.1. Points de vue et impression
Deux vues par rotation de 180° avec noms toujours droits : élèves (tableau en haut), professeur (tableau en bas). Disponibles dans l’éditeur, l’impression et la projection. Défauts : élèves dans l’éditeur et en projection, professeur à l’impression.

Impression : classe/groupe, salle, nom du plan, date de validation facultative, dessin de la salle, effectifs facultatifs. Pas de publicité ni de logo intrusif. A4 par défaut, A5/A3 possibles ; orientation automatique ou manuelle ; quatre formats de noms ; noir et blanc par défaut ou couleur. Ajuster le plan entier à une page et mémoriser les préférences.

Impression groupée de 1, 2 ou 4 plans par feuille A4, sélection depuis l’historique, avertissement si lisibilité insuffisante. Fonction secondaire dans l’ordre de développement.

### 8.2. Confidentialité des impressions
Noms seuls par défaut, indépendamment du mode affiché dans l’éditeur. Impression des caractéristiques uniquement sur demande explicite, avec mention « Document confidentiel — usage enseignant », symboles et légende adaptés au noir et blanc.

### 8.3. Projection
Plein écran, noms lisibles, contraste élevé, adaptation à l’écran, sortie par Échap. Aucun critère pédagogique, relation, verrou, avertissement, menu ou banc de touche visible ; places libres visibles. Fenêtre de projection distincte pour écran étendu, permettant de travailler en privé sur l’écran principal. Actualisation manuelle de la projection, sans diffusion automatique des modifications en cours.

### 8.4. Exports
PDF local vectoriel avec texte, non simple capture d’écran ; PNG pour documents et diaporamas. Nom suggéré modifiable (ex. 5eA_Salle204_P3.pdf), choix de destination. Aucune donnée pédagogique cachée dans les métadonnées ou calques d’un export nominatif simple. Aucun envoi automatique ni hébergement en ligne. Les fichiers exportés restent sous la responsabilité de l’utilisateur.

## 9. Sauvegarde et protection des données

### 9.1. Enregistrement local
SQLite dans le répertoire privé de l’utilisateur, hors dossier synchronisé par défaut. Transactions cohérentes, enregistrement automatique après chaque modification, indicateur enregistré/en cours/erreur ; reprise du dernier brouillon correctement enregistré. Pas de bouton d’enregistrement obligatoire. Validation pédagogique distincte de l’enregistrement technique.

### 9.2. Sauvegardes et restauration
Conserver les sept dernières sauvegardes quotidiennes des jours où des modifications ont eu lieu, rotation des plus anciennes, copies cohérentes de la base. Sauvegarde manuelle complète dans un fichier portable entre systèmes, notamment pour changer d’ordinateur ; format à définir. Restaurer une sauvegarde automatique ou externe après contrôle d’intégrité et de compatibilité, présentation du contenu et confirmation ; sauvegarder l’état actuel avant remplacement. Pas de fusion ni de synchronisation.

Sauvegarde avant migration de la base lors d’une mise à jour. Les copies locales ne protègent pas d’une panne totale du disque ; une copie externe facultative peut y remédier.

### 9.3. Protection proportionnée
Pas de mot de passe propre au logiciel, verrouillage d’inactivité, chiffrement applicatif obligatoire, gestion de clés, rappel mensuel ou gestion multiutilisateur. S’appuyer sur les protections du système d’exploitation. Les sauvegardes manuelles ne sont pas chiffrées par le logiciel : les conserver dans un emplacement approprié. Le traitement local de données professionnelles nominatives reste soumis au RGPD et aux règles de l’établissement ; l’absence de transmission ne signifie pas absence de risque.

### 9.4. Suppression et année scolaire
Retirer un élève conserve son historique ; suppression définitive efface ses données et références, y compris dans les sauvegardes automatiques gérées (purger les copies concernées et recréer une sauvegarde). Supprimer un groupe ne supprime pas les élèves de la classe ; supprimer une classe supprime ses groupes et plans. Suppression d’une année ou réinitialisation complète après confirmation irréversible. Les exports et sauvegardes externes ne peuvent être effacés automatiquement.

Nouvelle année : conserver salles et préférences générales, ne pas transférer automatiquement les élèves ; proposer la suppression des anciennes données après confirmation, sauvegarde facultative ou report selon les règles de conservation applicables. Pas de suivi pluriannuel indéfini par défaut.

## 10. Interface générale et ergonomie

### 10.1. Accueil et navigation
Même accueil à chaque lancement, sans tutoriel imposé ni tableau de bord statistique. Trois grandes cases : « Mes classes », « Mes salles », « Mes plans de classe ». Roue crantée discrète pour les paramètres. Navigation intérieure supérieure avec retour à l’accueil, plutôt qu’une barre latérale permanente ; disposition exacte à affiner. Plan central dominant, panneaux secondaires rétractables, commandes fréquentes visibles, autres commandes contextuelles.

### 10.2. Identité graphique
Nom du logiciel et du site : Plans de classe. Sous-titre : « Vos plans de classe en quelques clics ». Signature : « Gratuit · Hors connexion · Sans inscription ». Logo retenu : cinquième proposition, tableau encadré au-dessus de six tables doubles avec chaises et supports stylisés, fond bleu ardoise arrondi. Vectorisation et déclinaisons à réaliser.

Palette Ardoise : fond #F3F5F8, panneaux #E1E7EF, mobilier #BAC7D6, accent #465E80, texte #293B53. Thème clair par défaut et thème sombre, choix mémorisé ; pas de thème système. Vert : validation ; orange : préférence non satisfaite ; rouge : impératif non satisfait ; bleu : sélection ; gris : neutre/indisponible. Symboles et textes complètent les couleurs ; accessibilité et contrastes à tester.

### 10.3. Paramètres généraux
- Affichage : thème, format des noms et point de vue par défaut.
- Sauvegardes : état, dernière sauvegarde, création, restauration et consultation des copies automatiques.
- Année scolaire : nouvelle année, suppression des anciennes données et réinitialisation.
- À propos : version, aide hors ligne, licence, code source, confidentialité et vérification manuelle des mises à jour.

Les réglages de génération et d’impression restent dans leurs espaces respectifs. Aucun signalement de bugs ni suggestion d’amélioration intégré dans la première version.

### 10.4. Confort de travail
Raccourcis Ctrl/Cmd+Z, Ctrl/Cmd+Maj+Z, Ctrl/Cmd+P, Ctrl/Cmd+F, Ctrl/Cmd+D, Échap et suppression selon le système ; toutes les actions accessibles à la souris. Infobulles et aide contextuelle hors ligne. Notifications discrètes, confirmations bloquantes réservées aux opérations irréversibles, restaurations et validations dérogatoires.

Mémoriser localement taille/position de fenêtre, thème, dernière rubrique/classe/salle, préférences d’impression, point de vue, panneaux et réglages par classe. Revenir aux noms seuls à la réouverture d’un plan. L’accueil reste la page de démarrage ; les dernières sélections peuvent être restaurées à l’entrée dans une rubrique.

Application de bureau, adaptée notamment aux portables de 13 pouces ; pas de version smartphone ou tablette initiale. Animations utiles uniquement. Démarrage rapide, interface fluide avec 20 classes et plusieurs centaines de plans, calcul non bloquant ; tester sur machines modestes.

## 11. Distribution, installation et mises à jour

### 11.1. Distribution gratuite
Dépôt GitHub public (nom proposé : plans-de-classe), compilation via GitHub Actions sur machines standard gratuites, fichiers GitHub Releases. Site GitHub Pages gratuit, identité Ardoise, titre et signature validés, présentation, captures fictives, téléchargement, instructions et FAQ. Aucun compte GitHub requis pour télécharger ou utiliser. Lien depuis le Portail pédagogique envisageable, non obligatoire.

### 11.2. Installateurs
Windows 64 bits (.exe ou .msi), macOS Intel et Apple Silicon (.dmg), Linux 64 bits (.AppImage ou .deb). Priorité de tests Windows/macOS puis Linux. Aucun environnement de développement requis ; dépendances système et droits administrateur à vérifier. Pas de certificat payant ni d’abonnement développeur Apple. Documenter les avertissements SmartScreen/Gatekeeper et les procédures sûres propres aux systèmes ; ne jamais demander de désactiver globalement les protections.

### 11.3. Licence et versions
GPL v3 : utilisation, modification et redistribution autorisées selon la licence ; obligations de code source pour les versions dérivées distribuées. La version officielle reste gratuite, sans interdire la vente de copies par des tiers. Numérotation majeure.mineure.correctif ; versions 0.x pendant le développement, 1.0 après validation suffisante.

### 11.4. Mises à jour et désinstallation
Vérification manuelle depuis « À propos », consultation des informations publiques de version sur GitHub, sans transmission de données d’élèves. Téléchargement via le site dans un premier temps ; aucune mise à jour imposée. Séparer fichiers applicatifs et données, conserver ces dernières lors des mises à jour, sauvegarder avant migration, tester les migrations sur bases fictives anciennes.

Désinstallation ordinaire : conserver les données par défaut si le système le permet ; suppression définitive via paramètres et notice indiquant leur emplacement. Aucun rapport d’erreur automatique, aucun formulaire ou lien de signalement/suggestion dans la première version. L’activation ultérieure des Issues GitHub reste possible.

## 12. Points techniques à résoudre et critères de recette

Ces points ne constituent pas de nouvelles fonctionnalités validées. Ils doivent être précisés dans l’architecture technique et les tests avant diffusion.

- Géométrie : seuils de voisinage, diagonales, allées, îlots, tables individuelles formant éventuellement un binôme, détection des rangs et zones, stabilité des identifiants lors des modifications de salle.
- Algorithme : méthode de faisabilité, arbitrage des impératifs incompatibles, pondérations de bavardage, récence/fréquence, équité, ressemblance ; traitement des durées différentes des plans et des besoins permanents ; annulation et diversité des propositions. Tester notamment 7 demandes impératives pour 6 places, séparation contradictoire avec rapprochement, verrous incompatibles, salle pleine et capacité insuffisante.
- Historique : dénominateurs des statistiques en cas de plans partiels, élèves seuls ou changement de salle ; partage classe/groupes ; comportement exact de la correction d’un plan et de la numérotation après suppression ; nécessité éventuelle de conserver un instantané minimal des contraintes (non décidée).
- Données : schéma SQLite, transactions, migrations, format portable, restauration et purge des sauvegardes, suppression définitive, gestion des erreurs disque. Tester fermeture brutale, restauration, transfert entre systèmes et mise à jour sans perte.
- Interface : valeurs par défaut précises des options de génération, désambiguïsation des homonymes, dimensions minimales de fenêtre, contraste, clavier, glisser-déposer, annulation et rendu des deux points de vue.
- Exports : moteur commun de rendu, impression groupée, PDF vectoriel, PNG, projection sur écran étendu ; vérifier absence de caractéristiques cachées dans les exports simples et la projection.
- Distribution : versions minimales des OS, architectures, dépendances WebView, installation non signée, droits, gratuité effective des services et compatibilité des licences des bibliothèques. Tester sur machines réelles avant de promettre une compatibilité.
- Identité : vectoriser le logo retenu et produire les formats d’icônes nécessaires ; vérifier la lisibilité à petite taille.

**Condition de diffusion :** fonctionnement local vérifié, aucune perte de données lors des opérations testées, contraintes et écarts correctement signalés, installation documentée, aucune dépense obligatoire. Les objectifs de rapidité sont à mesurer, pas à garantir avant les essais.
