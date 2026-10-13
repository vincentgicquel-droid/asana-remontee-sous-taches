# Automatisation Asana : remontée automatique des sous-tâches (batch)

> Doc destinée aux chefs de projet. Niveau : configuration dans Asana, sans code à écrire. Le moteur est un script exécuté automatiquement sur le serveur de batch, géré par l'équipe en charge du serveur : rien à installer, aucun jeton à gérer côté chef de projet.

## À quoi ça sert

Dans un projet de type calendrier éditorial, une tâche représente un mini-projet daté de l'événement (un salon, une campagne, une sortie). Ses sous-tâches sont les actions à réaliser en amont.

Par défaut, une sous-tâche n'apparaît pas dans la liste du projet : elle n'existe que sous sa tâche parente. Cette automatisation remonte automatiquement chaque action dans la liste du projet, avec son marquage, sans aucune action manuelle :

1. La sous-tâche est ajoutée au projet (elle reste aussi sous-tâche du parent)
2. Elle reçoit le tag "Action (sous-tâche)"
3. Son champ "Sous tâche en niveau 1" passe à Oui

Tu peux ensuite créer des vues filtrées : voir uniquement les mini-projets, ou uniquement les actions remontées, ou masquer les actions déjà remontées dans la vue calendrier.

## Le principe en une image

```
Méana crée la tâche "Salon X" dans la section Événements
        |
        |  (règle native du projet : Type = Projet posé automatiquement)
        v
Tâche "Salon X" avec ses sous-tâches actions
        |
        |  (script batch, toutes les heures)
        v
Actions remontées dans le projet : tag + "Sous tâche en niveau 1" = Oui
```

## Prérequis

| Élément | Détail |
|---|---|
| Droits | Être éditeur ou admin du projet |
| Champs du projet | Les 2 champs de la bibliothèque rattachés au projet (voir mise en place) |
| Token / installation | Rien à installer côté chef de projet |
| Fréquence | Le script tourne sur le serveur de batch, les remontées apparaissent au passage suivant (à la fréquence planifiée) |

## Mise en place (une seule fois par projet)

### 1. Rattacher les 2 champs de la bibliothèque

Personnaliser > Champs > Ajouter un champ, puis pour chacun :

- **"Type"** (Projet / vide) : c'est lui qui déclenche le traitement du projet par le script. Un projet qui n'a pas ce champ n'est jamais traité
- **"Sous tâche en niveau 1"** (Oui / Non) : posé automatiquement sur les sous-tâches remontées, sert aux vues filtrées

Attention : sélectionner les champs existants de la bibliothèque, ne surtout pas en recréer des neufs avec le même nom. Un champ recréé repart vide : les marquages déjà posés sur les tâches existantes seraient perdus.

### 2. Créer la règle de marquage (recommandée)

Pour que le marquage "Projet" se fasse tout seul à la création de la tâche :

1. Personnaliser > Règles > Créer une règle personnalisée
2. **+ When…** : "Tâche ajoutée à la section" > choisir la section des événements (ex. "Événements" ou "Calendrier")
3. **+ Do this…** : "Définir le champ personnalisé" > "Type" > "Projet"
4. Nommer la règle (ex. "Nouvel événement = Projet") > Publier

Résultat : poser la tâche dans la bonne section suffit, rien d'autre à faire.

### 3. Créer les vues filtrées (recommandé)

Dans la vue Liste du projet, créer des vues avec les filtres souhaités :

- **Vue "Mini-projets"** : filtre champ "Type" = Projet
- **Vue "Actions remontées"** : filtre tag "Action (sous-tâche)"
- **Vue "Calendrier épuré"** : filtre champ "Sous tâche en niveau 1" > n'est pas > Oui

## Utilisation au quotidien

1. Créer la tâche événement dans la section dédiée (la règle pose "Type" = Projet)
2. Créer les sous-tâches actions en amont, avec échéances et responsables
3. C'est tout : au prochain passage du batch, les sous-tâches apparaissent dans le projet, taguées et marquées

Le système est rejouable sans risque : une sous-tâche déjà remontée n'est jamais modifiée une seconde fois. Les nouvelles sous-tâches ajoutées plus tard sont remontées au passage suivant.

## Comment ça marche côté technique (pour info)

- Un script Python tourne sur le serveur de batch (planifié, ex. toutes les heures), géré par l'équipe en charge du serveur avec un compte de service Asana dédié
- Il découvre automatiquement les projets à traiter : tous les projets du workspace où les champs "Type" et "Sous tâche en niveau 1" sont rattachés. Aucun identifiant de projet à déclarer nulle part
- Dans chaque projet, il ne traite que les tâches marquées "Type" = Projet (ou portant le type de tâche personnalisé "Projet" si utilisé)
- Pour chaque sous-tâche : ajout au projet, tag, champ = Oui, uniquement si absent
- Le script est rejouable : un passage ne modifie que ce qui manque, jamais deux fois la même chose
- L'IP du serveur de batch est autorisée dans la liste blanche API : c'est ce qui contourne le blocage des Script Actions en production

## Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| Le projet n'est jamais traité | Les champs "Type" et/ou "Sous tâche en niveau 1" ne sont pas rattachés au projet (les deux sont nécessaires) | Refaire l'étape 1 avec les champs de la bibliothèque |
| Une tâche événement n'est pas traitée | Son champ "Type" n'est pas "Projet" | Vérifier que la règle de section est publiée, ou poser "Type" = Projet manuellement, puis attendre le passage suivant |
| Les sous-tâches passent dans le projet mais le champ reste vide et une erreur est remontée | Le champ "Sous tâche en niveau 1" n'est pas rattaché au projet | Refaire l'étape 1, la sous-tâche sera corrigée au passage suivant |
| Une sous-tâche apparaît deux fois dans le projet | Non applicable : le multi-homing n'existe qu'une fois, vérifier qu'il s'agit bien du même projet | Vérifier la vue |
| Rien ne se passe du tout | Le batch est en erreur ou l'IP du serveur n'est plus autorisée | Contacter l'équipe Asana (les logs du serveur de batch montrent les erreurs API) |
| Erreur réseau répétée (URLError) dans les logs | Proxy local non démarré (poste de travail) ou mauvaise ligne HTTPS_PROXY dans le config.env | Démarrer le proxy local, vérifier la ligne HTTPS_PROXY du config.env (port affiché dans la console du proxy) ; sur le serveur de batch, aucun proxy n'est nécessaire |

## Limites connues

- La remontée n'est pas instantanée : elle se produit au passage suivant du batch (fréquence planifiée par l'équipe Asana)
- Un seul niveau de sous-tâches est traité (les sous-sous-tâches sont ignorées)
- Les sous-tâches complétées sont traitées comme les autres
- Le déclencheur de marquage "Type" = Projet par section est une automatisation native : elle fonctionne en production indépendamment du filtrage IP
- Si un jour les champs doivent changer de nom ou d'usage, voir la note interne de référence "Asana script action sous-taches" (vault interne)

## Historique

- Version Script Actions (règle manuelle par tâche parente) : fonctionnelle en sandbox, bloquée en production par le filtrage IP bancaire. Le montage est conservé en secours, doc Confluence "Automatisation sous-taches Asana" (vault interne)
- Version batch (cette doc) : validée le 28/09/2026 puis le 07/10/2026 (remontée, idempotence, découverte automatique, nouveau projet traité à chaud). Déploiement serveur de batch en cours (doc technique côté équipe serveur)
