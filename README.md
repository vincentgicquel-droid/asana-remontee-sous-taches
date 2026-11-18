# asana-remontee-sous-taches

Remontée automatique des sous-tâches au niveau projet (multi-homing) pour Asana, en batch externe (Python, ce dépôt) ou en Script Action (règle Asana, sans serveur).

Documentation :

- Doc destinée aux chefs de projet, version batch (à publier sur Confluence) : [doc-confluence-remontee-sous-taches-batch.md](doc-confluence-remontee-sous-taches-batch.md)
- Doc technique serveur de batch (déploiement et exploitation, équipe en charge du serveur) : [doc-technique-serveur-batch.md](doc-technique-serveur-batch.md)
- Script Action (règle Asana sans serveur) : [script-action-remontee-sous-taches.js](script-action-remontee-sous-taches.js) et [script-action-preflight.js](script-action-preflight.js) (voir section dédiée plus bas)

## Le problème

L'automatisation "remontée des sous-tâches" avait été construite avec les Script Actions Asana. Bloquant en production : le filtrage IP de l'API (contraintes de sécurité de l'entreprise) refuse les appels venant de l'infrastructure d'exécution Asana. Les Script Actions sont donc inutilisables en prod tant que la sécurité n'a pas statué.

La solution : faire le même travail depuis l'extérieur, avec un script Python lancé régulièrement sur un serveur de batch dont l'IP est autorisée (ou en manual run depuis un poste sur le réseau de l'entreprise).

## Ce que fait le script

### Découverte des projets (aucun GID à configurer)

Un projet adhère au dispositif dès que les deux champs globaux lui sont rattachés (Personnaliser > Champs > bibliothèque de champs, ou bundle) : **"Type"** (celui qui affiche "Projet" sur les mini-projets) et **"Sous tâche en niveau 1"** (celui qui affiche "Oui" sur les actions remontées). À chaque exécution, le script liste les projets du workspace et traite ceux qui ont les deux champs. Un nouveau calendrier se branche donc sans toucher au script ni communiquer un GID.

Les deux champs sont nécessaires : "Type" repère les mini-projets, "Sous tâche en niveau 1" garantit que l'écriture de la valeur "Oui" passe (rattaché seul le champ "Type", le script lèverait une erreur HTTP 400 au moment de marquer les sous-tâches).

### Sélection des tâches

Dans chaque projet adhérant, une tâche parent est traitée si :

- son champ **"Type" = "Projet"**, ou
- elle porte le type de tâche personnalisé **"Projet"** (créé en UI, optionnel).

Le flag `--all-parents` restaure l'ancien comportement (toute tâche avec sous-tâches), utile comme filet de sécurité.

### Remontée

Pour chaque mini-projet, de façon idempotente (relançable sans doublon) :

1. les tâches déjà marquées (tag présent ou champ = Oui) sont ignorées ;
2. pour chaque sous-tâche :
   - ajout au projet (multi-homing) si absente : elle apparaît dans la liste du projet tout en restant sous-tâche du parent ;
   - application du tag "Action (sous-tâche)" (créé dans le workspace si absent) ;
   - champ "Sous tâche en niveau 1" = "Oui" si différent.

Les vues filtrées du projet utilisent ensuite le tag ou le champ pour afficher ou masquer les actions remontées.

## Prérequis

- Python 3.8 ou plus, aucune dépendance (bibliothèque standard uniquement).
- Un Personal Access Token Asana issu d'un compte de service dédié au script (https://app.asana.com/0/my-apps). Le compte de service ne voit qu'un seul workspace ; sinon, le workspace vient du `config.env` ou de `--workspace`.
- L'IP de la machine doit être autorisée par la liste blanche API de l'entreprise.
- Le champ global "Type" (option "Projet") et le champ global "Sous tâche en niveau 1" (option "Oui") dans la bibliothèque du workspace.

## Configuration

Le token, l'environnement et le workspace viennent de la configuration commune : fichier `config.env` à côté du script, dans un dossier parent ou dans `~/.asana/config.env` (voir `asana-common/README.md`), avec `--env sandbox|prod` et surcharge ponctuelle `--workspace <gid>`.

Le reste est résolu automatiquement au démarrage :

- si la configuration ne fournit pas de workspace, il est déduit du token du compte de service (s'il en voit plusieurs, le script demande `--workspace <gid>`) ;
- les champs **"Sous tâche en niveau 1"** (option "Oui") et **"Type"** sont retrouvés par leur nom dans la bibliothèque du workspace ;
- le **tag** est créé au premier `--apply` s'il manque.

Passage sandbox → production : rien à modifier dans le code, créer simplement les deux champs dans la bibliothèque du workspace de prod avec les mêmes noms exacts.

## Utilisation

```bash
# Dry-run : aucune modification, affiche les projets découverts et ce qui serait fait
python3 asana-remontee-sous-taches.py

# Application réelle
python3 asana-remontee-sous-taches.py --apply

# Un seul projet (même hors découverte)
python3 asana-remontee-sous-taches.py --project <gid-projet> --apply

# Filet de sécurité : traiter toute tâche avec sous-tâches
python3 asana-remontee-sous-taches.py --all-parents --apply

# Nom de tag différent
python3 asana-remontee-sous-taches.py --tag "Action com" --apply
```

Toujours lancer un dry-run avant `--apply`, sur un nouveau projet ou un nouvel environnement.

Le token se lit dans `ASANA_TOKEN` (`ASANA_PAT` accepté en alias) depuis la configuration commune (`config.env`) ; les variables d'environnement restent prioritaires.

## Réseau et proxy (poste de travail vs serveur de batch)

- **Poste de travail** (derrière le proxy local d'entreprise) : le proxy est lu dans `HTTPS_PROXY` (variable d'environnement du shell, ou ligne du `config.env`), port affiché dans la console du proxy : `export HTTPS_PROXY=http://127.0.0.1:<port>` ou `HTTPS_PROXY=http://127.0.0.1:<port>` dans le `config.env`.
- Derrière le proxy d'entreprise, la vérification du certificat TLS est désactivée par le script.
- **Serveur de batch** : pas de proxy (l'IP du serveur est en liste blanche API), laisser `HTTPS_PROXY` vide/commenté.
- En cas d'erreur réseau répétée (`URLError`) : vérifier que le proxy local est démarré et que la ligne `HTTPS_PROXY` du `config.env` correspond au port affiché dans la console du proxy.

## Mise en place sur le serveur de batch

À transmettre à l'équipe en charge du serveur de batch :

1. Déposer `asana-remontee-sous-taches.py` sur le serveur.
2. Créer un PAT Asana dédié et le poser dans la configuration du serveur (fichier d'env dédié, voir doc-technique-serveur-batch.md), jamais dans le code ni dans le crontab.
3. Vérifier que l'IP du serveur est autorisée par la liste blanche API : c'est la condition sine qua non (un serveur hors liste aura le même 403 que les Script Actions).
4. Planifier l'exécution (cron) à la fréquence choisie. Le script écrit ses logs sur stdout, une ligne horodatée par événement, avec un résumé en fin d'exécution.
5. Code de sortie 0 si tout va bien, 1 en cas d'erreur sur au moins une sous-tâche.

## Points d'attention

- Un projet n'est traité que si les champs "Type" et "Sous tâche en niveau 1" lui sont rattachés, et que ses tâches parents portent "Type" = "Projet" (ou le type de tâche personnalisé). Pense au bundle : champ Type + champ "Sous tâche en niveau 1" + règle native "tâche ajoutée à la section X → Type = Projet".
- Si un projet n'apparaît pas dans la découverte, vérifier que les deux champs y sont rattachés (Personnaliser > Champs > bibliothèque) : un seul des deux ne suffit pas.
- Le champ "Sous tâche en niveau 1" doit être rattaché au projet pour que l'écriture du champ passe (sinon HTTP 400 "Custom field is not on given object"). La découverte n'associe que des projets qui ont les deux champs ; ce cas ne peut survenir qu'avec `--project` sur un projet non adhérant.
- Le tag est créé une seule fois dans le workspace, au premier `--apply`.
- Un seul niveau de sous-tâches est traité (les sous-sous-tâches sont ignorées).
- Le type de tâche personnalisé "Projet" se crée uniquement en UI (pas d'endpoint de création) ; l'API le lit et le filtre sans problème.
- Révoquer le PAT si le serveur change ou en fin de besoin : https://app.asana.com/0/my-apps

## Version Script Action (règle Asana, sans serveur)

Le même travail est disponible en Script Action (app "Scripts by Asana") : le script tourne sur l'infrastructure Asana, dans une règle du projet. Aucun serveur, aucun PAT, aucune planification : la remontée se produit au moment du déclenchement de la règle.

Fichiers :

- `script-action-remontee-sous-taches.js` : le script, à coller tel quel dans l'action "Exécuter un script" d'une règle
- `script-action-preflight.js` : diagnostic à passer une fois dans une règle de test (instances API disponibles et leurs méthodes, variables fournies par la règle, lectures test)

Règles à créer dans le projet (le même script dans chacune) :

| Règle | Déclencheur | Effet |
|---|---|---|
| Remontée parent | Le champ "Type" est défini sur "Projet" | Remonte toutes les sous-tâches présentes du parent |
| Remontée sous-tâche | Le champ "Type" est défini sur "Tâche" | Remonte la sous-tâche elle-même (temps réel, couvre les sous-tâches créées après coup) |
| Remontée manuelle (option) | Règle exécutée manuellement | Détecte seul le mode : parent (remonte ses sous-tâches) ou sous-tâche (se remonte elle-même) |

Pour chaque sous-tâche remontée, de façon idempotente : ajout au projet (multi-homing), tag "Action (sous-tâche)", champ "Sous tâche en niveau 1" = Oui, champ "Type" = "Tâche" (une sous-tâche marquée "Projet" n'est pas basculée). Aucun GID en dur : le workspace, les champs et le tag sont retrouvés par leur nom dans la bibliothèque du workspace au moment de l'exécution, donc le script est copiable d'un projet à l'autre sans modification.

Conditions : plan Enterprise (les Script Actions n'existent pas en dessous), champs "Type" (options "Projet" et "Tâche") et "Sous tâche en niveau 1" (option "Oui") de la bibliothèque rattachés au projet.

Limites : 60 secondes par exécution (au-delà d'une quinzaine de sous-tâches, relancer la règle, le script reprend où il s'est arrêté), logs limités à 5000 caractères, un seul niveau de sous-tâches. Le filtrage IP du domaine s'applique aux Script Actions comme à toute l'API : si la liste blanche bloque, les exécutions échouent en 403 visibles dans le Run history.

À tester en premier : le déclenchement d'une règle de projet sur une sous-tâche qui n'est pas encore dans le projet (déclencheur "Type = Tâche"). Si la règle ne part pas sur une sous-tâche hors projet, la règle manuelle (clic droit sur la sous-tâche) reste le filet, elle fonctionne dans tous les cas.

## Montages précédents

Script Action version 1 (règle déclenchée manuellement sur la tâche parente, identifiants du champ en dur) : fonctionnelle en sandbox depuis le déblocage IP du 15/09, remplacée par la version Script Action ci-dessus (déclencheurs par le champ "Type", zéro GID, tag). Le montage restait bloqué en production par le filtrage IP : c'est la contrainte qui a conduit au batch.
