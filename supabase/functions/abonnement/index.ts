// Dosis Bar — création et gestion de l'abonnement Mollie (appelée par l'app, utilisateur connecté)
// Secrets à définir dans Supabase : MOLLIE_API_KEY (obligatoire), CODE_PILOTE (code donné aux bars pilotes)
import { createClient } from "npm:@supabase/supabase-js@2";

const APP = "https://dosisbar.com/app.html";
// Grilles HT par mois. v1 : abonnés d'avant le 26/11/2026, v2 : abonnés du 26 au 29/11/2026 (prix gardés tant qu'ils restent abonnés).
// v3 : grille du 29/11/2026, Dosis Resto inclut l'hygiène.
type G = { pilote: number; bar: number; pro: number; resto: number };
const GRILLES: Record<string, Record<string, G>> = {
  v1: { EUR: { pilote: 19, bar: 29, pro: 59, resto: 15 } },
  v2: { EUR: { pilote: 19, bar: 35, pro: 79, resto: 20 }, GBP: { pilote: 19, bar: 32, pro: 69, resto: 17 },
        CHF: { pilote: 25, bar: 45, pro: 95, resto: 25 }, USD: { pilote: 25, bar: 49, pro: 99, resto: 25 } },
  v3: { EUR: { pilote: 19, bar: 35, pro: 99, resto: 35 }, GBP: { pilote: 19, bar: 32, pro: 89, resto: 30 },
        CHF: { pilote: 25, bar: 45, pro: 119, resto: 40 }, USD: { pilote: 25, bar: 49, pro: 129, resto: 45 } },
};
const GRILLE_ACTUELLE = "v3";
const FORMULES = ["pilote", "bar", "pro"];
const PAYS_UE = ["FR","ES","PT","IT","DE","AT","BE","NL","LU","IE","GR","CY","MT","HR","SI","SK","FI","EE","LV","LT","BG","CZ","PL","HU","RO","DK","SE"];
const deviseDe = (pays: string) => ({ GB: "GBP", CH: "CHF", US: "USD" } as Record<string, string>)[pays] || "EUR";
// TVA : 20 % en France ; client professionnel d'un autre pays de l'UE : autoliquidation (0 %) ; hors UE : pas de TVA française
const tvaDe = (pays: string) => pays === "FR" ? 20 : 0;
const MOIS_PAR_AN = 10; // paiement à l'année : 12 mois pour le prix de 10
const NOMS: Record<string, string> = { pilote: "Bar pilote", bar: "Dosis Bar", pro: "Dosis Bar Pro" };
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const euros = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

async function mollie(path: string, method = "GET", body?: unknown) {
  const key = Deno.env.get("MOLLIE_API_KEY");
  if (!key) throw new Error("Paiement pas encore configuré (clé Mollie manquante)");
  const r = await fetch("https://api.mollie.com/v2" + path, {
    method, headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 204) return null;
  const j = await r.json();
  if (!r.ok) throw new Error(j.detail || j.title || "Erreur Mollie");
  return j;
}

function tarif(formule: string, resto: boolean, grille: string, devise: string, tva: number) {
  const G0 = GRILLES[grille] || GRILLES[GRILLE_ACTUELLE];
  const g = G0[devise] || G0.EUR;
  const ht = g[formule as keyof G] + (resto && formule !== "pro" ? g.resto : 0);
  return { ht, ttc: Math.round(ht * (100 + tva)) / 100 };
}

// ---------- Remise multi-établissements ----------
// Un même payeur (le patron qui souscrit) : l'établissement le plus cher paie plein tarif,
// les 2e et 3e ont −20 %, à partir du 4e −25 %. L'offre pilote n'entre pas dans le groupe.
const remiseRang = (i: number) => i === 0 ? 0 : i <= 2 ? 20 : 25;
type Ab = Record<string, any>;
const pleinHT = (a: Ab) => tarif(String(a.formule), !!a.resto, String(a.grille || "v1"), String(a.devise || "EUR"), 0).ht;
function prixRemise(a: Ab, r: number) {   // montant prélevé par période (TTC), remise comprise
  const t = tarif(String(a.formule), !!a.resto, String(a.grille || "v1"), String(a.devise || "EUR"), 0);
  const ht = Math.round(t.ht * (100 - r)) / 100, tva = a.tva_taux == null ? 20 : +a.tva_taux;
  const ttc = Math.round(ht * (100 + tva)) / 100;
  return a.annuel ? Math.round(ttc * MOIS_PAR_AN * 100) / 100 : ttc;
}
const classer = (L: Ab[]) => [...L].sort((x, y) => pleinHT(y) - pleinHT(x) || String(x.etab_id).localeCompare(String(y.etab_id)));
async function groupeActif(admin: any, payeur: string) {
  const { data } = await admin.from("abonnements").select("*").eq("payeur", payeur).eq("statut", "actif").neq("formule", "pilote");
  return (data || []) as Ab[];
}
// Recalcule la remise et le montant de chaque abonnement actif du payeur (et met à jour Mollie si besoin)
async function regrouper(admin: any, payeur: string) {
  const L = classer(await groupeActif(admin, payeur));
  for (let i = 0; i < L.length; i++) {
    const a = L[i], r = remiseRang(i), montant = prixRemise(a, r);
    if (+a.remise_pct === r && Math.abs(+a.montant_ttc - montant) < 0.005) continue;
    if (a.mollie_abonnement && a.mollie_client) {
      try { await mollie(`/customers/${a.mollie_client}/subscriptions/${a.mollie_abonnement}`, "PATCH", { amount: { currency: String(a.devise || "EUR"), value: euros(montant) } }); }
      catch (_) { continue; }   // on réessaiera au prochain recalcul
    }
    await admin.from("abonnements").update({ remise_pct: r, montant_ttc: montant, maj: new Date().toISOString() }).eq("etab_id", a.etab_id);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const auth = req.headers.get("Authorization") || "";
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    if (auth === "Bearer " + service) {   // appel interne du webhook Mollie
      const b0 = await req.json();
      if (b0.action === "regrouper" && /^[0-9a-f-]{36}$/.test(String(b0.payeur || ""))) { await regrouper(createClient(url, service), String(b0.payeur)); return json({ ok: true }); }
      return json({ error: "Action inconnue" }, 400);
    }
    const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: u } = await userClient.auth.getUser();
    if (!u?.user) return json({ error: "Connexion requise" }, 401);
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const b = await req.json();
    const etab = String(b.etab || "");
    const { data: m } = await admin.from("membres").select("role").eq("etab_id", etab).eq("user_id", u.user.id).maybeSingle();
    if (!m || m.role !== "patron") return json({ error: "Réservé au patron de l'établissement" }, 403);
    const { data: et } = await admin.from("etablissements").select("nom,options").eq("id", etab).single();
    const pays = String(et?.options?.pays || "FR"), fac = (et?.options?.facturation || {}) as Record<string, string>;
    const { data: ab0 } = await admin.from("abonnements").select("*").eq("etab_id", etab).maybeSingle();
    const ab: Ab = ab0 || { etab_id: etab, statut: "aucun" };
    const payeur = String(ab.payeur || u.user.id);

    if (b.action === "devis") {   // pour l'affichage : prix pleins des autres abonnements actifs du même payeur
      const L = (await groupeActif(admin, u.user.id)).filter((x) => x.etab_id !== etab);
      return json({ autres: L.map(pleinHT) });
    }

    if (b.action === "souscrire") {
      const formule = String(b.formule);
      if (!FORMULES.includes(formule)) return json({ error: "Formule inconnue" }, 400);
      if (pays !== "FR" && PAYS_UE.includes(pays) && !/^[A-Z]{2}[0-9A-Z]{6,14}$/.test(String(fac.tva || "")))
        return json({ error: "Numéro de TVA intracommunautaire obligatoire pour un établissement hors de France" }, 400);
      const devise = deviseDe(pays), tva = tvaDe(pays);
      if (formule === "pilote") {
        const code = Deno.env.get("CODE_PILOTE");
        if (!code || String(b.code || "").trim().toUpperCase() !== code.trim().toUpperCase()) return json({ error: "Code pilote incorrect" }, 400);
      }
      if (ab.statut === "actif" && ab.mollie_abonnement) return json({ error: "Un abonnement est déjà actif : utilisez « Changer de formule »" }, 400);
      const resto = !!b.resto && formule !== "pro";
      const annuel = !!b.annuel && formule !== "pilote";
      const cand: Ab = { etab_id: etab, formule, resto, grille: GRILLE_ACTUELLE, devise, tva_taux: tva, annuel };
      const groupe = (await groupeActif(admin, u.user.id)).filter((x) => x.etab_id !== etab);
      const remise = formule === "pilote" ? 0 : remiseRang(groupe.filter((x) => pleinHT(x) >= pleinHT(cand)).length);
      const periode = prixRemise(cand, remise);
      let client = ab.mollie_client;
      if (!client) {
        const c = await mollie("/customers", "POST", { name: et?.nom || "Établissement", email: u.user.email, metadata: { etab } });
        client = c.id;
      }
      const essai = formule === "pilote";
      const p = await mollie(`/customers/${client}/payments`, "POST", {
        amount: { currency: devise, value: essai ? "1.00" : euros(periode) },
        description: essai ? `${NOMS[formule]} – validation du moyen de paiement` : `${NOMS[formule]}${resto ? " + Dosis Resto" : ""} – ${annuel ? "1re année" : "1er mois"}`,
        sequenceType: "first",
        redirectUrl: APP + "?abonnement=retour",
        webhookUrl: url + "/functions/v1/mollie-webhook",
        metadata: { etab, formule, resto, annuel, ttc: periode, devise, tva, grille: GRILLE_ACTUELLE, remise, payeur: u.user.id },
      });
      await admin.from("abonnements").upsert({
        etab_id: etab, formule, resto, statut: ab.statut === "actif" ? "actif" : "en_attente",
        montant_ttc: periode, annuel, mollie_client: client, grille: GRILLE_ACTUELLE, devise, tva_taux: tva, maj: new Date().toISOString(),
        payeur: u.user.id, remise_pct: remise,
      });
      return json({ url: p._links.checkout.href });
    }

    if (b.action === "verifier") {
      // Retour de la page de paiement : on lit le statut directement chez Mollie (sans attendre le webhook)
      if (!ab.mollie_client) return json({ statut: "aucun" });
      const list = await mollie(`/customers/${ab.mollie_client}/payments?limit=1`);
      const p = list?._embedded?.payments?.[0];
      if (!p) return json({ statut: "aucun" });
      if (["paid", "failed", "canceled", "expired"].includes(p.status)) {
        // statut définitif : on rejoue le traitement du webhook (idempotent) au cas où Mollie ne l'aurait pas encore appelé
        const fd = new FormData(); fd.set("id", p.id);
        try { await fetch(url + "/functions/v1/mollie-webhook", { method: "POST", body: fd }); } catch (_) { /* le webhook Mollie prendra le relais */ }
      }
      const echec = p.details?.failureReason || p.details?.failureMessage || "";
      return json({ statut: p.status, id: p.id, echec, cree: p.createdAt });
    }

    if (b.action === "changer") {
      if (!ab.mollie_abonnement || ab.statut !== "actif") return json({ error: "Aucun abonnement actif à modifier" }, 400);
      const formule = String(b.formule);
      if (!FORMULES.includes(formule) || formule === "pilote") return json({ error: "Formule non disponible" }, 400);
      const resto = !!b.resto && formule !== "pro";
      const devise = String(ab.devise || "EUR"), tva = ab.tva_taux == null ? 20 : +ab.tva_taux;
      const periode = prixRemise({ ...ab, formule, resto, devise, tva_taux: tva }, +(ab.remise_pct || 0));
      await mollie(`/customers/${ab.mollie_client}/subscriptions/${ab.mollie_abonnement}`, "PATCH", {
        amount: { currency: devise, value: euros(periode) },
        description: `${NOMS[formule]}${resto ? " + Dosis Resto" : ""} – ${etab.slice(0, 8)}`,
      });
      await admin.from("abonnements").update({ formule, resto, montant_ttc: periode, payeur, maj: new Date().toISOString() }).eq("etab_id", etab);
      await regrouper(admin, payeur);   // le classement du groupe peut changer avec la nouvelle formule
      return json({ ok: true });
    }

    if (b.action === "resilier") {
      if (ab.mollie_abonnement) {
        try { await mollie(`/customers/${ab.mollie_client}/subscriptions/${ab.mollie_abonnement}`, "DELETE"); } catch (_) { /* déjà annulé */ }
      }
      await admin.from("abonnements").update({ statut: "annule", mollie_abonnement: null, remise_pct: 0, maj: new Date().toISOString() }).eq("etab_id", etab);
      await regrouper(admin, payeur);   // les autres établissements remontent dans le classement
      return json({ ok: true });
    }

    return json({ error: "Action inconnue" }, 400);
  } catch (e) {
    return json({ error: (e as Error).message || "Erreur" }, 500);
  }
});
