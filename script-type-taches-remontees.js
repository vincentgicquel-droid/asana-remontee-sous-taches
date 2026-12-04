/**
 * Pose le champ personnalisé Type = "Tâche" sur les sous-tâches déjà remontées
 * dans le projet (celles que la remontée actuelle traite).
 *
 * Usage : node script-type-taches-remontees.js <GID de la tâche parente>
 * Nécessite Node 18+ (fetch intégré).
 *
 * À compléter dans CONFIG : token Asana, GID du champ "Type", GID de l'option "Tâche".
 */

const CONFIG = {
  asanaToken: "COLLE_TON_PERSONAL_ACCESS_TOKEN_ICI",
  typeFieldGid: "GID_DU_CHAMP_TYPE",
  tâcheOptionGid: "GID_DE_LOPTION_TACHE",
};

const API = "https://app.asana.com/api/1.0";

async function asana(methode, chemin, corps) {
  const reponse = await fetch(API + chemin, {
    method: methode,
    headers: {
      "Authorization": "Bearer " + CONFIG.asanaToken,
      "Content-Type": "application/json",
    },
    body: corps ? JSON.stringify(corps) : undefined,
  });
  const donnees = await reponse.json();
  if (!reponse.ok) {
    throw new Error(`${methode} ${chemin} → ${reponse.status} ${JSON.stringify(donnees)}`);
  }
  return donnees.data;
}

async function poseTypeSurSousTaches(parentGid) {
  const sousTaches = await asana(
    "GET",
    `/tasks/${parentGid}/subtasks?opt_fields=name,memberships.project.gid`
  );
  let posees = 0;
  for (const st of sousTaches) {
    const dansLeProjet = (st.memberships || []).some(m => m.project && m.project.gid);
    if (!dansLeProjet) continue; // sous-tâche pas encore remontée, on la saute
    await asana("PUT", `/tasks/${st.gid}`, {
      data: { custom_fields: { [CONFIG.typeFieldGid]: CONFIG.tâcheOptionGid } },
    });
    console.log(`Type = Tâche posé sur : ${st.name}`);
    posees++;
  }
  console.log(`Terminé : ${posees} sous-tâche(s) mise(s) à jour.`);
}

const parentGid = process.argv[2];
if (!parentGid) {
  console.error("Usage : node script-type-taches-remontees.js <GID de la tâche parente>");
  process.exit(1);
}
poseTypeSurSousTaches(parentGid).catch(e => { console.error(e.message); process.exit(1); });
