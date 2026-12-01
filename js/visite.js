/* Dosis Bar — mesure d'audience sans cookie : on compte les visites (jour, page, provenance, langue),
   sans adresse IP ni identifiant. Les visites de l'administrateur et des robots ne sont pas comptées. */
(function () {
  try {
    if (navigator.webdriver || localStorage.getItem("dosis.nostat")) return;
    var ss = window.sessionStorage, path = location.pathname.replace(/\/+$/, "/");
    var page = (path === "/" ? "accueil" : path.split("/").pop().replace(/\.html$/, "")) || "accueil";
    var deja = ss.getItem("dosis.v");
    if (page === "app" && ss.getItem("dosis.vapp")) return;   // l'application : une fois par visite
    var src = ss.getItem("dosis.src");
    if (!src) {
      var q = new URLSearchParams(location.search), ua = navigator.userAgent, h = "";
      try { h = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, "") : ""; } catch (e) {}
      src = q.get("utm_source") || (/instagram/i.test(h) || /Instagram/.test(ua) ? "instagram"
        : /facebook|fb\.com/i.test(h) || /FBAN|FBAV/.test(ua) ? "facebook"
        : /(^|\.)google\./i.test(h) ? "google" : /bing\./i.test(h) ? "bing" : /^t\.co$|twitter|x\.com/i.test(h) ? "x"
        : /tiktok/i.test(h) ? "tiktok" : /whatsapp|wa\.me/i.test(h) ? "whatsapp" : /linkedin|lnkd/i.test(h) ? "linkedin"
        : /dosisbar\.com$/i.test(h) ? "direct" : h || "direct");
      ss.setItem("dosis.src", src);
    }
    ss.setItem("dosis.v", "1"); if (page === "app") ss.setItem("dosis.vapp", "1");
    fetch("https://zksoxdoqfabbhzwyymbp.supabase.co/rest/v1/rpc/compter_visite", {
      method: "POST", keepalive: true,
      headers: { "Content-Type": "application/json", apikey: "sb_publishable_qQ-Pa19t8EB-0rEccLga1g_JCM5GO4D" },
      body: JSON.stringify({ p_page: page, p_src: src, p_lang: (navigator.language || "").slice(0, 5), p_nouvelle: !deja,
        p_mobile: matchMedia("(pointer: coarse)").matches })
    }).catch(function () {});
  } catch (e) {}
})();
