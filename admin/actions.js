// ACTIONS on the admin page (admin panel spec §5): Claude's prepared decisions, grouped by kind. High-confidence rows
// start ticked; low ones, rows whose record changed since Claude's review and every submission start unticked. Each
// row: Not this (reject), Edit (the reply, reason or name), Apply; "Apply ticked" applies the ticked rows one after
// another and asks for a second press above 10 rows (spec §7, armed in amber: UNDO ALL takes it back) or when a ticked
// accept grants bonus days (grants_bonus, armed in red: Undo keeps the days; the server counts the author's other open
// accepts too, so two that only together reach the tenth both say so). Edits not yet applied say NOT SAVED on
// their row; the page asks before a reload, the server switch or sign-out would lose them.
// A submission's accept or refusal is a card (plan 10 Task 5): Claude's prepared question in a dark preview (accept) or
// the reason the pilot sees (refusal), and four decisions: Edit (the question fields, or the reason), Return to Claude
// (a note; admin_return_suggestion), the opposite of Claude's proposal (Not accepted… asks for the reason; Accept) and
// Claude's proposal (an amber frame with a dot: it waits for our confirmation). The opposite decides the submission
// directly (admin_decide_submission; a duplicate of a bank question names that question) and rejects the
// suggestion; its UNDO undoes the decision and opens the suggestion again. An accept that grants bonus days (which Undo
// keeps) takes two presses.
// Apply answers its own log id, so UNDO undoes exactly that row (and, for "approve as new", the add row before it);
// Not this is undone by admin_reopen_suggestion; Return to Claude by admin_undo of its LOG row. Each row's record links to it in MODERATION (#moderation/<tab>/<id>).
// The buttons keep fixed places (Not this first, then Edit where there is one; Apply on the right). A row applied or
// rejected here leaves the list at once (owner, 2026-11-10: decided records leave every list; LOG keeps them); UNDO on
// the message line opens the suggestion again (admin_undo reopens an applied one), so it comes back as an open row. A
// row whose Apply found the record changed stays, greyed, with Clear. Text from users and from Claude is inserted as
// text, never as HTML.
'use strict';

(() => {
  const { el, when, rpc, act, armConfirm, disarmAll, errorText, section, setCount, say, newestLogId, rowsSince } = Admin;

  const KINDS = [['report', 'Reports', 'reports'], ['comment', 'Comments', 'comments'],
                 ['submission', 'Submissions', 'submissions'], ['operator_text', 'Operator names', 'operators']];
  const RESOLVE = { fixed: 'Resolve as fixed in an update', no_change: 'Resolve, no change needed', spam: 'Resolve as spam' };
  const NOT_ACCEPTED = { duplicate_bank: 'duplicate of a bank question', duplicate_submission: 'duplicate of an earlier submission',
                         unverifiable: 'could not be verified in the manuals', operator_specific: 'operator-specific',
                         unclear: 'unclear or incomplete', other: 'other' };
  const BULK_CONFIRM_ABOVE = 10;
  const BONUS_DAYS = 15;  // bonus days per 10 accepted questions (spec §8.4)
  // What the message line says after one Apply.
  const APPLIED = { 'report:resolve': 'Report resolved', 'comment:hide': 'Comment hidden',
                    'comment:restore': 'Comment restored', 'submission:accept': 'Submission accepted',
                    'submission:not_accept': 'Submission not accepted', 'submission:in_review': 'Submission in review',
                    'operator_text:map': 'Typed name mapped', 'operator_text:add': 'Operator added and mapped' };

  // Kept while the page is open, so a reload of the section (after any action) keeps the owner's choices.
  const ticks = new Map();    // suggestion id → ticked
  const edits = new Map();    // suggestion id → edited parameters
  const editing = new Set();  // suggestion ids with the edit fields open
  const decided = new Map();  // suggestion id → {row, state: stale, at}: Apply found the record changed
  const panels = new Map();   // submission suggestion id → the open panel: 'refuse' (reason) or 'return' (note)
  const drafts = new Map();   // `${id}:${panel}` → the text typed in it

  // The server sets grants_bonus on every submission suggestion; only an accept grants anything.
  const grantsBonus = (row) => row.kind === 'submission' && row.action === 'accept' && row.grants_bonus === true;
  const isCard = (row) => row.kind === 'submission' && ['accept', 'not_accept'].includes(row.action) && !row.changed;
  // An older "mark in review" suggestion means nothing in the queue flow (plan 10): it can only be set aside.
  const oldKind = (row) => row.kind === 'submission' && row.action === 'in_review';
  const tickable = (row) => !row.changed && !oldKind(row);
  const ticked = (row) => tickable(row) && (ticks.has(row.id) ? ticks.get(row.id)
                                                               : row.confidence === 'high' && row.kind !== 'submission');
  const params = (row) => ({ ...(row.params ?? {}), ...(edits.get(row.id) ?? {}) });
  // The shell asks before a reload, the server switch or sign-out while edits are not applied.
  // Only edits of rows still open and unchanged count (a late change event of a removed field cannot block leaving).
  let live = new Set();
  Admin.unsaved = () => [...edits.keys()].some((id) => live.has(id));
  Admin.discardEdits = () => edits.clear();
  /** The red line on a row with edits not yet applied. */
  const notSaved = (row, verb) => (edits.has(row.id)
    ? el('p', { class: 'effect r notsaved', text: `Not saved · applied with ${verb}` }) : null);
  const quoted = (text) => `“${text}”`;

  /** The record's short name: a question id, S-<number> or the typed operator name. */
  function targetLabel(row) {
    const s = row.summary;
    if (row.kind === 'submission') return s?.number ? `S-${s.number}` : 'submission';
    if (row.kind === 'operator_text') return s?.text ?? row.target;
    return s?.question_id ?? row.kind;
  }

  function proposal(row) {
    const p = params(row);
    const s = row.summary ?? {};
    switch (`${row.kind}:${row.action}`) {
      case 'report:resolve':
        return `${RESOLVE[p.state] ?? `Resolve as ${p.state}`} · ${p.reply ? `reply ${quoted(p.reply)}` : 'no reply'}`;
      case 'comment:hide':
        return `${s.hidden_by ? 'Keep hidden' : 'Hide'} · reason ${quoted(p.reason ?? '')}`;
      case 'comment:restore':
        return s.hidden_by ? 'Show · clear the reports' : 'Keep visible · clear the reports';
      case 'submission:accept': return 'Accept';
      case 'submission:in_review': return 'Mark in review · an older kind, not used now';
      case 'submission:not_accept':
        return ['Not accepted', NOT_ACCEPTED[p.reason] ?? p.reason,
                p.duplicate_of_question,
                p.duplicate_of_submission ? `submission ${String(p.duplicate_of_submission).slice(0, 8)}` : null,
                p.reason_text ? quoted(p.reason_text) : null].filter(Boolean).join(' · ');
      case 'operator_text:map': return `Map to ${row.operator_name ?? p.operator_name ?? 'an operator that is gone'}`;
      case 'operator_text:add': return `Approve as new operator ${quoted(p.name ?? '')}${p.code ? ` (${p.code})` : ''}, then map`;
      default: return `${row.action}`;
    }
  }

  /** The fields Edit opens: [param, label, kind, maxlength]. */
  function editFields(row) {
    switch (`${row.kind}:${row.action}`) {
      case 'report:resolve': return [['state', 'Decision', 'select'], ['reply', 'Reply the pilot sees', 'textarea', 500]];
      case 'comment:hide': return [['reason', 'Reason the author sees', 'input', 200]];
      case 'submission:not_accept': return [['reason_text', 'Text for the pilot', 'textarea', 500]];
      case 'operator_text:add': return [['name', 'Operator name', 'input', 100], ['code', 'Code (2 to 4 letters or digits)', 'input', 4]];
      default: return [];
    }
  }

  function editForm(row, prop) {
    const p = params(row);
    const box = el('div', { class: 'edit' });
    for (const [name, label, kind, max] of editFields(row)) {
      const id = `e-${row.id}-${name}`;
      let field;
      if (kind === 'select') {
        field = el('select', { class: 'field', id },
                   Object.entries(RESOLVE).map(([value, text]) => el('option', { value, text, selected: p[name] === value })));
      } else {
        field = el(kind, { class: `field${kind === 'textarea' ? ' area' : ''}`, id, maxlength: max, rows: kind === 'textarea' ? 3 : undefined });
        field.value = p[name] ?? '';
      }
      const update = () => {
        if (!field.isConnected) return;  // a change event from a field already taken off the page
        edits.set(row.id, { ...(edits.get(row.id) ?? {}), [name]: field.value.trim() === '' ? null : field.value });
        prop.textContent = proposal(row);
      };
      field.addEventListener('input', update);
      field.addEventListener('change', update);
      box.append(el('label', { for: id, text: label }), field);
    }
    return box;
  }

  function title(row) {
    const s = row.summary;
    const tab = KINDS.find(([kind]) => kind === row.kind)?.[2] ?? 'reports';
    const link = (text) => el('a', { class: 'qid', href: `#moderation/${tab}/${encodeURIComponent(row.target)}`, text });
    const conf = row.confidence === 'high' ? el('span', { class: 'conf g', text: 'High' })
                                           : el('span', { class: 'conf a', text: 'Low · check' });
    const parts = [];
    if (!s) {
      parts.push(`${KINDS.find(([kind]) => kind === row.kind)?.[1] ?? row.kind} · the record is gone`);
    } else if (row.kind === 'report') {
      parts.push('Report on ', link(s.question_id), s.categories?.length ? ` · ${s.categories.join(', ')}` : '');
    } else if (row.kind === 'comment') {
      const n = Number(s.reports) || 0;
      const where = s.deleted ? 'deleted by its author' : s.hidden_by === 'reports' ? `hidden after ${n} reports`
        : s.hidden_by ? 'hidden by our team' : `${n} ${n === 1 ? 'report' : 'reports'}`;
      parts.push('Comment on ', link(s.question_id), ` · ${where}`);
    } else if (row.kind === 'submission') {
      parts.push('Submission ', link(targetLabel(row)), s.topic_id ? ` · ${s.topic_id}` : '');
    } else {
      parts.push('Typed operator name ', link(quoted(s.text)),
                 ` · ${s.entries} seen ${Number(s.entries) === 1 ? 'entry' : 'entries'}`,
                 Number(s.submissions) ? ` · ${s.submissions} in submissions` : '');
    }
    return el('p', { class: 't1' }, ...parts, ' ', conf);
  }

  function quote(row) {
    const s = row.summary;
    const text = row.kind === 'report' ? s?.text : row.kind === 'comment' ? s?.body : row.kind === 'submission' ? s?.stem : null;
    return text ? el('p', { class: 'quote', text: quoted(text) }) : null;
  }

  // ------------------------------------------------------------------ applying

  /** Applies one suggestion; answers {state, logIds}. The answer's log id is the action's own row; "approve as new"
   * writes the add row before it, found by the operator id both rows name. */
  async function applyOne(row) {
    const answer = await rpc('admin_apply_suggestion', { p_id: row.id, p_params: edits.get(row.id) ?? null });
    if (answer?.state !== 'applied') {
      decided.set(row.id, { row, state: 'stale', at: new Date() });
      forget(row);  // nothing can apply its edits any more
      return { state: 'stale', logIds: [] };
    }
    const logIds = [Number(answer.log_id)];
    if (row.kind === 'operator_text' && row.action === 'add') {
      const page = await rpc('admin_list', { p_kind: 'log', p_before: null }).catch(() => ({ items: [] }));
      const map = page.items.find((r) => Number(r.id) === logIds[0]);
      const add = map && page.items.find((r) => r.action === 'operator_add' && String(r.target) === String(map.target)
                                                && r.suggested_by === 'claude' && r.reversible && Number(r.id) < logIds[0]);
      if (add) logIds.push(Number(add.id));
    }
    if (answer.operator_name) row.operator_name = answer.operator_name;
    forget(row);
    return { state: 'applied', logIds };
  }

  function apply(button, row) {
    return act(button, () => applyOne(row), {
      message: (r) => (r.state === 'applied' ? (APPLIED[`${row.kind}:${row.action}`] ?? 'Applied')
                                             : { text: 'Stale · nothing applied', error: true }),
      target: targetLabel(row),
      undo: { logIds: (r) => r.logIds },
    });
  }

  /** Every control of the open rows, disabled while a bulk apply runs (a row can then not be applied twice). */
  function lockRows(locked) {
    for (const node of document.querySelectorAll('#main .sug button, #main .sug input, #main .sug textarea, #main .sug select')) {
      if (locked) {
        node.dataset.lockedBy = node.disabled ? 'self' : 'bulk';
        node.disabled = true;
      } else if (node.dataset.lockedBy === 'bulk') {
        node.disabled = false;
      }
    }
    document.querySelector('#main')?.classList.toggle('busy', locked);
  }

  function applyTicked(button, picked) {
    // An accept whose edited question is incomplete is left out (and unticked): the server would store it as it is.
    const skipped = picked.filter((row) => !acceptReady(row));
    for (const row of skipped) ticks.set(row.id, false);
    const rows = picked.filter(acceptReady);
    return act(button, async () => {
      const result = { applied: 0, stale: 0, failed: 0, skipped: skipped.length, error: null, logIds: [] };
      lockRows(true);
      let n = 0;
      for (const row of rows) {
        n += 1;
        say(`Applying ${n} of ${rows.length}…`, { seconds: 600 });
        try {
          const one = await applyOne(row);
          if (one.state === 'applied') {
            result.applied += 1;
            result.logIds.push(...one.logIds);
          } else {
            result.stale += 1;
          }
        } catch (error) {
          result.failed += 1;
          result.error ??= error;
        }
      }
      lockRows(false);
      return result;
    }, {
      message: (r) => ({
        text: [`${r.applied} applied`, r.stale ? `${r.stale} stale` : null,
               r.failed ? `${r.failed} not applied: ${errorText(r.error)}` : null,
               r.skipped ? `${r.skipped} skipped: question incomplete` : null, 'see log'].filter(Boolean).join(' · '),
        error: r.failed > 0 || r.skipped > 0,
      }),
      // Each undone row opens its suggestion again on the server; a failure part-way leaves the rest applied.
      undo: { logIds: (r) => r.logIds, label: 'Undo all' },
    });
  }

  function reject(button, row) {
    return act(button, async () => {
      await rpc('admin_reject_suggestion', { p_id: row.id });
      forget(row);
    }, { message: 'Claude\'s suggestion set aside', target: targetLabel(row),
         undo: { label: 'Undo', run: () => reopen(row) } });
  }

  /** Undo of Reject: the suggestion is open again (the server refuses when Claude wrote a newer one). */
  async function reopen(row) {
    await rpc('admin_reopen_suggestion', { p_id: row.id });
    decided.delete(row.id);
  }

  // ------------------------------------------------------------------ submission cards

  /** Claude's prepared question with the owner's edits (Edit replaces the whole question). */
  const question = (row) => params(row).question ?? null;

  // The limits review.mjs checks Claude's question against (plan 10 Task 2).
  const LIMITS = { stem: 400, option: 200, explanation: 1200, references: 4 };
  const REFERENCE = /^[A-Z][A-Za-z0-9_-]+$/;
  const within = (text, max) => typeof text === 'string' && text.trim().length >= 1 && text.trim().length <= max;
  const referencesReady = (refs) => (refs ?? []).length <= LIMITS.references && (refs ?? []).every((r) => REFERENCE.test(r));

  /** Ready to accept: stem, 2–6 written options, one correct (at least two when multiple), explanation, references. */
  function questionReady(q) {
    if (!q) return true;  // nothing prepared: the server accepts the submission as it is
    const options = q.options ?? [];
    const correct = options.filter((o) => o.correct === true).length;
    return within(q.stem, LIMITS.stem) && options.length >= 2 && options.length <= 6
      && options.every((o) => within(o.text, LIMITS.option)) && (q.multiple ? correct >= 2 : correct === 1)
      && within(q.explanation, LIMITS.explanation) && referencesReady(q.references);
  }
  /** Claude's own Accept may be applied: a prepared question (if any) is complete after the owner's edits. */
  const acceptReady = (row) => !(row.kind === 'submission' && row.action === 'accept') || questionReady(question(row));

  /** Numbers kept whole on a narrow screen: "1 450" and "500 psi" never break inside (no-break spaces). */
  const UNIT = /(\d) (?=(?:psi|kts?|ft|fpm|m|km|NM|nm|°C|°F|°|%|s|sec|min|h|kg|lbs?|t|hPa|mb|inHg|V|A|Hz|kVA|rpm|L|l)(?![A-Za-z0-9]))/g;
  const keepNumbers = (text) => String(text ?? '').replace(/(\d) (?=\d{3}\b)/g, '$1\u00a0').replace(UNIT, '$1\u00a0');

  /** The question as the app will show it, on the admin display's own dark ground. */
  function preview(q, topic) {
    return el('div', { class: 'appq', role: 'group', 'aria-label': 'The question as the app will show it' },
      topic ? el('p', { class: 'aqt', text: topic }) : null,
      el('p', { class: 'aqs', text: keepNumbers(q.stem) }),
      el('ul', { class: 'aqo' }, (q.options ?? []).map((o) => el('li', { class: o.correct === true ? 'ok' : null },
        keepNumbers(o.text), o.correct === true ? el('span', { class: 'okt', text: 'Correct' }) : null))),
      q.explanation ? el('p', { class: 'aqe', text: keepNumbers(q.explanation) }) : null,
      // Reference codes never split.
      q.references?.length ? el('p', { class: 'aqr' }, el('span', { class: 'lb', text: 'Ref ' }),
        ...q.references.flatMap((r, i) => [i ? ' · ' : '', el('span', { class: 'code', text: r })])) : null);
  }

  /** Edit on an accept: the question's fields, merged into p_params.question. */
  function questionForm(row, onChange) {
    const q = structuredClone(question(row) ?? { stem: '', options: [], explanation: '', references: [] });
    const save = () => {
      edits.set(row.id, { ...(edits.get(row.id) ?? {}), question: structuredClone(q) });
      onChange();
    };
    const box = el('div', { class: 'edit' });
    const area = (name, label, max, rows) => {
      const id = `e-${row.id}-${name}`;
      const field = el('textarea', { class: 'field area', id, maxlength: max, rows });
      field.value = q[name] ?? '';
      field.addEventListener('input', () => { q[name] = field.value; save(); });
      box.append(el('label', { for: id, text: label }), field);
    };
    area('stem', 'Question', LIMITS.stem, 3);
    const options = el('div', { class: 'qopts', role: 'group', 'aria-label': 'Options' });
    q.options.forEach((option, i) => {
      const pick = el('input', { type: q.multiple ? 'checkbox' : 'radio', name: `c-${row.id}`, checked: Boolean(option.correct) });
      pick.addEventListener('change', () => {
        if (q.multiple) option.correct = pick.checked;
        else q.options.forEach((o) => { o.correct = o === option; });
        save();
      });
      const text = el('textarea', { class: 'field area opt', 'aria-label': `Option ${i + 1}`, maxlength: LIMITS.option, rows: 2 });
      text.value = option.text ?? '';
      text.addEventListener('input', () => { option.text = text.value; save(); });
      options.append(el('div', { class: 'qopt' },
                        el('label', { class: 'tick' }, pick, el('span', { class: 'sr', text: `Correct: option ${i + 1}` })),
                        text));
    });
    box.append(el('span', { class: 'flt', text: 'Options · choose the correct one' }), options);
    area('explanation', 'Explanation', LIMITS.explanation, 6);
    const refId = `e-${row.id}-references`;
    const refs = el('textarea', { class: 'field area refs', id: refId, rows: 2, 'aria-describedby': `${refId}-err` });
    const refsError = el('p', { class: 'ferr', id: `${refId}-err` });
    const checkRefs = () => {
      const ok = referencesReady(q.references);
      refs.setAttribute('aria-invalid', String(!ok));
      refsError.textContent = ok ? '' : `Up to ${LIMITS.references} codes such as FCOM-DSC-29-10`;
    };
    refs.value = (q.references ?? []).join('\n');
    refs.addEventListener('input', () => {
      q.references = refs.value.split(/[,\n]/).map((t) => t.trim()).filter(Boolean);
      checkRefs();
      save();
    });
    checkRefs();
    box.append(el('label', { for: refId, text: 'References · one per line' }), refs, refsError);
    return box;
  }

  /** The opposite of Claude's proposal: decides the submission directly and rejects the suggestion. UNDO undoes the
   * decision (its own log row) and opens the suggestion again; bonus days an accept granted stay. */
  /** The id of submission S-<number> (admin_list, newest first, 20 pages at most). */
  async function submissionId(number) {
    let before = null;
    for (let read = 0; read < 20; read++) {
      const page = await rpc('admin_list', { p_kind: 'submissions', p_before: before });
      const found = page.items.find((s) => Number(s.number) === number);
      if (found) return found.id;
      if (!page.next_before) break;
      before = page.next_before;
    }
    throw Object.assign(new Error('not_found'), { human: `No submission S-${number} found.` });
  }

  /** "S-118", "s118" or "118" → 118; anything else → null. */
  const sNumber = (text) => {
    const m = /^\s*(?:S\s*-?\s*)?(\d{1,9})\s*$/i.exec(text ?? '');
    return m ? Number(m[1]) : null;
  };

  function decideDirect(button, row, decision, reason = null, reasonText = null, { question = null, earlier = null } = {}) {
    let logIds = [];
    return act(button, async () => {
      const earlierId = earlier === null ? null : await submissionId(earlier);
      if (earlierId && earlierId === row.target) {
        throw Object.assign(new Error('bad_duplicate'), { human: 'Give another submission, not this one.' });
      }
      const since = await newestLogId();
      await rpc('admin_decide_submission', { p_id: row.target, p_decision: decision, p_reason: reason,
                                             p_reason_text: reasonText, p_duplicate_of_submission: earlierId,
                                             p_duplicate_of_question: question });
      logIds = (await rowsSince(since, [row.target]).catch(() => [])).map((r) => Number(r.id));
      try {
        await rpc('admin_reject_suggestion', { p_id: row.id });
      } catch {
        // Decided, but Claude's suggestion is still open: it now shows "changed since Claude's review · Clear".
        forget(row);
        throw Object.assign(new Error('reject_failed'), { human: 'Decided; Claude\'s suggestion is still open — Clear it' });
      }
      forget(row);
    }, { message: decision === 'accept' ? 'Submission accepted' : 'Submission not accepted', target: targetLabel(row),
         undo: { run: async () => {
           if (logIds.length !== 1) throw Object.assign(new Error('undo_log'), { human: 'Undo it from LOG.' });
           await rpc('admin_undo', { p_log_id: logIds[0] });
           await reopen(row);
         } } });
  }

  function forget(row) {
    edits.delete(row.id);
    editing.delete(row.id);
    ticks.delete(row.id);
    panels.delete(row.id);
    for (const key of [...drafts.keys()]) if (key.startsWith(`${row.id}:`)) drafts.delete(key);
  }

  /** The reason (refusal) or note (Return to Claude) panel, with Cancel and a send button that wakes on text. */
  function panel(row, kind, rerender) {
    const id = `p-${row.id}-${kind}`;
    const key = `${row.id}:${kind}`;
    const field = el('textarea', { class: 'field area', id, maxlength: 500, rows: 3 });
    field.value = drafts.get(key) ?? '';
    const send = el('button', { type: 'button', class: 'btn sel',
                                text: kind === 'return' ? 'Send to Claude' : 'Send reason' });
    // A refusal: the reason category (Other by default; Other needs the text; a duplicate names the bank question or
    // the earlier submission by its S-number).
    const reasonKey = `${row.id}:reason`;
    const reason = kind === 'refuse'
      ? el('select', { class: 'field', id: `${id}-reason` },
           Object.entries(NOT_ACCEPTED)
             .map(([value, text]) => el('option', { value, text, selected: (drafts.get(reasonKey) ?? 'other') === value })))
      : null;
    // A duplicate of a bank question names that question (the pilot sees which one).
    const dupKey = `${row.id}:duplicate`;
    const dup = kind === 'refuse' ? el('input', { class: 'field', id: `${id}-dup`, maxlength: 100, autocomplete: 'off' }) : null;
    if (dup) dup.value = drafts.get(dupKey) ?? '';
    const dupBox = dup ? el('div', { class: 'edit sub' }, el('label', { for: dup.id, text: 'Bank question id' }), dup) : null;
    const subKey = `${row.id}:earlier`;
    const sub = kind === 'refuse' ? el('input', { class: 'field', id: `${id}-earlier`, maxlength: 12, autocomplete: 'off',
                                                  inputmode: 'text', placeholder: 'S-118' }) : null;
    if (sub) sub.value = drafts.get(subKey) ?? '';
    const subBox = sub ? el('div', { class: 'edit sub' }, el('label', { for: sub.id, text: 'Earlier submission' }), sub) : null;
    const wake = () => {
      if (dupBox) dupBox.hidden = reason.value !== 'duplicate_bank';
      if (subBox) subBox.hidden = reason.value !== 'duplicate_submission';
      if (kind === 'refuse' && reason.value === 'duplicate_bank') send.disabled = !dup.value.trim();
      else if (kind === 'refuse' && reason.value === 'duplicate_submission') send.disabled = sNumber(sub.value) === null;
      else send.disabled = kind === 'return' || reason.value === 'other' ? !field.value.trim() : false;
    };
    dup?.addEventListener('input', () => {
      drafts.set(dupKey, dup.value);
      wake();
    });
    sub?.addEventListener('input', () => {
      drafts.set(subKey, sub.value);
      wake();
    });
    field.addEventListener('input', () => {
      drafts.set(key, field.value);
      wake();
    });
    reason?.addEventListener('change', () => {
      drafts.set(reasonKey, reason.value);
      wake();
    });
    wake();
    const cancel = el('button', { type: 'button', class: 'btn', text: 'Cancel' });
    cancel.addEventListener('click', () => {
      panels.delete(row.id);
      drafts.delete(key);
      rerender();
    });
    send.addEventListener('click', () => {
      const text = field.value.trim();
      if (kind === 'refuse') {
        return decideDirect(send, row, 'not_accept', reason.value, text || null, {
          question: reason.value === 'duplicate_bank' ? dup.value.trim() : null,
          earlier: reason.value === 'duplicate_submission' ? sNumber(sub.value) : null });
      }
      // UNDO undoes the return's own LOG row (admin_undo opens the suggestion again), so LOG shows it undone.
      return act(send, async () => {
        const since = await newestLogId();
        await rpc('admin_return_suggestion', { p_id: row.id, p_note: text });
        forget(row);
        const rows = await rowsSince(since, [row.target]).catch(() => []);
        return rows.filter((r) => r.action === 'suggestion_returned').slice(0, 1).map((r) => Number(r.id));
      }, { message: 'Returned to Claude', target: targetLabel(row), undo: { logIds: (ids) => ids } });
    });
    return el('div', { class: 'edit' },
              reason ? el('label', { for: reason.id, text: 'Reason' }) : null, reason, dupBox, subBox,
              el('label', { for: id, text: kind === 'return' ? 'Note for Claude' : 'Text the pilot sees' }), field,
              el('div', { class: 'acts start' }, cancel, send));
  }

  function submissionCard(row, refreshBar) {
    const node = el('div', { class: 'sug subm', 'data-id': row.id });
    const accept = row.action === 'accept';
    const q = question(row);
    const rerender = (focus) => {
      const fresh = submissionCard(row, refreshBar);
      node.replaceWith(fresh);
      fresh.querySelector(focus)?.focus();
    };

    const box = el('input', { type: 'checkbox', id: `t-${row.id}`, checked: ticked(row) });
    box.addEventListener('change', () => {
      ticks.set(row.id, box.checked);
      refreshBar();
    });
    const tick = el('label', { class: 'tick', for: `t-${row.id}` }, box,
                    el('span', { class: 'sr', text: `Tick: ${proposal(row)} ${targetLabel(row)}` }));

    const sent = row.summary?.options?.length
      ? el('p', { class: 'sent lb' }, 'Sent: ', ...row.summary.options.flatMap((o, i) => [i ? ' · ' : '',
          o.correct ? el('span', { class: 'g', text: o.text }) : o.text]))
      : null;
    const prop = el('p', { class: 'prop', text: proposal(row) });
    // Claude's proposal: an amber frame with a dot (waits for our confirmation), as in MODERATION.
    const primary = el('button', { type: 'button', class: 'btn claude', text: accept ? 'Accept' : 'Not accepted' });
    const ready = () => { primary.disabled = !acceptReady(row); };
    let body;
    if (editing.has(row.id)) body = accept ? questionForm(row, ready) : editForm(row, prop);
    else if (accept && q) body = preview(q, row.summary?.topic_id);
    const what = el('div', { class: 'what' }, title(row), quote(row), sent, prop, body,
                    el('p', { class: 'why', text: row.why }),
                    grantsBonus(row) ? el('p', { class: 'effect a', text: `Grants ${BONUS_DAYS} bonus days · Undo keeps them` }) : null,
                    notSaved(row, accept ? 'Accept' : 'Not accepted'),
                    panels.has(row.id) ? panel(row, panels.get(row.id), () => rerender('.left .btn')) : null);

    const toggle = (name) => {
      panels.set(row.id, name);
      editing.delete(row.id);
      rerender('.edit .field');
    };
    // An accept without a prepared question has nothing to edit: no Edit (Return to Claude takes the first place).
    const editable = !accept || Boolean(row.params?.question);
    const edit = editable
      ? el('button', { type: 'button', class: 'btn', text: editing.has(row.id) ? 'Done' : 'Edit',
                       'aria-expanded': String(editing.has(row.id)) })
      : null;
    if (editable) edit.addEventListener('click', () => {
      if (editing.has(row.id)) editing.delete(row.id);
      else { editing.add(row.id); panels.delete(row.id); }
      rerender(editing.has(row.id) ? '.edit .field' : '.left .btn');
    });
    const back = el('button', { type: 'button', class: 'btn', text: 'Return to Claude' });
    back.addEventListener('click', () => toggle('return'));

    // The opposite of Claude's proposal; an accept that grants bonus days asks for a second press.
    const bonus = row.grants_bonus === true;
    const opposite = el('button', { type: 'button', class: 'btn', text: accept ? 'Not accepted…' : 'Accept' });
    if (accept) opposite.addEventListener('click', () => toggle('refuse'));
    else if (bonus) armConfirm(opposite, `Confirm · +${BONUS_DAYS} d`, (b) => decideDirect(b, row, 'accept'));
    else opposite.addEventListener('click', () => decideDirect(opposite, row, 'accept'));

    if (grantsBonus(row)) armConfirm(primary, `Confirm · +${BONUS_DAYS} d`, (b) => apply(b, row));
    else primary.addEventListener('click', () => apply(primary, row));
    ready();

    const acts = el('div', { class: 'acts' }, el('span', { class: 'left' }, edit, back),
                    el('span', { class: 'right' }, opposite, el('span', { class: 'armwrap' }, primary)));
    node.append(tick, what, acts);
    return node;
  }

  // ------------------------------------------------------------------ rows

  function openRow(row, refreshBar) {
    if (isCard(row)) return submissionCard(row, refreshBar);
    const node = el('div', { class: `sug${row.changed ? ' done' : ''}`, 'data-id': row.id });
    let tick;
    if (tickable(row)) {
      const box = el('input', { type: 'checkbox', id: `t-${row.id}`, checked: ticked(row) });
      box.addEventListener('change', () => {
        ticks.set(row.id, box.checked);
        refreshBar();
      });
      tick = el('label', { class: 'tick', for: `t-${row.id}` }, box,
                el('span', { class: 'sr', text: `Tick: ${proposal(row)}` }));
    } else {
      tick = el('span', { class: 'tick' });
    }
    const prop = el('p', { class: 'prop', text: proposal(row) });
    const what = el('div', { class: 'what' }, title(row), quote(row), prop, el('p', { class: 'why', text: row.why }),
                    editing.has(row.id) ? editForm(row, prop) : null, row.changed ? null : notSaved(row, 'Apply'));
    let acts;
    if (row.changed) {
      // Clear asks the server to apply: it finds the record changed and marks the suggestion stale (Claude's record
      // stays true: the suggestion was overtaken, not rejected).
      const clear = el('button', { type: 'button', class: 'btn', text: 'Clear' });
      clear.addEventListener('click', () => act(clear, async () => {
        const answer = await rpc('admin_apply_suggestion', { p_id: row.id, p_params: null });
        return answer?.state === 'applied' ? 'applied' : 'stale';
      }, { message: (state) => (state === 'applied' ? { text: 'Applied: the record matched again', error: true } : 'Cleared'),
           target: targetLabel(row) }));
      acts = el('div', { class: 'acts' },
                el('span', { class: 'state lb', text: 'Changed since Claude\'s review' }), clear);
    } else {
      // Not this first, then Edit where there is one: Not this never moves, and no row has an empty place.
      const rejectButton = el('button', { type: 'button', class: 'btn', text: 'Not this' });
      rejectButton.addEventListener('click', () => reject(rejectButton, row));
      const left = el('span', { class: 'left' }, rejectButton);
      if (editFields(row).length) {
        const edit = el('button', { type: 'button', class: 'btn', text: editing.has(row.id) ? 'Done' : 'Edit',
                                    'aria-expanded': String(editing.has(row.id)) });
        edit.addEventListener('click', () => {
          if (editing.has(row.id)) editing.delete(row.id);
          else editing.add(row.id);
          const fresh = openRow(row, refreshBar);
          node.replaceWith(fresh);
          (fresh.querySelector('.edit .field') ?? fresh.querySelector('.left .btn:last-child'))?.focus();
        });
        left.append(edit);
      }
      if (oldKind(row)) {
        acts = el('div', { class: 'acts' }, left);
      } else {
        const applyButton = el('button', { type: 'button', class: 'btn sel', text: 'Apply' });
        applyButton.addEventListener('click', () => apply(applyButton, row));
        acts = el('div', { class: 'acts' }, left, applyButton);
      }
    }
    node.append(tick, what, acts);
    return node;
  }

  /** A row whose Apply found the record changed since Claude's review: nothing applied; Clear takes it off. */
  function decidedRow(entry) {
    const { row } = entry;
    const node = el('div', { class: 'sug done', 'data-id': row.id });
    const [text, colour] = ['Stale · record changed since Claude\'s review · nothing applied', 'lb'];
    const clear = el('button', { type: 'button', class: 'btn', text: 'Clear' });
    clear.addEventListener('click', () => {
      decided.delete(row.id);
      node.remove();
    });
    const acts = el('div', { class: 'acts' }, el('span', { class: `state ${colour}`, text }), clear);
    node.append(el('span', { class: 'tick' }),
                el('div', { class: 'what' }, title(row), quote(row), el('p', { class: 'prop', text: proposal(row) }),
                   el('p', { class: 'why', text: row.why })),
                acts);
    return node;
  }

  // ------------------------------------------------------------------ the section

  async function render() {
    const open = await rpc('admin_suggestions', { p_state: 'open' });
    setCount('suggestions', open.length);
    for (const row of open) decided.delete(row.id);  // open again on the server: the server is right
    // Edits of rows no longer open and unchanged can never be applied: they are dropped, so nothing blocks leaving.
    live = new Set(open.filter((row) => !row.changed).map((row) => row.id));
    for (const id of [...edits.keys()]) if (!live.has(id)) edits.delete(id);
    for (const id of [...editing]) if (!live.has(id)) editing.delete(id);

    const bar = el('div', { class: 'applybar' });
    const refreshBar = () => {
      disarmAll();
      const candidates = open.filter(tickable);
      const chosen = candidates.filter(ticked);
      const bonus = chosen.filter(grantsBonus).length;
      const count = el('span', { class: 'lb', text: `${chosen.length} of ${candidates.length} ticked` });
      const button = el('button', { type: 'button', class: 'btn primary', id: 'apply-ticked',
                                    text: `Apply ticked (${chosen.length})`, disabled: chosen.length === 0 });
      // The rows are read when the button runs, so a tick changed meanwhile counts.
      const run = (b) => applyTicked(b, open.filter(tickable).filter(ticked));
      if (chosen.length > BULK_CONFIRM_ABOVE || bonus) {
        // Bonus days stay after an undo: red. Many rows only: amber (UNDO ALL takes them back).
        const days = bonus === 1 ? ` · +${BONUS_DAYS} d` : bonus ? ' · bonus days' : '';
        armConfirm(button, `Apply ${chosen.length}${days}`, run,
                   { hint: `Applies ${chosen.length}, one by one.`, soft: !bonus });
      } else {
        button.addEventListener('click', () => run(button));
      }
      bar.replaceChildren(count, el('span', { class: 'armwrap' }, button));
    };

    const nodes = [];
    if (!open.length) {
      nodes.push(el('p', { class: 'empty', text: 'Nothing waiting. Claude prepares suggestions in the weekly review, or ask for one in chat.' }));
    }
    for (const [kind, name] of KINDS) {
      const mine = open.filter((row) => row.kind === kind);
      const past = [...decided.values()].filter((entry) => entry.row.kind === kind);
      if (!mine.length && !past.length) continue;
      nodes.push(el('h3', { class: 'grp' }, `${name} · `, el('b', { class: 'm', text: mine.length })));
      for (const row of mine) nodes.push(openRow(row, refreshBar));
      for (const entry of past) nodes.push(decidedRow(entry));
    }
    if (open.some(tickable)) {
      refreshBar();
      nodes.push(bar);
    }
    const newest = open.reduce((latest, row) => (row.created_at > latest ? row.created_at : latest), '');
    const changed = open.filter((row) => row.changed).length;
    return { nodes, sub: open.length ? [`Claude's review · ${when(newest)}`, `${open.length - changed} to decide`,
                                        changed ? `${changed} changed` : null].filter(Boolean).join(' · ') : '' };
  }

  section('actions', { title: 'Actions', render });
})();
