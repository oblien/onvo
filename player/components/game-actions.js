import { label } from './icons.js';

// These controls live in the host, never in the game or its message bridge.
// A game swap aborts the form and its request, even if the room stays open.
export function gameActions({ $, options, session, t, toast, signal }) {
  const { game, gameActions: labels } = options;
  const actions = $('gameActions');
  actions.hidden = !options.firstParty;
  if (actions.hidden) return;
  const reload = $('restartGame');
  label(reload, labels?.reload ?? t('Reload game'));
  reload.onclick = () => location.reload();
  if (options.solo || !labels) return;

  const link = game.game.startsWith('link_');
  const page = $('gamePage');
  const report = $('reportGame');
  const feedback = $('gameFeedback');
  page.hidden = link;
  label(page, labels.page);
  page.onclick = () =>
    window.open('/games/' + encodeURIComponent(game.game), '_blank', 'noopener,noreferrer');
  report.hidden = false;
  label(report, link ? labels.reportCreator : labels.reportGame);
  feedback.hidden = link || !session.guest;
  label(feedback, labels.feedback);

  let creator, submission;
  const lookup = () =>
    (creator ??= session.creator().catch((error) => {
      creator = undefined;
      throw error;
    }));
  const named = (text) => text.replace('{name}', () => '@' + game.creator);
  function open(isFeedback) {
    if (signal.aborted || $('gameNote')) return;
    if (session.guest) {
      location.assign('/login?next=' + encodeURIComponent(location.pathname + location.search));
      return;
    }
    const dialog = document.createElement('dialog');
    dialog.id = 'gameNote';
    dialog.setAttribute('aria-labelledby', 'gameNoteTitle');
    const form = document.createElement('form');
    const title = document.createElement('h2');
    title.id = 'gameNoteTitle';
    title.textContent = isFeedback ? labels.feedback : report.textContent;
    const hint = document.createElement('small');
    hint.textContent = isFeedback ? named(labels.text) : labels.reportPrompt;
    const input = document.createElement('textarea');
    input.rows = 4;
    input.dir = 'auto';
    input.required = true;
    input.maxLength = isFeedback ? 2000 : 500;
    input.placeholder = isFeedback ? labels.prompt : labels.reportPrompt;
    input.setAttribute('aria-label', input.placeholder);
    const status = document.createElement('small');
    status.setAttribute('role', 'status');
    const row = document.createElement('div');
    row.className = 'row';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = labels.cancel;
    cancel.onclick = () => dialog.close();
    const send = document.createElement('button');
    send.type = 'submit';
    send.className = 'primary';
    send.textContent = isFeedback ? labels.send + ' · ' + labels.profile : labels.reportSend;
    send.disabled = true;
    input.oninput = () => {
      send.disabled = !input.value.trim();
    };
    row.append(cancel, send);
    form.append(title, hint, input, status, row);
    dialog.append(form);
    $('panel').parentElement.append(dialog);
    const close = () => dialog.close();
    signal.addEventListener('abort', close, { once: true });
    dialog.onclose = () => {
      signal.removeEventListener('abort', close);
      dialog.remove();
    };
    dialog.oncancel = (e) => {
      if (input.disabled) e.preventDefault();
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const body = input.value.trim();
      if (!body || send.disabled || signal.aborted) return;
      send.disabled = input.disabled = cancel.disabled = true;
      status.textContent = '';
      try {
        if (isFeedback) {
          if (submission?.body !== body) submission = { body, id: crypto.randomUUID() };
          await session.feedback(body, submission.id, signal);
          submission = undefined;
        } else if (link) {
          const owner = await lookup();
          if (signal.aborted) return;
          await session.reportCreator(owner.id, body, signal);
        } else {
          await session.reportGame(body, signal);
        }
        if (signal.aborted) return;
        dialog.close();
        toast(isFeedback ? named(labels.sent) : labels.reported);
      } catch (error) {
        if (signal.aborted) return;
        status.textContent =
          isFeedback && error.status === 429
            ? labels.limit
            : isFeedback && error.status === 403
              ? named(labels.closed)
              : labels.retry;
        send.disabled = input.disabled = cancel.disabled = false;
      }
    };
    dialog.showModal();
    input.focus();
  }
  feedback.onclick = () => open(true);
  report.onclick = () => open(false);
  // Only resolve ownership if a signed-in player actually opens settings.
  return () => {
    if (link || session.guest) return;
    lookup()
      .then(({ own }) => {
        if (!signal.aborted) feedback.hidden = own;
      })
      .catch(() => {
        /* An unavailable catalog must not interrupt play. */
      });
  };
}
