/* assets/js/frame-guard.js
   Clickjacking defence. Must stay a plain (non-deferred) script in <head> so it runs first.
   Loaded from index.html with a <script src> tag. Edit here, not in index.html. */

  /* Clickjacking defence: if another site loads this page inside a frame, break out of it.
     If the browser refuses (sandboxed frame), hide the page so it cannot be used as an invisible overlay. */
  if (window.top !== window.self) {
    try { window.top.location.replace(window.self.location.href); } catch (e) {}
    document.documentElement.style.display = 'none';
  }
