// =============================================================================
// Preflight : diagnostic de l'environnement "Scripts by Asana"
// =============================================================================
// À utiliser une fois, dans une règle de test d'un projet (déclencheur
// "Règle exécutée manuellement"), puis consulter l'onglet Run history de la
// règle. Il liste les instances API disponibles et leurs méthodes, les
// variables fournies par la règle, et teste les lectures utilisées par le
// script de remontée des sous-tâches.
// =============================================================================

const run = async () => {

  const messageErreur = (e) => {
    try {
      return JSON.stringify(e, Object.getOwnPropertyNames(e)).slice(0, 400);
    } catch (_) {
      return String(e);
    }
  };

  const g = (typeof globalThis !== "undefined") ? globalThis
    : (typeof global !== "undefined") ? global : null;

  // 1. Instances API disponibles
  if (g) {
    const candidates = [
      "tasksApiInstance", "projectsApiInstance", "tagsApiInstance",
      "customFieldsApiInstance", "workspacesApiInstance", "usersApiInstance",
      "storiesApiInstance", "sectionsApiInstance", "eventsApiInstance",
      "attachmentsApiInstance", "customFieldSettingsApiInstance",
    ];
    const presentes = candidates.filter((n) => typeof g[n] !== "undefined");
    const absentes = candidates.filter((n) => typeof g[n] === "undefined");
    log("Instances présentes : " + (presentes.join(", ") || "aucune"));
    log("Instances absentes : " + (absentes.join(", ") || "aucune"));
  } else {
    log("globalThis/global indisponibles : liste des instances impossible");
  }

  // 2. Variables fournies par la règle
  log("task_gid = " + task_gid);
  log("project_gid = " + project_gid);

  // 3. Lecture de la tâche
  try {
    const tache = (await tasksApiInstance.getTask(task_gid, {
      opt_fields: "name,parent.gid,projects.gid",
    })).data;
    log(`Tâche OK : "${tache.name}", ${(tache.projects || []).length} projet(s), `
      + `parent : ${tache.parent ? tache.parent.gid : "aucun"}`);
  } catch (e) {
    log("ERREUR lecture tâche : " + messageErreur(e));
    log("Preflight arrêté");
    return;
  }

  // 4. Lecture du projet et du workspace
  let workspaceGid = null;
  try {
    if (typeof projectsApiInstance === "undefined") {
      log("projectsApiInstance indisponible");
    } else {
      const p = (await projectsApiInstance.getProject(project_gid, {
        opt_fields: "name,workspace.gid",
      })).data;
      workspaceGid = p.workspace ? p.workspace.gid : null;
      log(`Projet OK : "${p.name}", workspace ${workspaceGid}`);
    }
  } catch (e) {
    log("ERREUR lecture projet : " + messageErreur(e));
  }

  // 5. Méthodes des instances à confirmer (noms exacts)
  const listerMethodes = (nom) => {
    try {
      if (!g || typeof g[nom] === "undefined") {
        log(`${nom} : indisponible`);
        return;
      }
      const inst = g[nom];
      const methodes = Object.getOwnPropertyNames(Object.getPrototypeOf(inst))
        .concat(Object.keys(inst))
        .filter((m, i, arr) => arr.indexOf(m) === i && typeof inst[m] === "function")
        .sort();
      log(`${nom} : ${methodes.join(", ").slice(0, 900)}`);
    } catch (e) {
      log(`${nom} : liste des méthodes impossible (${String(e).slice(0, 100)})`);
    }
  };
  listerMethodes("tagsApiInstance");
  listerMethodes("customFieldsApiInstance");

  // 6. Bibliothèque de champs et tags du workspace
  if (workspaceGid) {
    try {
      if (typeof customFieldsApiInstance === "undefined") {
        log("customFieldsApiInstance indisponible");
      } else {
        const page = await customFieldsApiInstance.getCustomFieldsForWorkspace(workspaceGid, {
          limit: 100, opt_fields: "name",
        });
        log(`Bibliothèque OK : ${(page.data || []).length} champ(s) au 1er passage : `
          + (page.data || []).map((f) => f.name).join(", ").slice(0, 700));
      }
    } catch (e) {
      log("ERREUR bibliothèque de champs : " + messageErreur(e));
    }
    try {
      if (typeof tagsApiInstance === "undefined") {
        log("tagsApiInstance indisponible");
      } else {
        const page = await tagsApiInstance.getTagsForWorkspace(workspaceGid, {
          limit: 100, opt_fields: "name",
        });
        log(`Tags OK : ${(page.data || []).length} tag(s) au 1er passage`);
      }
    } catch (e) {
      log("ERREUR tags : " + messageErreur(e));
    }
  } else {
    log("Workspace non résolu : lectures 6 sautées");
  }

  log("Preflight terminé");
};

run();
