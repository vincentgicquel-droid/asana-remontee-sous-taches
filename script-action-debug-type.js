// Diagnostic temporaire : teste l'écriture du champ Type = Tâche sur les
// sous-tâches. Résout le champ dans la bibliothèque OU sur la tâche parent,
// puis ajoute le rapport à la description du parent. À lancer uniquement en test.
const run = async () => {
  const out = [];
  const err = (e) => {
    try { return JSON.stringify(e, Object.getOwnPropertyNames(e)).slice(0, 600); }
    catch (_) { return String(e); }
  };
  let notesParent = "";
  try {
    if (typeof task_gid === "undefined" || !task_gid) throw new Error("task_gid absent");
    const parent = (await tasksApiInstance.getTask(task_gid, {
      opt_fields: "name,notes,subtasks.gid,subtasks.name,custom_fields.gid,custom_fields.name,custom_fields.enum_options.gid,custom_fields.enum_options.name",
    })).data;
    notesParent = parent.notes || "";
    out.push(`Parent: ${parent.name}; sous-tâches: ${(parent.subtasks || []).length}`);
    let field = null;
    let workspaceGid = null;
    if (typeof project_gid !== "undefined" && project_gid && typeof projectsApiInstance !== "undefined") {
      const p = (await projectsApiInstance.getProject(project_gid, { opt_fields: "name,workspace.gid" })).data;
      workspaceGid = p.workspace && p.workspace.gid;
      out.push(`Projet: ${p.name}; workspace: ${workspaceGid}`);
    }
    if (workspaceGid && typeof customFieldsApiInstance !== "undefined") {
      let offset;
      do {
        const opts = { limit: 100, opt_fields: "name,enum_options.gid,enum_options.name" };
        if (offset) opts.offset = offset;
        const page = await customFieldsApiInstance.getCustomFieldsForWorkspace(workspaceGid, opts);
        field = (page.data || []).find(f =>
          (f.name === "Type" || /^Type\s*:/i.test(f.name || ""))
          && (f.enum_options || []).some(o => o.name === "Tâche")) || field;
        offset = page.next_page ? page.next_page.offset : undefined;
      } while (offset && !field);
    }
    if (!field) {
      field = (parent.custom_fields || []).find(f =>
        (f.name === "Type" || /^Type\s*:/i.test(f.name || ""))
        && (f.enum_options || []).some(o => o.name === "Tâche"));
      if (field) out.push("Champ résolu depuis les champs de la tâche parent (pas la bibliothèque)");
    }
    if (!field) throw new Error('Champ Type / option Tâche introuvable dans la bibliothèque et sur la tâche parent');
    const option = (field.enum_options || []).find(o => o.name === "Tâche");
    out.push(`Champ résolu: ${field.name} (${field.gid}); option Tâche: ${option.gid}`);

    for (const st of (parent.subtasks || [])) {
      out.push(`--- ${st.name} (${st.gid})`);
      try {
        await tasksApiInstance.updateTask({ data: { custom_fields: { [field.gid]: option.gid } } }, st.gid);
        out.push("Écriture API: OK");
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
    const current = (await tasksApiInstance.getTask(task_gid, { opt_fields: "notes" })).data;
    const marker = "\n\n===== DIAGNOSTIC TYPE " + new Date().toISOString() + " =====\n";
    await tasksApiInstance.updateTask({ data: { notes: marker + report + "\n===== FIN DIAGNOSTIC =====\n\n" + (current.notes || notesParent) } }, task_gid);
  } catch (e) {
    log(report + "\nÉchec écriture rapport description: " + err(e));
  }
};
run();
