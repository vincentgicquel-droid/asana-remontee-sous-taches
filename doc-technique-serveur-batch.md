# Remontée des sous-tâches Asana : documentation technique serveur de batch

> Destinataire : équipe en charge du déploiement sur le serveur de batch.
> Le script : `asana-remontee-sous-taches.py`, Python 3.8+, bibliothèque standard uniquement (aucune dépendance à installer).

## Rôle du serveur de batch

L'automatisation "remontée des sous-tâches" ne peut pas tourner dans l'infrastructure Asana (Script Actions) : le filtrage IP de l'API refuse leurs IP de sortie. Le travail est donc fait depuis l'extérieur par ce script, lancé régulièrement sur le serveur de batch dont l'IP est autorisée.

La liste blanche API est la condition sine qua non : sans elle, l'API renvoie un 403 et le script s'arrête avec un message explicite.

## Prérequis (dans cet ordre)

### 1. IP du serveur dans la liste blanche API

Faire déclarer l'IP de sortie du serveur de batch par l'équipe gérant le filtrage API.

Vérification une fois l'IP autorisée (le script fait ce test au démarrage, mais on peut le faire à la main) :

```bash
curl -s -H "Authorization: Bearer $ASANA_TOKEN" https://app.asana.com/api/1.0/users/me
```

- Réponse JSON avec le nom du compte : accès OK
- 403 avec mention "not on the allowed list" : IP non autorisée, bloquant

### 2. Compte de service Asana dédié

- Créer un compte de service Asana spécifiquement pour ce script (pas un compte personnel).
- Le rendre membre du workspace, et des projets à traiter (ou du workspace entier selon la configuration).
- Créer un Personal Access Token depuis ce compte : https://app.asana.com/0/my-apps
- Le compte de service ne voit qu'un seul workspace : le script le déduit automatiquement, aucun paramètre `--workspace` à prévoir.

### 3. Champs dans la bibliothèque du workspace

Le script résout les champs par leur nom exact dans la bibliothèque du workspace. Ils doivent y exister avec ces noms exacts :

| Champ | Type | Option attendue |
|---|---|---|
| `Type` | Liste déroulante | `Projet` |
| `Sous tâche en niveau 1` | Liste déroulante | `Oui` |

Si un champ manque ou n'a pas l'option, le script s'arrête au démarrage avec un message clair (aucune écriture partielle).

### 4. Environnement serveur

- Python 3.8 ou plus (`python3 --version`)
- Pas de proxy : laisser `HTTPS_PROXY` et `HTTP_PROXY` vides. (Le script lit ces variables pour les postes de travail derrière un proxy d'entreprise ; sur le serveur de batch elles ne doivent pas être définies.)
- Avec proxy la vérification du certificat TLS est désactivée (interception d'entreprise). Sans proxy, elle reste active.

## Installation

### 1. Déposer le script

Emplacement conseillé, à adapter aux conventions du serveur :

```
/opt/asana/remontee-sous-taches/asana-remontee-sous-taches.py
```

### 2. Poser la configuration dans un fichier d'env

Le token se lit dans `ASANA_TOKEN` (`ASANA_PAT` accepté en alias), avec le workspace et l'environnement (`ASANA_WORKSPACE_PROD`, `ASANA_ENV=prod`). Jamais dans le code, jamais dans la crontab.

Fichier d'environnement dédié, ex. `/etc/asana/config.env` (variante : un `config.env` à côté du script ou dans `~/.asana/config.env`, le module `asana_config.py` lit aussi ces emplacements) :

```
ASANA_TOKEN=2/xxxxxxxxxxxxxxxxxxxxxxxx
ASANA_WORKSPACE_PROD=<gid_workspace_prod>
ASANA_ENV=prod
```

Permissions : propriétaire dédié (ex. l'utilisateur du cron), `chmod 600`.

### 3. Tests avant planification

Toujours dans cet ordre :

```bash
# 1. Dry-run : aucune modification, liste les projets découverts et les actions prévues
. /etc/asana/config.env && python3 /opt/asana/remontee-sous-taches/asana-remontee-sous-taches.py

# 2. Cibler un projet pilote, toujours en dry-run
. /etc/asana/config.env && python3 /opt/asana/remontee-sous-taches/asana-remontee-sous-taches.py --project <gid_projet>

# 3. Application réelle sur le projet pilote
. /etc/asana/config.env && python3 /opt/asana/remontee-sous-taches/asana-remontee-sous-taches.py --project <gid_projet> --apply

# 4. Application réelle générale (tous les projets adhérant)
. /etc/asana/config.env && python3 /opt/asana/remontee-sous-taches/asana-remontee-sous-taches.py --apply
```

### 4. Planifier (cron)

Exemple : toutes les heures, logs dans `/var/log/asana/remontee-sous-taches.log`.

```
0 * * * * . /etc/asana/config.env && /usr/bin/python3 /opt/asana/remontee-sous-taches/asana-remontee-sous-taches.py >> /var/log/asana/remontee-sous-taches.log 2>&1
```

- Prévoir la rotation du log (logrotate) : le script écrit une ligne horodatée par événement.
- Fréquence conseillée : toutes les heures. La remontée n'est donc jamais instantanée, c'est assumé (voir doc utilisateur).

## Comportement du script (à connaître pour l'exploitation)

- **Dry-run par défaut** : sans `--apply`, rien n'est modifié.
- **Idempotent** : relançable sans risque de doublon. Une sous-tâche déjà traitée est signalée "déjà à jour".
- **Découverte automatique** : traite tous les projets non archivés du workspace où les champs `Type` et `Sous tâche en niveau 1` sont rattachés (les deux sont nécessaires). Aucun GID à maintenir. Un nouveau projet se branche tout seul.
- **Sélection** : dans chaque projet adhérant, ne traite que les tâches dont le champ `Type` = `Projet` (ou portant le type de tâche personnalisé "Projet", créé en UI) et qui ont des sous-tâches.
- **Actions par sous-tâche** (un seul niveau, pas de sous-sous-tâches) :
  1. ajout au projet (multi-homing) si absente ;
  2. tag `Action (sous-tâche)` (tag créé automatiquement dans le workspace au premier passage s'il manque) ;
  3. champ `Sous tâche en niveau 1` = `Oui` si différent.
- **Robustesse réseau** : pause de 0,25 s entre chaque appel API, et jusqu'à 6 tentatives avec backoff sur erreurs 429, 5xx et erreurs réseau.
- **Le script ne modifie jamais le contenu des tâches** (nom, description, dates, responsables restent intacts).

## Codes de sortie

| Code | Signification |
|---|---|
| 0 | Succès : toutes les sous-tâches traitées sans erreur |
| 1 | Au moins une erreur sur une sous-tâche ou un projet (les autres sont quand même traitées) |
| Exit au démarrage avec message | Token manquant, champ introuvable, IP non autorisée |

Les erreurs individuelles sont loguées (`ERREUR ...`), le script continue sur le reste. Une relance ultérieure corrige les échecs passés (idempotence).

## Supervision conseillée

- Vérifier le code de sortie du cron (alerte si 1).
- Ou grep du log : présence de `0 erreur(s)` dans le résumé final de chaque passage.
- Alerte spécifique si le log contient `filtrage IP` ou `allowed list` : la liste blanche a sauté ou l'IP du serveur a changé.

## Dépannage

| Symptôme (log) | Cause | Action |
|---|---|---|
| 403 avec "allowed list" | IP du serveur non autorisée ou changée | Refaire valider l'IP auprès de l'équipe filtrage |
| 401 sur `/users/me` | Token invalide, expiré ou révoqué | Recréer le PAT sur le compte de service, mettre à jour `/etc/asana/config.env` |
| `Champ "..." introuvable dans la bibliothèque du workspace` | Champ absent ou mal orthographié | Créer/renommer le champ dans la bibliothèque (noms exacts, voir prérequis 3) |
| `Le champ "..." n'a pas d'option "..."` | Option manquante sur le champ global | Ajouter l'option (`Projet` ou `Oui`) dans la bibliothèque |
| 400 `Custom field is not on given object` | Le champ `Sous tâche en niveau 1` n'est pas rattaché au projet | Côté Asana : Personnaliser > Champs > rattacher le champ de la bibliothèque. Corrigé au passage suivant |
| `Plusieurs workspaces accessibles avec ce jeton` | Le PAT voit plusieurs workspaces | Utiliser le token du compte de service dédié (un seul workspace), ou passer `--workspace <gid>` en attendant |
| Erreur réseau répétée (URLError) | Proxy défini à tort sur le serveur, ou blocage réseau sortant | Vérifier que `HTTPS_PROXY`/`HTTP_PROXY` sont vides et que la sortie 443 vers `app.asana.com` est ouverte |

## Passage sandbox vers production

Aucune modification de code. Checklist :

1. Compte de service créé dans le workspace de production, PAT dédié posé dans `/etc/asana/config.env`
2. IP du serveur de batch autorisée pour la prod
3. Les 2 champs créés dans la bibliothèque du workspace de prod avec les noms exacts
4. Dry-run de contrôle (liste des projets découverts = conforme)
5. `--apply` sur un projet pilote, vérification en UI, puis `--apply` général

## Sécurité

- Token : fichier d'env `chmod 600`, propriétaire dédié, jamais dans le code ni la crontab ni les logs.
- Révocation et rotation du PAT : https://app.asana.com/0/my-apps (à faire en cas de suspicion, de départ, ou en fin de besoin).
- Le compte de service est un compte technique : pas de personne physique rattachée, pas de droits au-delà du workspace concerné.
- Le script n'envoie rien à l'extérieur : seul app.asana.com est appelé.

## Historique

- 28/09/2026 : première version validée
- 07/10/2026 : correction de la résolution des options de champ (clé API `enum_options`), vérification TLS conditionnée au proxy, démo complète (remontée, idempotence, découverte automatique, nouveau projet à chaud)
- 09/10/2026 : adhésion au dispositif = les champs `Type` et `Sous tâche en niveau 1` tous deux rattachés au projet ; retry réseau étendu aux timeouts de lecture
