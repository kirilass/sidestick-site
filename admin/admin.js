// The owner's admin page: the shell (admin panel spec §3 and §7). Plain script, no build step; supabase.js (vendored
// UMD) is loaded first, the sections after it (status.js, actions.js, moderation.js, pilot.js, log.js).
// The shell gives the sections, through window.Admin:
//   rpc(name, params)            calls an admin_* function; throws the server's error (message = its code)
//   act(button, work, options)   runs an action; the message line shows "<ACTION> · <target>" with UNDO for 10 s
//   runBulk(label, rows, call, options)  a bulk action on ticked rows: one queued run, one UNDO for all its log rows
//   armConfirm(button, label, run, options)  the two-press confirmation for what cannot be undone (no window.confirm)
//   section(name, definition)    registers a section shown by its key
// Every read and action is an admin_* server function: the server refuses everyone without an admins row and an aal2
// session (authenticator-app second factor). Text from users is always inserted as text, never as HTML. The page holds
// only the two projects' public addresses and publishable keys.
'use strict';

// Never inside a frame of another page (clickjacking): the page empties itself and stops.
if (window.top !== window.self) {
  document.documentElement.replaceChildren();
  throw new Error('framed');
}

window.Admin = (() => {
  const PROJECTS = {
    development: { url: 'https://zkjoztfhhgtylkuwpggr.supabase.co', key: 'sb_publishable_ixnw88bEZZeWiYUtC2INog_L33K8Rm3',
                   tag: 'DEV' },
    production: { url: 'https://frpgwgeytmksoqvjuntb.supabase.co', key: 'sb_publishable_Ctz4wMC1LzYjoVLqxB5-sw_IzQCEs0M',
                  tag: 'PROD' },
  };
  // The server: ?project= when given, else the one chosen last on this browser (only the choice is kept, never the
  // session), else production (the safe default shows the red band).
  const SERVER_KEY = 'sidestick-admin-server';
  const storedServer = () => { try { return localStorage.getItem(SERVER_KEY); } catch { return null; } };
  const asked = new URLSearchParams(location.search).get('project');
  const projectName = ['development', 'production'].includes(asked) ? asked
    : storedServer() === 'development' ? 'development' : 'production';
  const project = PROJECTS[projectName];
  const SERVER = project.tag;
  // The session lives only as long as this tab (sessionStorage), never in shared browser storage; one per server.
  const db = window.supabase.createClient(project.url, project.key, {
    auth: { storage: window.sessionStorage, storageKey: `sidestick-admin-${projectName}`, persistSession: true,
            autoRefreshToken: true, detectSessionInUrl: false },
  });

  // ------------------------------------------------------------------ wording

  const ERRORS = {
    not_admin: 'This page is for the owner.',
    reason_required: 'Give a reason.',
    too_long: 'The text is too long.',
    bad_state: 'This item has changed meanwhile. The list is reloaded.',
    not_found: 'Not found: it may have been deleted. The list is reloaded.',
    name_taken: 'An operator with that name exists already.',
    name_required: 'Give a name.',
    bad_code: 'The code is 2 to 4 letters or digits.',
    bad_days: 'Choose 7 days, 30 days or permanently.',
    bad_reason: 'Choose a reason.',
    bad_duplicate: 'Give the id of another submission.',
    incomplete: 'Fill in every field.',
    bad_kind: 'Unknown list.',
    bad_decision: 'Unknown decision. Reload the page.',
    bad_action: 'Unknown operator action. Reload the page.',
    changed_since: 'Not undone: it changed since. See the log.',
    not_reversible: 'Not undone: this action cannot be undone.',
    already_undone: 'Not undone: it was undone already.',
    not_open: 'This suggestion was decided already. The list is reloaded.',
    bad_params: 'The edited values are not valid.',
    bad_until: 'Choose a date from today on.',
    not_approved: 'Map only to an approved, shown operator.',
    not_rejected: 'Only a rejected suggestion can be opened again. The list is reloaded.',
    superseded: 'Not undone: Claude has written a newer suggestion for this record.',
    not_logged: 'The action wrote no log row, so nothing was applied. Reload the page.',
    already_decided: 'This report was decided already. The list is reloaded.',
  };
  const NO_FUNCTIONS = 'This server has no admin functions yet.';
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dateTime = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric',
                                                      hour: '2-digit', minute: '2-digit' });
  const dateOnly = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const when = (value) => (value ? dateTime.format(new Date(value)) : '');
  const day = (value) => (value ? dateOnly.format(new Date(value)) : '');
  const short = (id) => String(id ?? '').slice(0, 8);

  // ------------------------------------------------------------------ DOM helpers (text only, never HTML)

  const $ = (id) => document.getElementById(id);

  /** el('div', {class, text, …attributes}, child, …): children are nodes or strings (added as text). */
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (name === 'class') node.className = value;
      else if (name === 'text') node.textContent = String(value);
      else if (name === 'onclick') node.addEventListener('click', value);
      else if (name === 'onchange') node.addEventListener('change', value);
      else if (name in node && typeof value !== 'string') node[name] = value;
      else node.setAttribute(name, value === true ? '' : String(value));
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  /** A word in one of the colour-key colours: '' white, 'g' green, 'a' amber, 'mg' magenta, 'r' red, 'lb' label. */
  const tone = (text, colour = '') => el('span', { class: `state ${colour}`.trim(), text });
  function joinDots(parts) {
    const out = [];
    for (const part of parts.filter((p) => p !== null && p !== undefined && p !== '' && p !== false)) {
      if (out.length) out.push(' · ');
      out.push(part);
    }
    return out;
  }
  const meta = (...parts) => el('p', { class: 'meta' }, ...joinDots(parts));
  const qid = (id) => el('span', { class: 'qid', text: id });

  function errorText(error) {
    const code = String(error?.message ?? error ?? '').trim();
    if (error?.human) return error.human;
    if (ERRORS[code]) return ERRORS[code];
    if (isMissingFunction(error)) return NO_FUNCTIONS;
    if (/jwt|token|session/i.test(code)) return 'The session ended. Sign in again.';
    if (/fetch|network/i.test(code)) return 'Not saved: no connection to the server. Try again.';
    return code ? `Something went wrong (${code.slice(0, 80)}).` : 'Something went wrong.';
  }

  /** PostgREST's answer when the server has no such function (a server the admin migrations never reached). */
  function isMissingFunction(error) {
    return error?.code === 'PGRST202' || /could not find the function/i.test(String(error?.message ?? ''));
  }

  // ------------------------------------------------------------------ message line (the MCDU scratchpad)

  const MESSAGE_SECONDS = 10;
  let messageTimer = null;
  $('scratch-tag').textContent = SERVER;
  $('scratch-tag').classList.toggle('prodtag', SERVER === 'PROD');

  function clearMessage() {
    clearInterval(messageTimer);
    messageTimer = null;
    $('scratch-msg').replaceChildren();
    $('scratch-msg').classList.remove('a');
    $('scratch-timer').textContent = '';
    $('scratch-undo').hidden = true;
    $('scratch-undo').onclick = null;
    $('scratch-undo').textContent = 'Undo';
  }

  /** Shows a message: text, then " · " and the target (kept in its own letter case), then " · " and the suffix (one part
   * or a list of parts). error = amber words.
   * undo = a function run by the UNDO button (labelled undoLabel), offered with a countdown for 10 seconds. */
  function say(text, { target = null, suffix = null, error = false, undo = null, undoLabel = 'Undo',
                       seconds = error ? 15 : MESSAGE_SECONDS } = {}) {
    clearMessage();
    const box = $('scratch-msg');
    box.append(text);
    if (target) box.append(' · ', el('span', { class: 'id', text: target }));
    for (const part of [suffix].flat(Infinity)) if (part) box.append(' · ', part);
    box.classList.toggle('a', error);
    let left = seconds;
    const tick = () => {
      if (undo) $('scratch-timer').textContent = `${left} s`;
      if (left <= 0) clearMessage();
      left -= 1;
    };
    if (undo) {
      const button = $('scratch-undo');
      button.hidden = false;
      button.disabled = false;
      button.textContent = undoLabel;
      button.onclick = () => {
        clearInterval(messageTimer);
        button.disabled = true;
        undo();
      };
    }
    tick();
    messageTimer = setInterval(tick, 1000);
  }
  const sayError = (error) => say(errorText(error), { error: true });
  /** "Undo from LOG" on the message line: a link to the LOG, where the action's row has its own Undo. */
  const undoFromLog = () => el('a', { href: '#log', class: 'c', text: 'Undo from LOG' });

  // ------------------------------------------------------------------ server calls

  let myId = null;

  /** Calls an admin_* function; throws its error (message = the code). A not_admin answer sends the page back through
   * sign-in. */
  async function rpc(name, params = {}) {
    const { data, error } = await db.rpc(name, params);
    if (error) {
      // A refused owner or an ended session goes back through sign-in, which also disarms every armed button.
      if (error.message === 'not_admin' || isSessionError(error)) await route();
      throw error;
    }
    return data;
  }

  /** The newest log row id now, so the rows an action writes can be found afterwards. */
  async function newestLogId() {
    const page = await rpc('admin_list', { p_kind: 'log', p_before: null });
    return Math.max(0, ...page.items.map((row) => Number(row.id)));
  }

  /** The owner's reversible rows written after `since` for the given targets, newest first. The existing admin_*
   * actions do not answer their log id, so the page reads it back (page by page, back to `since`, 20 pages at most);
   * matching the target keeps rows of another action (a second tab, another device, a suggestion applied meanwhile)
   * out of this UNDO. */
  async function rowsSince(since, targets) {
    const wanted = new Set(targets.map(String));
    const rows = [];
    let before = null;
    for (let read = 0; read < 20; read++) {
      const page = await rpc('admin_list', { p_kind: 'log', p_before: before });
      rows.push(...page.items.filter((row) => Number(row.id) > since && row.admin_id === myId && row.reversible
                                               && wanted.has(String(row.target))));
      if (!page.next_before || page.items.some((row) => Number(row.id) <= since)) break;
      before = page.next_before;
    }
    return rows.sort((a, b) => Number(b.id) - Number(a.id));
  }

  // Actions (and UNDO on the message line) run one at a time in this tab, so the log rows one writes are never read
  // back as another's.
  let actQueue = Promise.resolve();
  function enqueue(work) {
    const run = actQueue.then(work);
    actQueue = run.catch(() => {});
    return run;
  }

  /** Runs an action from a button: disables it, then shows "<message> · <target>" on the message line, errors in amber
   * words, and reloads the section with as many pages as were shown and at the same scroll position. Actions queue
   * behind each other.
   * options: message (text, or a function of the answer), target (text shown after it), undo: {targets, rows = 1}:
   * the log targets the action writes (the acted-on ids; or a function of the answer, e.g. a new operator's id) and
   * how many rows it writes. UNDO is offered for 10 seconds only when exactly those rows are found; otherwise the
   * message says "Undo from LOG". An action that answers its own log ids passes undo: {logIds(answer) → ids} instead
   * (no search; no UNDO when the list is empty, or "Undo from LOG" with fromLog), with optional label (the UNDO button's
   * text) and onUndone(). A message function may answer {text, error, suffix} to show amber words or parts after the
   * target. */
  function act(button, work, options = {}) {
    const place = focusPlace(button);
    if (button) button.disabled = true;
    return enqueue(() => runAct(button, work, options, place));
  }

  /** Where keyboard focus was: the card (data-id) and the control's position in it, to come back after a re-render. */
  function focusPlace(button) {
    const card = button?.closest?.('#main [data-id]');
    if (!card) return null;
    const controls = [...card.querySelectorAll('button, input, select, textarea, a[href]')];
    return { id: card.dataset.id, index: Math.max(0, controls.indexOf(button)), had: document.activeElement === button };
  }

  /** After an action: UNDO on the message line while it is shown, else the same card's control at the same place (or
   * the next one), when the focus was on the pressed button and the re-render took it away. */
  function restoreFocus(place) {
    if (!place?.had) return;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const undo = $('scratch-undo');
    if (!undo.hidden && !undo.disabled) {
      undo.focus();
      return;
    }
    const card = [...document.querySelectorAll('#main [data-id]')].find((node) => node.dataset.id === place.id);
    if (!card) return;
    const controls = [...card.querySelectorAll('button, input, select, textarea, a[href]')]
      .filter((node) => !node.disabled && node.getClientRects().length);
    (controls[place.index] ?? controls[controls.length - 1])?.focus();
  }

  async function runAct(button, work, { message = 'Done', target = null, undo = null } = {}, place = null) {
    disarmAll();
    try {
      let since = null;
      if (undo && !undo.logIds) since = await newestLogId().catch(() => null);
      const result = await work();
      const said = typeof message === 'function' ? message(result) : message;
      const text = typeof said === 'object' && said !== null ? said.text : said;
      const error = Boolean(said?.error);
      const suffix = typeof said === 'object' && said !== null ? said.suffix ?? null : null;
      if (!undo) {
        say(text, { target, error, suffix });
      } else if (undo.run) {
        say(text, { target, error, suffix, undoLabel: undo.label ?? 'Undo',
                    undo: () => enqueue(() => undoRun(undo.run, target)) });
      } else if (undo.logIds) {
        const ids = (undo.logIds(result) ?? []).map(Number).sort((a, b) => b - a);
        if (ids.length) {
          say(text, { target, error, suffix, undoLabel: undo.label ?? 'Undo',
                      undo: () => enqueue(() => undoRows(ids.map((id) => ({ id })), target, undo.onUndone,
                                                         undo.onUndoneId)) });
        } else {
          say(text, { target, error, suffix: undo.fromLog ? [suffix, undoFromLog()] : suffix });
        }
      } else {
        const targets = typeof undo.targets === 'function' ? undo.targets(result) : undo.targets;
        const rows = since === null ? [] : await rowsSince(since, targets ?? []).catch(() => []);
        if (rows.length === (undo.rows ?? 1)) {
          say(text, { target, undo: () => enqueue(() => undoRows(rows, target)) });
        } else {
          say(text, { target, suffix: undoFromLog() });
        }
      }
    } catch (error) {
      sayError(error);
    } finally {
      if (button) button.disabled = false;
    }
    await refresh({ keep: true });
    restoreFocus(place);
  }

  /** A bulk action on ticked rows (MODERATION): call(row) for each row, one after another, in one queued run, with
   * "<label> · n of N…" on the message line. Then "<label> · D done", plus " · F failed: <reason>" in amber words when
   * some were refused (the done ones stay done), and one UNDO for the log rows of the done ones (newest first); when
   * those rows cannot all be found, "Undo from LOG". options: button (disabled while it runs), targets(row) (the log
   * targets a row's action writes, default [row.id]), undo (false for what cannot be undone), onUndone (run after
   * UNDO undid every row), skips ({error code: reason}: a refusal with that code is counted as "N skipped: reason",
   * not as failed), suffix(result) (a last part of the message, e.g. what else the run did). The section is reloaded
   * after the run. Answers {done, failed, skipped, logIds}. */
  function runBulk(label, rows, call, { button = null, targets = (row) => [row.id], undo = true, onUndone = null,
                                       skips = {}, suffix = null } = {}) {
    if (button) button.disabled = true;
    disarmAll();
    return enqueue(async () => {
      const result = { done: 0, failed: 0, skipped: {}, logIds: [] };
      let error = null;
      const since = undo ? await newestLogId().catch(() => null) : null;
      const doneTargets = [];
      for (const [n, row] of rows.entries()) {
        say(`${label} · ${n + 1} of ${rows.length}…`, { seconds: 600 });
        try {
          await call(row);
          result.done += 1;
          doneTargets.push(...targets(row));
        } catch (failure) {
          const code = String(failure?.message ?? '');
          if (Object.hasOwn(skips, code)) {
            result.skipped[code] = (result.skipped[code] ?? 0) + 1;
          } else {
            result.failed += 1;
            error ??= failure;
          }
        }
      }
      if (since !== null && result.done) {
        result.logIds = (await rowsSince(since, doneTargets).catch(() => [])).map((row) => Number(row.id));
      }
      const text = [`${label} · ${result.done} done`,
                    result.failed ? `${result.failed} failed: ${errorText(error)}` : null,
                    ...Object.entries(result.skipped).map(([code, n]) => `${n} skipped: ${skips[code]}`),
                    suffix?.(result) ?? null]
        .filter(Boolean).join(' · ');
      const failed = result.failed > 0 || Object.keys(result.skipped).length > 0;
      if (undo && result.done && result.logIds.length === result.done) {
        const ids = [...result.logIds];
        say(text, { error: failed, seconds: MESSAGE_SECONDS,
                    undo: () => enqueue(() => undoRows(ids.map((id) => ({ id })), null, onUndone)) });
      } else if (undo && result.done) {
        say(text, { error: failed, suffix: undoFromLog() });
      } else {
        say(text, { error: failed });
      }
      if (button) button.disabled = false;
      await refresh({ keep: true });
      return result;
    });
  }

  /** UNDO on the message line: undoes the rows newest first through admin_undo; onUndoneId(id) after each one that
   * succeeded (a partial failure leaves the rest as they are), onUndone() after all; it may answer {suffix, error}
   * (e.g. a proposal that could not be opened again), shown after "Undone". */
  async function undoRows(rows, target, onUndone = null, onUndoneId = null) {
    try {
      for (const row of rows) {
        await rpc('admin_undo', { p_log_id: Number(row.id) });
        onUndoneId?.(Number(row.id));
      }
      const after = await onUndone?.();
      say('Undone', { target, suffix: after?.suffix ?? null, error: Boolean(after?.error) });
    } catch (error) {
      sayError(error);
    }
    await refresh({ keep: true });
  }

  /** UNDO of an action undone by its own inverse (e.g. Reject → admin_reopen_suggestion). */
  async function undoRun(run, target) {
    try {
      await run();
      say('Undone', { target });
    } catch (error) {
      sayError(error);
    }
    await refresh({ keep: true });
  }

  // ------------------------------------------------------------------ two-press confirmation

  const ARM_SECONDS = 5;
  const ARM_SETTLE_MS = 700;  // after arming, the button ignores presses this long (a double click, Enter-Enter)
  const armed = new Map();  // button → {timer, text, hint, readyAt}

  function disarm(button) {
    const state = armed.get(button);
    if (!state) return;
    clearInterval(state.timer);
    armed.delete(button);
    button.classList.remove('armed', 'settling', 'soft');
    button.removeAttribute('aria-disabled');
    button.textContent = state.text;
    button.removeAttribute('aria-describedby');
    state.hint?.remove();
  }
  function disarmAll() {
    for (const button of [...armed.keys()]) disarm(button);
  }

  /** The two-press confirmation: the first press arms the button ("<label> on DEV?") with a 5-second countdown, a
   * second press within it runs run(button); the countdown, a section change, the server switch, sign-out and any
   * screen other than the sections cancel it. Armed in red for what cannot be undone (and for everything on PROD);
   * with soft (an action UNDO can take back, e.g. many rows at once) armed in amber. The armed button ignores presses
   * for its first 0.7 s, the second click of a double click and a held key's repeats, so one hurried gesture never
   * confirms. Its width is fixed from the start to fit the longest armed label (PROD), so nothing moves when it arms.
   * options.hint: a short line saying what happens, floating under the button's row (nothing below moves), scrolled
   * into view. */
  function armConfirm(button, label, run, { hint = null, soft = false, text = null } = {}) {
    // text: the armed button says "<text> · press again" itself (on PROD "<text> on PROD · press again"), with no hint
    // line unless one is given; otherwise "<label> on DEV?" with the hint (default "Press again to confirm.").
    const armedText = (server) => (text ? `${text}${server === 'PROD' ? ' on PROD' : ''} · press\u00a0again`
                                        : `${label} on ${server}?`);
    const longest = armedText('PROD').length + 3;  // + the countdown
    button.dataset.arm = '';
    button.style.setProperty('--arm-w', `calc(${longest}ch + ${(longest * 0.05).toFixed(2)}em + 32px)`);
    button.addEventListener('keydown', (event) => {
      if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
    });
    button.addEventListener('click', (event) => {
      if (event.detail > 1) return;  // the second click of a double click
      if (armed.has(button)) {
        if (Date.now() < armed.get(button).readyAt) return;
        disarm(button);
        run(button);
        return;
      }
      disarmAll();
      const state = { text: button.textContent, timer: null, hint: null, readyAt: Date.now() + ARM_SETTLE_MS };
      armed.set(button, state);
      button.classList.add('settling');
      button.setAttribute('aria-disabled', 'true');
      setTimeout(() => {
        if (armed.get(button) !== state) return;
        button.classList.remove('settling');
        button.removeAttribute('aria-disabled');
      }, ARM_SETTLE_MS);
      let left = ARM_SECONDS;
      const count = el('span', { class: 'm cd', text: left });
      button.replaceChildren(armedText(SERVER), count);
      button.classList.add('armed');
      const amber = soft && SERVER !== 'PROD';
      button.classList.toggle('soft', amber);
      if (hint || !text) {
        const id = `arm-${Math.random().toString(36).slice(2, 9)}`;
        state.hint = el('p', { class: `hint float${amber ? ' soft' : ''}`, id, text: hint ?? 'Press again to confirm.' });
        button.setAttribute('aria-describedby', id);
        const host = button.closest('.acts, .armwrap, .slot, .applybar') ?? button.parentElement;
        host.classList.add('armhost');
        host.append(state.hint);
        // On a phone the hint may sit under the message line: bring it (and the button above it) into view.
        state.hint.scrollIntoView({ block: 'nearest' });
      } else {
        button.scrollIntoView({ block: 'nearest' });
      }
      state.timer = setInterval(() => {
        left -= 1;
        if (left <= 0) disarm(button);
        else count.textContent = left;
      }, 1000);
    });
    return button;
  }

  // ------------------------------------------------------------------ screens and the server switch

  const SCREENS = ['screen-loading', 'screen-email', 'screen-code', 'screen-factor', 'screen-refused', 'screen-retry',
                   'screen-app'];
  function show(screen) {
    if (screen !== 'screen-app') disarmAll();
    for (const id of SCREENS) $(id).hidden = id !== screen;
    $('keys').hidden = screen !== 'screen-app';
  }

  $('srv-dev').setAttribute('aria-pressed', String(SERVER === 'DEV'));
  $('srv-prod').setAttribute('aria-pressed', String(SERVER === 'PROD'));
  $('prodband').hidden = SERVER !== 'PROD';
  document.title = `${SERVER} · Admin · Sidestick PRO`;
  // Edits not yet applied (ACTIONS registers Admin.unsaved): a reload, the server switch and sign-out would lose them,
  // so the switch and sign-out ask for a second press on the page, and the browser asks before a reload or close.
  let leaving = false;
  const unsaved = () => Boolean(window.Admin?.unsaved?.());
  window.addEventListener('beforeunload', (event) => {
    if (leaving || !unsaved()) return;
    event.preventDefault();
    event.returnValue = '';
  });
  let discard = null;  // {button, until}: the first press of a switch or sign-out with edits not saved
  function leaveGuard(button) {
    if (!unsaved() || (discard?.button === button && Date.now() < discard.until)) {
      discard = null;
      leaving = true;
      return true;
    }
    discard = { button, until: Date.now() + ARM_SECONDS * 1000 };
    say('Edits in ACTIONS not saved · press again to discard them', { error: true, seconds: ARM_SECONDS });
    return false;
  }

  for (const [id, name] of [['srv-dev', 'development'], ['srv-prod', 'production']]) {
    $(id).addEventListener('click', () => {
      if (name === projectName) return;
      if (!leaveGuard($(id))) return;
      disarmAll();
      clearApp();
      try { localStorage.setItem(SERVER_KEY, name); } catch { /* the choice is a convenience only */ }
      // Each server has its own session in this tab; the other one may still need its sign-in.
      location.assign(`?project=${name}${location.hash}`);
    });
  }

  // ------------------------------------------------------------------ sign-in

  let pendingEmail = '';

  /** A sign-in error on the message line and under its field (aria-invalid, described by the line). */
  function fieldError(id, text) {
    const field = $(id);
    const line = $(`${id}-error`);
    field.setAttribute('aria-invalid', 'true');
    line.textContent = text;
    line.hidden = false;
    say(text, { error: true });
    field.focus();
  }
  function clearFieldError(id) {
    $(id).removeAttribute('aria-invalid');
    $(`${id}-error`).hidden = true;
    $(`${id}-error`).textContent = '';
  }
  for (const id of ['email', 'code', 'totp']) $(id).addEventListener('input', () => clearFieldError(id));

  $('email-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = $('email').value.trim();
    if (!email.includes('@')) return fieldError('email', 'Enter your email address.');
    const button = event.submitter;
    if (button) button.disabled = true;
    const { error } = await db.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (button) button.disabled = false;
    if (error) {
      return fieldError('email', error.status === 429 ? 'Too many codes. Wait a minute and try again.'
                                                      : 'The code could not be sent.');
    }
    clearFieldError('email');
    goToCode(email);
  });

  $('have-code').addEventListener('click', () => {
    const email = $('email').value.trim();
    if (!email.includes('@')) return fieldError('email', 'Enter your email address first.');
    clearFieldError('email');
    goToCode(email);
  });

  function goToCode(email) {
    pendingEmail = email;
    $('code-sent-to').textContent = `Enter the code sent to ${email}.`;
    $('code').value = '';
    show('screen-code');
    $('code').focus();
  }

  $('other-email').addEventListener('click', () => show('screen-email'));

  $('code-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const token = $('code').value.replace(/\s+/g, '');
    if (!/^\d{6,10}$/.test(token)) return fieldError('code', 'Enter the code from the email.');
    const { error } = await db.auth.verifyOtp({ email: pendingEmail, token, type: 'email' });
    if (error) return fieldError('code', 'That code did not work. Check it, or send a new one.');
    clearFieldError('code');
    await route();
  });

  let factorId = null;
  $('factor-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const code = $('totp').value.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code)) return fieldError('totp', 'Enter the 6 digits from the app.');
    const { error } = await db.auth.mfa.challengeAndVerify({ factorId, code });
    if (error) return fieldError('totp', 'That code did not work. Wait for the next one and try again.');
    clearFieldError('totp');
    $('totp').value = '';
    await route();
  });

  /** Empties everything the sections showed (sign-out, server switch). */
  function clearApp() {
    generation += 1;
    pagesLoaded = {};
    $('main').replaceChildren();
    for (const node of document.querySelectorAll('[data-count]')) node.textContent = '';
  }

  /** An expired or refused session (sign in again), as opposed to a network or server fault (try again). */
  function isSessionError(error) {
    const text = `${error?.code ?? ''} ${error?.message ?? ''}`;
    return error?.status === 401 || /PGRST30\d|jwt|token|session|not_authenticated/i.test(text);
  }

  $('retry').addEventListener('click', async (event) => {
    event.target.disabled = true;
    try {
      await route();
    } finally {
      event.target.disabled = false;
    }
  });

  $('sign-out').addEventListener('click', async () => {
    if (!leaveGuard($('sign-out'))) return;
    leaving = false;
    window.Admin?.discardEdits?.();
    disarmAll();
    clearApp();
    clearMessage();
    await db.auth.signOut({ scope: 'local' });
    await route();
  });

  function whoLine(email, secondFactor) {
    // On a phone the address is left out (the brand row keeps 2FA and Sign out).
    $('who').replaceChildren(el('span', { class: 'id', text: email ?? '' }),
                             secondFactor ? el('span', { class: 'sep', text: ' · ' }) : '',
                             secondFactor ? el('span', { class: 'fa' }, '2FA ', el('b', { class: 'g', text: 'ON' })) : '');
  }

  /** Decides what to show: sign-in, the second factor, the refusal, or the sections. */
  async function route() {
    const { data: { session } } = await db.auth.getSession();
    $('sign-out').hidden = !session;
    whoLine(session?.user?.email, false);
    myId = session?.user?.id ?? null;
    if (!session) {
      show('screen-email');
      return;
    }
    const level = await db.auth.mfa.getAuthenticatorAssuranceLevel();
    if (level.data?.currentLevel !== 'aal2') {
      await secondFactor();
      return;
    }
    whoLine(session.user.email, true);
    const { error } = await db.rpc('admin_inbox');
    if (error) {
      if (error.message === 'not_admin') {
        show('screen-refused');
      } else if (isSessionError(error)) {
        show('screen-email');
        sayError(error);
      } else {
        // Offline or a server fault: the session is still good, so no new code is needed; try again.
        $('retry-reason').textContent = errorText(error);
        show('screen-retry');
      }
      return;
    }
    show('screen-app');
    await refresh();
  }

  async function secondFactor() {
    $('totp').value = '';
    const factors = await db.auth.mfa.listFactors();
    if (factors.error) {
      sayError(factors.error);
      show('screen-email');
      return;
    }
    const verified = (factors.data.totp ?? []).filter((f) => f.status === 'verified');
    if (verified.length) {
      factorId = verified[0].id;
      $('enrol').hidden = true;
      show('screen-factor');
      $('totp').focus();
      return;
    }
    // No factor yet: remove half-finished enrolments, then enrol a new one.
    for (const factor of (factors.data.all ?? []).filter((f) => f.factor_type === 'totp' && f.status !== 'verified')) {
      await db.auth.mfa.unenroll({ factorId: factor.id });
    }
    const enrolled = await db.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Sidestick PRO admin',
                                                issuer: 'Sidestick PRO' });
    if (enrolled.error) {
      sayError(enrolled.error);
      return;
    }
    factorId = enrolled.data.id;
    $('qr').src = enrolled.data.totp.qr_code;
    $('otpauth').href = enrolled.data.totp.uri;
    $('secret').textContent = enrolled.data.totp.secret.replace(/(.{4})/g, '$1 ').trim();
    $('enrol').hidden = false;
    show('screen-factor');
  }

  // ------------------------------------------------------------------ sections

  const KEYS = ['status', 'actions', 'moderation', 'pilot', 'log'];
  const DEFAULT_SECTION = 'status';
  // Addresses of the old moderation page (#reports …), kept working after the move.
  const LEGACY = { inbox: 'moderation', reports: 'moderation/reports', comments: 'moderation/comments',
                   submissions: 'moderation/submissions', operators: 'moderation/operators',
                   installs: 'moderation/installs' };
  const SECTIONS = {};
  let pagesLoaded = {};  // admin_list kind → pages shown; kept when an action reloads the section, reset on navigation
  let keepPages = false;
  let generation = 0;  // raised on sign-out, so a refresh still in flight never fills the page again

  /** Registers a section: definition = {title, render({path, keep}) → nodes (or {nodes, sub})}. A later script may
   * register the same name again to replace it. */
  function section(name, definition) {
    SECTIONS[name] = typeof definition === 'function' ? { title: name, render: definition } : definition;
  }

  function current() {
    const raw = location.hash.replace(/^#/, '');
    if (LEGACY[raw]) {
      history.replaceState(null, '', `#${LEGACY[raw]}`);
      return current();
    }
    const [name, ...rest] = raw.split('/');
    return SECTIONS[name] ? { name, path: rest.join('/') } : { name: DEFAULT_SECTION, path: '' };
  }

  window.addEventListener('hashchange', () => {
    disarmAll();
    pagesLoaded = {};
    if (!$('screen-app').hidden) refresh();
  });

  // Pressing the key of the section already open reloads it (the address does not change, so no hashchange).
  for (const link of document.querySelectorAll('#keys a')) {
    link.addEventListener('click', (event) => {
      if (link.getAttribute('href') !== location.hash) return;
      event.preventDefault();
      disarmAll();
      pagesLoaded = {};
      refresh();
    });
  }

  // Back to a tab left open: data older than 5 minutes is read again, keeping the pages and the scroll position.
  const STALE_MS = 5 * 60 * 1000;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || $('screen-app').hidden) return;
    if (Date.now() - (Admin.loadedAt ?? 0) > STALE_MS) refresh({ keep: true, revisit: true });
  });

  /** What waits for the owner in MODERATION (MODERATION v3: every decision goes through Claude): reported comments
   * still visible (an insult may need hiding at once), submissions not yet sent to Claude, and accepted submissions
   * not yet published (Mark published is pressed by the owner). Reports, hidden comments, typed names and the sent
   * submissions wait for Claude and are left out. The MODERATION key and STATUS use this one rule. */
  function waitingForYou(counts) {
    const n = (value) => Number(value) || 0;
    return n(counts?.reported_comments) + n(counts?.submissions_unsent) + n(counts?.submissions_unpublished);
  }

  function setCount(name, value) {
    for (const node of document.querySelectorAll(`[data-count="${name}"]`)) {
      node.textContent = value ? String(value) : '';
    }
  }

  /** Reloads the counts and the open section. With keep (after an action) a paged list loads as many pages as were
   * shown and the page keeps its scroll position. With revisit as well (back to a tab left open, nothing done), a
   * section shows the same records as before: a decided record opened by its link stays (keep alone means an action
   * was just done there, and a decided record then leaves its list). */
  async function refresh({ keep = false, revisit = false } = {}) {
    if ($('screen-app').hidden) return;
    const scrollY = window.scrollY;
    const mine = generation;
    const stale = () => mine !== generation || $('screen-app').hidden;
    const { name, path } = current();
    for (const link of document.querySelectorAll('#keys a')) {
      if (link.dataset.section === name) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    let counts;
    try {
      counts = await rpc('admin_inbox');
    } catch (error) {
      if (!stale()) sayError(error);
      return;
    }
    if (stale()) return;
    Admin.counts = counts;
    Admin.loadedAt = Date.now();
    setCount('moderation', waitingForYou(counts));
    if (counts.open_suggestions !== undefined) setCount('suggestions', counts.open_suggestions);
    const definition = SECTIONS[name];
    $('h-section').textContent = definition.title;
    $('section-sub').textContent = '';
    if (!keep) $('main').replaceChildren(el('p', { class: 'empty lb', text: 'Loading…' }));
    try {
      keepPages = keep;
      const answer = await definition.render({ path, keep, revisit: keep && revisit, counts });
      const nodes = Array.isArray(answer) ? answer : answer.nodes;
      if (!stale() && current().name === name) {
        $('main').replaceChildren(...nodes.filter(Boolean));
        if (!Array.isArray(answer) && answer.sub) $('section-sub').textContent = answer.sub;
        if (keep) {
          window.scrollTo(0, scrollY);
        } else if (!Array.isArray(answer) && answer.focus?.isConnected) {
          // A record opened by its link (ACTIONS, LOG): scrolled to, marked and focused.
          answer.focus.classList.add('focus');
          answer.focus.setAttribute('tabindex', '-1');
          answer.focus.scrollIntoView({ block: 'center' });
          answer.focus.focus({ preventScroll: true });
        }
      }
    } catch (error) {
      if (!stale()) {
        $('main').replaceChildren(el('p', { class: 'empty a', text: `Could not load. ${errorText(error)}` }));
      }
    }
  }

  const MATCH_PAGES = 20;

  /** A paged list: the first page, then Load older appends the next page (p_before = next_before). With match (a
   * filter of the items, e.g. one pilot's rows; admin_list has no filter of its own) the pages are read up to 20 deep
   * at once and only the matching items are drawn, with a note when older pages were not searched. With waiting the
   * server answers only what still waits for a decision (admin_list p_waiting: reports, comments, submissions). */
  async function pagedList(kind, renderItem, emptyText, { match = null, find = null, waiting = false } = {}) {
    const list = (before) => rpc('admin_list', { p_kind: kind, p_before: before, ...(waiting ? { p_waiting: true } : {}) });
    if (match) return matchedList(list, renderItem, emptyText, match);
    const holder = el('div', { class: 'list' });
    let wanted = keepPages ? (pagesLoaded[kind] ?? 1) : 1;
    if (find) wanted = MATCH_PAGES;  // pages are read until the record is found, 20 at most
    pagesLoaded[kind] = 1;
    const first = await list(null);
    const append = (page) => {
      for (const item of page.items) holder.append(renderItem(item));
      if (page.next_before) {
        const more = el('button', { type: 'button', class: 'btn', text: 'Load older' });
        more.addEventListener('click', async () => {
          more.disabled = true;
          try {
            const next = await list(page.next_before);
            more.parentElement.remove();
            pagesLoaded[kind] = (pagesLoaded[kind] ?? 1) + 1;
            append(next);
          } catch (error) {
            more.disabled = false;
            sayError(error);
          }
        });
        holder.append(el('div', { class: 'acts start more' }, more));
      }
    };
    if (!first.items.length) holder.append(el('p', { class: 'empty', text: emptyText }));
    // After an action: the pages that were shown, loaded again before the list is drawn.
    const pages = [first];
    const found = () => pages.some((page) => page.items.some(find));
    while (pages.length < wanted && pages[pages.length - 1].next_before && !(find && found())) {
      pages.push(await list(pages[pages.length - 1].next_before));
    }
    pagesLoaded[kind] = pages.length;
    const last = pages.pop();
    for (const page of pages) for (const item of page.items) holder.append(renderItem(item));
    append(last);
    return holder;
  }

  async function matchedList(list, renderItem, emptyText, match) {
    const holder = el('div', { class: 'list' });
    let page = await list(null);
    let read = 1;
    const found = page.items.filter(match);
    while (page.next_before && read < MATCH_PAGES) {
      page = await list(page.next_before);
      read += 1;
      found.push(...page.items.filter(match));
    }
    for (const item of found) holder.append(renderItem(item));
    if (!found.length) holder.append(el('p', { class: 'empty', text: emptyText }));
    if (page.next_before) holder.append(meta(`Searched the newest ${read} pages only; older ones were not read.`));
    return holder;
  }

  // ------------------------------------------------------------------ start (after every section script has run)

  db.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      disarmAll();
      clearApp();
      show('screen-email');
      $('sign-out').hidden = true;
      whoLine('', false);
    }
  });
  document.addEventListener('DOMContentLoaded', () => {
    route().catch((error) => {
      sayError(error);
      show('screen-email');
    });
  });

  return {
    SERVER, ERRORS, MONTHS, counts: null,
    el, tone, meta, joinDots, qid, when, day, short, waitingForYou,
    rpc, act, runBulk, armConfirm, newestLogId, rowsSince, disarmAll, say, sayError, errorText, section, pagedList, refresh, setCount, enqueue,
    loadedAt: 0,
  };
})();
