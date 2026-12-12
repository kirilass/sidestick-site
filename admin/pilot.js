// PILOT on the admin page (admin panel spec §6): one pilot by exact email (admin_pilot; the server logs every search,
// found or not, as view_pilot with the email hashed). The card shows the account, the active device, access and its
// grants, bonus days, public name, comment pause and counts with links into MODERATION filtered to the pilot. Actions:
// give, extend or shorten manual access (an earlier end than the running manual one asks for a second press), remove
// manual access, release the active device and lift a comment pause, each with a required reason (the button stays
// disabled until one is typed). Each action row: the fields with their labels above them, the button in one fixed
// width on the fields' bottom line. Each is logged with the pilot's id and undone through UNDO on the message line or in
// the LOG. After an action the card is read again with admin_pilot_by_id, which logs no extra view (the action's row
// records the access); a search the owner types, and a return to the section, log view_pilot through admin_pilot.
// Never test results, notes or flags. Text from users is inserted as text.
'use strict';

(() => {
  const { el, tone, day, when, rpc, act, armConfirm, disarmAll, section } = Admin;

  const PROVIDERS = { apple: 'Apple', google: 'Google', facebook: 'Facebook', email: 'email' };
  const SOURCES = { app_store: 'App Store', web: 'Web', bonus: 'Bonus', promo: 'Promo', manual: 'Manual' };
  const PLATFORMS = { ios: 'iPhone', ipados: 'iPad', web: 'Web' };
  // The pilot's id → email, so MODERATION filtered to a pilot can name the address without it in the page address.
  Admin.pilotEmails = Admin.pilotEmails ?? new Map();

  let query = '';  // the address searched last; kept while the page is open, so the card is read again after an action
  let shownId = null;  // the pilot on the card, for the re-read after an action

  // Values are information only: green (FMGC colour key); quiet ones (none) in the label colour.
  const row = (key, value, colour = 'g') => el('div', { class: 'row' }, el('span', { class: 'k', text: key }),
    el('span', { class: 'dots', 'aria-hidden': 'true' }), el('span', { class: `v m ${colour}` }, value));
  const plan = (product) => {
    const months = /\.(\d+)m$/.exec(product ?? '')?.[1];
    if (months) return `${months} ${months === '1' ? 'month' : 'months'}`;
    return product ?? null;
  };
  const future = (value) => value && Date.parse(value) > Date.now();

  /** A date input (YYYY-MM-DD) as the end of that day in UTC. */
  const endOfDay = (value) => new Date(`${value}T23:59:59Z`).toISOString();
  const isoDate = (value) => new Date(value).toISOString().slice(0, 10);

  // ---------------------------------------------------------------- the card (left column)

  function accountBlock(p) {
    const device = p.device
      ? `${PLATFORMS[p.device.platform] ?? p.device.platform ?? 'device'} · checked ${when(p.device.last_check)}`
      : null;
    const paused = future(p.mute?.until);
    const grants = p.grants ?? [];
    const access = future(p.access_ends_at);
    const tab = (name, label, count) => el('a', { href: `#moderation/${name}/pilot/${p.id}` }, `${label} ${count ?? 0}`);
    return el('div', {},
      el('h3', { text: 'Account' }),
      row('Email', el('span', { class: 'id', text: p.email ?? '' })),
      row('Sign-in methods', (p.providers ?? []).map((x) => PROVIDERS[x] ?? x).join(' · ') || 'none'),
      row('Created', day(p.created_at)),
      row('Active device', device ?? 'none', device ? 'g' : 'lb'),
      row('Public name', p.public_name ? el('span', { class: 'id', text: p.public_name }) : 'none',
          p.public_name ? 'g' : 'lb'),
      row('Comment pause', paused ? `until ${day(p.mute.until)}` : 'none', paused ? 'mg' : 'g'),
      paused && p.mute.reason ? el('p', { class: 'note' }, 'Reason: ', el('span', { class: 'own', text: p.mute.reason }))
                              : null,
      el('h3', {}, access ? 'Access until ' : 'No full access',
         access ? el('span', { class: 'm g', text: day(p.access_ends_at) }) : null),
      ...grants.map((g) => row([SOURCES[g.source] ?? g.source, plan(g.product_id)].filter(Boolean).join(' · '),
                               `${day(g.ends_at)}${g.will_renew === true ? ' · renews' : g.will_renew === false ? ' · ends' : ''}`,
                               'g')),
      grants.length ? null : el('p', { class: 'note', text: 'No grant running.' }),
      row('Bonus waiting', `${Number(p.bonus?.days_waiting ?? 0)} d`),
      row('Accepted · days granted', `${p.bonus?.accepted ?? 0} · ${p.bonus?.days_granted ?? 0} d`),
      el('p', { class: 'links' }, tab('reports', 'Reports', p.counts?.reports),
         tab('comments', 'Comments', p.counts?.comments), tab('submissions', 'Submissions', p.counts?.submissions)));
  }

  // ---------------------------------------------------------------- actions (right column)

  const reasonField = (label, placeholder = null) =>
    el('input', { class: 'field reason', type: 'text', maxlength: 200, autocomplete: 'off', 'aria-label': label,
                  placeholder });
  /** The reason field with its short visible label. */
  const reasonBox = (reason) => el('label', { class: 'fl grow' }, el('span', { class: 'flt', text: 'Reason' }), reason);

  /** One action row: fields, then the button, enabled once a reason is typed (the disabled button says so). */
  function actionRow(name, { fields = [], reason = null, slot, ready = () => true, idle = null }) {
    const sync = () => {
      const typed = !reason || reason.value.trim() !== '';
      for (const button of slot.querySelectorAll('button.go')) button.disabled = !typed || !ready();
    };
    reason?.addEventListener('input', sync);
    const holder = el('div', { class: 'ar', 'data-act': name },
      fields.length || reason ? el('div', { class: 'in' }, ...fields, reason ? reasonBox(reason) : null)
                              : el('span', { class: 'lb idle', text: idle ?? '' }),
      slot);
    return { holder, sync };
  }

  function grantRow(p) {
    const manual = (p.grants ?? []).find((g) => g.source === 'manual' && future(g.ends_at));
    const today = isoDate(Date.now());
    const date = el('input', { class: 'field', type: 'date', min: today, 'aria-label': 'Manual access until 23:59 UTC',
                               value: isoDate(Math.max(Date.now(), Date.parse(manual?.ends_at ?? 0)) + 30 * 86400e3) });
    const dateBox = el('label', { class: 'fl date' }, el('span', { class: 'flt', text: 'Until 23:59 UTC' }), date);
    const reason = reasonField('Reason for manual access');
    const valid = () => /^\d{4}-\d{2}-\d{2}$/.test(date.value) && date.value >= today;
    const shortening = () => valid() && manual && Date.parse(endOfDay(date.value)) < Date.parse(manual.ends_at);
    const target = p.email;
    const send = (b, message) => act(b, () => rpc('admin_grant',
      { p_user: p.id, p_until: endOfDay(date.value), p_reason: reason.value.trim() }),
    { message, target, undo: { targets: [p.id] } });

    const give = el('button', { type: 'button', class: 'btn go', text: manual ? 'Extend manual access' : 'Give manual access' });
    give.addEventListener('click', () => send(give, manual ? 'Manual access extended' : 'Manual access given'));
    // Shortening can be undone from the message line or the LOG: armed in amber.
    const shorten = armConfirm(el('button', { type: 'button', class: 'btn go', text: 'Shorten manual access' }),
      'Shorten', (b) => send(b, 'Manual access shortened'),
      { hint: `Manual access now runs to ${day(manual?.ends_at)}.`, soft: true });
    const slot = el('span', { class: 'slot acts' });  // .acts: armConfirm puts its hint after it
    const { holder, sync } = actionRow('grant', { fields: [dateBox], reason, slot, ready: valid });
    const place = () => {
      const wanted = shortening() ? shorten : give;
      if (slot.firstChild !== wanted) {
        disarmAll();
        slot.replaceChildren(wanted);
      }
      sync();
    };
    date.addEventListener('input', place);
    date.addEventListener('change', place);
    place();
    return holder;
  }

  function simpleRow(name, { available, idle, note = null, label, placeholder, call, message, p, needsReason = true }) {
    const reason = available && needsReason ? reasonField(`Reason: ${label.toLowerCase()}`, placeholder) : null;
    const button = el('button', { type: 'button', class: 'btn go', text: label, disabled: !available });
    if (available) {
      button.addEventListener('click', () => act(button, () => call(reason?.value.trim()),
                                                 { message, target: p.email, undo: { targets: [p.id] } }));
    }
    const slot = el('span', { class: 'slot acts' }, button);
    const { holder, sync } = actionRow(name, { reason, slot, idle: available ? note : idle });
    if (available) sync();
    return holder;
  }

  function actionsBlock(p) {
    const manual = (p.grants ?? []).some((g) => g.source === 'manual' && future(g.ends_at));
    const paused = future(p.mute?.until);
    return el('div', {},
      el('h3', { text: 'Actions · reason required' }),
      grantRow(p),
      simpleRow('revoke', { p, available: manual, idle: 'No manual grant running', label: 'Remove manual access',
                            call: (r) => rpc('admin_revoke_grant', { p_user: p.id, p_reason: r }),
                            message: 'Manual access removed' }),
      simpleRow('unmute', { p, available: paused, idle: 'No comment pause', label: 'Lift pause',
                            placeholder: `Pause until ${paused ? day(p.mute.until) : ''}`,
                            call: (r) => rpc('admin_unmute', { p_user: p.id, p_reason: r }), message: 'Comment pause lifted' }),
      simpleRow('release', { p, available: Boolean(p.device), idle: 'No active device', label: 'Release device',
                             placeholder: 'Reason, e.g. lost phone',
                             call: (r) => rpc('admin_release_device', { p_user: p.id, p_reason: r }),
                             message: 'Device released' }),
      el('p', { class: 'note', text: 'Not shown: test results, notes, flags. No account deletion here.' }));
  }

  // ---------------------------------------------------------------- the section

  async function result(holder, { reread = false } = {}) {
    if (!query) {
      holder.replaceChildren(el('p', { class: 'empty lb', text: 'Type the pilot’s email address. Only an exact match is shown.' }));
      return;
    }
    const pilot = reread && shownId ? await rpc('admin_pilot_by_id', { p_user: shownId })
                                    : await rpc('admin_pilot', { p_email: query });
    shownId = pilot?.id ?? null;
    if (!pilot) {
      holder.replaceChildren(el('p', { class: 'empty' }, 'No pilot with that email. ',
        el('span', { class: 'lb', text: 'Only exact matches are shown, and this search is logged.' })));
      return;
    }
    Admin.pilotEmails.set(String(pilot.id), pilot.email);
    holder.replaceChildren(el('div', { class: 'pcard' }, accountBlock(pilot), actionsBlock(pilot)));
  }

  section('pilot', {
    title: 'Pilot',
    async render({ keep = false } = {}) {
      const input = el('input', { id: 'pilot-email', class: 'field', type: 'email', autocomplete: 'off',
                                  spellcheck: 'false', value: query, placeholder: 'pilot@example.com' });
      const go = el('button', { id: 'pilot-search', class: 'btn', type: 'submit', text: 'Search' });
      const holder = el('div', { class: 'presult' });
      const form = el('form', { class: 'search', role: 'search' },
        el('label', { class: 'lb', for: 'pilot-email', text: 'Email, exact match' }), input, go);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        query = input.value.trim();
        go.disabled = true;
        holder.replaceChildren(el('p', { class: 'empty lb', text: 'Searching…' }));
        try {
          await result(holder);
        } catch (error) {
          holder.replaceChildren(el('p', { class: 'empty a', text: `Could not search. ${Admin.errorText(error)}` }));
        } finally {
          go.disabled = false;
        }
      });
      await result(holder, { reread: keep });
      return { nodes: [form, holder], sub: 'every view is logged' };
    },
  });

  void tone;
})();
