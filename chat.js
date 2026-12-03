/* assets/js/chat.js
   Ask NEXLITE assistant (Cloudflare Worker + WhatsApp hand-over) and the Tawk.to live-chat loader.
   Loaded from index.html with a <script src> tag. Edit here, not in index.html. */

/* ASSISTANT: instant answers from your Cloudflare Worker, with a hand-over to WhatsApp.
   After deploying the Worker, paste its address below (Cloudflare shows it on the Worker page).
   Until then the panel stays hidden and the rest of the page is unaffected. */
(function(){
  var ASSISTANT_URL = 'https://nexlite-whatsapp-worker.nexlitedigitalsolutions.workers.dev';
  var box = document.getElementById('assistant');
  if (!box || ASSISTANT_URL.indexOf('REPLACE_WITH') !== -1) return;
  ASSISTANT_URL = ASSISTANT_URL.replace(/\/+$/, '');
  var log = document.getElementById('asstLog'), chips = document.getElementById('asstChips');
  var input = document.getElementById('asstInput'), sendBtn = document.getElementById('asstSend');
  var history = [], busy = false, started = false;
  box.hidden = false;

  var WA_NUMBER = '260977638790';
  var TRUSTED_HOSTS = ['wa.me', 'nexlitedigitalsolutionslimited.digital', 'skumbeni.github.io'];
  function trustedLink(u){                          // returns a safe https link, or '' for anything else
    var url; try { url = new URL(u); } catch (e) { return ''; }
    if (url.protocol !== 'https:') return '';
    var h = url.hostname.toLowerCase();
    var ok = TRUSTED_HOSTS.some(function(d){ return h === d || h.slice(-(d.length + 1)) === '.' + d; });
    if (!ok) return '';
    if (h === 'wa.me') return 'https://wa.me/' + WA_NUMBER + url.search;
    return url.href;
  }
  function fmt(parent, text){                       // *bold* and links, built safely (no innerHTML)
    String(text).split('\n').forEach(function(line, i){
      if (i) parent.appendChild(document.createElement('br'));
      line.split(/(\*[^*]+\*|https?:\/\/[^\s]+)/g).forEach(function(part){
        if (!part) return;
        if (part.length > 2 && part.charAt(0) === '*' && part.charAt(part.length - 1) === '*'){
          var b = document.createElement('strong'); b.textContent = part.slice(1, -1); parent.appendChild(b);
        } else if (/^https?:\/\//.test(part)){
          var link = trustedLink(part);
          if (!link){ parent.appendChild(document.createTextNode(part)); return; }   // unknown sites stay plain, unclickable text
          var a = document.createElement('a'); a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer';
          a.textContent = link.replace(/^https?:\/\//, '').replace(/\/$/, ''); parent.appendChild(a);
        } else parent.appendChild(document.createTextNode(part));
      });
    });
  }
  function scroll(){ log.scrollTop = log.scrollHeight; }
  function bubble(text, who){
    var d = document.createElement('div'); d.className = 'asst-msg ' + who; fmt(d, text); log.appendChild(d); scroll(); return d;
  }
  function typing(){
    var d = document.createElement('div'); d.className = 'asst-msg bot';
    var t = document.createElement('span'); t.className = 'asst-typing'; t.setAttribute('aria-label', 'Typing');
    for (var i = 0; i < 3; i++) t.appendChild(document.createElement('i'));
    d.appendChild(t); log.appendChild(d); scroll(); return d;
  }
  function whatsappButton(href){
    href = trustedLink(href);
    if (href.indexOf('https://wa.me/') !== 0) return;
    var a = document.createElement('a'); a.className = 'btn btn-outline asst-go'; a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.innerHTML = '<i class="fa-brands fa-whatsapp"></i> Continue on WhatsApp'; log.appendChild(a); scroll();
  }
  function setChips(list){
    chips.textContent = '';
    (list || []).slice(0, 6).forEach(function(c){
      var b = document.createElement('button'); b.type = 'button'; b.className = 'asst-chip'; b.textContent = c.title;
      b.addEventListener('click', function(){ ask({ id: c.id, label: c.title }); });
      chips.appendChild(b);
    });
  }
  function call(payload){
    var ctl = ('AbortController' in window) ? new AbortController() : null;
    var timer = ctl ? setTimeout(function(){ ctl.abort(); }, 15000) : null;
    return fetch(ASSISTANT_URL + '/api/web-chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: ctl ? ctl.signal : undefined })
      .then(function(r){ return r.json(); })
      .then(function(j){ if (timer) clearTimeout(timer); return j; }, function(e){ if (timer) clearTimeout(timer); throw e; });
  }
  function ask(o){
    if (busy) return;
    var q = (o.q || '').trim().slice(0, 300);
    if (!q && !o.id) return;
    busy = true; sendBtn.disabled = true;
    var shown = o.label || q;
    bubble(shown, 'me'); history.push({ role: 'user', content: shown });
    input.value = ''; chips.textContent = '';
    var t = typing();
    call({ q: q, id: o.id || '', history: history.slice(-6) }).then(function(j){
      t.remove();
      bubble(j.reply || 'Sorry, something went wrong.', 'bot');
      history.push({ role: 'assistant', content: j.reply || '' });
      if (j.wa) whatsappButton(j.wa);
      setChips(j.chips);
    }).catch(function(){
      t.remove();
      bubble('The assistant is not available right now. You can reach us directly on WhatsApp: https://wa.me/260977638790?text=Hi', 'bot');
    }).then(function(){ busy = false; sendBtn.disabled = false; });
  }
  function begin(){
    if (started) return; started = true;
    call({ q: 'hello' }).then(function(j){ bubble(j.reply || 'Hello! How can we help?', 'bot'); setChips(j.chips); })
      .catch(function(){ bubble('Hello! Ask us anything, or message us on WhatsApp: https://wa.me/260977638790?text=Hi', 'bot'); });
  }
  sendBtn.addEventListener('click', function(){ ask({ q: input.value }); });
  input.addEventListener('keydown', function(e){ if (e.key === 'Enter'){ e.preventDefault(); ask({ q: input.value }); } });
  if ('IntersectionObserver' in window){            // only contact the Worker once the visitor reaches this part of the page
    var io = new IntersectionObserver(function(es){ if (es[0].isIntersecting){ io.disconnect(); begin(); } }, { rootMargin: '200px' });
    io.observe(box);
  } else begin();
})();

/* ---------- LIVE CHAT WIDGET (Tawk.to) ---------- */
  var Tawk_API = Tawk_API || {}, Tawk_LoadStart = new Date();
  (function(){
    var s1 = document.createElement("script"), s0 = document.getElementsByTagName("script")[0];
    s1.async = true;
    s1.src = 'https://embed.tawk.to/6a5bf3e06301671d48199cc0/1jtrj19io';
    s1.charset = 'UTF-8';
    s1.setAttribute('crossorigin', '*');
    s0.parentNode.insertBefore(s1, s0);
  })();
