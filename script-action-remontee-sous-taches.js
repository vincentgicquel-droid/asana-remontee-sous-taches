// =============================================================================
// Remontée des sous-tâches au niveau projet (multi-homing), Script Action Asana
// =============================================================================
// Installation : Personnaliser > Règles > Créer une règle personnalisée, puis
// action "Actions externes > Exécuter un script" avec ce script tel quel.
// Le même script sert aux trois déclencheurs possibles :
//   - "Le champ Type est défini sur Projet" (sur la tâche parente) : remonte
//     toutes les sous-tâches présentes au moment du déclenchement
//   - "Le champ Type est défini sur Tâche" (sur une sous-tâche) : remonte la
//     sous-tâche elle-même dans le projet
//   - "Règle exécutée manuellement" (clic droit sur une tâche) : détecte tout
//     seul le mode, parent ou sous-tâche
//
// Pour chaque sous-tâche remontée, de façon idempotente (relançable sans
// doublon ni retraitement) :
//   1. ajout au projet (elle reste aussi sous-tâche du parent)
//   2. tag "Action (sous-tâche)" (créé dans le workspace s'il manque)
//   3. champ "Sous tâche en niveau 1" = Oui
//   4. champ "Type" = Tâche (même si la sous-tâche était marquée "Projet")
//
// Le champ "Type" est retrouvé de façon tolérante : nom exact "Type", ou tout
// champ dont le nom commence par "Type" (ex. "Type : Projet ou Tâche") avec
// les options "Projet" et "Tâche".
//
// Aucun identifiant à modifier : le workspace, les champs et le tag sont
// retrouvés par leur nom au moment de l'exécution. Le script fonctionne tel
// quel dans tout projet où les champs "Type" et "Sous tâche en niveau 1" de la
// bibliothèque du workspace sont rattachés.
//
// Limites : 60 secondes par exécution (au-delà d'une quinzaine de sous-tâches,
// relancer la règle, le script reprend où il s'est arrêté) ; un seul niveau de
// sous-tâches ; logs limités à 5000 caractères par exécution.
// =============================================================================

const TYPE_FIELD_NAME = "Type";
const TYPE_PROJET = "Projet";
const TYPE_TACHE = "Tâche";
const FIELD_NAME = "Sous tâche en niveau 1";
const FIELD_OPTION_OUI = "Oui";
const TAG_NAME = "Action (sous-tâche)";

const run = async () => {

  // ------------------------------------------------------------------ outils

  const nomCourt = (n) => {
    n = n || "?";
    return n.length > 40 ? n.slice(0, 40) + "…" : n;
  };

  const messageErreur = (e) => {
    try {
      return JSON.stringify(e, Object.getOwnPropertyNames(e)).slice(0, 300);
    } catch (_) {
      return String(e);
    }
  };

  // Le champ des tâches n'inclut pas toujours enum_options dans la réponse
  // API. Pour lire sa valeur, reconnaître son nom réel. La recherche dans la
  // bibliothèque reste plus stricte grâce aux options Projet/Tâche.
  const estChampTypeDansTache = (f) => {
    const nom = (f && f.name || "").trim();
    return nom === TYPE_FIELD_NAME || /^Type\s*:/i.test(nom);
  };

  const estChampTypeDansBibliotheque = (f) => {
    if (!f) return false;
    if (f.name === TYPE_FIELD_NAME) return true;
    const nomsOptions = (f.enum_options || []).map((o) => o.name);
    return /^type/i.test((f.name || "").trim())
      && nomsOptions.includes(TYPE_PROJET) && nomsOptions.includes(TYPE_TACHE);
  };

  const valeurChampType = (tache) => {
    const f = (tache.custom_fields || []).find(estChampTypeDansTache);
    return f ? f.display_value : undefined;
  };

  const valeurChamp = (tache, nomChamp) => {
    const f = (tache.custom_fields || []).find((c) => c.name === nomChamp);
    return f ? f.display_value : undefined;
  };

  const aTag = (tache, tagGid) =>
    (tache.tags || []).some((t) => (tagGid && t.gid === tagGid) || t.name === TAG_NAME);

  const gidOption = (field, nomOption) => {
    if (!field || !field.enum_options) return null;
    const opt = field.enum_options.find((o) => o.name === nomOption);
    return opt ? opt.gid : null;
  };

  const collecterChamps = (liste, depuisTache = false) => {
    const r = { type: null, niveau: null };
    (liste || []).forEach((f) => {
      const estType = depuisTache
        ? estChampTypeDansTache(f) && gidOption(f, TYPE_TACHE)
        : estChampTypeDansBibliotheque(f);
      if (estType && !r.type) r.type = f;
      else if (f.name === FIELD_NAME) r.niveau = f;
    });
    return r;
  };

  const stats = { projet: 0, tag: 0, champ: 0, type: 0, erreur: 0 };

  try {

    // ------------------------------------------------- contexte de la règle

    if (typeof task_gid === "undefined" || !task_gid) {
      log("task_gid non fourni : la règle doit être déclenchée sur une tâche");
      return;
    }
    if (typeof project_gid === "undefined" || !project_gid) {
      log("project_gid non fourni : la règle doit appartenir à un projet");
      return;
    }
    if (typeof tasksApiInstance === "undefined") {
      log("tasksApiInstance indisponible dans cet environnement");
      return;
    }

    // Lecture de la tâche sur laquelle la règle s'est déclenchée
    const current = (await tasksApiInstance.getTask(task_gid, {
      opt_fields: "name,parent.gid,projects.gid,subtasks.gid,subtasks.name,"
        + "custom_fields.gid,custom_fields.name,custom_fields.display_value,"
        + "tags.gid,tags.name",
    })).data;

    const estSousTache = !!(current.parent && current.parent.gid);
    const sousTaches = current.subtasks || [];
    const typeActuel = valeurChampType(current);

    let mode;
    if (estSousTache) {
      mode = "sous-tache";
    } else if (sousTaches.length > 0 && typeActuel !== TYPE_TACHE) {
      mode = "parent";
    } else {
      if (sousTaches.length === 0) {
        log(`"${nomCourt(current.name)}" : aucune sous-tâche, rien à remonter`);
      } else {
        log(`"${nomCourt(current.name)}" : tâche de premier niveau marquée`
          + ` "${TYPE_TACHE}", remontée ignorée`);
      }
      return;
    }

    if (mode === "parent") {
      log(`Parent "${nomCourt(current.name)}" : ${sousTaches.length} sous-tâche(s)`);
    } else {
      log(`Sous-tâche "${nomCourt(current.name)}"`);
    }

    // ------------------------------------------------------------ workspace

    let workspaceGid = null;

    // 1er choix : le projet fourni par la règle
    try {
      if (typeof projectsApiInstance !== "undefined") {
        const p = (await projectsApiInstance.getProject(project_gid, {
          opt_fields: "workspace.gid",
        })).data;
        if (p.workspace && p.workspace.gid) workspaceGid = p.workspace.gid;
      }
    } catch (e) {
      log("Lecture du projet impossible : " + messageErreur(e));
    }

    // Secours 1 : les projets de la tâche courante
    if (!workspaceGid && (current.projects || []).length > 0) {
      try {
        const t = (await tasksApiInstance.getTask(task_gid, {
          opt_fields: "projects.gid,projects.workspace.gid",
        })).data;
        (t.projects || []).some((p) => {
          if (p.workspace && p.workspace.gid) { workspaceGid = p.workspace.gid; return true; }
          return false;
        });
      } catch (e) {
        log("Lecture des projets de la tâche impossible : " + messageErreur(e));
      }
    }

    // Secours 2 : les projets du parent (sous-tâche pas encore dans le projet)
    if (!workspaceGid && current.parent && current.parent.gid) {
      try {
        const parent = (await tasksApiInstance.getTask(current.parent.gid, {
          opt_fields: "projects.gid,projects.workspace.gid",
        })).data;
        (parent.projects || []).some((p) => {
          if (p.workspace && p.workspace.gid) { workspaceGid = p.workspace.gid; return true; }
          return false;
        });
      } catch (e) {
        log("Lecture du parent impossible : " + messageErreur(e));
      }
    }

    // Secours 3 : workspace unique accessible au compte
    if (!workspaceGid && typeof workspacesApiInstance !== "undefined") {
      try {
        const ws = (await workspacesApiInstance.getWorkspaces({ limit: 100 })).data || [];
        if (ws.length === 1) workspaceGid = ws[0].gid;
      } catch (e) { /* dernier recours, erreur affichée ci-dessous si vide */ }
    }

    if (!workspaceGid) {
      log("Workspace introuvable : impossible de retrouver les champs et le tag");
      return;
    }

    // --------------------------------------------------------------- champs

    let champType = null;
    let champNiveau = null;

    // 1er choix : bibliothèque du workspace
    try {
      if (typeof customFieldsApiInstance !== "undefined") {
        let offset;
        do {
          const opts = { limit: 100, opt_fields: "name,enum_options.gid,enum_options.name" };
          if (offset) opts.offset = offset;
          const page = await customFieldsApiInstance
            .getCustomFieldsForWorkspace(workspaceGid, opts);
          const r = collecterChamps(page.data);
          champType = champType || r.type;
          champNiveau = champNiveau || r.niveau;
          offset = page.next_page ? page.next_page.offset : undefined;
        } while (offset && (!champType || !champNiveau));
      }
    } catch (e) {
      log("Lecture de la bibliothèque de champs impossible : " + messageErreur(e));
    }

    // Secours : champs posés sur la tâche courante (options incluses)
    if (!champType || !champNiveau) {
      try {
        const t = (await tasksApiInstance.getTask(task_gid, {
          opt_fields: "custom_fields.gid,custom_fields.name,"
            + "custom_fields.enum_options.gid,custom_fields.enum_options.name",
        })).data;
        const r = collecterChamps(t.custom_fields, true);
        champType = champType || r.type;
        champNiveau = champNiveau || r.niveau;
      } catch (e) {
        log("Lecture des champs sur la tâche impossible : " + messageErreur(e));
      }
    }

    const typeTacheGid = gidOption(champType, TYPE_TACHE);
    const niveauOuiGid = gidOption(champNiveau, FIELD_OPTION_OUI);

    if (!champType) {
      log(`ATTENTION champ "${TYPE_FIELD_NAME}" introuvable (bibliothèque du`
        + ` workspace ou projet) : le marquage "${TYPE_TACHE}" est ignoré`);
    } else if (!typeTacheGid) {
      log(`ATTENTION option "${TYPE_TACHE}" absente du champ "${TYPE_FIELD_NAME}"`
        + " : marquage ignoré");
    }
    if (!champNiveau) {
      log(`ATTENTION champ "${FIELD_NAME}" introuvable (bibliothèque du`
        + " workspace ou projet) : le champ ne sera pas posé");
    } else if (!niveauOuiGid) {
      log(`ATTENTION option "${FIELD_OPTION_OUI}" absente du champ "${FIELD_NAME}"`
        + " : le champ ne sera pas posé");
    }

    // ------------------------------------------------------------------ tag

    let tagGid = null;
    try {
      if (typeof tagsApiInstance === "undefined") {
        log(`tagsApiInstance indisponible : le tag "${TAG_NAME}" ne sera pas`
          + " posé (la remontée et les champs restent appliqués)");
      } else {
        let offset;
        let trouve = null;
        do {
          const opts = { limit: 100, opt_fields: "name" };
          if (offset) opts.offset = offset;
          const page = await tagsApiInstance.getTagsForWorkspace(workspaceGid, opts);
          (page.data || []).forEach((t) => { if (!trouve && t.name === TAG_NAME) trouve = t.gid; });
          offset = page.next_page ? page.next_page.offset : undefined;
        } while (offset && !trouve);
        if (trouve) {
          tagGid = trouve;
        } else {
          const cree = (await tagsApiInstance.createTagForWorkspace(
            { data: { name: TAG_NAME } }, workspaceGid)).data;
          tagGid = cree.gid;
          log(`Tag "${TAG_NAME}" créé dans le workspace`);
        }
      }
    } catch (e) {
      log(`Tag "${TAG_NAME}" indisponible : ` + messageErreur(e));
      tagGid = null;
    }

    // ------------------------------------------------------------- remontée

    const remonter = async (tache) => {
      const nom = nomCourt(tache.name);
      const actions = [];

      if (!(tache.projects || []).some((p) => p.gid === project_gid)) {
        actions.push(["projet", () =>
          tasksApiInstance.addProjectForTask({ data: { project: project_gid } }, tache.gid)]);
      }
      if (tagGid && !aTag(tache, tagGid)) {
        actions.push(["tag", () =>
          tagsApiInstance.addTaskTag({ data: { tag: tagGid } }, tache.gid)]);
      }
      if (niveauOuiGid && valeurChamp(tache, FIELD_NAME) !== FIELD_OPTION_OUI) {
        const gidChamp = champNiveau.gid;
        actions.push(["champ", () =>
          tasksApiInstance.updateTask(
            { data: { custom_fields: { [gidChamp]: niveauOuiGid } } }, tache.gid)]);
      }
      if (typeTacheGid && valeurChampType(tache) !== TYPE_TACHE) {
        const gidChamp = champType.gid;
        actions.push(["type", () =>
          tasksApiInstance.updateTask(
            { data: { custom_fields: { [gidChamp]: typeTacheGid } } }, tache.gid)]);
      }

      if (actions.length === 0) {
        log(`"${nom}" : déjà à jour`);
        return;
      }

      for (const [libelle, action] of actions) {
        try {
          await action();
          stats[libelle] += 1;
        } catch (e) {
          stats.erreur += 1;
          log(`ERREUR ${libelle} sur "${nom}" : ${messageErreur(e)}`);
        }
      }
      log(`"${nom}" : ${actions.map((a) => a[0]).join(", ")} OK`);
    };

    if (mode === "sous-tache") {
      await remonter(current);
    } else {
      for (const s of sousTaches) {
        try {
          const sub = (await tasksApiInstance.getTask(s.gid, {
            opt_fields: "name,projects.gid,tags.gid,tags.name,custom_fields.gid,"
              + "custom_fields.name,custom_fields.display_value",
          })).data;
          await remonter(sub);
        } catch (e) {
          stats.erreur += 1;
          log(`ERREUR lecture sous-tâche ${s.gid} : ${messageErreur(e)}`);
        }
      }
    }

    log(`Terminé : ${stats.projet} ajout(s) au projet, ${stats.tag} tag(s), `
      + `${stats.champ} champ(s) = Oui, ${stats.type} marquage(s) "${TYPE_TACHE}", `
      + `${stats.erreur} erreur(s)`);

  } catch (e) {
    log("ERREUR : " + messageErreur(e));
  }
};

run();
