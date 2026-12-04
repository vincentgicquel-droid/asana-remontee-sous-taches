// =============================================================================
// Preflight variante : rapport écrit DANS LA TÂCHE (sous-tâche PREFLIGHT)
// =============================================================================
// À utiliser quand le Run history n'affiche pas les logs. Le script exécute
// le même diagnostic que script-action-preflight.js, puis crée une sous-tâche
// "PREFLIGHT HH:MM:SS" contenant le rapport. Si la création de sous-tâche
// échoue, le rapport est écrit en tête de la description de la tâche. Si tout
// échoue, la tâche est renommée avec le premier message d'erreur.
// =============================================================================

const run = async () => {
  const rapport = [];
  const messageErreur = (e) => {
    try {
      return JSON.stringify(e, Object.getOwnPropertyNames(e)).slice(0, 400);
    } catch (_) {
      return String(e);
    }
  };

  rapport.push("PREFLIGHT " + new Date().toISOString() + " / task=" + task_gid);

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
    rapport.push("Instances présentes : " + (presentes.join(", ") || "aucune"));
    rapport.push("Instances absentes : " + (absentes.join(", ") || "aucune"));
  } else {
    rapport.push("globalThis/global indisponibles");
  }

  // 2. Lecture de la tâche (le test décisif)
  try {
    const tache = (await tasksApiInstance.getTask(task_gid, {
      opt_fields: "name,parent.gid,projects.gid",
    })).data;
    rapport.push("LECTURE OK : \"" + tache.name + "\", "
      + (tache.projects || []).length + " projet(s), parent : "
      + (tache.parent ? tache.parent.gid : "aucun"));
  } catch (e) {
    rapport.push("LECTURE KO : " + messageErreur(e));
  }

  // 3. Lecture du projet et du workspace
  let workspaceGid = null;
  try {
    const p = (await projectsApiInstance.getProject(project_gid, {
      opt_fields: "name,workspace.gid",
    })).data;
    workspaceGid = p.workspace ? p.workspace.gid : null;
    rapport.push("PROJET OK : \"" + p.name + "\", workspace " + workspaceGid);
  } catch (e) {
    rapport.push("PROJET KO : " + messageErreur(e));
  }

  // 4. Bibliothèque de champs et tags du workspace
  if (workspaceGid) {
    try {
      const page = await customFieldsApiInstance.getCustomFieldsForWorkspace(workspaceGid, {
        limit: 100, opt_fields: "name",
      });
      rapport.push("BIBLIOTHEQUE OK : " + (page.data || []).length + " champ(s)");
    } catch (e) {
      rapport.push("BIBLIOTHEQUE KO : " + messageErreur(e));
    }
    try {
      const page = await tagsApiInstance.getTagsForWorkspace(workspaceGid, {
        limit: 100, opt_fields: "name",
      });
      rapport.push("TAGS OK : " + (page.data || []).length + " tag(s)");
    } catch (e) {
      rapport.push("TAGS KO : " + messageErreur(e));
    }
  }

  rapport.push("PREFLIGHT TERMINE");

  // 5. Écriture du rapport dans la tâche (sous-tâche, sinon description)
  try {
    await tasksApiInstance.addSubtaskForTask(
      { data: { name: "PREFLIGHT " + new Date().toLocaleTimeString("fr-FR"), notes: rapport.join("\n") } },
      task_gid
    );
  } catch (e) {
    try {
      const t2 = (await tasksApiInstance.getTask(task_gid, { opt_fields: "notes" })).data;
      await tasksApiInstance.updateTask(
        { data: { notes: rapport.join("\n") + "\n\n---\n" + (t2.notes || "") } },
        task_gid
      );
    } catch (e2) {
      rapport.push("ECRITURE KO aussi : " + messageErreur(e2));
      const premierErreur = rapport.find((l) => l.includes("KO")) || "erreur inconnue";
      try {
        await tasksApiInstance.updateTask(
          { data: { name: "[PREFLIGHT KO] " + premierErreur.slice(0, 80) } },
          task_gid
        );
      } catch (_) {}
    }
  }
};

run();
