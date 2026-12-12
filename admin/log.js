// LOG on the admin page (admin panel spec §7): every logged action, newest first, with what was done, to what, and by
// whom (the owner; Claude, when the owner applied a prepared suggestion; automatic, when the server acted by itself).
// UNDO stays on every reversible row not yet undone, with no time limit; the server refuses an undo when the target
// changed since (changed_since), which the row then shows in amber. An undo is itself logged and can be undone.
// Pilot views (view_pilot) carry only a hash of the searched address and are never shown with an email; views next to
// each other fold into one line ("Viewed a pilot ×3"). A row names its record (the server's label: question id,
// S-<number> or operator name) and links to it in MODERATION. After a changed_since refusal the row loses its Undo.
// Text from users (reasons) is inserted as text, never as HTML.
'use strict';

(() => {
  const { el, tone, when, short, rpc, act, section, pagedList } = Admin;

  const LOG_ACTION = {
    resolve_report: 'Report resolved', reopen_report: 'Report reopened', hide_comment: 'Comment hidden',
    restore_comment: 'Comment restored', auto_hide: 'Comment hidden after reports', mute: 'Person muted',
    unmute: 'Comment pause lifted', submission_accept: 'Submission accepted',
    submission_not_accept: 'Submission not accepted', submission_withdraw: 'Acceptance withdrawn',
    submission_in_review: 'Submission in review', mark_published: 'Submission published',
    unpublish: 'Publication withdrawn', operator_add: 'Operator added', operator_approve: 'Operator approved',
    operator_rename: 'Operator renamed', operator_hide: 'Operator hidden', operator_unhide: 'Operator shown',
    operator_map_text: 'Typed name mapped', operator_dismiss_text: 'Typed name dismissed',
    block_install: 'Install blocked', unblock_install: 'Install unblocked', grant: 'Manual access set',
    revoke_grant: 'Manual access removed', release_device: 'Device released', view_pilot: 'Viewed a pilot',
    submission_send_to_claude: 'Sent to Claude', submission_unsend_to_claude: 'Taken back from Claude',
    suggestion_returned: 'Returned to Claude', undo: 'Undo',
  };
  const REPORT_STATE = { fixed: 'fixed in an update', no_change: 'no change needed', spam: 'spam' };
  const REFUSED = { changed_since: 'Not undone: changed since this action', not_reversible: 'Not undone: cannot be undone',
                    already_undone: 'Not undone: undone already', not_found: 'Not undone: not found' };
  // The MODERATION tab of each record kind the server names.
  const TAB = { comment: 'comments', report: 'reports', submission: 'submissions', operator: 'operators' };
  // Actions whose target is a person's id (shown as the pilot's email when the PILOT card read it in this tab).
  const PERSON = new Set(['mute', 'unmute', 'grant', 'revoke_grant', 'release_device']);

  const refused = new Map();  // log id → the server's refusal code, kept while the page is open

  const label = (action) => LOG_ACTION[action] ?? String(action ?? '').replace(/_/g, ' ');

  /** "Undo of <action> #<id>" from the undo row's reason "<action> #<id>". */
  function undoOf(reason) {
    const match = /^([a-z_]+) #(\d+)$/.exec(reason ?? '');
    return match ? `Undo of ${label(match[1]).toLowerCase()} #${match[2]}` : 'Undo';
  }

  /** The record a row acts on: the server's label, linked to it in MODERATION. */
  function recordLink(entry) {
    if (!entry.label || !TAB[entry.record_kind]) return null;
    return el('a', { class: 'id rec', href: `#moderation/${TAB[entry.record_kind]}/${encodeURIComponent(entry.target)}`,
                     text: entry.label });
  }

  function targetText(entry) {
    if (!entry.target || entry.action === 'view_pilot') return null;
    const action = entry.action === 'undo' ? (/^([a-z_]+) #/.exec(entry.reason ?? '')?.[1] ?? '') : entry.action;
    if (PERSON.has(action)) return Admin.pilotEmails?.get(String(entry.target)) ?? short(entry.target);
    return /^[0-9a-f-]{36}$/i.test(entry.target) ? short(entry.target) : String(entry.target);
  }

  function reasonText(entry) {
    if (['undo', 'view_pilot', 'operator_map_text', 'operator_dismiss_text'].includes(entry.action)) return null;
    if (entry.action === 'resolve_report') return REPORT_STATE[entry.reason] ?? entry.reason;
    return entry.reason;
  }

  function by(entry) {
    if (!entry.admin_id) return tone('automatic', 'lb');
    if (entry.suggested_by === 'claude') return el('span', { class: 'state' }, 'by Claude');
    return tone('by owner', 'lb');
  }

  function logRow(entry, views = 1) {
    const id = Number(entry.id);
    const title = entry.action === 'undo' ? undoOf(entry.reason) : label(entry.action);
    const record = recordLink(entry);
    const target = record ?? targetText(entry);
    const reason = reasonText(entry);
    const code = refused.get(id);
    let control = null;
    if (entry.reversible && code !== 'changed_since') {
      control = el('button', { type: 'button', class: 'btn sel', text: 'Undo' });
      control.addEventListener('click', () => act(control, async () => {
        try {
          const answer = await rpc('admin_undo', { p_log_id: id });
          refused.delete(id);
          return answer;
        } catch (error) {
          if (REFUSED[error?.message]) refused.set(id, error.message);
          throw error;
        }
      // No UNDO on the message line after an undo: an undo is redone only from its own LOG row.
      }, { message: 'Undone', target: `${title} #${id}` }));
    }
    return el('div', { class: `logrow${entry.undone_by ? ' done' : ''}`, 'data-id': id },
      el('span', { class: 'at m', text: when(entry.at) }),
      el('div', { class: 'what' },
         el('p', { class: 'line' }, title, views > 1 ? el('span', { class: 'm', text: ` ×${views}` }) : null,
            target ? ' · ' : null, target ? (record ?? el('span', { class: 'id', text: target })) : null,
            entry.action === 'view_pilot' ? ' · email hashed' : null,
            reason ? ': ' : null, reason ? el('span', { class: 'own', text: reason }) : null),
         el('p', { class: 'meta' }, by(entry), ' · ', el('span', { class: 'm', text: `#${id}` }),
            entry.undone_by ? ' · ' : null, entry.undone_by ? tone(`undone by #${entry.undone_by}`, 'lb') : null),
         code ? el('p', { class: 'refused state a', text: REFUSED[code] }) : null),
      el('span', { class: 'ctl' }, control));
  }

  // Pilot views next to each other (newest first, as listed) fold into the newest one's line with a count.
  let previousView = null;
  function foldingRow(entry) {
    if (entry.action === 'view_pilot' && previousView) {
      previousView.count += 1;
      const fresh = logRow(previousView.entry, previousView.count);
      previousView.node.replaceWith(fresh);
      previousView.node = fresh;
      return document.createComment(`view #${entry.id}`);
    }
    const node = logRow(entry);
    previousView = entry.action === 'view_pilot' ? { entry, node, count: 1 } : null;
    return node;
  }

  section('log', {
    title: 'Log',
    render: async () => {
      previousView = null;
      return { nodes: [await pagedList('log', foldingRow, 'Nothing logged yet.')], sub: 'undo stays on reversible rows' };
    },
  });
})();
