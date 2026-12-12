/* UPDATE-03 I13 — journey assistant panel (DOM only). Shows the active JourneyEventManager event: icon, title, text,
 * the optional objective with a progress bar, the reward (or "reward already earned") and a Dismiss button.
 * Completion shows a short confirmation; expiry / dismissal simply closes the card (no penalty).
 * All text is written with textContent. Hidden while the assistant is switched off in Cab Tools.
 * UMD: self.BR3D_GAMEPLAY.JourneyAssistant / module.exports.JourneyAssistant */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BR3D_GAMEPLAY = Object.assign(root.BR3D_GAMEPLAY || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  class JourneyAssistant {
    constructor(doc, onDismiss) {
      this.doc = doc || (typeof document !== 'undefined' ? document : null);
      this.onDismiss = onDismiss; this.el = null; this.hideAt = 0; this.cur = null;
    }
    _mount() {
      const d = this.doc; if (!d || this.el) return this.el;
      const el = d.createElement('div');
      el.id = 'assistCard'; el.className = 'glass hidden'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
      el.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);top:64px;z-index:58;max-width:min(380px,86vw);padding:8px 12px 10px;border-radius:14px;background:rgba(15,23,42,.9);color:#e2e8f0;font:600 12.5px/1.35 system-ui,sans-serif;display:none;pointer-events:auto;box-shadow:0 6px 20px rgba(0,0,0,.35)';
      const head = d.createElement('div'); head.style.cssText = 'display:flex;align-items:center;gap:8px';
      const ico = d.createElement('span'); ico.className = 'as-ico'; ico.style.fontSize = '18px';
      const title = d.createElement('b'); title.className = 'as-title'; title.style.cssText = 'flex:1;font-size:13.5px';
      const x = d.createElement('button'); x.className = 'as-x'; x.type = 'button'; x.textContent = 'Dismiss'; x.setAttribute('aria-label', 'Dismiss this event');
      x.style.cssText = 'background:rgba(148,163,184,.2);color:#e2e8f0;border:0;border-radius:8px;padding:3px 8px;font:600 11px system-ui;cursor:pointer';
      x.addEventListener('click', (e) => { e.stopPropagation(); if (this.onDismiss) this.onDismiss(); });
      head.appendChild(ico); head.appendChild(title); head.appendChild(x);
      const text = d.createElement('div'); text.className = 'as-text'; text.style.cssText = 'margin:3px 0 4px;opacity:.9;font-weight:500';
      const obj = d.createElement('div'); obj.className = 'as-obj'; obj.style.cssText = 'color:#fde68a';
      const bar = d.createElement('div'); bar.style.cssText = 'height:5px;border-radius:3px;background:rgba(148,163,184,.3);margin:4px 0;overflow:hidden';
      const fillEl = d.createElement('div'); fillEl.className = 'as-fill'; fillEl.style.cssText = 'height:100%;width:0;background:#22c55e;transition:width .3s'; bar.appendChild(fillEl);
      const rw = d.createElement('div'); rw.className = 'as-reward'; rw.style.cssText = 'font-size:11.5px;opacity:.85';
      el.appendChild(head); el.appendChild(text); el.appendChild(obj); el.appendChild(bar); el.appendChild(rw);
      d.body.appendChild(el); this.el = el;
      return el;
    }
    _q(c) { return this.el.querySelector(c); }
    show(ev, rewardEarned) {
      if (!this._mount()) return;
      this.cur = ev;
      this._q('.as-ico').textContent = ev.ico || '🧭';
      this._q('.as-title').textContent = ev.title;
      this._q('.as-text').textContent = ev.text;
      this._q('.as-obj').textContent = ev.objText ? `Optional: ${ev.objText}` : '';
      this._q('.as-reward').textContent = rewardEarned ? 'Reward already earned' : `Reward: 🪙 ${ev.reward.coins || 0} · ✨ ${ev.reward.xp || 0} XP — no penalty if you skip it`;
      this._q('.as-fill').style.width = Math.round((ev.progress || 0) * 100) + '%';
      this._q('.as-x').textContent = 'Dismiss';
      this.el.style.display = 'block'; this.el.classList.remove('hidden');
      this.hideAt = 0;
    }
    progress(ev) { if (this.el && this.cur === ev) this._q('.as-fill').style.width = Math.round((ev.progress || 0) * 100) + '%'; }
    complete(ev, now) {
      if (!this._mount()) return;
      this.cur = null;
      this._q('.as-fill').style.width = '100%';
      this._q('.as-obj').textContent = `✅ ${ev.objText || 'Done'}`;
      this._q('.as-reward').textContent = ev.paid ? `+🪙 ${ev.reward.coins || 0} · +✨ ${ev.reward.xp || 0} XP` : 'Completed';
      this._q('.as-x').textContent = 'Close';
      this.el.style.display = 'block'; this.el.classList.remove('hidden');
      this.hideAt = now + 5;
    }
    hide() { if (this.el) { this.el.style.display = 'none'; this.el.classList.add('hidden'); } this.cur = null; this.hideAt = 0; }
    tick(now) { if (this.hideAt && now >= this.hideAt) this.hide(); }
    get visible() { return !!(this.el && this.el.style.display !== 'none'); }
  }
  return { JourneyAssistant };
});
