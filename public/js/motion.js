// Motion for every page: things slide in as you scroll, the tab bar pill glides to the new tab, and
// buttons answer a press. Only transform and opacity are animated (the graphics chip does that cheaply),
// and nothing moves for people who switched on "reduce motion" in their phone or computer settings.
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- Scroll reveal ----------
// Cards that start below the screen wait (invisible, a little lower) and rise in when you scroll to them.
// Cards already on screen keep their normal entrance (the "rise" stagger in app.js).
const REVEAL = '.card, .stat, .badge-card, .leader, .callout, .section-title, .empty, .feature, .steps li, .bar-row, .podium, .app-promo, .band .stats > div, .cta-final';
let io = null;
function watch(el) {
  if (el.dataset.rv || el.closest('.rise, .tabbar, .sidebar, .topbar, .demo, .reveal, .skeleton')) return;
  el.dataset.rv = '1';
  const r = el.getBoundingClientRect();
  if (r.top < innerHeight - 20) return;                 // already visible: nothing to do
  el.classList.add('reveal');
  io.observe(el);
}
function startReveal() {
  if (still || !('IntersectionObserver' in window)) return;
  io = new IntersectionObserver((entries) => {
    let n = 0;
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      // several cards appearing together come in one after another
      e.target.style.transitionDelay = `${Math.min(n++, 5) * 60}ms`;
      e.target.classList.add('in');
      e.target.addEventListener('transitionend', () => { e.target.style.transitionDelay = ''; }, { once: true });
    }
  }, { rootMargin: '0px 0px -8% 0px' });
  const scan = (root) => {
    if (root.nodeType !== 1) return;
    if (root.matches(REVEAL)) watch(root);
    root.querySelectorAll(REVEAL).forEach(watch);
  };
  const main = document.querySelector('main') || document.body;
  scan(main);
  // Pages draw their content after the data arrives: look at everything that is added later too
  new MutationObserver((list) => { for (const m of list) m.addedNodes.forEach(scan); })
    .observe(main, { childList: true, subtree: true });
}

// ---------- Tab bar pill (phones) ----------
// A gold pill sits behind the active tab. Moving to another page, it starts where the previous tab was
// and glides to the new one, so the bar feels like one piece instead of five buttons.
const TAB_KEY = 'skillswap-tab-x';
export function tabPill(bar) {
  const active = bar.querySelector('a[aria-current="page"]');
  const pill = document.createElement('span');
  pill.className = 'tab-pill';
  pill.setAttribute('aria-hidden', 'true');
  bar.prepend(pill);
  bar.classList.add('has-pill');
  const place = (a, animate) => {
    pill.classList.toggle('moving', animate);
    pill.style.width = `${a.offsetWidth}px`;
    pill.style.transform = `translateX(${a.offsetLeft}px)`;
  };
  if (!active) { pill.hidden = true; return; }
  let from = null;
  try { from = JSON.parse(sessionStorage.getItem(TAB_KEY) || 'null'); } catch { /* ignore */ }
  requestAnimationFrame(() => {
    if (from && !still && from.x !== active.offsetLeft) {
      pill.style.width = `${from.w}px`;
      pill.style.transform = `translateX(${from.x}px)`;
      requestAnimationFrame(() => requestAnimationFrame(() => place(active, true)));
    } else place(active, false);
  });
  const remember = (a) => { try { sessionStorage.setItem(TAB_KEY, JSON.stringify({ x: a.offsetLeft, w: a.offsetWidth })); } catch { /* ignore */ } };
  bar.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    remember(active);                 // the next page starts the pill here...
    if (!still) place(a, true);       // ...and on this page it already starts moving
  });
  addEventListener('resize', () => place(active, false));
}

// ---------- Scrollable tab rows ----------
// When a row of tabs is wider than the screen (Swaps on a phone), the edge that hides more tabs fades out,
// so it is clear the row scrolls. The selected tab is scrolled into view.
const tabRows = new WeakSet();
function fitTabs(row) {
  const update = () => {
    const more = row.scrollWidth - row.clientWidth;
    row.classList.toggle('fade-end', more > 2 && row.scrollLeft < more - 2);
    row.classList.toggle('fade-start', more > 2 && row.scrollLeft > 2);
  };
  if (!tabRows.has(row)) {
    tabRows.add(row);
    row.addEventListener('scroll', update, { passive: true });
    if ('ResizeObserver' in window) new ResizeObserver(update).observe(row);
  }
  const sel = row.querySelector('[aria-selected="true"]');
  if (sel && row.scrollWidth > row.clientWidth) {
    const left = sel.offsetLeft - row.offsetLeft;
    if (left < row.scrollLeft || left + sel.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = left - 8;
  }
  update();
}
function startTabs() {
  const main = document.querySelector('main') || document.body;
  main.querySelectorAll('.tabs').forEach(fitTabs);
  new MutationObserver((list) => {
    const rows = new Set();
    for (const m of list) {
      const t = m.target.nodeType === 1 && m.target.closest('.tabs');
      if (t) rows.add(t);
      m.addedNodes.forEach((n) => { if (n.nodeType === 1) { if (n.matches('.tabs')) rows.add(n); n.querySelectorAll('.tabs').forEach((r) => rows.add(r)); } });
    }
    rows.forEach(fitTabs);
  }).observe(main, { childList: true, subtree: true });
}

// ---------- Press feedback ----------
// A soft gold ripple from the point you touched, on buttons and tappable cards.
function startRipples() {
  if (still) return;
  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.btn, .card-link, .callout, button.chip, .nav-link, .tabs button, .seg button');
    if (!el || el.disabled) return;
    // with a mouse, cards already lift and glow on hover (and a ripple would clip that glow)
    if (e.pointerType === 'mouse' && el.matches('.card-link, .callout')) return;
    const r = el.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 2;
    const dot = document.createElement('span');
    dot.className = 'ripple';
    dot.style.width = dot.style.height = `${size}px`;
    dot.style.left = `${e.clientX - r.left - size / 2}px`;
    dot.style.top = `${e.clientY - r.top - size / 2}px`;
    el.classList.add('has-ripple');
    el.append(dot);
    dot.addEventListener('animationend', () => dot.remove(), { once: true });
  }, { passive: true });
}

export function startMotion() {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go, { once: true });
  else go();
  function go() { startReveal(); startRipples(); startTabs(); }
}
