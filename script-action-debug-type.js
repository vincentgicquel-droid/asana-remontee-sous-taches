// Diagnostic temporaire : teste uniquement l'écriture du champ Type = Tâche
// sur les sous-tâches du parent déclencheur et écrit le résultat dans un rapport.
// À lancer seulement sur une tâche/projet de test via une règle manuelle.
const run = async () => {
  const out = [];
  const err = (e) => {
    try { return JSON.stringify(e, Object.getOwnPropertyNames(e)).slice(0, 600); }
    catch (_) { return String(e); }
  };
  try {
    if (!task_gid || !project_gid) throw new Error("task_gid/project_gid absent");
    const parent = (await tasksApiInstance.getTask(task_gid, {
      opt_fields: "name,subtasks.gid,subtasks.name",
    })).data;
    out.push(`Parent: ${parent.name}; sous-tâches: ${(parent.subtasks || []).length}`);
    const project = (await projectsApiInstance.getProject(project_gid, {
      opt_fields: "name,workspace.gid",
    })).data;
    const ws = project.workspace && project.workspace.gid;
    out.push(`Projet: ${project.name}; workspace: ${ws}`);
    if (!ws) throw new Error("Workspace introuvable");

    let field = null;
    let offset;
    do {
      const opts = { limit: 100, opt_fields: "name,enum_options.gid,enum_options.name" };
      if (offset) opts.offset = offset;
      const page = await customFieldsApiInstance.getCustomFieldsForWorkspace(ws, opts);
      for (const f of (page.data || [])) {
        const optsNames = (f.enum_options || []).map(o => o.name);
        if ((f.name === "Type : Projet ou Tâche" || f.name === "Type")
          && optsNames.includes("Tâche")) { field = f; break; }
      }
      offset = page.next_page ? page.next_page.offset : undefined;
    } while (offset && !field);
    if (!field) throw new Error('Champ Type : Projet ou Tâche / option Tâche introuvable dans la bibliothèque');
    const option = (field.enum_options || []).find(o => o.name === "Tâche");
    out.push(`Champ résolu: ${field.name} (${field.gid}); option Tâche: ${option.gid}`);

    for (const st of (parent.subtasks || [])) {
      out.push(`--- ${st.name} (${st.gid})`);
      try {
        const updated = await tasksApiInstance.updateTask(
          { data: { custom_fields: { [field.gid]: option.gid } } }, st.gid);
        out.push(`Écriture API: OK (${JSON.stringify(updated).slice(0, 250)})`);
      } catch (e) { out.push(`Écriture API: ERREUR ${err(e)}`); }
      try {
        const check = (await tasksApiInstance.getTask(st.gid, {
          opt_fields: "name,custom_fields.gid,custom_fields.name,custom_fields.display_value",
        })).data;
        const cf = (check.custom_fields || []).find(f => f.gid === field.gid);
        out.push(`Vérification: ${cf ? `${cf.name} = ${cf.display_value}` : "champ absent de la tâche"}`);
      } catch (e) { out.push(`Relecture: ERREUR ${err(e)}`); }
    }
  } catch (e) { out.push(`DIAGNOSTIC ERREUR: ${err(e)}`); }

  const report = out.join("\n").slice(0, 8000);
  try {
    await tasksApiInstance.addSubtaskForTask(
      { data: { name: "DIAGNOSTIC TYPE " + new Date().toISOString().slice(11, 19), notes: report } }, task_gid);
  } catch (e) {
    const eSousTache = err(e);
    try {
      const parentActuel = (await tasksApiInstance.getTask(task_gid, { opt_fields: "notes" })).data;
      const marqueur = "\n\n===== DIAGNOSTIC TYPE " + new Date().toISOString() + " =====\n";
      await tasksApiInstance.updateTask(
        { data: { notes: marqueur + report + "\nÉchec création rapport: " + eSousTache
          + "\n===== FIN DIAGNOSTIC =====\n\n" + (parentActuel.notes || "") } }, task_gid);
    } catch (e2) {
      log(report + "\nÉchec création sous-tâche: " + eSousTache
        + "\nÉchec écriture description: " + err(e2));
    }
  }
};
run();
