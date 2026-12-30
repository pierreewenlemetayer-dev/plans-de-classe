# Moteur de placement — version 0.10

Le moteur est indépendant de l’interface et de SQLite. Il ne communique avec aucun serveur et ne requiert ni les noms ni les prénoms des élèves. Il utilise les identifiants locaux, les caractéristiques utiles, la géométrie des places, les relations et les verrous temporaires. Une place bloquée est toujours exclue. Les relations à un élève hors du groupe sélectionné ou retiré de la classe sont ignorées.

## Évaluation

Le même évaluateur sert à analyser une proposition automatique ou une affectation manuelle. Les entrées représentent l'affectation de chaque élève actif à une place ou au banc de touche. La génération n'est pas autorisée en cas de capacité insuffisante sans autorisation explicite d'une proposition partielle. Un élève non placé ne fait pas passer une contrainte non vérifiable pour une contrainte satisfaite.

Les objectifs sont comparés dans cet ordre, sans addition pondérée entre niveaux :

1. Placer le plus d'élèves possible (sans double affectation, sur les places disponibles, en respectant les verrous).
2. Minimiser le nombre d'impératifs non respectés ou non évaluables.
3. En cas d'égalité, minimiser l'écart aux impératifs (par exemple, rang le plus proche de la zone demandée).
4. Minimiser le nombre de préférences individuelles non respectées ou non évaluables, puis l'écart à ces préférences.
5. Éviter les voisinages de bavards selon leurs niveaux.
6. Si un plan de référence est sélectionné : conserver, dans cet ordre, les binômes, les voisins immédiats, la profondeur relative, la position latérale relative, puis le côté dans les binômes conservés.
7. Favoriser les binômes mixtes et la mixité générale lorsque ces options sont actives. Un sexe non renseigné n'est jamais déduit. Appliquer ensuite le choix d'occupation de la salle : priorité vers l'avant ou répartition dans l'ensemble de la salle.
8. En mode standard et si le renouvellement est actif, minimiser le coût historique (récence, fréquence, équité).
9. À qualité égale, diversifier une nouvelle proposition par rapport à la proposition précédente.

La mixité générale équilibre les sexes renseignés par rang ; elle ne se confond pas avec la mixité au sein des binômes. Les seuils de voisinage et cette définition de la mixité constituent des choix de conception à examiner en conditions réelles. Deux impératifs ont le même poids au niveau de leur nombre ; aucune préférence inférieure ne peut justifier une violation supplémentaire.

Le bilan distingue contraintes satisfaites, non satisfaites et non évaluables. Il restitue les détails des écarts et détecte notamment des demandes de premier rang ou de zone avant excédant les places disponibles, des demandes de binômes incompatibles ou des demandes incompatibles avec les verrous. Une demande de zone avant excédentaire privilégie le rang disponible le plus proche, avant les préférences inférieures.

## Recherche

- Pour les petits cas, énumération exhaustive bornée des affectations matérielles possibles : si elle arrive à son terme, l'optimalité pour cette fonction de score est démontrée.
- Pour les classes ordinaires : recherche de faisabilité par propagation des contraintes et retour arrière borné, suivie d'une construction progressive et d'une optimisation par échanges et mouvements, incluant des mouvements de binômes. La meilleure affectation évaluée est conservée.
- Budget initial : 4,5 secondes ou 50 000 évaluations, limites configurables et bornées. Ces limites ne sont pas une garantie du temps réel sur toute machine : la préparation du problème et les lots de calcul prennent également du temps. Le calcul peut tourner dans un Web Worker local. L'annulation restitue la meilleure affectation matérielle déjà trouvée ; le résultat peut être incomplet quant aux critères.
- Le diagnostic distingue **impératifs satisfaits**, **impossibilité démontrée** (preuve structurelle ou recherche exhaustive achevée) et **solution non trouvée dans le budget de calcul**. Seule l'énumération achevée certifie également le meilleur compromis global pour le score ; une preuve d'impossibilité ne suffit pas à prouver que le compromis trouvé est optimal.

## Validation et limites

Les tests unitaires couvrent la géométrie, les invariants d'affectation, les verrous, les cas contradictoires, l'évaluation indépendante exhaustive sur un petit cas, les capacités insuffisantes, les zones et l'annulation. Le banc de référence comporte 18 classes fictives (rangées, U, îlots) avec une affectation témoin réalisable qui n'est jamais fournie au solveur. Les tests navigateur vérifient le véritable worker, les erreurs de capacité et l'annulation asynchrone.

L'édition interactive et la persistance SQLite sont intégrées. Aucune garantie d'optimalité n'est donnée pour les classes ordinaires ; la géométrie et les priorités devront être vérifiées sur des salles réelles.

## Historique (0.10)

- Seuls les plans validés de la classe sont lus, dédupliqués par identifiant et ordonnés par date de validation (identifiant en cas d'égalité). Les groupes participent via les élèves effectivement communs. Les plans d'autres classes, les brouillons, les absences d'observation et les élèves non placés ne créent pas de pénalité fictive. Les caractéristiques pédagogiques ne sont pas copiées dans l'historique.
- Récence : coefficients 8 pour la dernière observation pertinente, 4 pour la précédente, 2 pour les deux suivantes et 1 pour chaque observation plus ancienne. Le compteur est relatif aux observations effectives de chaque élève ou aux occasions où les deux élèves étaient placés. Les observations dans la même salle comptent double. Les répétitions exactes de place ne sont évaluées que dans la même salle (poids 3), les zones connues dans toutes les salles (poids 1), les binômes (poids 5) et les voisinages immédiats (poids 2). La fréquence s'ajoute à la récence, sans en faire des impératifs.
- Équité : profondeur relative (rangs 0–100), taux historique de placement seul et exposition à des voisins actuellement caractérisés comme très bavards. Ces taux sont centrés sur les élèves disposant d'observations (coefficients 24, 20, 20), sans inventer d'historique pour les nouveaux. La solitude demandée actuellement n'est pas pénalisée au titre de l'équité. L'exposition historique est une estimation à partir des caractéristiques actuelles des élèves présents dans le périmètre, pas une mesure rétroactive de leur comportement. Ces coefficients de réglage sont provisoires. Les choix explicites de mixité et d'occupation restent prioritaires en mode standard.
- Plan de référence : hiérarchie distincte, après les contraintes actuelles et la répartition des bavardages mais avant les autres objectifs généraux, sans renouvellement ni équité. Les positions relatives sont orientées par le tableau ; la profondeur est normalisée selon les rangs et le côté gauche/droite selon les dimensions de la salle. En l'absence de référence géométrique comparable, les coûts de position correspondants sont omis.
- Le bilan compare uniquement les élèves placés dans les deux plans. Les binômes et voisinages sont des paires non ordonnées ; pas de dénominateur fictif. Le plan de comparaison standard est le dernier plan pertinent dans la même salle, sinon le dernier plan pertinent dans une autre salle. Le choix du plan de référence est temporaire, réinitialisé à la réouverture d'un brouillon ; l'option de renouvellement est persistante.
- La version de base est portée à 7 pour assurer une sauvegarde avant mise à jour et empêcher une ancienne version de lire les nouveaux réglages. La structure SQL reste identique ; les anciens documents JSON sans option de renouvellement sont lus avec la valeur vraie par défaut.
- Pour cette étape, tous les plans validés conservés de la classe sont exploités. La gestion explicite des années scolaires et l'historique transversal après transfert de classe restent à réaliser.
