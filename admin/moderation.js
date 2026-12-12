// MODERATION on the admin page (admin panel spec §3, §7; MODERATION v3, owner 2026-11-11): reports, comments,
// submissions, typed operator names and installs. Every decision goes through Claude: a new report, reported comment
// or typed name reaches Claude by itself, a submission after "Send to Claude", and Claude's proposal is decided in
// ACTIONS. MODERATION keeps the lists to look at, bulk Spam (reports) and bulk Hide with one reason (comments), and
// the urgent single actions behind one MORE per row: Spam and Block install (reports), Hide now, Mute or Unmute
// (comments), Dismiss (typed names).
// Each waiting row shows the pilot's text and Claude's state: "Waiting for Claude" (white), or "Proposal in ACTIONS ›"
// (a cyan link) once Claude's open suggestion for it exists (admin_suggestions('open')). An urgent action on a row
// with Claude's proposal withdraws it (admin_reject_suggestion): the message says "… · Claude's proposal withdrawn"
// and UNDO undoes the action and opens the proposal again.
// The lists hold only what waits (admin_list p_waiting), so a decided record leaves its list and UNDO brings it back.
// #moderation/<tab>/pilot/<user id> (the links on the PILOT card) shows all that pilot's records, decided ones too.
// #moderation/<tab>/<record> (the links in ACTIONS and LOG) asks whether the record waits (admin_record_waits), opens
// the tab on the list it is on (the waiting one, or the whole one for a decided record), reads pages until the record
// is found (20 at most), scrolls to it and marks it. Back to a tab left open (revisit) shows the same records; only
// after an action does a decided record leave its list.
// Every action goes through Admin.act or Admin.runBulk (message line with UNDO); Dismiss of a typed name, which cannot
// be undone, and a permanent mute use the two-press Admin.armConfirm, never a browser dialog. Text from users is
// always inserted as text. Fields carry short labels above them; buttons sit on the fields' bottom line.
// Layout: the inboxes are an index left of the list (a two-column grid above it on a phone). Amber counts only for
// what waits for our team: reported comments still visible, and submissions not sent to Claude or accepted and not
// yet published (Mark published is ours); otherwise the white total. Hidden comments have no tick (nothing to bulk-hide). The bulk bar sits on top, greyed while nothing is ticked.
'use strict';

(() => {
  const { el, tone, meta, qid, when, day, short, rpc, act, runBulk, armConfirm, say, section,
          pagedList, newestLogId, rowsSince } = Admin;

  const NB = ' ';
  /** Dates and times never break inside. */
  const nb = (text) => String(text).replace(/ /g, NB);
  const stamp = (value) => nb(when(value));
  const date = (value) => nb(day(value));

  const CATEGORY = { answer: 'Answer', wording: 'Wording', explanation: 'Explanation', picture: 'Picture', other: 'Other' };
  const REPORT_STATE = { sent: ['New', ''], fixed: ['Fixed in an update', 'g'], no_change: ['No change needed', 'g'],
                         spam: ['Spam', 'lb'] };
  const HIDE_REASONS = ['Copied exam or manual material', 'Wrong or misleading', 'Rude', 'Spam'];
  const SUBMISSION_STATE = { sent: ['Sent', ''], in_review: ['In review', ''], accepted: ['Accepted', 'g'],
                             published: ['Published', 'g'], not_accepted: ['Not accepted', 'lb'] };
  const NOT_ACCEPTED = { duplicate_bank: 'Duplicate of a bank question',
                         duplicate_submission: 'Duplicate of an earlier submission',
                         unverifiable: 'Could not be verified in the manuals', operator_specific: 'Operator-specific',
                         unclear: 'Unclear or incomplete', other: 'Other' };
  const TABS = [['reports', 'Reports'], ['comments', 'Comments'], ['submissions', 'Submissions'],
                ['operators', 'Operators'], ['installs', 'Installs']];
  const WITHDRAWN = 'Claude\'s proposal withdrawn';

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  /** A word in a colour of the key, in its own letter case (tone() is upper case). */
  const word = (text, colour) => el('span', { class: colour, text });
  const button = (text, onClick, cls = '') => {
    const b = el('button', { type: 'button', class: `btn ${cls}`.trim(), text });
    if (onClick) b.addEventListener('click', () => onClick(b));
    return b;
  };
  const field = (props) => el('input', { ...props, class: `field ${props.class ?? ''}`.trim() });
  const select = (label, options) => el('select', { class: 'field', 'aria-label': label },
    options.map(([value, text]) => el('option', { value, text })));
  /** A field with a short visible label above it (the aria-label stays the full name). */
  const labelled = (text, control, cls = 'grow') => el('label', { class: `fl ${cls}` }, el('span', { class: 'flt', text }),
                                                       control);
  const acts = (...children) => el('div', { class: 'acts start' }, ...children);
  /** A row of urgent actions (behind MORE); cls: hrow (Hide now), mrow (mute), brow (block). */
  const urow = (cls, ...children) => el('div', { class: `acts start urow ${cls}`.trim() }, ...children);
  /** A reason select starting on "Choose…" (no value); onChange(value) whenever it changes. */
  function reasonSelect(label, onChange) {
    const picker = select(label, [['', 'Choose…'], ...HIDE_REASONS.map((text) => [text, text])]);
    picker.value = '';
    picker.addEventListener('change', () => onChange(picker.value));
    return picker;
  }

  // ---------------------------------------------------------------- Claude's proposals

  /** Claude's open suggestions: "<kind>:<target>" → {id}. A server that cannot answer gives none. */
  async function openProposals() {
    try {
      const open = await rpc('admin_suggestions', { p_state: 'open' });
      return new Map(open.map((s) => [`${s.kind}:${String(s.target).toLowerCase()}`, { id: s.id }]));
    } catch {
      return new Map();
    }
  }
  const proposalOf = (proposals, kind, target) => proposals.get(`${kind}:${String(target).toLowerCase()}`) ?? null;

  /** The row's Claude state: a cyan link to ACTIONS with a proposal, else white "Waiting for Claude". */
  const claudeState = (proposal) => (proposal
    ? el('a', { class: 'cst go', href: '#actions', text: `Proposal in ACTIONS${NB}›` })
    : el('span', { class: 'cst', text: 'Waiting for Claude' }));

  /** Withdraws Claude's proposals set aside by an urgent action; answers the ids withdrawn and whether one failed. */
  async function withdraw(proposals) {
    const done = [];
    let failed = false;
    for (const p of proposals.filter(Boolean)) {
      try {
        await rpc('admin_reject_suggestion', { p_id: p.id });
        done.push(p.id);
      } catch {
        failed = true;
      }
    }
    return { done, failed };
  }
  /** After UNDO: Claude's withdrawn proposals open again; one that cannot is said in amber after "Undone". */
  async function reopen(ids) {
    const answers = await Promise.all(ids.map((id) => rpc('admin_reopen_suggestion', { p_id: id }).then(() => true,
                                                                                                       () => false)));
    return answers.every(Boolean) ? null : { suffix: 'Claude\'s proposal not reopened · see ACTIONS', error: true };
  }
  const withdrawnText = ({ done, failed }) => [done.length ? WITHDRAWN : null,
                                               failed ? 'Claude\'s proposal still open: clear it in ACTIONS' : null]
    .filter(Boolean);

  /** An urgent single action: work(), then Claude's proposals for its records withdrawn (proposals: a list, or a
   * function answering it after the work). UNDO (undo true) undoes the log rows written for targets and opens the
   * withdrawn proposals again; without a log row, "Undo from LOG". A work of several steps that stops half-way answers
   * {partial: {done, total}}: the message says "N of M done" in amber with "Undo from LOG". */
  function urgent(b, work, { message, target, targets, proposals = [], undo = true }) {
    let withdrawn = { done: [], failed: false };
    let partial = null;
    return act(b, async () => {
      const since = undo ? await newestLogId().catch(() => null) : null;
      partial = (await work())?.partial ?? null;
      withdrawn = await withdraw(typeof proposals === 'function' ? proposals() : proposals);
      const logIds = since === null || partial ? []
        : (await rowsSince(since, targets).catch(() => [])).map((r) => Number(r.id));
      return { logIds };
    }, {
      message: () => (partial
        ? { text: `${partial.done} of ${partial.total} done`, suffix: withdrawnText(withdrawn), error: true }
        : { text: message, suffix: withdrawnText(withdrawn), error: withdrawn.failed }),
      target,
      undo: undo ? { logIds: (done) => done.logIds, fromLog: true, onUndone: () => reopen(withdrawn.done) } : null,
    });
  }

  // ---------------------------------------------------------------- rows

  const opened = new Set();  // "<tab>:<id>" rows with MORE open (kept while the section reloads after an action)

  /** A row: its tick (or none), the information, Claude's state and MORE with the urgent actions on one line. */
  function row({ tab, id, tick = null, info, state = null, urgentRows = [], done = false }) {
    const key = `${tab}:${id}`;
    const urgentNodes = urgentRows.filter(Boolean);
    let opener = null;
    let panel = null;
    if (urgentNodes.length) {
      const open = opened.has(key);
      const mark = el('span', { 'aria-hidden': 'true', text: open ? ' ▾' : ' ▸' });
      opener = el('button', { type: 'button', class: 'morebtn', 'aria-expanded': String(open) }, 'More', mark);
      panel = el('div', { class: 'urg', hidden: !open }, ...urgentNodes);
      opener.addEventListener('click', () => {
        const now = panel.hidden;
        panel.hidden = !now;
        if (now) opened.add(key);
        else opened.delete(key);
        opener.setAttribute('aria-expanded', String(now));
        mark.textContent = now ? ' ▾' : ' ▸';
      });
    }
    const strow = state || opener ? el('div', { class: 'strow' }, state ?? el('span', {}), opener) : null;
    return el('article', { class: `item r1${tick ? ' tk' : ''}${done ? ' done' : ''}`, 'data-id': id }, tick,
              el('div', { class: 'txt' }, ...info.filter(Boolean), strow, panel));
  }

  // ---------------------------------------------------------------- ticks and the bulk bar

  const ticks = new Map();  // tab → the ids ticked there (kept while the section reloads after an action)
  const tickedIn = (tab) => ticks.get(tab) ?? ticks.set(tab, new Set()).get(tab);

  /** A list with ticks for the tab (before its rows are drawn); rows drawn later by Load older join it. */
  function startTicks(tab, keep) {
    if (!keep) ticks.delete(tab);
    return { tab, rows: [], boxes: new Map(), update: () => {} };
  }

  /** The tick of a row that waits, its box in a 44 px label, added to the given list so the bulk bar counts it. */
  function tickBox(row, list, name) {
    const id = String(row.id);
    const set = tickedIn(list.tab);
    if (!list.boxes.has(id)) list.rows.push(row);
    const box = el('input', { type: 'checkbox', checked: set.has(id), 'aria-label': name });
    list.boxes.set(id, box);
    box.addEventListener('change', () => {
      if (box.checked) set.add(id);
      else set.delete(id);
      list.update();
    });
    queueMicrotask(() => list.update());
    return el('label', { class: 'tick' }, box);
  }

  /** A bulk call that unticks its row once the server has done it; a refused row stays ticked. */
  const untickDone = (tab, call) => async (r) => {
    const answer = await call(r);
    tickedIn(tab).delete(String(r.id));
    return answer;
  };

  /** The bulk bar at the top of a list: "N ticked" and the tab's bulk actions; under it Tick all · N (a mixed state
   * when some are ticked). Greyed while nothing is ticked; it keeps its place, so the rows never move. */
  function bulkBar(tab, list, actions) {
    const set = tickedIn(tab);
    const chosen = () => list.rows.filter((r) => set.has(String(r.id)));
    const setAll = (on) => {
      for (const r of list.rows) {
        if (on) set.add(String(r.id));
        else set.delete(String(r.id));
      }
      list.update();
    };
    const count = el('b', { class: 'm g' });
    const built = actions(chosen);
    const bar = el('div', { class: 'bulk', role: 'group', 'aria-label': 'Ticked records' },
      el('p', { class: 'bline' }, count, ' ticked'),
      el('div', { class: 'acts bacts' }, ...built.nodes));
    const all = el('input', { type: 'checkbox' });
    const allText = el('span', {});
    all.addEventListener('change', () => setAll(all.checked));
    const tickRow = el('div', { class: 'tickall' }, el('label', { class: 'tick wide' }, all, allText));
    list.update = () => {
      const picked = chosen();
      const n = picked.length;
      count.textContent = String(n);
      bar.classList.toggle('off', n === 0);
      all.checked = n > 0 && n === list.rows.length;
      all.indeterminate = n > 0 && n < list.rows.length;
      allText.textContent = `Tick all · ${list.rows.length}`;
      for (const [id, box] of list.boxes) box.checked = set.has(id);
      built.update(picked);
    };
    list.update();
    return el('div', { class: 'bulkwrap' }, bar, tickRow);
  }

  /** A bulk run on the ticked rows that also withdraws Claude's proposals for them; UNDO opens them again. */
  function bulkWithdraw(tab, kind, label, chosen, call, proposals, b) {
    const withdrawn = [];
    let failed = false;
    return runBulk(label, chosen(), untickDone(tab, async (r) => {
      await call(r);
      const answer = await withdraw([proposalOf(proposals, kind, r.id)]);
      withdrawn.push(...answer.done);
      failed ||= answer.failed;
    }), { button: b, onUndone: () => reopen(withdrawn),
          suffix: () => withdrawnText({ done: withdrawn, failed }).join(' · ') || null });
  }

  /** Reports: Spam for every ticked report (no reply is ever sent this way). */
  function reportBulk(chosen, proposals) {
    const spam = button('Spam', (b) => bulkWithdraw('reports', 'report', 'Marked spam', chosen,
      (r) => rpc('admin_resolve_report', { p_id: r.id, p_state: 'spam', p_reply: null }), proposals, b));
    return { nodes: [spam], update(rows) { spam.disabled = rows.length === 0; } };
  }

  /** Comments: Hide every ticked one with one chosen reason. */
  function commentBulk(chosen, proposals) {
    let rows = [];
    const sync = () => {
      picker.disabled = rows.length === 0;
      hide.disabled = rows.length === 0 || !picker.value;
    };
    const picker = reasonSelect('Hide reason for the ticked', sync);
    const hide = button('Hide', (b) => {
      const reason = picker.value;
      if (!reason) return say('Choose a reason.', { error: true });
      return bulkWithdraw('comments', 'comment', 'Comments hidden', chosen,
        (c) => rpc('admin_hide_comment', { p_id: c.id, p_reason: reason }), proposals, b);
    });
    return { nodes: [labelled('Hide reason', picker), hide], update(picked) { rows = picked; sync(); } };
  }

  // ---------------------------------------------------------------- reports

  const reportWho = (r) => (r.user_id ? 'pilot' : `install ${short(r.install_id)}`);

  function reportCard(report, list, proposals) {
    const waits = report.state === 'sent';
    const proposal = waits ? proposalOf(proposals, 'report', report.id) : null;
    const [stateText, colour] = REPORT_STATE[report.state] ?? [report.state, ''];
    const target = report.question_id;
    const spam = button('Spam', (b) => urgent(b,
      () => rpc('admin_resolve_report', { p_id: report.id, p_state: 'spam', p_reply: null }),
      { message: 'Report marked spam', target, targets: [report.id], proposals: [proposal] }));
    const block = !report.user_id && report.install_id
      ? button('Block install', (b) => act(b, () => rpc('admin_block_install', { p_install: report.install_id, p_reason: null }),
          { message: 'Install blocked', target: short(report.install_id), undo: { targets: [report.install_id] } }))
      : null;
    return row({
      tab: 'reports', id: report.id, done: !waits,
      tick: waits && list ? tickBox(report, list, `Tick report ${target}`) : null,
      info: [meta(qid(target), waits ? null : tone(stateText, colour),
                  ...(report.categories ?? []).map((c) => CATEGORY[c] ?? c), reportWho(report), stamp(report.received_at)),
             report.text ? el('p', { class: 'body', text: report.text }) : null,
             !waits && report.owner_reply ? meta(`Reply: ${report.owner_reply}`) : null],
      state: waits ? claudeState(proposal) : null,
      urgentRows: waits ? [urow('', spam, block)] : [],
    });
  }

  // ---------------------------------------------------------------- comments

  /** "Muted until <date>" (the date magenta) or "Muted permanently"; nothing when not muted. */
  function mutedText(until) {
    if (!until) return null;
    const permanent = until === 'infinity' || Number.isNaN(Date.parse(until));
    if (!permanent && Date.parse(until) <= Date.now()) return null;
    return el('span', { class: 'mute lb' }, permanent ? 'Muted ' : 'Muted until ',
              el('span', { class: 'mg', text: permanent ? 'permanently' : date(until) }));
  }

  /** The tag after the date: "N reports" white; "Hidden · N reports" and "Hidden by our team" label grey. */
  function commentTag(c) {
    const reports = (c.reports ?? []).length;
    if (c.hidden_at && c.hidden_by === 'reports') {
      return word(reports ? `Hidden · ${plural(reports, 'report', 'reports')}` : 'Hidden · reports cleared', 'lb');
    }
    if (c.hidden_at) return word('Hidden by our team', 'lb');
    return reports ? word(plural(reports, 'report', 'reports'), 'w') : null;
  }

  const COMMENT_REASON = { wrong: 'wrong or misleading', rude: 'rude', spam: 'spam',
                           copied: 'copied exam or manual material', other: 'other' };
  /** "Reported: rude, spam": the reasons the reporters chose, each once. */
  function reportedFor(c) {
    const reasons = [...new Set((c.reports ?? []).map((r) => COMMENT_REASON[r.reason] ?? r.reason).filter(Boolean))];
    return reasons.length ? `Reported: ${reasons.join(', ')}` : null;
  }

  /** Hide now with a chosen reason (a visible comment only). */
  function hideRow(comment, proposal) {
    const go = button('Hide now', (b) => {
      if (!picker.value) return say('Choose a reason.', { error: true });
      return urgent(b, () => rpc('admin_hide_comment', { p_id: comment.id, p_reason: picker.value }),
                    { message: 'Comment hidden', target: comment.question_id, targets: [comment.id],
                      proposals: [proposal] });
    });
    go.disabled = true;
    const picker = reasonSelect('Hide reason', (value) => { go.disabled = !value; });
    return urow('hrow', labelled('Hide reason', picker), go);
  }

  /** Mute for 7 or 30 days (one press) or permanently (two presses), or Unmute for a muted author; both need a reason
   * the author sees. */
  function muteRow(comment, muted) {
    const who = comment.author_name ?? short(comment.author_id);
    const reason = field({ 'aria-label': muted ? 'Unmute reason' : 'Mute reason', maxlength: 200 });
    const label = labelled('Reason · author sees it', reason);
    if (muted) {
      const unmute = button('Unmute', (b) => act(b,
        () => rpc('admin_unmute', { p_user: comment.author_id, p_reason: reason.value.trim() }),
        { message: 'Author unmuted', target: who, undo: { targets: [comment.author_id] } }));
      unmute.disabled = true;
      reason.addEventListener('input', () => { unmute.disabled = !reason.value.trim(); });
      return urow('mrow', label, unmute);
    }
    const days = select('Mute for', [['7', '7 days'], ['30', '30 days'], ['permanent', 'Permanently']]);
    const run = (b) => act(b, () => rpc('admin_mute', { p_user: comment.author_id,
                                                        p_days: days.value === 'permanent' ? null : Number(days.value),
                                                        p_reason: reason.value.trim() }),
                           { message: 'Author muted', target: who, undo: { targets: [comment.author_id] } });
    const once = button('Mute', run);
    const twice = armConfirm(button('Mute'), 'Mute permanently', run, { text: 'Mute permanently', soft: true });
    const sync = () => {
      const permanent = days.value === 'permanent';
      once.hidden = permanent;
      twice.hidden = !permanent;
      once.disabled = twice.disabled = !reason.value.trim();
      Admin.disarmAll();
    };
    days.addEventListener('change', sync);
    reason.addEventListener('input', () => { once.disabled = twice.disabled = !reason.value.trim(); });
    sync();
    return urow('mrow', labelled('Mute for', days, 'short'), label, once, twice);
  }

  /** Waits for a decision: hidden after reports, or visible with reports (a comment hidden by our team is decided). */
  const commentWaits = (c) => (c.hidden_at ? c.hidden_by === 'reports' : (c.reports ?? []).length > 0);

  function commentCard(comment, list, proposals) {
    const waits = commentWaits(comment);
    const proposal = waits ? proposalOf(proposals, 'comment', comment.id) : null;
    const muted = mutedText(comment.author_muted_until);
    const tickable = waits && !comment.hidden_at && list;
    return row({
      tab: 'comments', id: comment.id,
      tick: tickable ? tickBox(comment, list, `Tick comment ${comment.question_id}`) : null,
      info: [meta(qid(comment.question_id), comment.author_name ?? `no public name (${short(comment.author_id)})`,
                  stamp(comment.created_at), commentTag(comment), reportedFor(comment), muted),
             el('p', { class: 'body', text: comment.body ?? '' })],
      state: waits ? claudeState(proposal) : null,
      urgentRows: [comment.hidden_at ? null : hideRow(comment, proposal), muteRow(comment, Boolean(muted))],
    });
  }

  // ---------------------------------------------------------------- submissions

  function seenText(seen) {
    if (!seen) return null;
    const name = seen.operator_name ?? (seen.operator_text ? `“${seen.operator_text}” (typed)` : 'unknown operator');
    const month = Admin.MONTHS[(Number(seen.month) || 0) - 1];
    return `seen at ${name}${month ? `, ${month} ${seen.year}` : ''}`;
  }

  /** A submission. In the queue: Send to Claude; once sent, Claude's state. Accept / not accept are decided in ACTIONS.
   * Accepted and not published: Mark published and Withdraw acceptance. Published (one pilot's history, a record
   * link): Unpublish and Withdraw acceptance. */
  function submissionCard(s, proposals = new Map()) {
    const target = s.number ? `S-${s.number}` : short(s.id);
    const queued = ['sent', 'in_review'].includes(s.state);
    const [stateText, colour] = SUBMISSION_STATE[s.state] ?? [s.state, ''];
    const controls = [];
    if (queued && !s.sent_to_claude_at) {
      controls.push(acts(button('Send to Claude', (b) => act(b, () => rpc('admin_send_to_claude',
        { p_id: s.id, p_send: true }), { message: 'Sent to Claude', target, undo: { targets: [s.id] } }), 'sendc')));
    }
    if (s.state === 'accepted') {
      const question = field({ 'aria-label': 'Published question id', maxlength: 100, value: s.published_question_id ?? '' });
      const version = field({ 'aria-label': 'Bank version', inputmode: 'numeric', value: s.published_bank_version ?? '' });
      controls.push(acts(labelled('Question id in the bank', question), labelled('Bank version', version, 'short'),
                         button('Mark published', (b) => {
        const v = Number(version.value);
        if (!question.value.trim() || !Number.isInteger(v) || v < 1) {
          return say('Give the question id and the bank version.', { error: true });
        }
        return act(b, () => rpc('admin_mark_published',
          { p_id: s.id, p_question_id: question.value.trim(), p_bank_version: v })
          .catch((error) => {
            const human = { bad_state: 'Only an accepted submission can be marked published.',
                            incomplete: 'Give the question id and a bank version of 1 or more.' }[error?.message];
            throw human ? Object.assign(error, { human }) : error;
          }), { message: 'Marked published', target, undo: { targets: [s.id] } });
      })));
    }
    if (s.state === 'published') {
      controls.push(acts(button('Unpublish', (b) => act(b, () => rpc('admin_unpublish', { p_id: s.id }),
        { message: 'Publication withdrawn', target, undo: { targets: [s.id] } }))));
    }
    if (['accepted', 'published'].includes(s.state)) {
      const why = field({ 'aria-label': 'Withdraw reason', maxlength: 500 });
      controls.push(acts(labelled('Withdraw reason · the sender sees it', why), button('Withdraw acceptance', (b) => {
        if (!why.value.trim()) return say('Give a reason.', { error: true });
        return act(b, () => rpc('admin_decide_submission', {
          p_id: s.id, p_decision: 'withdraw', p_reason: null, p_reason_text: why.value, p_duplicate_of_submission: null,
          p_duplicate_of_question: null }), { message: 'Acceptance withdrawn, granted bonus stays', target,
                                              undo: { targets: [s.id] } });
      })));
    }
    return row({
      tab: 'submissions', id: s.id, done: ['published', 'not_accepted'].includes(s.state),
      info: [meta(qid(s.topic_id), target, queued ? null : tone(stateText, colour), stamp(s.received_at),
                  queued ? null : seenText(s.seen)),
             el('p', { class: 'body', text: s.stem ?? '' }),
             s.state === 'not_accepted'
               ? meta(`Reason: ${NOT_ACCEPTED[s.reason] ?? s.reason ?? ''}${s.reason_text ? `: ${s.reason_text}` : ''}`)
               : null,
             s.state === 'published' ? meta(`Published as ${s.published_question_id} in bank version ${s.published_bank_version}`)
                                     : null,
             ...controls],
      state: queued && s.sent_to_claude_at ? claudeState(proposalOf(proposals, 'submission', s.id)) : null,
    });
  }

  /** The waiting submissions (the queue and the accepted ones not yet published), read up to 20 pages at once (they
   * are drawn in two groups), with a line saying when more exist. */
  const SUBMISSION_PAGES = 20;
  async function renderSubmissions(proposals) {
    const rows = [];
    let before = null;
    let more = false;
    for (let page = 0; page < SUBMISSION_PAGES; page++) {
      const answer = await rpc('admin_list', { p_kind: 'submissions', p_before: before, p_waiting: true });
      rows.push(...answer.items);
      more = Boolean(answer.next_before);
      if (!more) break;
      before = answer.next_before;
    }
    const queue = rows.filter((s) => s.state !== 'accepted');
    const accepted = rows.filter((s) => s.state === 'accepted');
    return el('div', { class: 'list' },
      ...(queue.length ? queue.map((s) => submissionCard(s, proposals))
                       : [el('p', { class: 'empty', text: 'Nothing waiting here.' })]),
      accepted.length ? el('h3', { class: 'grp' }, 'Accepted · not published ', el('b', { class: 'm a', text: accepted.length }))
                      : null,
      ...accepted.map((s) => submissionCard(s, proposals)),
      more ? meta(`More waiting submissions exist; the newest ${rows.length} are shown.`) : null);
  }

  // ---------------------------------------------------------------- operators

  async function allOperators() {
    const items = [];
    let before = null;
    for (let page = 0; page < 40; page++) {
      const answer = await rpc('admin_list', { p_kind: 'operators', p_before: before });
      items.push(...answer.items);
      if (!answer.next_before) break;
      before = answer.next_before;
    }
    return items.sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
  }

  function operatorState(o) {
    if (o.hidden) return tone('Hidden', 'lb');
    if (!o.approved) return tone('Not approved', 'lb');
    return tone('Approved', 'g');
  }

  /** A typed operator name: mapped, added or dismissed in ACTIONS from Claude's proposal; MORE has Dismiss (two
   * presses: it deletes the name's seen entries and cannot be undone). */
  function typedRow(t, proposals) {
    const proposal = proposalOf(proposals, 'operator_text', t.text);
    const entries = plural(t.entries, 'seen entry', 'seen entries');
    const dismiss = armConfirm(button('Dismiss', null, 'danger'), 'Dismiss',
      (b) => urgent(b, () => rpc('admin_operators', { p_action: 'dismiss_text', p_id: null, p_name: null, p_code: null,
                                                      p_text: t.text }),
                    { message: 'Typed name dismissed', target: t.text, targets: [], proposals: [proposal], undo: false }),
      { text: `Deletes ${entries}` });
    return row({
      tab: 'operators', id: t.text,
      info: [meta(entries, plural(t.people, 'pilot', 'pilots'), `last ${date(t.last_at)}`),
             el('p', { class: 'body nm', text: (t.examples ?? [t.text]).join(', ') })],
      state: claudeState(proposal),
      urgentRows: [urow('', dismiss)],
    });
  }

  async function renderOperators(proposals) {
    const [operators, texts] = await Promise.all([allOperators(), rpc('admin_list', { p_kind: 'operator_texts' })]);
    const typedRows = texts.items.map((t) => {
      const node = typedRow(t, proposals);
      node.classList.add('typed');
      return node;
    });

    const operatorRows = operators.map((o) => {
      const name = field({ 'aria-label': 'Name', maxlength: 100, value: o.name });
      const code = field({ 'aria-label': 'Code', maxlength: 4, value: o.code ?? '' });
      const call = (action, message) => (b) => act(b, () => rpc('admin_operators',
        { p_action: action, p_id: o.id, p_name: null, p_code: null, p_text: null }),
      { message, target: o.name, undo: { targets: [o.id] } });
      return row({
        tab: 'operators', id: String(o.id),
        info: [el('p', { class: 'body' }, o.name, o.code ? ` · ${o.code}` : ''),
               meta(operatorState(o), plural(o.entries, 'seen entry', 'seen entries'), `added ${date(o.created_at)}`),
               acts(labelled('Name', name), labelled('Code', code, 'short'), button('Rename', (b) => act(b,
                 () => rpc('admin_operators', { p_action: 'rename', p_id: o.id, p_name: name.value,
                                                p_code: code.value || null, p_text: null }),
                 { message: 'Operator renamed', target: name.value, undo: { targets: [o.id] } }))),
               acts(!o.approved || o.hidden ? button('Approve', call('approve', 'Operator approved')) : null,
                    o.hidden ? button('Show', call('unhide', 'Operator shown')) : button('Hide', call('hide', 'Operator hidden')))],
      });
    });

    const newName = field({ 'aria-label': 'New operator name', maxlength: 100 });
    const newCode = field({ 'aria-label': 'New operator code', maxlength: 4 });
    const addNew = button('Add', (b) => {
      if (!newName.value.trim()) return say('Give a name.', { error: true });
      return act(b, () => rpc('admin_operators', { p_action: 'add', p_id: null, p_name: newName.value,
                                                   p_code: newCode.value || null, p_text: null }),
                 { message: 'Operator added', target: newName.value.trim(), undo: { targets: (made) => [made?.id] } });
    });

    return [
      ...(typedRows.length ? typedRows : [el('p', { class: 'empty', text: 'Nothing waiting here.' })]),
      texts.next_before ? meta('More typed names exist.') : null,
      el('h3', { class: 'grp' }, 'Operators'),
      ...(operatorRows.length ? operatorRows : [el('p', { class: 'empty', text: 'No operators yet.' })]),
      el('h3', { class: 'grp' }, 'Add an operator'),
      el('div', { class: 'acts start addop' }, labelled('Operator name', newName), labelled('Code', newCode, 'short'), addNew),
    ];
  }

  // ---------------------------------------------------------------- installs

  /** Every waiting report (up to 20 pages), for "Block · mark its N reports spam". */
  async function waitingReports() {
    const rows = [];
    let before = null;
    for (let page = 0; page < 20; page++) {
      const answer = await rpc('admin_list', { p_kind: 'reports', p_before: before, p_waiting: true });
      rows.push(...answer.items);
      if (!answer.next_before) break;
      before = answer.next_before;
    }
    return rows;
  }

  function installRow(i, reports, proposals) {
    const name = short(i.install_id);
    const info = [el('p', { class: 'body nm', text: `install ${name}` }),
                  meta(i.blocked_at ? word(`Blocked ${date(i.blocked_at)}${i.blocked_reason ? `: ${i.blocked_reason}` : ''}`, 'lb') : null,
                       plural(i.reports, 'report', 'reports'), plural(i.seen, 'seen entry', 'seen entries'),
                       `last ${stamp(i.last_at)}`)];
    if (i.blocked_at) {
      info.push(acts(button('Unblock', (b) => act(b, () => rpc('admin_unblock_install', { p_install: i.install_id }),
        { message: 'Install unblocked', target: name, undo: { targets: [i.install_id] } }))));
      return row({ tab: 'installs', id: i.install_id, info });
    }
    const reason = field({ 'aria-label': 'Block reason', maxlength: 200 });
    const blockCall = () => rpc('admin_block_install', { p_install: i.install_id, p_reason: reason.value.trim() || null });
    const block = button('Block', (b) => act(b, blockCall,
      { message: 'Install blocked', target: name, undo: { targets: [i.install_id] } }));
    const own = reports.filter((r) => r.install_id === i.install_id);
    const both = own.length
      ? button(`Block · mark its ${plural(own.length, 'report', 'reports')} spam`, (b) => {
          const marked = [];
          return urgent(b, async () => {
            await blockCall();
            for (const r of own) {
              try {
                await rpc('admin_resolve_report', { p_id: r.id, p_state: 'spam', p_reply: null });
                marked.push(r);
              } catch {
                // Stopped half-way: the block and the reports marked so far stay; the rest is said in amber.
                return { partial: { done: 1 + marked.length, total: 1 + own.length } };
              }
            }
            return null;
          }, { message: 'Install blocked · reports marked spam', target: name,
               targets: [i.install_id, ...own.map((r) => r.id)],
               proposals: () => marked.map((r) => proposalOf(proposals, 'report', r.id)) });
        }, 'wraps')
      : null;
    info.push(urow('brow', labelled('Block reason · optional', reason), block, both));
    return row({ tab: 'installs', id: i.install_id, info });
  }

  // ---------------------------------------------------------------- the section

  // The pilot filter: which field of each list holds the pilot's id.
  const PILOT_FIELD = { reports: 'user_id', comments: 'author_id', submissions: 'user_id' };
  const only = (tab, pilot) => (pilot ? { match: (r) => String(r[PILOT_FIELD[tab]]) === pilot } : {});
  // The list option that reads pages until a record is found (#moderation/<tab>/<record>).
  const seek = (record, key = 'id') => (record ? { find: (r) => String(r[key]) === record } : {});

  /** Whether a record opened by its link waits for a decision (admin_record_waits): true, false (decided: on the
   * whole list only) or null (on no list, or the question failed: then the waiting list is searched as before). One
   * call, so only the list the record is on is read. */
  async function recordWaits(kind, record) {
    try {
      return await rpc('admin_record_waits', { p_kind: kind, p_id: record });
    } catch {
      return null;
    }
  }

  /** A list of reports, comments or submissions: one pilot's whole history; a record opened by its link, in the
   * waiting list when it waits and else in the whole list (not after an action, afterAction: then only what waits);
   * otherwise only what waits. */
  async function decisionList(kind, card, { pilotText, waitingText, allText }, pilot, record, afterAction) {
    if (pilot) return pagedList(kind, card, pilotText, only(kind, pilot));
    if (!record || afterAction) return pagedList(kind, card, waitingText, { waiting: true, ...seek(record) });
    const waits = await recordWaits(kind, record);
    if (waits === false) return pagedList(kind, card, allText, seek(record));
    return pagedList(kind, card, waitingText, { waiting: true, ...seek(record) });
  }

  /** A decision list with ticks and the bulk bar on top (not for one pilot's history: it holds decided records). */
  async function tickedList(tab, pilot, record, keep, afterAction, card, texts, actions) {
    const list = pilot ? null : startTicks(tab, keep);
    const holder = await decisionList(tab, (r) => card(r, list), texts, pilot, record, afterAction);
    return list?.rows.length ? [bulkBar(tab, list, actions), holder] : holder;
  }

  const TEXTS = (noun) => ({ pilotText: `No ${noun} from this pilot.`, waitingText: 'Nothing waiting here.',
                             allText: `No ${noun}.` });
  // Each renders with (pilot, record, keep, afterAction, proposals): keep after any reload that keeps the view,
  // afterAction when an action was just done there (a decided record then leaves its list).
  const RENDER = {
    reports: (pilot, record, keep, afterAction, proposals) => tickedList('reports', pilot, record, keep, afterAction,
      (r, list) => reportCard(r, list, proposals), TEXTS('reports'), (chosen) => reportBulk(chosen, proposals)),
    comments: (pilot, record, keep, afterAction, proposals) => tickedList('comments', pilot, record, keep, afterAction,
      (c, list) => commentCard(c, list, proposals), TEXTS('comments'), (chosen) => commentBulk(chosen, proposals)),
    submissions: async (pilot, record, keep, afterAction, proposals) => {
      const card = (s) => submissionCard(s, proposals);
      if (pilot) return decisionList('submissions', card, TEXTS('submissions'), pilot, record, afterAction);
      if (record && !afterAction && await recordWaits('submissions', record) === false) {
        return pagedList('submissions', card, TEXTS('submissions').allText, seek(record));
      }
      return renderSubmissions(proposals);
    },
    operators: (pilot, record, keep, afterAction, proposals) => renderOperators(proposals),
    installs: async (pilot, record, keep, afterAction, proposals) => {
      const reports = await waitingReports();
      return pagedList('installs', (i) => installRow(i, reports, proposals), 'No signed-out activity.',
                       seek(record, 'install_id'));
    },
  };

  const n = (value) => Number(value) || 0;
  /** What of a tab waits for our team (the parts of Admin.waitingForYou). */
  function forYou(counts, tab) {
    if (tab === 'comments') return n(counts.reported_comments);
    if (tab === 'submissions') return n(counts.submissions_unsent) + n(counts.submissions_unpublished);
    return 0;
  }
  /** The rows a tab's waiting list holds, by the server's rule (admin_inbox). */
  function total(counts, tab) {
    switch (tab) {
      case 'reports': return n(counts.new_reports);
      case 'comments': return n(counts.auto_hidden_comments) + n(counts.reported_comments);
      case 'submissions': return n(counts.submissions_in_review) + n(counts.submissions_unpublished);
      case 'operators': return n(counts.operators_waiting);
      default: return 0;
    }
  }
  /** An index key's count: amber for what waits for our team, else the white total. */
  function countOf(counts, tab) {
    const mine = forYou(counts, tab);
    if (mine) return el('b', { class: 'm a', text: mine });
    return el('b', { class: 'm w', text: total(counts, tab) || '' });
  }

  let lastTab = null;
  section('moderation', {
    title: 'Moderation',
    async render({ path, counts, keep, revisit }) {
      const afterAction = keep && !revisit;
      if (!keep) opened.clear();
      // The tab in the address; else the one open last; else the first with something waiting for our team.
      const [first, filterKey, filterId] = path.split('/');
      // #moderation/<tab>/<record>: a record to open (a typed operator name comes encoded).
      const record = filterKey && filterKey !== 'pilot' ? decodeURIComponent(filterKey) : null;
      let tab = TABS.some(([name]) => name === first) ? first : lastTab;
      if (!tab) tab = (TABS.find(([name]) => forYou(counts, name) > 0) ?? TABS[0])[0];
      lastTab = tab;
      const pilot = filterKey === 'pilot' && /^[0-9a-f-]{36}$/i.test(filterId ?? '') ? filterId.toLowerCase() : null;
      const filtered = pilot && PILOT_FIELD[tab] ? pilot : null;
      const tabs = el('nav', { class: 'idx', id: 'mod-tabs', 'aria-label': 'Moderation inbox' },
        TABS.map(([name, label]) => el('a', { href: `#moderation/${name}${pilot && PILOT_FIELD[name] ? `/pilot/${pilot}` : ''}`,
                                              'data-tab': name, 'aria-current': name === tab ? 'true' : null },
                                       el('span', { class: 'lbl', text: label }),
                                       el('span', { class: 'dots', 'aria-hidden': 'true' }),
                                       el('span', { class: 'cnt' }, countOf(counts, name)))));
      const who = Admin.pilotEmails?.get(pilot ?? '');
      const bar = filtered
        ? el('p', { class: 'filter links' },
             el('span', {}, 'Only pilot ', el('span', { class: 'id', text: who ?? short(pilot) })),
             el('a', { href: `#moderation/${tab}`, text: 'Show everyone' }))
        : null;
      const proposals = filtered ? new Map() : await openProposals();
      const content = await RENDER[tab](filtered, record, keep, afterAction, proposals);
      const listNodes = [bar, ...[content].flat()].filter(Boolean);
      let focus = null;
      if (record) {
        const wanted = record.toLowerCase();
        for (const node of listNodes) {
          focus = [...node.querySelectorAll('[data-id]')].find((x) => x.dataset.id.toLowerCase() === wanted) ?? null;
          if (focus) break;
        }
        if (!focus && !afterAction) listNodes.unshift(meta('That record is not in the newest pages: it may have been decided or deleted.'));
      }
      const nodes = [el('div', { class: 'mod' }, tabs, el('div', { class: 'modlist' }, ...listNodes))];
      return { nodes, focus, sub: filtered ? 'one pilot' : '' };
    },
  });

})();
