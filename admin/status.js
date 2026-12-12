// STATUS on the admin page (admin panel spec §4): one admin_overview() call when the section opens. Aggregate numbers
// and question ids only; the server never answers an email, a name or a pilot's id here. A summary line on top says
// what needs the owner, then the blocks Pilots, Access, Money, Activity, Quiz, Community, Bank and System. The Quiz block
// comes from a second call, admin_quiz() (plan 16): the website quiz's anonymous counters, information only (green);
// when that call fails the block says so quietly and the rest of STATUS still shows.
'use strict';

(() => {
  const { el, when, day, rpc, section, setCount } = Admin;

  const LINKS = [['RevenueCat', 'https://app.revenuecat.com/'], ['App Store Connect', 'https://appstoreconnect.apple.com/']];
  const JOB_STATE = { succeeded: ['OK', 'g'], failed: ['Failed', 'a'], running: ['Running', 'g'], starting: ['Starting', 'g'],
                      not_scheduled: ['Not scheduled', 'a'] };

  /** 1284 → "1 284" (thin groups as on the MCDU; a plain space so the value copies cleanly). */
  const num = (value) => (value === null || value === undefined || !Number.isFinite(Number(value))
    ? '—' : String(Math.round(Number(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ' '));
  const percent = (share) => `${Math.round(Number(share) * 100)} %`;

  /** A label, the dotted gap and a value; colour from the key: g data (default), a needs you, mg Claude, lb quiet. */
  function row(label, value, colour = 'g', extra = null) {
    return el('div', { class: 'row' }, el('span', { class: 'k' }, label, extra),
              el('span', { class: 'dots', 'aria-hidden': 'true' }), el('span', { class: `v m ${colour}`, text: value }));
  }
  const block = (title, ...children) => el('div', { class: 'blk', id: `blk-${title.toLowerCase()}`, tabindex: '-1' },
                                           el('h3', { text: title }), ...children);
  /** A summary item that scrolls to its block on this page (the address stays #status). */
  const toBlock = (name, ...children) => {
    const link = el('a', { href: '#status', 'data-block': name }, ...children);
    link.addEventListener('click', (event) => {
      event.preventDefault();
      const target = document.getElementById(`blk-${name}`);
      target?.scrollIntoView({ block: 'start' });
      target?.focus({ preventScroll: true });
    });
    return link;
  };
  // A daily job that never ran, failed or is missing needs the owner (amber); one running or starting does not.
  const jobNeedsYou = (job) => job.status === null || job.status === undefined
    || job.status === 'failed' || job.status === 'not_scheduled';
  const note = (text, colour = '') => el('p', { class: `note ${colour}`.trim(), text });

  function rank(items, value, empty) {
    if (!items?.length) return note(empty);
    return el('ol', { class: 'rank' }, items.map((item) => {
      const [text, colour] = value(item);
      return el('li', {}, el('span', { class: 'qid', text: item.question_id }), el('span', { class: `m ${colour}`, text }));
    }));
  }

  function money(data) {
    const snapshot = data?.snapshot ?? null;
    const metrics = snapshot?.metrics?.metrics ?? {};
    const currency = snapshot?.metrics?.currency ?? 'EUR';
    const value = (id) => metrics[id]?.value;
    const cash = (id) => (value(id) === undefined ? '—' : `${currency} ${num(value(id))}`);
    const links = el('p', { class: 'links' }, LINKS.map(([name, href]) =>
      el('a', { href, target: '_blank', rel: 'noopener noreferrer', text: name })));
    if (data?.stale || !snapshot) {
      return block('Money',
        row('Revenue · MRR', 'NO DATA', 'lb'),
        note(snapshot ? `Last good snapshot ${when(snapshot.fetched_at)} · older than 36 h.`
                      : 'No snapshot yet. The daily RevenueCat job has not stored one.', 'lb'),
        links);
    }
    return block('Money',
      row('Active subscriptions', num(value('active_subscriptions'))),
      row('Revenue 28 d', cash('revenue')),
      row('MRR', cash('mrr')),
      row('Active trials', num(value('active_trials'))),
      el('p', { class: 'note' }, `RevenueCat snapshot ${when(snapshot.fetched_at)} `, el('span', { class: 'g', text: 'current' })),
      links);
  }

  /** The website quiz's funnel over 7 and 30 UTC days and the sources ranked by open (other last). */
  function quiz(data) {
    if (data?.error) return block('Quiz', note('Quiz numbers could not load.', 'lb'));
    const sources = (days) => Object.entries(data?.[days] ?? {})
      .sort(([a, x], [b, y]) => (a === 'other') - (b === 'other') || Number(y.open) - Number(x.open)
                                || (a < b ? -1 : a > b ? 1 : 0));
    if (!sources('days30').length) return block('Quiz', note('No quiz visits yet.'));
    // The window is a line of its own and the labels stay short, so none wraps on a 390 px phone.
    const funnel = (days, t = {}) => [
      note(`${days} d · funnel open › start › finish`),
      row('Funnel', `${num(t.open)} › ${num(t.start)} › ${num(t.finish)}`),
      row('Buy web · App Store', `${num(t.web)} · ${num(t.appstore)}`),
      row('Try again', num(t.again))];
    const ranked = sources('days7');
    return block('Quiz',
      ...funnel(7, data.totals7),
      ...funnel(30, data.totals30),
      note('By source · 7 d · open › finish › buy'),
      ranked.length
        ? el('ol', { class: 'rank' }, ranked.map(([source, c]) => el('li', {},
            el('span', { class: 'qid', text: source }),
            el('span', { class: 'm g', text: `${num(c.open)} › ${num(c.finish)} › ${num(Number(c.web) + Number(c.appstore))}` }))))
        : note('No quiz visits in 7 days.'));
  }

  function render(overview, quizData) {
    const { pilots = {}, access = {}, activity = {}, community = {}, bank = {}, system = {} } = overview ?? {};
    const by = access.by_source ?? {};
    // The same rule as the MODERATION key: what waits for the owner (the submissions queue waits for Claude).
    const waiting = Admin.waitingForYou(community.inbox);
    const jobs = system.jobs ?? [];
    const failed = jobs.filter(jobNeedsYou).length;
    setCount('suggestions', community.open_suggestions);
    const unpublished = Number(bank.not_published) || 0;

    const summary = el('p', { class: 'summary' },
      el('a', { href: '#moderation' }, el('b', { class: `m ${waiting ? 'a' : 'g'}`, text: num(waiting) }), ' waiting for you'),
      el('a', { href: '#actions' }, el('b', { class: `m ${Number(community.open_suggestions) ? 'a' : 'g'}`, text: num(community.open_suggestions) }), ' prepared by Claude'),
      toBlock('community', el('b', { class: 'm g', text: num(community.new_since_review) }), ' new since Claude\'s review'),
      failed ? toBlock('system', el('b', { class: 'm a', text: num(failed) }),
                       failed === 1 ? ' job failed or not scheduled' : ' jobs failed or not scheduled') : null,
      overview?.money?.stale ? toBlock('money', el('span', { class: 'lb', text: 'Money: no data' })) : null,
      unpublished > 0 ? toBlock('bank', el('b', { class: 'm a', text: num(unpublished) }), ' not published') : null);

    const tests = Number(activity.tests7) || 0;
    const exams = Number(activity.exams7) || 0;
    const blocks = el('div', { class: 'grid', id: 'status-blocks' },
      block('Pilots',
        row('Accounts', num(pilots.total)),
        row('New 7 d / 30 d', `${num(pilots.new7)} / ${num(pilots.new30)}`),
        row('Active 7 d', num(pilots.active7))),
      block('Access',
        row('Full access now', num(access.now)),
        row('App Store · web', `${num(by.app_store)} · ${num(by.web)}`),
        row('Bonus · promo · manual', `${num(by.bonus)} · ${num(by.promo)} · ${num(by.manual)}`),
        el('p', { class: 'khint', text: 'Bonus holds bonus days, including queued' }),
        row('Ended 30 d', num(access.ended30)),
        row('Cancelled 30 d', num(access.cancelled30))),
      money(overview?.money),
      block('Activity',
        row('Tests · exams 7 d', `${num(tests)} · ${num(exams)}`),
        row('Average score', activity.average7 == null ? 'none' : `${num(activity.average7)} %`,
            activity.average7 == null ? 'lb' : 'g'),
        note('Most often wrong · 30 d · 20+ answers each'),
        rank(activity.hardest, (item) => [`${percent(item.wrong_share)} of ${num(item.answers)}`, 'g'],
             'None yet: no question has 20 answers in 30 days.')),
      quiz(quizData),
      block('Community',
        row('Waiting for you', num(waiting), waiting ? 'a' : 'g'),
        row('New since Claude\'s review', num(community.new_since_review)),
        row('Claude\'s open suggestions', num(community.open_suggestions), Number(community.open_suggestions) ? 'a' : 'g'),
        note('Most seen · 24 months · people'),
        rank(community.most_seen, (item) => [num(item.people), 'g'], 'No seen entries yet.')),
      block('Bank',
        row('Server version', bank.version ?? 'none', bank.version ? 'g' : 'a'),
        row('Published', bank.published_at ? day(bank.published_at) : '—'),
        row('Questions', num(bank.question_count)),
        row('In the repository', num(bank.repo_question_count), bank.repo_question_count == null ? 'lb' : 'g'),
        unpublished > 0 ? row('Not published', num(unpublished), 'a') : null,
        bank.repo_counted_at ? note(`Repository counted ${when(bank.repo_counted_at)}`)
                             : note('Repository not counted yet: review.mjs repo-count.')),
      block('System',
        jobs.map((job) => {
          const [text, colour] = job.status === null || job.status === undefined
            ? ['Never run', 'a'] : (JOB_STATE[job.status] ?? [job.status, 'g']);
          return row(job.name, text, colour,
                     job.last_run ? el('span', { class: 'm lb when', text: ` ${when(job.last_run)}` }) : null);
        }),
        row('Last digest email', system.last_digest_at ? when(system.last_digest_at) : 'none',
            system.last_digest_at ? 'g' : 'lb')));
    return { nodes: [summary, blocks], sub: `computed ${when(new Date())}` };
  }

  section('status', { title: 'Status', render: async () => {
    const [overview, quizData] = await Promise.all([rpc('admin_overview'),
                                                    rpc('admin_quiz').catch((error) => ({ error }))]);
    return render(overview, quizData);
  } });
})();
