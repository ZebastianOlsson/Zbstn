// Start, inloggningsspärr, hash-routing och navigering.
import { createApi } from './api.js';
import { createGoogle } from './google.js';
import { todayIso } from './core/format.js';
import { backupDue } from './core/backup.js';
import { BACKUP_DONE_EVENT } from './views/settings.js';
import { h, lockup, showError, errorText, confirmDialog } from './ui.js';
import * as login from './views/login.js';

const START = '#/';
const LEAVE_QUESTION = 'Du har osparade ändringar. Lämna sidan ändå?';
const LEAVE_OPTIONS = { confirmText: 'Lämna', cancelText: 'Stanna' };
const SIGNED_OUT_REASON = 'Du har loggats ut. Logga in igen för att fortsätta.';

/**
 * Sidorna. Nyckeln är sökvägen i adressen efter '#', där ':namn' är en parameter (t.ex. '/fakturor/:id').
 * Värdet laddar en modul med `export async function render(el, ctx)`.
 * Vyerna läggs till här av de uppgifter som skapar dem.
 */
export const routes = {
  '/': () => import('./views/dashboard.js'),
  '/tid': () => import('./views/time.js'),
  '/tid/import': () => import('./views/import.js'),
  '/fakturor': () => import('./views/invoices.js'),
  '/fakturor/ny': () => import('./views/invoiceNew.js'),
  '/fakturor/:id': () => import('./views/invoiceDetail.js'),
  '/kostnader': () => import('./views/expenses.js'),
  '/kunder': () => import('./views/customers.js'),
  '/installningar': () => import('./views/settings.js'),
};

/**
 * Menyvalen i den ordning de visas på datorn. `more: true` lägger valet under Mer på smala skärmar (under 900 px),
 * tillsammans med Logga ut. Nya val som inte får plats i bottenmenyn flaggas på samma sätt.
 */
const NAV = [
  { hash: '#/', label: 'Översikt' },
  { hash: '#/tid', label: 'Tid' },
  { hash: '#/tid/import', label: 'Import', more: true },
  { hash: '#/fakturor', label: 'Fakturor' },
  { hash: '#/kostnader', label: 'Kostnader' },
  { hash: '#/kunder', label: 'Kunder', more: true },
  { hash: '#/installningar', label: 'Inställningar', more: true },
];
const MORE_ID = 'zb-nav-more';

/** '#/fakturor/12?status=issued' → { path: '/fakturor/12', query: { status: 'issued' } } */
function parseHash(hash) {
  const raw = hash.replace(/^#/, '');
  const [path, search = ''] = raw.split('?');
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(search)) };
}

function matchRoute(path) {
  if (routes[path]) return { load: routes[path], params: {} };
  const parts = path.split('/');
  for (const [pattern, load] of Object.entries(routes)) {
    const keys = pattern.split('/');
    if (keys.length !== parts.length || !keys.some((k) => k.startsWith(':'))) continue;
    const params = {};
    const ok = keys.every((k, i) => {
      if (k.startsWith(':')) {
        params[k.slice(1)] = decodeURIComponent(parts[i]);
        return parts[i] !== '';
      }
      return k === parts[i];
    });
    if (ok) return { load, params };
  }
  return null;
}

/** Navigeringslänken som hör till sökvägen: den längsta som är lika med eller ligger ovanför den. */
function activeNavHash(path) {
  return NAV.map((item) => item.hash)
    .filter((hash) => {
      const navPath = hash.slice(1);
      return path === navPath || path.startsWith(`${navPath}/`);
    })
    .sort((a, b) => b.length - a.length)[0] ?? null;
}

function start() {
  const root = document.getElementById('app');
  const config = window.ZB_CONFIG;
  const api = createApi({ url: config.supabaseUrl, key: config.supabasePublishableKey });
  const google = createGoogle({ clientId: config.googleClientId ?? '' });
  let layout = null;
  let renderCount = 0;
  let leaveGuard = null;
  let shownHash = location.hash;
  let approvedHash = null; // adressen som en vy själv bett om via navigate (vyn har redan frågat)
  let shownUserId = null; // den inloggade när sidan ritades
  let signInOverlay = null; // inloggningsrutan ovanpå sidan efter en ofrivillig utloggning

  /** target = { path } för en ny adress i appen, eller null när appen lämnas (Logga ut, stängd flik). */
  const hasUnsaved = (target) => Boolean(leaveGuard?.(target));

  /** Frågar ägaren om sidan har osparad inmatning. Svarar true om det går att lämna. */
  function mayLeave(target) {
    return hasUnsaved(target) ? confirmDialog(LEAVE_QUESTION, LEAVE_OPTIONS) : Promise.resolve(true);
  }

  function navigate(hash) {
    if (location.hash === hash) {
      render();
      return;
    }
    location.hash = hash;
    approvedHash = location.hash;
  }

  function buildLayout() {
    const logout = h('button', { type: 'button', class: 'zb-nav__logout', onclick: async () => {
      closeMore(false);
      if (await mayLeave(null)) api.signOut();
    } }, 'Logga ut');
    // Valen ligger i en lista i datorns ordning. Under Mer ligger de flaggade valen och Logga ut; `--slot` är
    // platsen uppifrån och ned i listan som öppnas ovanför knappen (längst ned = 0).
    const moreCount = NAV.filter((item) => item.more).length + 1;
    let moreIndex = 0;
    const slot = () => ({ style: `--slot: ${moreCount - 1 - moreIndex++}` });
    const moreItems = [];
    const links = NAV.map((item) => {
      if (!item.more) return h('li', {}, h('a', { href: item.hash, class: 'zb-nav__link' }, item.label));
      const li = h('li', { class: 'zb-nav__item--more', ...slot() }, h('a', { href: item.hash, class: 'zb-nav__link' }, item.label));
      moreItems.push(li);
      return li;
    });
    const logoutItem = h('li', { class: 'zb-nav__item--more zb-nav__item--logout', ...slot() }, logout);
    moreItems.push(logoutItem);
    const moreButton = h('button', { type: 'button', class: 'zb-nav__morebtn', 'aria-expanded': 'false',
      onclick: () => (moreOpen() ? closeMore(true) : openMore()) }, 'Mer');
    links.push(h('li', { class: 'zb-nav__mer' }, moreButton), logoutItem);
    // aria-controls pekar på listan under Mer: ett id för varje val som ligger där.
    moreItems.forEach((li, i) => { li.id = `${MORE_ID}-${i}`; });
    moreButton.setAttribute('aria-controls', moreItems.map((li) => li.id).join(' '));
    const reminder = h('div', { class: 'zb-reminder', role: 'status', hidden: true },
      h('span', {}, 'Det är mer än 30 dagar sedan du laddade ned en säkerhetskopia. '),
      h('a', { href: '#/installningar' }, 'Gå till Inställningar'));
    const view = h('div', { class: 'zb-main__view' });
    const main = h('main', { class: 'zb-main', id: 'zb-main', tabindex: '-1' }, reminder, view);
    const nav = h('nav', { class: 'zb-nav zb-on-green', 'aria-label': 'Huvudmeny' },
      h('a', { href: START, class: 'zb-nav__brand' }, lockup()),
      h('ul', { class: 'zb-nav__links' }, links));
    root.replaceChildren(h('div', { class: 'zb-app' }, nav, main));
    return { nav, main: view, reminder, moreButton, moreItems };
  }

  const moreOpen = () => layout?.moreButton.getAttribute('aria-expanded') === 'true';

  function openMore() {
    layout.moreButton.setAttribute('aria-expanded', 'true');
    layout.nav.dataset.moreOpen = 'true';
    layout.moreItems[0].querySelector('a, button').focus();
  }

  function closeMore(restoreFocus) {
    if (!moreOpen()) return;
    layout.moreButton.setAttribute('aria-expanded', 'false');
    delete layout.nav.dataset.moreOpen;
    if (restoreFocus) layout.moreButton.focus();
  }

  /**
   * Laddar inställningarna en gång när layouten byggs och visar påminnelsen om säkerhetskopian är gammal.
   * Ett fel här får aldrig störa appen: då visas ingen påminnelse.
   */
  async function loadReminder(built) {
    try {
      const [settings] = await api.selectAll('company_settings', 'select=last_backup_at&order=owner_id');
      if (layout === built) built.reminder.hidden = !backupDue(settings?.last_backup_at ?? null, todayIso());
    } catch (err) {
      console.error('Kunde inte läsa inställningarna för påminnelsen', err);
    }
  }

  function markActive(path) {
    const active = activeNavHash(path);
    for (const link of layout.nav.querySelectorAll('.zb-nav__link')) {
      if (link.getAttribute('href') === active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    // Står du på en sida under Mer markeras Mer, och listan stängs när sidan byts.
    if (NAV.some((item) => item.more && item.hash === active)) layout.moreButton.dataset.active = 'true';
    else delete layout.moreButton.dataset.active;
    closeMore(false);
  }

  /**
   * Ofrivillig utloggning (sessionen avvisades): sidan och allt som ägaren skrivit ligger kvar, och inloggningen
   * visas i en ruta ovanpå. Efter inloggningen stängs rutan och ägaren kan spara igen. Sidan ritas om bara när
   * inget osparat finns, eller när någon annan loggade in.
   */
  function showSignInOverlay() {
    if (signInOverlay) return;
    const { card, heading, focus } = login.loginCard({
      api,
      reason: SIGNED_OUT_REASON,
      onSignedIn: () => {
        closeSignInOverlay();
        if (api.session()?.userId !== shownUserId || !hasUnsaved(null)) render();
      },
    });
    const dialog = h('dialog', { class: 'zb-dialog zb-login-overlay', 'aria-labelledby': heading.id }, card);
    // Esc stänger inte rutan: utan inloggning går inget att spara. Webbläsaren låter inte cancel stoppa varje
    // Esc, så en ruta som ändå stängs öppnas igen så länge ägaren är utloggad. closeSignInOverlay släpper
    // rutan först, så att den inte öppnas igen när den stängs med avsikt.
    dialog.addEventListener('cancel', (event) => event.preventDefault());
    dialog.addEventListener('close', () => {
      if (signInOverlay !== dialog || api.session()) return;
      dialog.showModal();
      focus();
    });
    document.body.append(dialog);
    dialog.showModal();
    signInOverlay = dialog;
    focus();
  }

  function closeSignInOverlay() {
    const dialog = signInOverlay;
    signInOverlay = null;
    dialog?.close();
    dialog?.remove();
  }

  async function render() {
    if (!api.session() && signInOverlay) return; // sidan ligger kvar under inloggningsrutan
    const current = ++renderCount;
    leaveGuard = null;
    shownHash = location.hash;
    if (!api.session()) {
      layout = null;
      shownUserId = null;
      await login.render(root, { api, onSignedIn: () => render() });
      return;
    }
    shownUserId = api.session().userId;
    const { path, query } = parseHash(location.hash);
    if (!layout) {
      layout = buildLayout();
      loadReminder(layout);
    }
    markActive(path);

    const { main } = layout;
    const route = matchRoute(path);
    const el = h('div', { class: 'zb-view' });
    main.replaceChildren(el);
    if (!route) {
      el.append(h('h1', { class: 'zb-h2' }, 'Sidan finns inte.'));
      return;
    }
    try {
      const view = await route.load();
      if (current !== renderCount) return;
      /**
       * setLeaveGuard(fn): vyn anger fn(target) som svarar true så länge något osparat skulle gå förlorat.
       * - Appen frågar ("Lämna sidan ändå?") vid varje ändring av adressen, även när bara frågesträngen ändras
       *   (bakåt/framåt i webbläsaren, inskriven adress), utom när vyn själv bett om adressen via navigate: då
       *   ansvarar vyn för att ha frågat först. Appen frågar också innan Logga ut och när fliken stängs eller
       *   laddas om.
       * - target är { path } för en ny adress i appen och null när appen lämnas. Vyn kan använda det för att
       *   släppa inmatning som den själv behåller när den ritas om på samma sökväg.
       * - Vakten tas bort när nästa sida ritas, också när samma vy ritas om; vyn sätter den då igen.
       */
      const setLeaveGuard = (fn) => {
        if (current === renderCount) leaveGuard = fn;
      };
      const ctx = { api, google, navigate, setLeaveGuard, params: { ...query, ...route.params }, today: todayIso() };
      await view.render(el, ctx);
    } catch (err) {
      if (current === renderCount) showError(el, errorText(err));
    }
  }

  // Inställningssidan skickar händelsen efter en lyckad säkerhetskopia: påminnelsen försvinner utan omladdning.
  window.addEventListener(BACKUP_DONE_EVENT, (event) => {
    if (layout) layout.reminder.hidden = !backupDue(event.detail.lastBackupAt, todayIso());
  });
  api.onSignedOut(({ voluntary }) => {
    google.disconnect(); // Drive-token ska inte överleva en utloggning, frivillig eller inte
    // Logga ut, eller ingen sida att behålla: inloggningssidan.
    if (voluntary || !layout) {
      closeSignInOverlay();
      render();
      return;
    }
    showSignInOverlay();
  });
  window.addEventListener('hashchange', async () => {
    const target = location.hash;
    if (signInOverlay) {
      // Bakåt eller en inskriven adress medan inloggningsrutan visas: sidan och inmatningen ligger kvar.
      if (target !== shownHash) history.replaceState(history.state, '', shownHash || location.pathname);
      return;
    }
    const approved = target === approvedHash;
    approvedHash = null;
    const next = { path: parseHash(target).path };
    if (!approved && hasUnsaved(next)) {
      if (!(await mayLeave(next))) {
        // Stanna: adressen återställs utan att sidan ritas om, så att inmatningen ligger kvar.
        if (location.hash === target) history.replaceState(history.state, '', shownHash || location.pathname);
        return;
      }
      if (location.hash !== target) return; // adressen har ändrats igen under frågan
    }
    render();
  });
  // Listan under Mer stängs med Esc (fokus tillbaka till Mer), vid klick utanför och när skärmen blir bred.
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && moreOpen()) closeMore(true);
  });
  document.addEventListener('click', (event) => {
    if (moreOpen() && !layout.nav.contains(event.target)) closeMore(false);
  });
  window.matchMedia('(min-width: 900px)').addEventListener('change', (event) => {
    if (event.matches) closeMore(false);
  });
  window.addEventListener('beforeunload', (event) => {
    if (!hasUnsaved(null)) return;
    event.preventDefault();
    event.returnValue = ''; // äldre Safari och WebKit frågar bara med returnValue
  });
  render();
}

start();
