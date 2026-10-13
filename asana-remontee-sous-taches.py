#!/usr/bin/env python3
"""
Remontée des sous-tâches au niveau projet (multi-homing) pour Asana.

Contexte : les Script Actions Asana (app "Scripts by Asana") sont bloquées en
production par le filtrage IP de l'API (contraintes de sécurité) :
leurs IP de sortie Asana ne sont pas dans la liste blanche. Ce script fait le
même travail depuis l'extérieur : il tourne sur une machine dont l'IP est
autorisée (poste sur le réseau de l'entreprise, VPN, ou serveur de batch déclaré).

Cas d'usage : calendrier éditorial. Une tâche du projet est un mini-projet
daté de l'événement, ses sous-tâches sont les actions à réaliser en amont.
Chaque sous-tâche est aussi ajoutée au projet (multi-homing) pour apparaître
dans les vues du projet, avec un tag et le champ "Sous tâche en niveau 1" = Oui
pour filtrer les vues.

Découverte des projets : aucun GID à configurer. Un projet adhère au dispositif
dès que les deux champs globaux lui sont rattachés (Personnaliser > Champs >
bibliothèque, ou bundle) : "Type" (qui affiche "Projet" sur les mini-projets)
et "Sous tâche en niveau 1" (qui affiche "Oui" sur les actions remontées).
Le script liste les projets du workspace et traite ceux qui ont les deux champs.

Configuration : le token, le workspace et l'environnement (sandbox / prod)
viennent de la configuration commune : module asana_config.py + fichier
config.env. L'environnement se choisit au lancement avec --env sandbox ou
--env prod (defaut : ASANA_ENV du config.env, sinon sandbox). Le workspace
vient du config.env (ASANA_WORKSPACE_SANDBOX ou ASANA_WORKSPACE_PROD selon
--env), surcharge ponctuelle possible avec --workspace ; en dernier recours
seulement, il est auto-détecté depuis le jeton. Les champs "Type" et
"Sous tâche en niveau 1" sont retrouvés par leur nom dans la bibliothèque
du workspace.

Sélection des tâches à traiter : une tâche parent est un mini-projet si
    - le champ "Type" = "Projet", OU
    - la tâche porte le type de tâche personnalisé "Projet" (créé en UI).
Le flag --all-parents restaure l'ancien comportement (toute tâche avec
sous-tâches), utile comme filet de sécurité.

Comportement, pour chaque projet adhérant :
    1. Liste les tâches du projet. Les tâches déjà marquées (tag présent ou
       champ = Oui) sont ignorées : ce sont des sous-tâches déjà remontées,
       pas des mini-projets.
    2. Pour chaque mini-projet, récupère ses sous-tâches.
    3. Pour chaque sous-tâche, de façon idempotente (relançable sans doublon) :
       - l'ajoute au projet (multi-homing) si elle n'y est pas ;
       - lui applique le tag (créé dans le workspace si absent) ;
       - positionne le champ "Sous tâche en niveau 1" à "Oui" si différent.

Réseau : le proxy est lu dans HTTPS_PROXY ou HTTP_PROXY (variable
d'environnement ou config.env), utile seulement depuis un poste derrière
un proxy local. Sur un serveur de batch, laisser vide. La
vérification du certificat TLS est désactivée quand un proxy est
utilisé (proxy d'entreprise).

Dry-run par défaut. Rien n'est modifié sans --apply.

Usage :
    python3 asana-remontee-sous-taches.py
    python3 asana-remontee-sous-taches.py --apply
    python3 asana-remontee-sous-taches.py --project <gid> --apply
    python3 asana-remontee-sous-taches.py --env prod --apply
    python3 asana-remontee-sous-taches.py --workspace <gid> --apply
    python3 asana-remontee-sous-taches.py --all-parents --apply

Limites :
    - un seul niveau de sous-tâches est traité (pas de sous-sous-tâches) ;
    - les sous-tâches complétées sont traitées comme les autres ;
    - les champs "Type" et "Sous tâche en niveau 1" sont résolus par leur nom
      dans la bibliothèque du workspace : ils doivent y exister avec ces noms
      exacts ;
    - le workspace vient du config.env selon --env ; --workspace est une
      surcharge ponctuelle ; en dernier recours seulement, il est
      auto-détecté depuis le jeton (s'il en voit plusieurs, préciser
      --workspace) ;
    - le type de tâche personnalisé "Projet" est optionnel et créé en UI.
"""

import argparse
import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

from asana_config import add_config_args, get_config

API = "https://app.asana.com/api/1.0"

# Configuration : uniquement des noms. Le workspace est déduit du jeton et les
# champs sont retrouvés dans la bibliothèque du workspace au démarrage.
FIELD_NAME = "Sous tâche en niveau 1"      # Champ enum global posé sur les sous-tâches remontées
FIELD_OPTION_OUI = "Oui"                   # Option de FIELD_NAME
TYPE_FIELD_NAME = "Type"                   # Champ "Type" (enum global), 1er marqueur d'adhésion
TYPE_NAME = "Projet"                       # Option "Projet" + type de tâche personnalisé (UI, optionnel)
TAG_NAME = "Action (sous-tâche)"           # Tag créé dans le workspace si absent

# Résolus au démarrage, ne pas éditer
FIELD_GID = None
FIELD_OPTION_OUI_GID = None
TYPE_FIELD_GID = None

PAUSE = 0.25
MAX_RETRIES = 6

dry_run = True


def log(msg):
    print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {msg}", flush=True)


def build_opener():
    proxy_url = (
        os.environ.get("HTTPS_PROXY")
        or os.environ.get("https_proxy")
        or os.environ.get("HTTP_PROXY")
        or os.environ.get("http_proxy")
    )
    context = ssl.create_default_context()
    if proxy_url:
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
    handlers = []
    if proxy_url:
        handlers.append(urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url}))
    handlers.append(urllib.request.HTTPSHandler(context=context))
    return urllib.request.build_opener(*handlers)


OPENER = None


def api(path, pat, method="GET", params=None, body=None):
    global OPENER
    if OPENER is None:
        OPENER = build_opener()
    url = API + path
    if params:
        url += "?" + urllib.parse.urlencode(params, doseq=True)
    data = json.dumps(body).encode() if body is not None else None
    headers = {
        "Authorization": "Bearer " + pat,
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    for attempt in range(1, MAX_RETRIES + 1):
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with OPENER.open(req, timeout=60) as resp:
                return json.loads(resp.read().decode())
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode(errors="replace")
            if exc.code == 429 or exc.code >= 500:
                retry_after = int(exc.headers.get("Retry-After") or min(2 ** attempt, 30))
                log(f"  HTTP {exc.code} sur {path}, nouvelle tentative dans {retry_after}s")
                time.sleep(retry_after)
                continue
            raise RuntimeError(f"{method} {path} -> HTTP {exc.code} : {detail}")
        except (urllib.error.URLError, TimeoutError, ConnectionError, ssl.SSLError) as exc:
            # URLError couvre les erreurs de connexion ; TimeoutError /
            # ConnectionError / ssl.SSLError couvrent les coupures en pleine
            # lecture (timeout de socket, reset, TLS interrompu), non
            # enveloppées par urllib
            reason = getattr(exc, "reason", exc)
            if attempt < MAX_RETRIES:
                log(f"  Erreur réseau sur {path}, nouvelle tentative : {reason}")
                time.sleep(2)
                continue
            proxy_set = any(
                os.environ.get(name)
                for name in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy")
            )
            hint = ""
            if not proxy_set:
                hint = (
                    " ; aucun proxy détecté : depuis un poste derrière un proxy local, démarre-le puis "
                    "exporte HTTPS_PROXY=http://127.0.0.1:<port> (ou décommente HTTPS_PROXY dans .env) ; "
                    "sur un serveur de batch, pas de proxy nécessaire"
                )
            raise RuntimeError(f"{method} {path} -> erreur réseau : {reason}{hint}")
        finally:
            time.sleep(PAUSE)
    raise RuntimeError(f"{method} {path} : abandon après {MAX_RETRIES} tentatives")


def paginate(path, pat, params=None):
    items = []
    offset = None
    while True:
        page = dict(params or {})
        if offset:
            page["offset"] = offset
        resp = api(path, pat, params=page)
        items.extend(resp.get("data") or [])
        next_page = resp.get("next_page")
        if not next_page:
            return items
        offset = next_page.get("offset")


def discover_projects(pat, workspace_gid, type_field_gid, field_gid):
    """Projets du workspace ayant les champs Type et "Sous tâche en niveau 1"
    rattachés (marqueurs d'adhésion : les 2 champs sont nécessaires, "Type"
    pour repérer les mini-projets et "Sous tâche en niveau 1" pour écrire
    la valeur Oui sans erreur HTTP 400)."""
    projects = []
    for p in paginate("/projects", pat, {
        "workspace": workspace_gid,
        "limit": 100,
        "opt_fields": "name,archived,custom_field_settings.custom_field.gid",
    }):
        if p.get("archived"):
            continue
        gids = [s.get("custom_field", {}).get("gid")
                for s in p.get("custom_field_settings") or []]
        if type_field_gid in gids and field_gid in gids:
            projects.append({"name": p.get("name"), "gid": p["gid"]})
    return projects


def field_value(task, field_gid):
    for cf in task.get("custom_fields") or []:
        if cf.get("gid") == field_gid:
            return cf.get("display_value")
    return None


def has_tag(task, tag_gid, tag_name):
    for tag in task.get("tags") or []:
        if (tag_gid and tag.get("gid") == tag_gid) or tag.get("name") == tag_name:
            return True
    return False


def is_marked(task, tag_gid, tag_name):
    return has_tag(task, tag_gid, tag_name) or field_value(task, FIELD_GID) == "Oui"


def is_mini_projet(task, type_name):
    if field_value(task, TYPE_FIELD_GID) == "Projet":
        return True
    return (task.get("custom_type") or {}).get("name") == type_name


def resolve_tag(pat, workspace_gid, tag_name):
    tags = paginate(f"/workspaces/{workspace_gid}/tags", pat, {"limit": 100, "opt_fields": "name"})
    for tag in tags:
        if tag.get("name") == tag_name:
            return tag["gid"], False
    if dry_run:
        return None, True
    resp = api(f"/workspaces/{workspace_gid}/tags", pat, method="POST", body={"data": {"name": tag_name}})
    return resp["data"]["gid"], True


def resolve_workspace(me, override):
    """Workspace à utiliser : celui de la config (ou --workspace) s'il est fourni,
    sinon l'unique du PAT (dernier recours)."""
    if override:
        return override
    workspaces = me.get("workspaces") or []
    if len(workspaces) == 1:
        return workspaces[0]["gid"]
    log("Plusieurs workspaces accessibles avec ce jeton : préciser --workspace parmi :")
    for w in workspaces:
        log(f"  - {w.get('name')} ({w['gid']})")
    sys.exit(1)


def resolve_field(pat, workspace_gid, name, option_name=None):
    """Champ enum de la bibliothèque du workspace par son nom, et l'option demandée."""
    for field in paginate(f"/workspaces/{workspace_gid}/custom_fields", pat, {
        "limit": 100,
        "opt_fields": "name,type,enum_options.gid,enum_options.name",
    }):
        if field.get("name") != name:
            continue
        if field.get("type") != "enum":
            sys.exit(f"Le champ \"{name}\" existe mais n'est pas une liste déroulante")
        if option_name is None:
            return field["gid"], None
        for opt in field.get("enum_options") or []:
            if opt.get("name") == option_name:
                return field["gid"], opt["gid"]
        sys.exit(f"Le champ \"{name}\" n'a pas d'option \"{option_name}\"")
    sys.exit(f"Champ \"{name}\" introuvable dans la bibliothèque du workspace "
             "(Personnaliser > Champs > bibliothèque), vérifier aussi --workspace")


def handle_subtask(pat, project_gid, sub_gid, tag_gid, tag_name, stats):
    try:
        sub = api(f"/tasks/{sub_gid}", pat, params={
            "opt_fields": "name,completed,projects.gid,tags.gid,tags.name,custom_fields.gid,custom_fields.display_value",
        })["data"]
    except RuntimeError as exc:
        stats["errors"] += 1
        log(f"    ERREUR lecture sous-tâche {sub_gid} : {exc}")
        return

    name = sub.get("name") or sub_gid
    actions = []

    if not any(p.get("gid") == project_gid for p in sub.get("projects") or []):
        actions.append(("projet", lambda: api(f"/tasks/{sub_gid}/addProject", pat, method="POST",
                                              body={"data": {"project": project_gid}})))
    if tag_gid and not has_tag(sub, tag_gid, tag_name):
        actions.append(("tag", lambda: api(f"/tasks/{sub_gid}/addTag", pat, method="POST",
                                           body={"data": {"tag": tag_gid}})))
    if field_value(sub, FIELD_GID) != "Oui":
        actions.append(("champ", lambda: api(f"/tasks/{sub_gid}", pat, method="PUT",
                                             body={"data": {"custom_fields": {FIELD_GID: FIELD_OPTION_OUI_GID}}})))

    if not actions:
        log(f"    \"{name}\" : déjà à jour")
        return

    if dry_run:
        log(f"    \"{name}\" : à faire -> " + ", ".join(kind for kind, _ in actions))
        for kind, _ in actions:
            stats[kind] += 1
        return

    for kind, action in actions:
        try:
            action()
            stats[kind] += 1
            log(f"    \"{name}\" : {kind} OK")
        except RuntimeError as exc:
            stats["errors"] += 1
            log(f"    ERREUR {kind} sur \"{name}\" : {exc}")


def process_project(pat, project, tag_name, default_workspace, all_parents, stats):
    info = api(f"/projects/{project['gid']}", pat, params={"opt_fields": "name,workspace.gid"})["data"]
    workspace_gid = (info.get("workspace") or {}).get("gid") or default_workspace
    log(f"=== {info.get('name') or project.get('name', project['gid'])} ({project['gid']}) ===")

    tag_gid, created = resolve_tag(pat, workspace_gid, tag_name)
    if created:
        log(f"  Tag \"{tag_name}\" absent du workspace : " +
            ("sera créé au premier --apply" if dry_run else "tag créé"))
    else:
        log(f"  Tag trouvé : \"{tag_name}\"")

    tasks = paginate(f"/projects/{project['gid']}/tasks", pat, {
        "limit": 100,
        "opt_fields": "name,tags.gid,custom_fields.gid,custom_fields.display_value,"
                      "subtasks.gid,custom_type.name",
    })

    parents = [t for t in tasks if not is_marked(t, tag_gid, tag_name)
               and (all_parents or is_mini_projet(t, TYPE_NAME)) and (t.get("subtasks") or [])]

    critere = "toute tâche avec sous-tâches" if all_parents \
        else "champ Type = Projet ou type de tâche \"" + TYPE_NAME + "\""
    log(f"  {len(tasks)} tâche(s) dans le projet, critère : {critere}")

    for task in parents:
        subs = task.get("subtasks") or []
        log(f"  Mini-projet \"{task.get('name')}\" : {len(subs)} sous-tâche(s)")
        for sub in subs:
            handle_subtask(pat, project["gid"], sub["gid"], tag_gid, tag_name, stats)


def main():
    global dry_run, FIELD_GID, FIELD_OPTION_OUI_GID, TYPE_FIELD_GID
    parser = argparse.ArgumentParser(
        description="Remontée des sous-tâches au niveau projet (multi-homing) pour Asana",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    add_config_args(parser)
    parser.add_argument("--apply", action="store_true", help="Exécute les changements (sinon dry-run)")
    parser.add_argument("--project", metavar="GID", help="Ne traiter que ce projet (même hors découverte)")
    parser.add_argument("--all-parents", action="store_true",
                        help="Traiter toute tâche avec sous-tâches (ancien comportement, filet de sécurité)")
    parser.add_argument("--tag", default=TAG_NAME, help=f"Nom du tag (défaut : {TAG_NAME})")
    parser.add_argument("--workspace", default=None, help="Workspace GID (surcharge ponctuelle ; défaut : config.env selon --env)")
    args = parser.parse_args()
    dry_run = not args.apply

    cfg = get_config(args, require_workspace=False)
    pat = cfg["token"]
    log(f"Environnement : {cfg['env'].upper()}")

    try:
        me = api("/users/me", pat, params={"opt_fields": "name,workspaces.gid,workspaces.name"})["data"]
    except RuntimeError as exc:
        message = str(exc)
        if "allowed list" in message.lower() or "forbidden" in message.lower():
            sys.exit(
                "Accès refusé par l'API Asana (filtrage IP actif) : " + message +
                "\nL'IP de cette machine n'est pas dans la liste blanche API. "
                "Lancer depuis le réseau/VPN autorisé, ou depuis le serveur de batch déclaré."
            )
        sys.exit(message)
    log(f"Connecté : {me.get('name')} ({'dry-run, rien ne sera modifié' if dry_run else 'APPLICATION RÉELLE'})")

    workspace_gid = resolve_workspace(me, cfg["workspace_gid"])
    FIELD_GID, FIELD_OPTION_OUI_GID = resolve_field(pat, workspace_gid, FIELD_NAME, FIELD_OPTION_OUI)
    TYPE_FIELD_GID, _ = resolve_field(pat, workspace_gid, TYPE_FIELD_NAME)
    log(f"Workspace : {workspace_gid} ; champs résolus : \"{FIELD_NAME}\" ({FIELD_GID}), "
        f"\"{TYPE_FIELD_NAME}\" ({TYPE_FIELD_GID})")

    if args.project:
        projects = [{"name": args.project, "gid": args.project}]
        log("Projet ciblé via --project (pas de découverte)")
    else:
        projects = discover_projects(pat, workspace_gid, TYPE_FIELD_GID, FIELD_GID)
        log(f"Découverte : {len(projects)} projet(s) avec les champs \"Type\" et "
            f"\"{FIELD_NAME}\" rattachés")
        for p in projects:
            log(f"  - {p['name']} ({p['gid']})")
        if not projects:
            log("Aucun projet adhérant : rattacher les deux champs au projet "
                "(Personnaliser > Champs > bibliothèque) : \"Type\" et "
                f"\"{FIELD_NAME}\"")

    stats = {"projet": 0, "tag": 0, "champ": 0, "errors": 0}
    for project in projects:
        try:
            process_project(pat, project, args.tag, workspace_gid, args.all_parents, stats)
        except RuntimeError as exc:
            stats["errors"] += 1
            log(f"ERREUR projet {project['gid']} : {exc}")

    prefix = "simulée(s)" if dry_run else "réalisée(s)"
    log(f"Terminé : {stats['projet']} ajout(s) au projet, {stats['tag']} tag(s), "
        f"{stats['champ']} champ(s) = Oui, {stats['errors']} erreur(s) ({prefix})")
    sys.exit(1 if stats["errors"] else 0)


if __name__ == "__main__":
    main()
