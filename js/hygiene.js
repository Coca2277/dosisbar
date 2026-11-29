/* Dosis Bar — module Hygiène (plan de maîtrise sanitaire) : relevés de température, contrôle à réception,
   plan de nettoyage, dossier pour le contrôle sanitaire. Inclus dans Dosis Resto et dans la formule Pro.
   Les réglages (équipements, tâches) sont dans etablissements.options.hyg ; les relevés dans la table « hygiene ».
   Les seuils par défaut suivent la réglementation française (arrêté du 21 décembre 2009) et restent modifiables. */
"use strict";

const hygAllowed = () => restoAllowed() || proAllowed();
const HYG_EQ_T = {pos: ["Froid positif", 0, 3], neg: ["Froid négatif", null, -18], chaud: ["Maintien au chaud", 63, null]};
const HYG_EQ_DEF = [["Réfrigérateur cuisine", "pos"], ["Chambre froide", "pos"], ["Réfrigérateur du bar", "pos"], ["Congélateur", "neg"]];
// catégories à réception : température maximale du produit (°C)
const HYG_REC = [["Viande hachée", 2], ["Abats", 3], ["Viande, volaille, préparations de viande", 4], ["Poisson et fruits de mer frais", 2],
  ["Plats cuisinés et préparations réfrigérés", 3], ["Produits laitiers, œufs, desserts frais", 4], ["Fruits et légumes frais", 8], ["Surgelés", -18], ["Épicerie sèche, boissons", null]];
const HYG_TASKS_DEF = [["Plans de travail et ustensiles", "j"], ["Sols de la cuisine", "j"], ["Poubelles et zone déchets", "j"], ["Lave-mains et sanitaires", "j"],
  ["Comptoir, tireuse et machine à glaçons", "j"], ["Intérieur des réfrigérateurs", "s"], ["Hotte et filtres", "s"], ["Murs et carrelage", "s"],
  ["Réserve sèche", "m"], ["Dégivrage du congélateur", "m"]];
const HYG_FREQ = {j: ["Chaque jour", 1], s: ["Chaque semaine", 7], m: ["Chaque mois", 30]};
const HYG_ACTIONS = ["Thermostat réglé, contrôle refait plus tard", "Produits déplacés dans un autre froid", "Produits jetés", "Technicien appelé", "Autre"];

const HYG_HUILE_MAX = 25;   // % de composés polaires au-delà duquel l'huile est impropre (décret n° 2008-184)
const HYG_HUILE_DEC = {garde: "Huile gardée", filtre: "Huile filtrée", change: "Huile changée"};
const HYG_REF_MIN = 120;   // refroidissement : de 63 °C à moins de 10 °C en moins de 2 heures
const HYG_REF_ACT = ["Produit jeté", "Produit servi tout de suite", "Autre"];
const HYG_FORM = ["Formation hygiène alimentaire (14 h)", "Formation interne", "Autre formation"];
const hygCfg = () => (S.opts && S.opts.hyg) || null;
const dur = m => { m = Math.max(0, Math.round(m)); const h = Math.floor(m / 60); return h ? `${h} h ${String(m % 60).padStart(2, "0")}` : `${m} min`; };
const hygR = () => S.hygR || (S.hygR = []);
const hygId = () => "h" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const dayKey = d => { const x = new Date(d); return x.getFullYear() + "-" + (x.getMonth() + 1) + "-" + x.getDate(); };
const isToday = d => dayKey(d) === dayKey(new Date());
const hhmm = d => new Date(d).toLocaleTimeString(LOC(), {hour: "2-digit", minute: "2-digit"});
const dmy = d => new Date(d).toLocaleDateString(LOC(), {day: "2-digit", month: "2-digit", year: "numeric"});
const deg = v => v == null || v === "" ? "—" : (Math.round(num(v) * 10) / 10).toLocaleString(LOC()) + " °C";
function hygOut(eq, v) { v = num(v); return (eq.min != null && eq.min !== "" && v < num(eq.min)) || (eq.max != null && eq.max !== "" && v > num(eq.max)); }
function hygRange(eq) {
  const a = eq.min != null && eq.min !== "", b = eq.max != null && eq.max !== "";
  return a && b ? `${deg(eq.min)} – ${deg(eq.max)}` : b ? `≤ ${deg(eq.max)}` : a ? `≥ ${deg(eq.min)}` : "";
}
// qui signe : prénom mémorisé sur cet appareil (étape 2 : poste tablette avec code)
const HYG_NOM = "dosis.hygnom", HYG_POSTE = "dosis.poste";
let HYG_SIG = null;   // équipier qui signe : {id, prenom, pin, exp} — gardé en mémoire seulement
function hygWho() { if (HYG_SIG) return HYG_SIG.prenom; try { return localStorage.getItem(HYG_NOM) || ""; } catch (e) { return ""; } }
function hygSetWho(n) { try { localStorage.setItem(HYG_NOM, n); } catch (e) {} }
// Tablette verrouillée sur l'onglet Hygiène (pour cet établissement, sur cet appareil)
function hygPoste() { try { return !!ETAB && localStorage.getItem(HYG_POSTE) === String(ETAB.id || "demo") || (MODE !== "cloud" && localStorage.getItem(HYG_POSTE) === "demo"); } catch (e) { return false; } }
const hygBoss = () => isPatron() && !hygPoste();   // réglages, retraits : pas depuis la tablette
const hygEq = () => (S.hygEq || []).filter(x => x.actif !== false);
const HYG_SIG_MIN = () => hygPoste() ? 2 : 12 * 60;   // tablette : 2 minutes sans activité, téléphone : 12 h
function hygSigOk() { return HYG_SIG && HYG_SIG.exp > Date.now() && hygEq().some(x => String(x.id) === String(HYG_SIG.id)); }
function hygSigEnd() { HYG_SIG = null; if (typeof HYG_PAT !== "undefined") HYG_PAT = false; }
async function hygEqLoad() {
  if (!cloud() || !ETAB) { S.hygEq = (S.opts && S.opts.hygEqDemo) || S.hygEq || []; return; }
  try { S.hygEq = await q(sb.rpc("hyg_equipe_liste", {p_etab: ETAB.id})); } catch (e) { S.hygEq = S.hygEq || []; }
}
async function hygPinCheck(id, pin) {   // {ok, prenom} ou {ok:false, err}
  if (!cloud()) { const x = hygEq().find(e => String(e.id) === String(id)); return x && x.pin === pin ? {ok: true, prenom: x.prenom} : {ok: false, err: "code"}; }
  return await q(sb.rpc("hyg_verif_code", {p_etab: ETAB.id, p_id: +id, p_pin: pin}));
}
const hygPinErr = r => r.err === "bloque" ? TR("Trop d'essais : réessayez dans 5 minutes.") : r.err === "inconnu" ? TR("Cet équipier n'existe plus.") : TR("Code incorrect");

/* ---------- Lecture / écriture ---------- */
async function hygLoad() {
  await hygEqLoad();
  if (!cloud() || !ETAB) return;
  const d = new Date(); d.setDate(d.getDate() - 35);
  try {
    const r = await q(sb.from("hygiene").select("id,type,le,par_nom,data,alerte").eq("etab_id", ETAB.id).gte("le", d.toISOString()).order("le", {ascending: false}).limit(2000));
    S.hygR = r.map(x => ({id: x.id, type: x.type, le: x.le, par: x.par_nom || "", data: x.data || {}, alerte: x.alerte}));
    const reg = await q(sb.from("hygiene").select("id,type,le,par_nom,data,alerte").eq("etab_id", ETAB.id).in("type", ["formation", "nuisible"]).lt("le", d.toISOString()).order("le", {ascending: false}).limit(300));
    S.hygR = S.hygR.concat(reg.map(x => ({id: x.id, type: x.type, le: x.le, par: x.par_nom || "", data: x.data || {}, alerte: x.alerte})));
  } catch (e) { S.hygR = S.hygR || []; }
}
async function hygAdd(type, data, alerte) { needEdit();
  const rec = {type, le: new Date().toISOString(), par: hygWho(), data, alerte: !!alerte};
  if (HYG_SIG && cloud()) {   // relevé signé par un équipier : le prénom est vérifié par la base avec son code
    const r = await q(sb.rpc("hyg_enregistrer", {p_etab: ETAB.id, p_id: +HYG_SIG.id, p_pin: HYG_SIG.pin, p_type: type, p_data: data, p_alerte: !!alerte}));
    if (!r || !r.ok) { hygSigEnd(); throw new Error(hygPinErr(r || {})); }
    rec.id = r.id; rec.le = r.le; rec.par = r.prenom;
  } else if (cloud()) {
    const r = await q(sb.from("hygiene").insert({etab_id: ETAB.id, type, par_nom: rec.par || null, data, alerte: !!alerte}).select("id,le").single());
    rec.id = r.id; rec.le = r.le;
  } else rec.id = hygId();
  hygR().unshift(rec);
  if (HYG_SIG) HYG_SIG.exp = Date.now() + HYG_SIG_MIN() * 6e4;
}
async function hygDel(id) { needEdit();
  if (cloud()) await q(sb.from("hygiene").delete().eq("id", id));
  S.hygR = hygR().filter(x => String(x.id) !== String(id));
}
async function hygSaveCfg(cfg) { needEdit();
  S.opts = Object.assign({}, S.opts, {hyg: cfg});
  if (cloud()) await q(sb.from("etablissements").update({options: S.opts}).eq("id", ETAB.id));
}
async function hygPhoto(file) {   // photo d'étiquette, réduite à 1280 px, rangée dans le dossier de l'établissement
  if (!file) return null;
  const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = URL.createObjectURL(file); });
  const k = Math.min(1, (cloud() ? 1280 : 320) / Math.max(img.width, img.height)), c = document.createElement("canvas");   // essai : petite image gardée sur l'appareil
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise(ok => c.toBlob(ok, "image/jpeg", 0.8));
  if (!cloud()) return c.toDataURL("image/jpeg", 0.5);
  const path = `${ETAB.id}/${new Date().toISOString().slice(0, 10)}/${hygId()}.jpg`;
  const r = await sb.storage.from("hygiene").upload(path, blob, {contentType: "image/jpeg"});
  if (r.error) throw r.error; return path;
}
async function hygPhotoUrl(p) {
  if (!p) return null; if (/^data:/.test(p)) return p;
  try { const r = await sb.storage.from("hygiene").createSignedUrl(p, 3600); return r.data && r.data.signedUrl; } catch (e) { return null; }
}

/* ---------- État du jour ---------- */
function hygToday() {
  const c = hygCfg(); if (!c) return null;
  const per = Math.max(1, num(c.parJour) || 2), recs = hygR();
  const temps = (c.eq || []).map(eq => { const t = recs.filter(r => r.type === "temp" && r.data.eq === eq.id && isToday(r.le)); return {eq, n: t.length, last: t[0], todo: Math.max(0, per - t.length)}; });
  const tasks = (c.taches || []).map(t => {
    const last = recs.find(r => r.type === "net" && r.data.t === t.id);
    const days = HYG_FREQ[t.f] ? HYG_FREQ[t.f][1] : 1;
    const due = !last || (t.f === "j" ? !isToday(last.le) : (Date.now() - new Date(last.le)) / 864e5 >= days - 0.5);
    return {t, last, due};
  });
  const alertes = recs.filter(r => r.alerte && isToday(r.le)).length + hygRefOpen().filter(r => Date.now() - new Date(r.data.t0) > HYG_REF_MIN * 6e4).length;
  return {per, temps, tasks, alertes, tTodo: temps.reduce((a, x) => a + x.todo, 0), nTodo: tasks.filter(x => x.due && x.t.f === "j").length};
}
function hygHomeCard() {   // carte sur l'accueil du patron
  const el = $("hygHome"); if (!el) return;
  if (!hygAllowed() || isBarman()) { el.hidden = true; return; }
  const d = hygToday(); el.hidden = false;
  const txt = !d ? "Relevés de température, réception, nettoyage : mettez en route votre suivi d'hygiène." :
    d.tTodo + d.nTodo === 0 ? "Tout est fait pour aujourd'hui." : [d.tTodo ? `${d.tTodo} relevé${d.tTodo > 1 ? "s" : ""} de température à faire` : "", d.nTodo ? `${d.nTodo} tâche${d.nTodo > 1 ? "s" : ""} de nettoyage` : ""].filter(Boolean).join(" · ");
  const st = !d ? "b-warn" : d.alertes ? "b-bad" : d.tTodo + d.nTodo ? "b-warn" : "b-ok";
  el.innerHTML = `<div class="row tap" id="hygGo"><div style="font-size:26px">🌡️</div><div class="grow"><div class="name">Hygiène</div><div class="meta" style="white-space:normal">${esc(txt)}</div>
    ${d && d.alertes ? `<span class="badge b-bad">${d.alertes} alerte${d.alertes > 1 ? "s" : ""} aujourd'hui</span>` : `<span class="badge ${st}">${!d ? "À mettre en route" : d.tTodo + d.nTodo ? "À faire" : "À jour"}</span>`}</div><div class="mut">›</div></div>`;
  $("hygGo").onclick = () => go("hyg");
}

/* ---------- Vue Hygiène ---------- */
function renderHyg() {
  const el = $("hygBody"); if (!el) return;
  if (!hygAllowed()) { el.innerHTML = `<div class="card"><div class="name">Hygiène</div><p class="tip" style="margin:6px 0 12px">Relevés de température, contrôle des livraisons, plan de nettoyage et dossier prêt pour le contrôle sanitaire. Inclus dans Dosis Resto et dans la formule Pro.</p>
    ${isBarman() ? "" : `<button class="btn" id="hygAbo">Voir les formules</button>`}</div>`; if ($("hygAbo")) $("hygAbo").onclick = aboSheet; return; }
  const c = hygCfg();
  if (!c) { el.innerHTML = `<div class="card"><div class="name">Mettre en route le suivi d'hygiène</div><p class="tip" style="margin:6px 0 12px">Choisissez vos frigos, congélateurs et tâches de nettoyage. Ensuite, vous et votre équipe enregistrez les relevés en deux touches, et le dossier pour le contrôle sanitaire se remplit tout seul.</p>
    ${hygBoss() ? `<button class="btn" id="hygSetup">Commencer</button>` : `<div class="mut">Le patron doit d'abord mettre en route le suivi d'hygiène.</div>`}</div>`;
    if ($("hygSetup")) $("hygSetup").onclick = hygSetupSheet; return; }
  const d = hygToday();
  const tRows = d.temps.map(x => {
    const v = x.last ? x.last.data.v : null, bad = x.last && x.last.alerte;
    return `<div class="row tap" data-eq="${esc(x.eq.id)}"><div class="grow"><div class="name">${esc(x.eq.n)}</div><div class="meta">${esc(hygRange(x.eq))}</div></div>
      <div style="text-align:right">${x.last ? `<div class="h" style="font-size:18px;color:${bad ? "var(--bad)" : "var(--ok)"}">${deg(v)}</div><div class="mut" style="font-size:12px">${hhmm(x.last.le)}${x.last.par ? " · " + esc(x.last.par) : ""}</div>` : ""}
      <span class="badge ${x.todo ? "b-warn" : "b-ok"}">${x.n}/${d.per}</span></div></div>`; }).join("");
  const due = d.tasks.filter(x => x.due), done = d.tasks.filter(x => !x.due);
  const taskRow = x => `<div class="row"><div class="grow"><div class="name">${esc(x.t.n)}</div><div class="meta">${esc(HYG_FREQ[x.t.f] ? HYG_FREQ[x.t.f][0] : "")}${x.last ? " · " + dmy(x.last.le) + (x.last.par ? " · " + esc(x.last.par) : "") : ""}</div></div>
    ${x.due ? `<button class="mini" data-net="${esc(x.t.id)}">Fait</button>` : `<span class="badge b-ok">✓</span>`}</div>`;
  const recs = hygR().filter(r => r.type === "recep").slice(0, 5);
  const sig = hygEq().length ? (hygSigOk() ? `<div class="card" style="display:flex;align-items:center;gap:10px;padding:10px 14px;margin-bottom:10px"><div class="grow">${TR("Relevés signés par")} <b>${esc(HYG_SIG.prenom)}</b></div><button class="mini" id="hygSigX" style="margin:0">Ce n'est pas moi</button></div>` : "") : "";
  const poste = hygPoste() ? `<div class="card" style="display:flex;align-items:center;gap:10px;padding:10px 14px;margin-bottom:10px;background:var(--card2)"><div class="grow"><b>📱 ${TR("Poste hygiène")}</b> · ${esc(ETAB ? ETAB.nom || S.bar || "" : S.bar || "")}</div><button class="mini" id="hygPosteX" style="margin:0">Quitter</button></div>` : "";
  el.innerHTML = `${poste}${sig}
    <div class="lbl"><span>Températures du jour</span><span class="mut">${d.per} relevé${d.per > 1 ? "s" : ""} par jour</span></div>
    <div class="card list">${tRows || `<div class="empty">Aucun équipement. Ajoutez-en dans les réglages d'hygiène.</div>`}</div>
    <div class="lbl"><span>Livraisons</span></div>
    <div class="card list">${recs.map(r => `<div class="row"><div class="grow"><div class="name">${esc(r.data.prod || r.data.cat || "Livraison")}</div><div class="meta">${dmy(r.le)} ${hhmm(r.le)}${r.data.four ? " · " + esc(r.data.four) : ""}${r.par ? " · " + esc(r.par) : ""}</div></div>
      <div style="text-align:right">${r.data.v != null && r.data.v !== "" ? `<div>${deg(r.data.v)}</div>` : ""}<span class="badge ${r.data.ok === false ? "b-bad" : "b-ok"}">${r.data.ok === false ? "Refusée" : "Acceptée"}</span></div></div>`).join("") || `<div class="empty">Aucune livraison contrôlée ces derniers jours.</div>`}</div>
    <button class="btn ghost" id="hygRec" style="margin-top:10px">🚚 Contrôler une livraison</button>
    ${hygHuileBlock(c)}
    ${hygRefBlock()}
    <div class="lbl"><span>Nettoyage</span></div>
    <div class="card list">${due.map(taskRow).join("")}${done.map(taskRow).join("") || ""}${d.tasks.length ? "" : `<div class="empty">Aucune tâche. Ajoutez-en dans les réglages d'hygiène.</div>`}</div>
    ${hygRegBlock()}
    <div class="lbl"><span>Contrôle sanitaire</span></div>
    ${hygPoste() ? "" : `<button class="btn" id="hygDossier">📄 Dossier pour le contrôle (PDF)</button>`}
    <button class="btn ghost" id="hygHist" style="margin-top:10px">Historique des relevés</button>
    ${hygBoss() ? `<button class="btn ghost" id="hygTeam" style="margin-top:10px">👥 Équipe qui signe les relevés${hygEq().length ? " (" + hygEq().length + ")" : ""}</button>
    <button class="btn ghost" id="hygPoste" style="margin-top:10px">📱 Mode tablette pour la cuisine</button>
    <button class="btn ghost" id="hygCfg" style="margin-top:10px">⚙️ Réglages d'hygiène</button>` : ""}
    <p class="tip" style="margin-top:14px">Ces enregistrements font partie de votre plan de maîtrise sanitaire. Ils ne remplacent pas la formation obligatoire à l'hygiène alimentaire.</p>`;
  el.querySelectorAll("[data-eq]").forEach(r => r.onclick = () => hygTempSheet(r.dataset.eq));
  el.querySelectorAll("[data-net]").forEach(b => b.onclick = async e => { e.stopPropagation(); const t = (c.taches || []).find(x => x.id === b.dataset.net);
    if (!await hygAskWho()) return;
    if (await act(() => hygAdd("net", {t: t.id, n: t.n}), "Nettoyage enregistré ✓")) renderHyg(); });
  $("hygRec").onclick = hygRecSheet; if ($("hygDossier")) $("hygDossier").onclick = hygDossierSheet; $("hygHist").onclick = hygHistSheet;
  if ($("hygCfg")) $("hygCfg").onclick = hygSetupSheet;
  if ($("hygTeam")) $("hygTeam").onclick = hygTeamSheet;
  if ($("hygPoste")) $("hygPoste").onclick = hygPosteOn;
  if ($("hygPosteX")) $("hygPosteX").onclick = hygPosteOff;
  if ($("hygSigX")) $("hygSigX").onclick = () => { hygSigEnd(); renderHyg(); };
  el.querySelectorAll("[data-frit]").forEach(b => b.onclick = () => hygHuileSheet(b.dataset.frit));
  el.querySelectorAll("[data-refin]").forEach(b => b.onclick = () => hygRefEnd(b.dataset.refin));
  if ($("hygRefGo")) $("hygRefGo").onclick = hygRefStart;
  el.querySelectorAll("[data-reg]").forEach(b => b.onclick = () => hygRegSheet(b.dataset.reg));
  hygTick();
}

// prénom de la personne qui signe (demandé une fois sur cet appareil)
let HYG_PAT = false;   // le patron signe sous son propre prénom sur son appareil
function hygAskWho() {
  if (hygEq().length && !(hygBoss() && HYG_PAT)) return hygSigOk() ? Promise.resolve(true) : hygPinSheet();
  if (hygPoste()) { toast(TR("Le patron doit d'abord ajouter l'équipe dans les réglages d'hygiène.")); return Promise.resolve(false); }
  if (hygWho()) return Promise.resolve(true);
  return new Promise(ok => {
    openSheet(`<h2 class="h">Qui fait les relevés ?</h2><div class="sub">Votre prénom apparaît sur chaque relevé, comme le demande le contrôle sanitaire. Il est gardé sur cet appareil.</div>
      <div class="field"><label for="hwN">Prénom</label><input id="hwN" autocomplete="given-name" maxlength="40"></div>
      <button class="btn" id="hwOk">Continuer</button>`, () => {
      $("hwN").focus();
      $("hwOk").onclick = () => { const n = $("hwN").value.trim(); if (!n) return toast("Indiquez votre prénom"); hygSetWho(n); closeSheet(); ok(true); };
    });
  });
}

// Choisir son prénom puis taper son code à 4 chiffres
function hygPinSheet() {
  return new Promise(done => {
    let who = null, pin = "", busy = false, fini = false;
    const end = v => { if (fini) return; fini = true; done(v); };
    const draw = () => {
      openSheet(!who ? `<h2 class="h">Qui fait le relevé ?</h2><div class="sub">Touchez votre prénom, puis tapez votre code à 4 chiffres.</div>
        <div class="hygWho">${hygEq().map(x => `<button class="btn ghost" data-w="${esc(x.id)}">${esc(x.prenom)}</button>`).join("")}</div>
        ${hygBoss() ? `<button class="link" id="hwPat" style="margin-top:14px">Je suis le patron : signer sous mon prénom</button>` : ""}`
      : `<h2 class="h">${esc(who.prenom)}</h2><div class="sub">Votre code à 4 chiffres</div>
        <div class="hygDots">${[0, 1, 2, 3].map(i => `<span class="${i < pin.length ? "on" : ""}"></span>`).join("")}</div>
        <div class="hygPad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-k="${n}">${n}</button>`).join("")}<button data-k="b" aria-label="Retour">‹</button><button data-k="0">0</button><button data-k="x" aria-label="Effacer">⌫</button></div>`, () => {
        document.querySelectorAll("[data-w]").forEach(b => b.onclick = () => { who = hygEq().find(x => String(x.id) === b.dataset.w); pin = ""; draw(); });
        if ($("hwPat")) $("hwPat").onclick = async () => { HYG_PAT = true; HYG_SIG = null; closeSheet(); end(await hygAskWho()); };
        document.querySelectorAll("[data-k]").forEach(b => b.onclick = async () => {
          if (busy) return; const k = b.dataset.k;
          if (k === "b") { who = null; pin = ""; return draw(); }
          if (k === "x") { pin = pin.slice(0, -1); return draw(); }
          if (pin.length >= 4) return; pin += k; draw();
          if (pin.length < 4) return;
          busy = true;
          try { const r = await hygPinCheck(who.id, pin);
            if (r && r.ok) { HYG_SIG = {id: who.id, prenom: r.prenom, pin, exp: Date.now() + HYG_SIG_MIN() * 6e4}; closeSheet(); end(true); renderHyg(); return; }
            toast(hygPinErr(r || {})); pin = ""; busy = false; draw();
          } catch (e) { busy = false; pin = ""; toast(frErr(e)); draw(); }
        });
      });
    };
    draw();
  });
}

/* ---------- Équipe qui signe (patron) ---------- */
function hygTeamSheet() {
  const all = S.hygEq || [];
  openSheet(`<h2 class="h">Équipe qui signe les relevés</h2><div class="sub">Chaque personne choisit son prénom et tape son code à 4 chiffres. Le contrôle sanitaire voit qui a fait chaque relevé.</div>
    <div class="card list">${all.map(x => `<div class="row"><div class="grow"><div class="name">${esc(x.prenom)}</div>${x.actif === false ? `<div class="meta">${TR("Désactivé")}</div>` : ""}</div>
      <button class="mini" data-tp="${esc(x.id)}" style="margin:0 6px 0 0">Nouveau code</button><button class="mini" data-tr="${esc(x.id)}" style="margin:0;background:var(--badT);color:var(--bad)">Retirer</button></div>`).join("") || `<div class="empty">Personne pour l'instant.</div>`}</div>
    <div class="lbl"><span>Ajouter une personne</span></div>
    <div class="field" style="display:grid;grid-template-columns:1fr 110px;gap:8px"><input id="htN" maxlength="40" placeholder="Prénom" aria-label="Prénom" autocomplete="off"><input id="htP" inputmode="numeric" maxlength="4" placeholder="Code" aria-label="Code à 4 chiffres" autocomplete="off" style="letter-spacing:4px"></div>
    <button class="btn" id="htAdd">Ajouter</button>
    <p class="tip" style="margin-top:12px">Donnez son code à chaque personne de vive voix. Après 5 codes faux, le prénom est bloqué 5 minutes.</p>`, () => {
    const pinOk = v => /^[0-9]{4}$/.test(v);
    $("htAdd").onclick = async () => {
      const n = $("htN").value.trim(), p = $("htP").value.trim();
      if (!n) return toast(TR("Indiquez le prénom")); if (!pinOk(p)) return toast(TR("Le code doit faire 4 chiffres"));
      if (await act(() => hygTeamSave(null, n, p), TR("Ajouté ✓"))) hygTeamSheet(); };
    document.querySelectorAll("[data-tp]").forEach(b => b.onclick = () => { const x = all.find(e => String(e.id) === b.dataset.tp);
      openSheet(`<h2 class="h">${esc(x ? x.prenom : "")}</h2><div class="sub">Nouveau code à 4 chiffres</div>
        <div class="field"><input id="htP2" inputmode="numeric" maxlength="4" autocomplete="off" aria-label="Code à 4 chiffres" style="letter-spacing:6px;font-size:22px;text-align:center"></div>
        <button class="btn" id="htOk">Changer le code</button><div class="gap"></div><button class="btn ghost" id="htBack">Retour</button>`, () => {
        $("htP2").focus(); $("htBack").onclick = hygTeamSheet;
        $("htOk").onclick = async () => { const p = $("htP2").value.trim(); if (!pinOk(p)) return toast(TR("Le code doit faire 4 chiffres"));
          if (await act(() => hygTeamSave(b.dataset.tp, null, p), TR("Code changé ✓"))) hygTeamSheet(); }; }); });
    document.querySelectorAll("[data-tr]").forEach(b => armBtn(b, "Confirmer", async () => { if (await act(() => hygTeamDel(b.dataset.tr), TR("Retiré"))) hygTeamSheet(); }));
  });
}
async function hygTeamSave(id, prenom, pin) { needEdit();
  if (cloud()) await q(sb.rpc("hyg_equipe_enregistrer", {p_etab: ETAB.id, p_id: id == null ? null : +id, p_prenom: prenom, p_pin: pin, p_actif: true}));
  else { const L = (S.opts.hygEqDemo = S.opts.hygEqDemo || []); if (id == null) L.push({id: hygId(), prenom, pin, actif: true}); else { const x = L.find(e => String(e.id) === String(id)); if (x && pin) x.pin = pin; } save(); }
  await hygEqLoad(); hygSigEnd();
}
async function hygTeamDel(id) { needEdit();
  if (cloud()) await q(sb.rpc("hyg_equipe_retirer", {p_etab: ETAB.id, p_id: +id}));
  else { S.opts.hygEqDemo = (S.opts.hygEqDemo || []).filter(e => String(e.id) !== String(id)); save(); }
  await hygEqLoad(); hygSigEnd();
}

/* ---------- Mode tablette (poste hygiène) ---------- */
function hygPosteOn() {
  if (!hygEq().length) { toast(TR("Ajoutez d'abord l'équipe qui signe les relevés.")); return hygTeamSheet(); }
  openSheet(`<h2 class="h">Mode tablette</h2><div class="sub">Cet appareil n'affichera plus que l'onglet Hygiène. Chaque relevé est signé avec un prénom et un code à 4 chiffres. Pour en sortir, il faudra le mot de passe du compte.</div>
    <button class="btn" id="hpGo">Verrouiller cet appareil sur l'Hygiène</button>`, () => {
    $("hpGo").onclick = () => { try { localStorage.setItem(HYG_POSTE, String(cloud() ? ETAB.id : "demo")); } catch (e) {} hygSigEnd(); closeSheet(); go("hyg"); toast(TR("Mode tablette activé")); };
  });
}
function hygPosteOff() {
  openSheet(`<h2 class="h">Quitter le mode tablette</h2><div class="sub">${cloud() ? esc(TR("Mot de passe du compte")) + " " + esc(ME && ME.email || "") : esc(TR("Version d'essai : aucun mot de passe."))}</div>
    ${cloud() ? `<div class="field"><input id="hpPw" type="password" autocomplete="current-password" aria-label="Mot de passe"></div>` : ""}
    <button class="btn" id="hpOff">Quitter le mode tablette</button>`, () => {
    $("hpOff").onclick = async () => {
      if (cloud()) { const pw = $("hpPw").value; if (!pw) return toast(TR("Mot de passe du compte"));
        const {error} = await sb.auth.signInWithPassword({email: ME.email, password: pw}); if (error) return toast(TR("Mot de passe incorrect")); }
      try { localStorage.removeItem(HYG_POSTE); } catch (e) {} hygSigEnd(); closeSheet(); go(isBarman() ? "hyg" : "home"); toast(TR("Mode tablette désactivé"));
    };
  });
}

/* ---------- Relevé de température ---------- */
async function hygTempSheet(eqId) {
  const c = hygCfg(), eq = (c.eq || []).find(x => x.id === eqId); if (!eq) return;
  if (!await hygAskWho()) return;
  const last = hygR().filter(r => r.type === "temp" && r.data.eq === eq.id).slice(0, 6);
  openSheet(`<h2 class="h">${esc(eq.n)}</h2><div class="sub">Température attendue : ${esc(hygRange(eq))}</div>
    <div class="field"><label for="htV">Température relevée (°C)</label><input id="htV" inputmode="decimal" style="font-size:28px;text-align:center" placeholder="${eq.t === "neg" ? "-18" : eq.t === "chaud" ? "65" : "3"}"></div>
    <div id="htOut" hidden><div class="card" style="border-color:var(--bad)"><div class="name" style="color:var(--bad)">Température hors limite</div><div class="meta" style="white-space:normal">Notez ce que vous avez fait : c'est l'action corrective demandée par le contrôle sanitaire.</div>
      <div class="field" style="margin-top:10px"><label for="htA">Action</label><select id="htA">${opts(HYG_ACTIONS.map(a => [a, a]), "")}</select></div>
      <div class="field"><label for="htN">Précision (facultatif)</label><input id="htN" maxlength="160"></div></div></div>
    <button class="btn" id="htOk">Enregistrer</button>
    ${last.length ? `<div class="lbl" style="margin-top:16px"><span>Derniers relevés</span></div><div class="card list">${last.map(r => `<div class="row"><div class="grow"><div class="name">${deg(r.data.v)}</div><div class="meta">${dmy(r.le)} ${hhmm(r.le)}${r.par ? " · " + esc(r.par) : ""}${r.data.action ? " · " + esc(r.data.action) : ""}</div></div>${r.alerte ? `<span class="badge b-bad">Hors limite</span>` : ""}</div>`).join("")}</div>` : ""}`, () => {
    const upd = () => { const v = $("htV").value.trim(); $("htOut").hidden = !(v && hygOut(eq, v)); };
    $("htV").oninput = upd; $("htV").focus();
    $("htOk").onclick = async () => {
      const raw = $("htV").value.trim(); if (!raw || !isFinite(parseFloat(raw.replace(",", ".")))) return toast("Indiquez la température");
      const v = num(raw), out = hygOut(eq, v), data = {eq: eq.id, n: eq.n, v, min: eq.min, max: eq.max};
      if (out) { data.action = $("htA").value; data.note = $("htN").value.trim(); }
      if (await act(() => hygAdd("temp", data, out), out ? "Relevé enregistré avec son action" : "Relevé enregistré ✓")) { closeSheet(); renderHyg(); }
    };
  });
}

/* ---------- Contrôle à réception ---------- */
async function hygRecSheet() {
  if (!await hygAskWho()) return;
  const fours = (S.fours || []).map(f => f.n || f.nom).filter(Boolean);
  openSheet(`<h2 class="h">Contrôler une livraison</h2><div class="sub">Température, emballage, dates et étiquette, au moment où le livreur est là.</div>
    <div class="field"><label for="hrF">Fournisseur</label><input id="hrF" list="hrFl" maxlength="80"><datalist id="hrFl">${fours.map(f => `<option value="${esc(f)}">`).join("")}</datalist></div>
    <div class="field"><label for="hrC">Type de produit</label><select id="hrC">${opts(HYG_REC.map((x, i) => [i, x[1] == null ? x[0] : `${x[0]} (${deg(x[1])} max.)`]), 2)}</select></div>
    <div class="field"><label for="hrP">Produit (facultatif)</label><input id="hrP" maxlength="80" placeholder="Ex. : bavette, saumon, crème…"></div>
    <div class="field" id="hrVf"><label for="hrV">Température du produit (°C)</label><input id="hrV" inputmode="decimal"></div>
    <label class="sw" style="margin:6px 0 10px"><input type="checkbox" id="hrE" checked><span><b>Emballage en bon état</b><small>Ni déchiré, ni gonflé, ni ouvert</small></span></label>
    <label class="sw" style="margin:0 0 10px"><input type="checkbox" id="hrD" checked><span><b>Dates limites correctes</b><small>DLC ou DDM assez longues pour votre utilisation</small></span></label>
    <div class="field"><label for="hrPh">Photo de l'étiquette (traçabilité)</label><input id="hrPh" type="file" accept="image/*" capture="environment"></div>
    <div id="hrW" class="card" hidden style="border-color:var(--bad)"><div class="name" style="color:var(--bad)" id="hrWt"></div><div class="meta" style="white-space:normal">Vous pouvez refuser la marchandise. Notez ce que vous avez fait.</div>
      <div class="field" style="margin-top:10px"><label for="hrN">Action</label><input id="hrN" maxlength="160" placeholder="Ex. : refusé, repris par le livreur"></div></div>
    <div class="seg" id="hrOk" style="margin-top:10px"><button data-v="1" class="on">Acceptée</button><button data-v="0">Refusée</button></div>
    <button class="btn" id="hrSave">Enregistrer</button>`, () => {
    let ok = true;
    const segs = $("hrOk").querySelectorAll("button");
    segs.forEach(b => b.onclick = () => { ok = b.dataset.v === "1"; segs.forEach(x => x.classList.toggle("on", x === b)); });
    const check = () => {
      const cat = HYG_REC[+$("hrC").value], v = $("hrV").value.trim(), pb = [];
      $("hrVf").hidden = cat[1] == null;
      if (cat[1] != null && v && num(v) > cat[1] + (cat[1] < 0 ? 3 : 0)) pb.push(`Température trop haute (${deg(cat[1])} max.)`);
      if (!$("hrE").checked) pb.push("Emballage abîmé"); if (!$("hrD").checked) pb.push("Dates limites à revoir");
      $("hrW").hidden = !pb.length; $("hrWt").textContent = pb.join(" · ");
      return pb;
    };
    ["hrC", "hrV", "hrE", "hrD"].forEach(id => { $(id).oninput = check; $(id).onchange = check; }); check();
    $("hrSave").onclick = async () => {
      const cat = HYG_REC[+$("hrC").value], v = $("hrV").value.trim(), pb = check();
      if (cat[1] != null && !v) return toast("Indiquez la température du produit");
      $("hrSave").classList.add("busy");
      let photo = null;
      try { photo = await hygPhoto($("hrPh").files[0]); } catch (e) { toast("Photo non enregistrée : " + frErr(e)); }
      const data = {four: $("hrF").value.trim(), cat: cat[0], max: cat[1], prod: $("hrP").value.trim(), v: cat[1] == null ? null : num(v),
        emb: $("hrE").checked, dates: $("hrD").checked, ok, pb, action: $("hrN").value.trim(), photo};
      if (await act(() => hygAdd("recep", data, pb.length > 0 || !ok), ok ? "Livraison enregistrée ✓" : "Refus enregistré")) { closeSheet(); renderHyg(); }
      else $("hrSave").classList.remove("busy");
    };
  });
}

/* ---------- Mise en route et réglages (patron) ---------- */
function hygSetupSheet() {
  const c0 = hygCfg();
  let eq = c0 ? (c0.eq || []).map(x => ({...x})) : HYG_EQ_DEF.map(([n, t]) => ({id: hygId(), n: TR(n), t, min: HYG_EQ_T[t][1], max: HYG_EQ_T[t][2]}));
  let ta = c0 ? (c0.taches || []).map(x => ({...x})) : HYG_TASKS_DEF.map(([n, f]) => ({id: hygId(), n: TR(n), f}));
  let per = c0 ? num(c0.parJour) || 2 : 2;
  let fr = c0 ? (c0.frit || []).map(x => ({...x})) : [{id: hygId(), n: TR("Friteuse")}];
  const draw = () => {
    openSheet(`<h2 class="h">Réglages d'hygiène</h2><div class="sub">Les températures proposées suivent la réglementation française. Adaptez-les à vos produits si leur étiquette est plus stricte.</div>
      <div class="lbl"><span>Frigos, congélateurs, maintien au chaud</span></div>
      ${eq.map((e, i) => `<div class="card" style="padding:12px 14px;margin-bottom:8px"><div class="field" style="display:flex;gap:8px;align-items:center"><input data-en="${i}" value="${esc(e.n)}" maxlength="50" aria-label="Nom"><button class="mini" data-edel="${i}" style="background:var(--badT);color:var(--bad);margin:0" aria-label="Retirer">✕</button></div>
        <div class="field" style="display:grid;grid-template-columns:1fr 78px 78px;gap:8px;margin:0"><select data-et="${i}">${opts(Object.entries(HYG_EQ_T).map(([k, v]) => [k, v[0]]), e.t)}</select>
        <input data-emin="${i}" inputmode="decimal" value="${e.min ?? ""}" placeholder="min °C" aria-label="min °C"><input data-emax="${i}" inputmode="decimal" value="${e.max ?? ""}" placeholder="max °C" aria-label="max °C"></div></div>`).join("")}
      <button class="btn ghost" id="hsEq" style="margin-top:8px">+ Ajouter un équipement</button>
      <div class="field" style="margin-top:12px"><label for="hsP">Relevés de température par jour</label><select id="hsP">${opts([[1, "1 (le matin)"], [2, "2 (matin et soir)"], [3, "3"]], per)}</select></div>
      <div class="lbl"><span>Friteuses</span></div>
      ${fr.map((f, i) => `<div class="field" style="display:grid;grid-template-columns:1fr auto;gap:8px;align-items:center;margin-bottom:8px"><input data-fn="${i}" value="${esc(f.n)}" maxlength="50" aria-label="Friteuse"><button class="mini" data-fdel="${i}" style="background:var(--badT);color:var(--bad);margin:0" aria-label="Retirer">✕</button></div>`).join("") || `<div class="mut" style="margin-bottom:8px">Aucune friteuse.</div>`}
      <button class="btn ghost" id="hsFr" style="margin-top:0">+ Ajouter une friteuse</button>
      <div class="lbl"><span>Plan de nettoyage</span></div>
      ${ta.map((t, i) => `<div class="field" style="display:grid;grid-template-columns:1fr 130px auto;gap:8px;align-items:center;margin-bottom:8px"><input data-tn="${i}" value="${esc(t.n)}" maxlength="60" aria-label="Tâche"><select data-tf="${i}">${opts(Object.entries(HYG_FREQ).map(([k, v]) => [k, v[0]]), t.f)}</select>
        <button class="mini" data-tdel="${i}" style="background:var(--badT);color:var(--bad);margin:0" aria-label="Retirer">✕</button></div>`).join("")}
      <button class="btn ghost" id="hsTa" style="margin-top:8px">+ Ajouter une tâche</button>
      <button class="btn" id="hsSave" style="margin-top:16px">Enregistrer</button>`, () => {
      const read = () => {
        eq.forEach((e, i) => { e.n = document.querySelector(`[data-en="${i}"]`).value.trim() || e.n; e.t = document.querySelector(`[data-et="${i}"]`).value;
          const mn = document.querySelector(`[data-emin="${i}"]`).value.trim(), mx = document.querySelector(`[data-emax="${i}"]`).value.trim();
          e.min = mn === "" ? null : num(mn); e.max = mx === "" ? null : num(mx); });
        ta.forEach((t, i) => { t.n = document.querySelector(`[data-tn="${i}"]`).value.trim() || t.n; t.f = document.querySelector(`[data-tf="${i}"]`).value; });
        per = num($("hsP").value) || 2;
        fr.forEach((f, i) => { f.n = document.querySelector(`[data-fn="${i}"]`).value.trim() || f.n; });
      };
      document.querySelectorAll("[data-fdel]").forEach(b => b.onclick = () => { read(); fr.splice(+b.dataset.fdel, 1); draw(); });
      $("hsFr").onclick = () => { read(); fr.push({id: hygId(), n: TR("Friteuse") + (fr.length ? " " + (fr.length + 1) : "")}); draw(); };
      document.querySelectorAll("[data-et]").forEach(s => s.onchange = () => { read(); const e = eq[+s.dataset.et]; e.min = HYG_EQ_T[e.t][1]; e.max = HYG_EQ_T[e.t][2]; draw(); });
      document.querySelectorAll("[data-edel]").forEach(b => b.onclick = () => { read(); eq.splice(+b.dataset.edel, 1); draw(); });
      document.querySelectorAll("[data-tdel]").forEach(b => b.onclick = () => { read(); ta.splice(+b.dataset.tdel, 1); draw(); });
      $("hsEq").onclick = () => { read(); eq.push({id: hygId(), n: TR("Réfrigérateur"), t: "pos", min: 0, max: 3}); draw(); };
      $("hsTa").onclick = () => { read(); ta.push({id: hygId(), n: TR("Nouvelle tâche"), f: "j"}); draw(); };
      $("hsSave").onclick = async () => { read();
        if (await act(() => hygSaveCfg({eq: eq.filter(e => e.n), taches: ta.filter(t => t.n), parJour: per, frit: fr.filter(f => f.n)}), "Réglages d'hygiène enregistrés ✓")) { closeSheet(); go("hyg"); } };
    });
  };
  draw();
}

/* ---------- Huile de friture ---------- */
function hygHuileBlock(c) {
  const fr = c.frit || []; if (!fr.length) return "";
  const rows = fr.map(f => {
    const L = hygR().filter(r => r.type === "huile" && r.data.f === f.id), last = L[0], ch = L.find(r => r.data.dec === "change");
    const pc = last && last.data.pc != null && last.data.pc !== "" ? num(last.data.pc) : null;
    const cl = pc == null ? "" : pc >= HYG_HUILE_MAX ? "b-bad" : pc >= 20 ? "b-warn" : "b-ok";
    return `<div class="row"><div class="grow"><div class="name">${esc(f.n)}</div><div class="meta">${last ? TR("Dernier test") + " : " + dmy(last.le) + (last.par ? " · " + esc(last.par) : "") : TR("Pas encore testée")}${ch ? " · " + TR("changée le") + " " + dmy(ch.le) : ""}</div></div>
      ${pc != null ? `<span class="badge ${cl}" style="margin-right:8px">${pc} %</span>` : ""}<button class="mini" data-frit="${esc(f.id)}" style="margin:0">Tester</button></div>`; }).join("");
  return `<div class="lbl"><span>Huile de friture</span><span class="mut">25 % max.</span></div><div class="card list">${rows}</div>`;
}
async function hygHuileSheet(fid) {
  const c = hygCfg(), f = (c.frit || []).find(x => x.id === fid); if (!f) return;
  if (!await hygAskWho()) return;
  let dec = "garde";
  openSheet(`<h2 class="h">${esc(f.n)}</h2><div class="sub">Au-delà de 25 % de composés polaires, l'huile est impropre à la consommation et doit être changée (décret n° 2008-184).</div>
    <div class="field"><label for="hhP">Composés polaires (%)</label><input id="hhP" inputmode="decimal" style="font-size:28px;text-align:center" placeholder="18"><small class="mut">Lu sur le testeur ou la bandelette. Laissez vide si vous n'avez pas de testeur.</small></div>
    <label class="sw" style="margin:6px 0 10px"><input type="checkbox" id="hhA" checked><span><b>Aspect normal</b><small>Ni trop foncée, ni odeur âcre, ni fumée, ni mousse</small></span></label>
    <div class="seg" id="hhD">${Object.entries(HYG_HUILE_DEC).map(([k, v]) => `<button data-v="${k}" class="${k === dec ? "on" : ""}">${{garde: "Gardée", filtre: "Filtrée", change: "Changée"}[k]}</button>`).join("")}</div>
    <div id="hhW" class="card" hidden style="border-color:var(--bad);margin-top:10px"><div class="name" style="color:var(--bad)" id="hhWt"></div></div>
    <button class="btn" id="hhOk" style="margin-top:12px">Enregistrer</button>`, () => {
    const segs = $("hhD").querySelectorAll("button");
    const check = () => {
      const v = $("hhP").value.trim(), pc = v === "" ? null : num(v), w = [];
      if (pc != null && pc > HYG_HUILE_MAX && dec !== "change") w.push(TR("Plus de 25 % : l'huile doit être changée."));
      else if (!$("hhA").checked && dec !== "change") w.push(TR("Aspect anormal : pensez à changer l'huile."));
      $("hhW").hidden = !w.length; $("hhWt").textContent = w.join(" "); return pc;
    };
    segs.forEach(b => b.onclick = () => { dec = b.dataset.v; segs.forEach(x => x.classList.toggle("on", x === b)); check(); });
    $("hhP").oninput = check; $("hhA").onchange = check;
    $("hhOk").onclick = async () => {
      const pc = check(); if (pc != null && (!isFinite(pc) || pc < 0 || pc > 60)) return toast(TR("Indiquez un pourcentage entre 0 et 60"));
      if (pc != null && pc > HYG_HUILE_MAX && dec !== "change") return toast(TR("Plus de 25 % : l'huile doit être changée."));
      const aspect = $("hhA").checked, data = {f: f.id, n: f.n, pc, aspect, dec};
      if (await act(() => hygAdd("huile", data, (pc != null && pc > HYG_HUILE_MAX) || !aspect), dec === "change" ? TR("Changement d'huile enregistré ✓") : TR("Test d'huile enregistré ✓"))) { closeSheet(); renderHyg(); }
    };
  });
}

/* ---------- Refroidissement rapide ---------- */
const hygRefOpen = () => { const R = hygR().filter(r => r.type === "refroid"), done = new Set(R.filter(r => r.data.etape === "fin").map(r => String(r.data.ref)));
  return R.filter(r => r.data.etape === "debut" && !done.has(String(r.id)) && Date.now() - new Date(r.data.t0 || r.le) < 864e5); };
function hygRefBlock() {
  const L = hygRefOpen();
  const rows = L.map(r => `<div class="row"><div class="grow"><div class="name">${esc(r.data.prod)}</div><div class="meta">${TR("Début")} ${hhmm(r.data.t0)} · ${deg(r.data.v)}${r.par ? " · " + esc(r.par) : ""}</div></div>
    <span class="badge" data-t0="${esc(r.data.t0)}" style="margin-right:8px"></span><button class="mini" data-refin="${esc(r.id)}" style="margin:0">Terminer</button></div>`).join("");
  return `<div class="lbl"><span>Refroidissement rapide</span><span class="mut">63 °C → 10 °C en 2 h</span></div>
    ${rows ? `<div class="card list">${rows}</div>` : ""}<button class="btn ghost" id="hygRefGo" style="margin-top:${rows ? 10 : 0}px">❄️ Démarrer un refroidissement</button>`;
}
let hygTimer = null;
function hygTick() {   // met à jour les minuteurs de refroidissement sans redessiner la page
  clearInterval(hygTimer);
  const upd = () => { const els = document.querySelectorAll("#hygBody [data-t0]"); if (!els.length || view !== "hyg") { clearInterval(hygTimer); return; }
    els.forEach(e => { const m = (Date.now() - new Date(e.dataset.t0)) / 6e4, left = HYG_REF_MIN - m;
      e.textContent = left > 0 ? TR("reste") + " " + dur(left) : TR("dépassé de") + " " + dur(-left);
      e.className = "badge " + (left <= 0 ? "b-bad" : left < 30 ? "b-warn" : "b-ok"); }); };
  upd(); hygTimer = setInterval(upd, 30000);
}
const hhmmVal = d => { const x = new Date(d); return String(x.getHours()).padStart(2, "0") + ":" + String(x.getMinutes()).padStart(2, "0"); };
async function hygRefStart() {
  if (!await hygAskWho()) return;
  openSheet(`<h2 class="h">Démarrer un refroidissement</h2><div class="sub">À la sortie de cuisson, avant de mettre en cellule ou au froid. Le produit doit passer sous 10 °C à cœur en moins de 2 heures.</div>
    <div class="field"><label for="hfP">Produit</label><input id="hfP" maxlength="80" placeholder="Ex. : sauce bolognaise, riz, blanquette"></div>
    <div class="field" style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><div><label for="hfV">Température à cœur (°C)</label><input id="hfV" inputmode="decimal" placeholder="70"></div><div><label for="hfT">Heure de début</label><input id="hfT" type="time" value="${hhmmVal(new Date())}"></div></div>
    <button class="btn" id="hfOk">Démarrer</button>`, () => {
    $("hfP").focus();
    $("hfOk").onclick = async () => {
      const prod = $("hfP").value.trim(), v = $("hfV").value.trim(); if (!prod) return toast(TR("Indiquez le produit")); if (!v) return toast(TR("Indiquez la température"));
      const [h, m] = ($("hfT").value || hhmmVal(new Date())).split(":").map(Number), t0 = new Date(); t0.setHours(h, m, 0, 0); if (t0 > new Date()) t0.setDate(t0.getDate() - 1);
      if (await act(() => hygAdd("refroid", {etape: "debut", prod, v: num(v), t0: t0.toISOString()}, false), TR("Refroidissement démarré ✓"))) { closeSheet(); renderHyg(); }
    };
  });
}
async function hygRefEnd(id) {
  const d = hygR().find(r => String(r.id) === String(id)); if (!d) return;
  if (!await hygAskWho()) return;
  openSheet(`<h2 class="h">${esc(d.data.prod)}</h2><div class="sub">${TR("Début")} ${hhmm(d.data.t0)} · ${deg(d.data.v)}. Mesurez la température à cœur maintenant.</div>
    <div class="field"><label for="heV">Température à cœur (°C)</label><input id="heV" inputmode="decimal" style="font-size:28px;text-align:center" placeholder="8"></div>
    <div id="heW" hidden><div class="card" style="border-color:var(--bad)"><div class="name" style="color:var(--bad)" id="heWt"></div><div class="meta" style="white-space:normal">Notez ce que vous avez fait du produit.</div>
      <div class="field" style="margin-top:10px"><label for="heA">Action</label><select id="heA">${opts(HYG_REF_ACT.map(a => [a, a]), "")}</select></div>
      <div class="field"><label for="heN">Précision (facultatif)</label><input id="heN" maxlength="160"></div></div></div>
    <button class="btn" id="heOk">Enregistrer la fin</button>`, () => {
    const mins = () => (Date.now() - new Date(d.data.t0)) / 6e4;
    const check = () => { const v = $("heV").value.trim(), w = [];
      if (v && num(v) >= 10) w.push(TR("Encore 10 °C ou plus à cœur")); if (mins() > HYG_REF_MIN) w.push(TR("Plus de 2 heures") + " (" + dur(mins()) + ")");
      $("heW").hidden = !w.length; $("heWt").textContent = w.join(" · "); return w.length === 0; };
    $("heV").oninput = check; $("heV").focus(); check();
    $("heOk").onclick = async () => {
      const v = $("heV").value.trim(); if (!v || !isFinite(parseFloat(v.replace(",", ".")))) return toast(TR("Indiquez la température"));
      const ok = check(), data = {etape: "fin", ref: d.id, prod: d.data.prod, v0: d.data.v, t0: d.data.t0, v: num(v), min: Math.round(mins())};
      if (!ok) { data.action = $("heA").value; data.note = $("heN").value.trim(); }
      if (await act(() => hygAdd("refroid", data, !ok), ok ? TR("Refroidissement conforme ✓") : TR("Enregistré avec son action"))) { closeSheet(); renderHyg(); }
    };
  });
}

/* ---------- Registres : formation, nuisibles, non-conformités ---------- */
function hygRegBlock() {
  const R = hygR(), F = R.filter(r => r.type === "formation"), NU = R.filter(r => r.type === "nuisible"), NC = R.filter(r => r.type === "nc");
  const f14 = F.some(r => /14 h/.test(r.data.titre || ""));
  const row = (k, name, meta, badge) => `<div class="row tap" data-reg="${k}"><div class="grow"><div class="name">${name}</div><div class="meta" style="white-space:normal">${meta}</div></div>${badge || ""}<div class="mut">＋</div></div>`;
  return `<div class="lbl"><span>Registres</span></div><div class="card list">
    ${row("formation", TR("Formation à l'hygiène"), F.length ? `${F.length} ${TR(F.length > 1 ? "attestations" : "attestation")} · ${esc(F.slice(0, 3).map(r => r.data.qui).filter(Boolean).join(", "))}` : TR("Au moins une personne formée (14 h) est obligatoire en restauration commerciale."), f14 ? `<span class="badge b-ok" style="margin-right:8px">✓</span>` : `<span class="badge b-warn" style="margin-right:8px">${TR("À ajouter")}</span>`)}
    ${row("nuisible", TR("Lutte contre les nuisibles"), NU.length ? `${TR("Dernière visite")} : ${dmy(NU[0].data.date || NU[0].le)}${NU[0].data.soc ? " · " + esc(NU[0].data.soc) : ""}` : TR("Visites de la société de dératisation et désinsectisation."), NU.some(r => r.data.traces && Date.now() - new Date(r.le) < 30 * 864e5) ? `<span class="badge b-bad" style="margin-right:8px">${TR("Traces")}</span>` : "")}
    ${row("nc", TR("Non-conformités"), NC.length ? `${NC.length} ${TR(NC.length > 1 ? "enregistrées ces 35 derniers jours" : "enregistrée ces 35 derniers jours")}` : TR("Un problème constaté et ce que vous avez fait : panne, produit douteux, plainte…"), "")}
  </div>`;
}
async function hygRegSheet(kind) {
  if (!await hygAskWho()) return;
  const today = new Date().toISOString().slice(0, 10);
  const body = kind === "formation" ? `<h2 class="h">Formation à l'hygiène</h2><div class="sub">Gardez la trace des formations et la photo de chaque attestation.</div>
      <div class="field"><label for="hgQ">Personne formée</label><input id="hgQ" maxlength="60"></div>
      <div class="field"><label for="hgT">Formation</label><select id="hgT">${opts(HYG_FORM.map(x => [x, x]), HYG_FORM[0])}</select></div>
      <div class="field"><label for="hgO">Organisme (facultatif)</label><input id="hgO" maxlength="80"></div>
      <div class="field"><label for="hgD">Date</label><input id="hgD" type="date" value="${today}" max="${today}"></div>
      <div class="field"><label for="hgPh">Photo de l'attestation</label><input id="hgPh" type="file" accept="image/*" capture="environment"></div>`
    : kind === "nuisible" ? `<h2 class="h">Visite nuisibles</h2><div class="sub">Passage de la société de dératisation et désinsectisation, ou contrôle fait par vous.</div>
      <div class="field"><label for="hgS">Entreprise (facultatif)</label><input id="hgS" maxlength="80"></div>
      <div class="field"><label for="hgD">Date</label><input id="hgD" type="date" value="${today}" max="${today}"></div>
      <label class="sw" style="margin:6px 0 10px"><input type="checkbox" id="hgTr"><span><b>Traces de nuisibles constatées</b><small>Rongeurs, insectes, déjections…</small></span></label>
      <div class="field"><label for="hgB">Observations et actions</label><textarea id="hgB" maxlength="400" rows="3"></textarea></div>
      <div class="field"><label for="hgPh">Photo du rapport de visite</label><input id="hgPh" type="file" accept="image/*" capture="environment"></div>`
    : `<h2 class="h">Non-conformité</h2><div class="sub">Ce qui s'est passé et ce que vous avez fait. Le contrôle sanitaire regarde surtout les actions.</div>
      <div class="field"><label for="hgB">Problème constaté</label><textarea id="hgB" maxlength="400" rows="3" placeholder="Ex. : panne du congélateur pendant la nuit"></textarea></div>
      <div class="field"><label for="hgA">Action corrective</label><textarea id="hgA" maxlength="400" rows="2" placeholder="Ex. : produits jetés, technicien appelé"></textarea></div>`;
  openSheet(body + `<button class="btn" id="hgOk">Enregistrer</button>`, () => {
    $("hgOk").onclick = async () => {
      let data, alerte = false;
      if (kind === "formation") { const qui = $("hgQ").value.trim(); if (!qui) return toast(TR("Indiquez le prénom"));
        data = {qui, titre: $("hgT").value, org: $("hgO").value.trim(), date: $("hgD").value || today}; }
      else if (kind === "nuisible") { data = {soc: $("hgS").value.trim(), date: $("hgD").value || today, traces: $("hgTr").checked, obs: $("hgB").value.trim()}; alerte = data.traces; }
      else { const desc = $("hgB").value.trim(); if (!desc) return toast(TR("Décrivez le problème")); data = {desc, action: $("hgA").value.trim()}; alerte = true; }
      $("hgOk").classList.add("busy");
      if ($("hgPh")) try { data.photo = await hygPhoto($("hgPh").files[0]); } catch (e) { toast(TR("Photo non enregistrée") + " : " + frErr(e)); }
      if (await act(() => hygAdd(kind, data, alerte), TR("Ajouté au registre ✓"))) { closeSheet(); renderHyg(); } else $("hgOk").classList.remove("busy");
    };
  });
}

/* ---------- Historique ---------- */
const HYG_TYPES = {temp: "Température", recep: "Livraison", net: "Nettoyage", huile: "Huile de friture", refroid: "Refroidissement", formation: "Formation", nuisible: "Nuisibles", nc: "Non-conformité"};
function hygLine(r) {
  const d = r.data || {};
  if (r.type === "temp") return `${TR(d.n)} : ${deg(d.v)}${d.action ? " — " + TR(d.action) + (d.note ? " (" + d.note + ")" : "") : ""}`;
  if (r.type === "recep") return `${d.prod || TR(d.cat)}${d.four ? " · " + d.four : ""}${d.v != null ? " · " + deg(d.v) : ""} · ${TR(d.ok === false ? "refusée" : "acceptée")}${d.pb && d.pb.length ? " — " + d.pb.map(TR).join(", ") : ""}${d.action ? " — " + d.action : ""}`;
  if (r.type === "net") return TR(d.n || "");
  if (r.type === "huile") return `${TR(d.n || "")} : ${d.pc != null && d.pc !== "" ? d.pc + " %" : "—"} · ${TR(HYG_HUILE_DEC[d.dec] || "")}${d.aspect === false ? " — " + TR("aspect anormal") : ""}`;
  if (r.type === "refroid") return d.etape === "debut" ? `${d.prod} : ${TR("début")} ${deg(d.v)}` : `${d.prod} : ${deg(d.v0)} → ${deg(d.v)} ${TR("en")} ${dur(d.min)}${d.action ? " — " + TR(d.action) + (d.note ? " (" + d.note + ")" : "") : ""}`;
  if (r.type === "formation") return `${d.qui || ""} : ${TR(d.titre || "")}${d.org ? " · " + d.org : ""}`;
  if (r.type === "nuisible") return `${d.soc || TR("Visite")}${d.traces ? " — " + TR("traces constatées") : ""}${d.obs ? " — " + d.obs : ""}`;
  if (r.type === "nc") return `${d.desc || ""}${d.action ? " — " + d.action : ""}`;
  return d.n || d.note || "";
}
function hygHistSheet() {
  const list = hygR().slice(0, 120);
  openSheet(`<h2 class="h">Historique des relevés</h2><div class="sub">Les 35 derniers jours. Le dossier PDF couvre jusqu'à 6 mois.</div>
    <div class="card list">${list.map(r => `<div class="row"><div class="grow"><div class="name" style="font-size:14px">${esc(hygLine(r))}</div><div class="meta">${esc(TR(HYG_TYPES[r.type] || r.type))} · ${dmy(r.le)} ${hhmm(r.le)}${r.par ? " · " + esc(r.par) : ""}</div></div>
      ${r.data && r.data.photo ? `<button class="mini" data-hph="${esc(r.id)}" style="background:var(--card2);color:inherit;margin-right:6px" aria-label="Photo">📷</button>` : ""}${r.alerte ? `<span class="badge b-bad">Alerte</span>` : ""}${hygBoss() ? `<button class="mini" data-hdel="${esc(r.id)}" style="background:var(--badT);color:var(--bad)">Retirer</button>` : ""}</div>`).join("") || `<div class="empty">Aucun relevé pour l'instant.</div>`}</div>`, () => {
    document.querySelectorAll("[data-hdel]").forEach(b => armBtn(b, "Confirmer", async () => { if (await act(() => hygDel(b.dataset.hdel), "Relevé retiré")) hygHistSheet(); }));
    document.querySelectorAll("[data-hph]").forEach(b => b.onclick = async () => { const r = hygR().find(x => String(x.id) === b.dataset.hph), u = r && await hygPhotoUrl(r.data.photo);
      if (!u) return toast(TR("Photo introuvable"));
      openSheet(`<h2 class="h">${esc(TR(HYG_TYPES[r.type] || ""))}</h2><div class="sub">${esc(hygLine(r))} · ${dmy(r.le)}</div><img src="${esc(u)}" alt="" style="width:100%;border-radius:12px"><div class="gap"></div><button class="btn ghost" id="hphB">Retour</button>`, () => { $("hphB").onclick = hygHistSheet; }); });
  });
}

/* ---------- Dossier pour le contrôle sanitaire ---------- */
function hygDossierSheet() {
  openSheet(`<h2 class="h">Dossier pour le contrôle</h2><div class="sub">Tous vos relevés, avec la date, l'heure et la personne, à montrer à l'inspecteur ou à imprimer.</div>
    <div class="field"><label for="hdP">Période</label><select id="hdP">${opts([[1, "Le dernier mois"], [3, "Les 3 derniers mois"], [6, "Les 6 derniers mois"]], 3)}</select></div>
    <button class="btn" id="hdGo">🖨️ Imprimer ou enregistrer en PDF</button>`, () => {
    $("hdGo").onclick = async () => {
      $("hdGo").classList.add("busy");
      const m = num($("hdP").value) || 3, from = new Date(); from.setMonth(from.getMonth() - m);
      let recs = hygR();
      if (cloud()) try { const r = await q(sb.from("hygiene").select("type,le,par_nom,data,alerte").eq("etab_id", ETAB.id).gte("le", from.toISOString()).order("le").limit(10000));
        recs = r.map(x => ({type: x.type, le: x.le, par: x.par_nom || "", data: x.data || {}, alerte: x.alerte})); } catch (e) { toast(frErr(e)); }
      else recs = recs.filter(r => new Date(r.le) >= from).slice().reverse();
      $("hdGo").classList.remove("busy");
      const c = hygCfg() || {}, tbl = (title, rows, head) => rows.length ? `<h3>${title}</h3><table><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>` : "";
      if (cloud()) try { const f = await q(sb.from("hygiene").select("type,le,par_nom,data,alerte").eq("etab_id", ETAB.id).eq("type", "formation").lt("le", from.toISOString()).order("le").limit(300));
        recs = f.map(x => ({type: x.type, le: x.le, par: x.par_nom || "", data: x.data || {}, alerte: x.alerte})).concat(recs); } catch (e) {}
      else recs = hygR().filter(r => r.type === "formation" && new Date(r.le) < from).reverse().concat(recs);
      const T = recs.filter(r => r.type === "temp"), R = recs.filter(r => r.type === "recep"), N = recs.filter(r => r.type === "net"), A = recs.filter(r => r.alerte);
      const H = recs.filter(r => r.type === "huile"), RF = recs.filter(r => r.type === "refroid" && r.data.etape === "fin"), F = recs.filter(r => r.type === "formation"), NU = recs.filter(r => r.type === "nuisible");
      const td = s => `<td>${esc(s ?? "")}</td>`;
      const html = `<h1>${esc(S.bar || "Établissement")} : plan de maîtrise sanitaire</h1>
        <p>${TR("Période")} : ${dmy(from)} – ${dmy(new Date())}</p><p>${TR("Équipements suivis :")} ${esc((c.eq || []).map(e => TR(e.n) + " (" + hygRange(e) + ")").join(", ") || "—")}</p>
        ${tbl("Non-conformités et actions correctives", A.map(r => `<tr>${td(dmy(r.le) + " " + hhmm(r.le))}${td(TR(HYG_TYPES[r.type]))}${td(hygLine(r))}${td(r.par)}</tr>`), ["Date", "Type", "Détail", "Par"])}
        ${tbl("Relevés de température", T.map(r => `<tr>${td(dmy(r.le) + " " + hhmm(r.le))}${td(TR(r.data.n))}${td(deg(r.data.v))}${td(r.alerte ? TR(r.data.action || "Hors limite") + (r.data.note ? " — " + r.data.note : "") : TR("Conforme"))}${td(r.par)}</tr>`), ["Date", "Équipement", "Température", "Résultat", "Par"])}
        ${tbl("Contrôles à réception", R.map(r => `<tr>${td(dmy(r.le) + " " + hhmm(r.le))}${td(r.data.four)}${td(r.data.prod || TR(r.data.cat))}${td(r.data.v != null ? deg(r.data.v) : "—")}${td(TR(r.data.ok === false ? "Refusée" : "Acceptée") + (r.data.pb && r.data.pb.length ? " — " + r.data.pb.map(TR).join(", ") : "") + (r.data.action ? " — " + r.data.action : ""))}${td(r.data.photo ? TR("Oui") : "—")}${td(r.par)}</tr>`), ["Date", "Fournisseur", "Produit", "Température", "Décision", "Photo étiquette", "Par"])}
        ${tbl("Huile de friture", H.map(r => `<tr>${td(dmy(r.le) + " " + hhmm(r.le))}${td(TR(r.data.n))}${td(r.data.pc != null && r.data.pc !== "" ? r.data.pc + " %" : "—")}${td(TR(r.data.aspect === false ? "Anormal" : "Normal"))}${td(TR(HYG_HUILE_DEC[r.data.dec] || ""))}${td(r.par)}</tr>`), ["Date", "Friteuse", "Composés polaires", "Aspect", "Décision", "Par"])}
        ${tbl("Refroidissement rapide", RF.map(r => `<tr>${td(r.data.prod)}${td(dmy(r.data.t0) + " " + hhmm(r.data.t0) + " · " + deg(r.data.v0))}${td(hhmm(r.le) + " · " + deg(r.data.v))}${td(dur(r.data.min))}${td(r.alerte ? TR(r.data.action || "Non conforme") + (r.data.note ? " — " + r.data.note : "") : TR("Conforme"))}${td(r.par)}</tr>`), ["Produit", "Début", "Fin", "Durée", "Résultat", "Par"])}
        ${tbl("Formation à l'hygiène", F.map(r => `<tr>${td(r.data.date ? dmy(r.data.date) : dmy(r.le))}${td(r.data.qui)}${td(TR(r.data.titre))}${td(r.data.org)}${td(r.data.photo ? TR("Oui") : "—")}</tr>`), ["Date", "Personne", "Formation", "Organisme", "Attestation"])}
        ${tbl("Lutte contre les nuisibles", NU.map(r => `<tr>${td(r.data.date ? dmy(r.data.date) : dmy(r.le))}${td(r.data.soc)}${td((r.data.traces ? TR("Traces constatées") + (r.data.obs ? " — " : "") : "") + (r.data.obs || ""))}${td(r.data.photo ? TR("Oui") : "—")}</tr>`), ["Date", "Entreprise", "Observations", "Rapport"])}
        ${tbl("Plan de nettoyage", N.map(r => `<tr>${td(dmy(r.le) + " " + hhmm(r.le))}${td(TR(r.data.n))}${td(r.par)}</tr>`), ["Date", "Tâche", "Par"])}
        ${recs.length ? "" : "<p>Aucun enregistrement sur cette période.</p>"}
        <p class="pf">Document généré par Dosis Bar le ${dmy(new Date())}. Les photos (étiquettes, attestations, rapports) sont consultables dans l'application, dans l'historique.</p>`;
      const pa = $("printArea"); pa.innerHTML = html; window.print();
    };
  });
}
