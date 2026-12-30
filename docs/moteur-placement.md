# Moteur de placement — version 0.8

Le moteur est indépendant de l’interface et de SQLite. Il ne communique avec aucun serveur et ne requiert ni les noms ni les prénoms des élèves. Il utilise les identifiants locaux, les caractéristiques utiles, la géométrie des places, les relations et les verrous temporaires. Une place bloquée est toujours exclue. Les relations à un élève hors du groupe sélectionné ou retiré de la classe sont ignorées.

## Évaluation

Le même évaluateur sert à analyser une proposition automatique ou une affectation manuelle. Les entrées représentent l'affectation de chaque élève actif à une place ou au banc de touche. La génération n'est pas autorisée en cas de capacité insuffisante sans autorisation explicite d'une proposition partielle. Un élève non placé ne fait pas passer une contrainte non vérifiable pour une contrainte satisfaite.

Les objectifs sont comparés dans cet ordre, sans addition pondérée entre niveaux :

1. Placer le plus d'élèves possible (sans double affectation, sur les places disponibles, en respectant les verrous).
2. Minimiser le nombre d'impératifs non respectés ou non évaluables.
3. En cas d'égalité, minimiser l'écart aux impératifs (par exemple, rang le plus proche de la zone demandée).
4. Minimiser le nombre de préférences individuelles non respectées ou non évaluables, puis l'écart à ces préférences.
5. Éviter les voisinages de bavards selon leurs niveaux, puis favoriser les binômes mixtes et la mixité générale lorsque ces options sont actives. Un sexe non renseigné n'est jamais déduit.
6. Appliquer le choix d'occupation de la salle : priorité vers l'avant ou répartition dans l'ensemble de la salle.
7. À qualité égale, diversifier une nouvelle proposition par rapport à la proposition précédente.

La mixité générale équilibre les sexes renseignés par rang ; elle ne se confond pas avec la mixité au sein des binômes. Les seuils de voisinage et cette définition de la mixité constituent des choix de conception à examiner en conditions réelles. Deux impératifs ont le même poids au niveau de leur nombre ; aucune préférence inférieure ne peut justifier une violation supplémentaire.

Le bilan distingue contraintes satisfaites, non satisfaites et non évaluables. Il restitue les détails des écarts et détecte notamment des demandes de premier rang ou de zone avant excédant les places disponibles, des demandes de binômes incompatibles ou des demandes incompatibles avec les verrous. Une demande de zone avant excédentaire privilégie le rang disponible le plus proche, avant les préférences inférieures.

## Recherche

- Pour les petits cas, énumération exhaustive bornée des affectations matérielles possibles : si elle arrive à son terme, l'optimalité pour cette fonction de score est démontrée.
- Pour les classes ordinaires : recherche de faisabilité par propagation des contraintes et retour arrière borné, suivie d'une construction progressive et d'une optimisation par échanges et mouvements, incluant des mouvements de binômes. La meilleure affectation évaluée est conservée.
- Budget initial : 4,5 secondes ou 50 000 évaluations, limites configurables et bornées. Ces limites ne sont pas une garantie du temps réel sur toute machine : la préparation du problème et les lots de calcul prennent également du temps. Le calcul peut tourner dans un Web Worker local. L'annulation restitue la meilleure affectation matérielle déjà trouvée ; le résultat peut être incomplet quant aux critères.
- Le diagnostic distingue **impératifs satisfaits**, **impossibilité démontrée** (preuve structurelle ou recherche exhaustive achevée) et **solution non trouvée dans le budget de calcul**. Seule l'énumération achevée certifie également le meilleur compromis global pour le score ; une preuve d'impossibilité ne suffit pas à prouver que le compromis trouvé est optimal.

## Validation et limites

Les tests unitaires couvrent la géométrie, les invariants d'affectation, les verrous, les cas contradictoires, l'évaluation indépendante exhaustive sur un petit cas, les capacités insuffisantes, les zones et l'annulation. Le banc de référence comporte 18 classes fictives (rangées, U, îlots) avec une affectation témoin réalisable qui n'est jamais fournie au solveur. Les tests navigateur vérifient le véritable worker, les erreurs de capacité et l'annulation asynchrone.

Cette version est une étape de développement : le moteur et son client worker ne sont pas encore reliés à l'écran Mes plans de classe. L'édition manuelle interactive, la persistance SQLite des plans, l'historique inter-plans/inter-salles, l'équité dans la durée et les plans de référence seront ajoutés par étapes. Aucune garantie d'optimalité n'est donnée pour les classes ordinaires ; la géométrie et les priorités devront être vérifiées sur des salles réelles.
