/* NEXLITE Insight: lead capture widget.
   Add to any page:  <script src="/insight.js" data-product="My Depot Master" defer></script>
   Optional: data-auto-open="20" (seconds), data-label="Talk to us".
   Any element with data-insight="open" also opens the form. */
(function () {
  "use strict";
  var DB = "https://nexlite-insight-default-rtdb.firebaseio.com"; // <- your Insight database URL
  if (window.__insight) return; window.__insight = 1;
  var d = (document.currentScript && document.currentScript.dataset) || {};
  var product = d.product || "Website", label = d.label || "Get a follow-up", auto = +d.autoOpen || 0;
  var store = function (k, v) { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch (e) {} };

  var opened = 0;
  var css = "#ins-fab{position:fixed;left:16px;bottom:16px;z-index:9998;background:#E8A33D;color:#0B1F1A;border:0;border-radius:999px;padding:12px 18px;font:600 14px system-ui,sans-serif;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.35)}" +
    "#ins-box{position:fixed;left:16px;bottom:16px;z-index:9999;width:min(340px,calc(100vw - 32px));background:#0B1F1A;color:#F7F3E8;border:1px solid rgba(247,243,232,.18);border-radius:14px;padding:18px;font:14px/1.5 system-ui,sans-serif;display:none;box-shadow:0 12px 40px rgba(0,0,0,.5)}" +
    "#ins-box h4{margin:0 24px 4px 0;font-size:16px}#ins-box p{margin:0 0 12px;color:#CFC8B4;font-size:13px}" +
    "#ins-box input[type=text],#ins-box textarea{width:100%;margin-bottom:8px;padding:10px;border-radius:8px;border:1px solid rgba(247,243,232,.2);background:#122820;color:#F7F3E8;font:inherit;box-sizing:border-box}" +
    "#ins-box label{display:flex;gap:8px;font-size:12px;color:#CFC8B4;margin:4px 0 10px}#ins-box a{color:#E8A33D}" +
    "#ins-send{width:100%;padding:11px;border:0;border-radius:8px;background:#E8A33D;color:#0B1F1A;font:600 14px system-ui,sans-serif;cursor:pointer}#ins-send:disabled{opacity:.6}" +
    "#ins-x{position:absolute;top:8px;right:10px;background:none;border:0;color:#CFC8B4;font-size:20px;cursor:pointer}#ins-msg{margin-top:8px;font-size:13px;min-height:18px}#ins-hp{position:absolute;left:-9999px}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  var wrap = document.createElement("div");
  wrap.innerHTML = '<button id="ins-fab" type="button"></button><div id="ins-box" role="dialog" aria-label="Follow-up request"><button id="ins-x" type="button" aria-label="Close">&times;</button>' +
    '<h4>Want us to follow up?</h4><p>Leave your WhatsApp number or email and we will get back to you.</p>' +
    '<input id="ins-name" type="text" placeholder="Your name (optional)" maxlength="80" autocomplete="name">' +
    '<input id="ins-contact" type="text" placeholder="WhatsApp number or email" maxlength="120" autocomplete="tel">' +
    '<textarea id="ins-note" rows="2" placeholder="What are you looking for? (optional)" maxlength="500"></textarea>' +
    '<input id="ins-hp" type="text" tabindex="-1" autocomplete="off" aria-hidden="true">' +
    '<label><input id="ins-ok" type="checkbox"><span>I agree that Nexlite may contact me about this. See the <a href="/privacy.html" target="_blank" rel="noopener">Privacy Policy</a>.</span></label>' +
    '<button id="ins-send" type="button">Send</button><div id="ins-msg" role="status"></div></div>';
  document.body.appendChild(wrap);
  var $ = function (id) { return document.getElementById(id); };
  $("ins-fab").textContent = label;

  function open() { opened = opened || Date.now(); $("ins-box").style.display = "block"; $("ins-fab").style.display = "none"; }
  function close() { store("insight_closed", String(Date.now())); $("ins-box").style.display = "none"; $("ins-fab").style.display = "block"; }
  $("ins-fab").onclick = open; $("ins-x").onclick = close;
  document.addEventListener("click", function (e) { var t = e.target.closest && e.target.closest("[data-insight=open]"); if (t) { e.preventDefault(); open(); } });
  if (auto > 0 && !store("insight_done") && Date.now() - (+store("insight_closed") || 0) > 6048e5) setTimeout(function () { if ($("ins-box").style.display !== "block") open(); }, auto * 1000);

  function parse(v) {
    v = v.trim();
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return { t: "email", v: v.toLowerCase() };
    var p = v.replace(/[\s\-()]/g, "");
    if (!/^\+?\d{9,15}$/.test(p)) return null;
    if (p[0] === "+") return { t: "phone", v: p };
    if (/^0\d{9}$/.test(p)) return { t: "phone", v: "+260" + p.slice(1) };
    if (/^\d{9}$/.test(p)) return { t: "phone", v: "+260" + p };
    return { t: "phone", v: "+" + p };
  }
  function say(m, bad) { var el = $("ins-msg"); el.textContent = m; el.style.color = bad ? "#E08F7A" : "#8FD6A8"; }

  $("ins-send").onclick = function () {
    var c = parse($("ins-contact").value);
    if (!c) return say("Please enter a valid phone number or email.", 1);
    if (!$("ins-ok").checked) return say("Please tick the consent box.", 1);
    if ($("ins-hp").value) { say("Thank you! We will be in touch."); return; } // bot trap
    if (Date.now() - (+store("insight_last") || 0) < 60000) return say("Already sent. Please wait a minute before sending again.", 1);
    var wait = 2000 - (Date.now() - opened); // forms filled in under 2s are held briefly (bot-like)
    if (wait > 0) { say("Sending…"); return setTimeout($("ins-send").onclick, wait); }
    var q = new URLSearchParams(location.search), btn = $("ins-send");
    var lead = {
      name: $("ins-name").value.trim().slice(0, 80), contact: c.v, type: c.t, product: product,
      message: $("ins-note").value.trim().slice(0, 500), page: location.pathname.slice(0, 200),
      ref: (document.referrer || "").slice(0, 200), utm: (q.get("utm_source") || "").slice(0, 60),
      consent: true, status: "new", createdAt: { ".sv": "timestamp" }
    };
    btn.disabled = true; say("Sending…");
    fetch(DB + "/insight/leads.json", { method: "POST", body: JSON.stringify(lead) })
      .then(function (r) { if (!r.ok) throw 0; store("insight_done", "1"); store("insight_last", String(Date.now())); say("Thank you! We will be in touch soon."); setTimeout(close, 2500); })
      .catch(function () { btn.disabled = false; say("Could not send. Please try again or message us on WhatsApp.", 1); });
  };
})();
