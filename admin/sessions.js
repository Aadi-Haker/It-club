(() => {
  const dateLabel = value => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Unavailable';
    return new Intl.DateTimeFormat('en-NP', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kathmandu'
    }).format(date);
  };

  async function render(host) {
    host.innerHTML = '<section class="panel"><span class="eyebrow">ACCOUNT SECURITY</span><h3>My devices</h3><p class="muted">Review active sign-ins and end sessions you no longer recognize. Device details are approximate; network addresses are not shown.</p><div class="actions"><button id="revokeOtherSessions" class="danger-button" type="button">Sign out other devices</button></div><p id="sessionStatus" role="status" aria-live="polite"></p><div id="sessionList" class="account-list" aria-live="polite"></div></section>';
    const list = host.querySelector('#sessionList');
    const status = host.querySelector('#sessionStatus');
    const refresh = async () => {
      list.textContent = 'Loading active sessions…';
      try {
        const sessions = await req('/api/auth/sessions');
        list.replaceChildren();
        if (!sessions.length) {
          const empty = document.createElement('p');
          empty.className = 'empty-state';
          empty.textContent = 'No active sessions were found.';
          list.append(empty);
          return;
        }
        for (const session of sessions) {
          const card = document.createElement('article');
          card.className = 'account-card';
          const heading = document.createElement('h4');
          heading.textContent = `${session.device}${session.current ? ' · This device' : ''}`;
          const detail = document.createElement('p');
          detail.textContent = `Last active ${dateLabel(session.last_active_at)} · Expires ${dateLabel(session.expires_at)}`;
          const created = document.createElement('p');
          created.className = 'muted';
          created.textContent = `Signed in ${dateLabel(session.created_at)}`;
          card.append(heading, detail, created);
          if (!session.current) {
            const button = document.createElement('button');
            button.className = 'secondary';
            button.type = 'button';
            button.textContent = 'Sign out this device';
            button.addEventListener('click', async () => {
              if (!window.confirm(`Sign out ${session.device}?`)) return;
              button.disabled = true;
              try {
                await req(`/api/auth/sessions/${session.id}/revoke`, {
                  method: 'POST',
                  headers: { 'X-CSRF-Token': csrf() }
                });
                status.textContent = 'That device has been signed out.';
                await refresh();
              } catch (error) {
                status.textContent = error.message;
                button.disabled = false;
              }
            });
            card.append(button);
          }
          list.append(card);
        }
      } catch (error) {
        list.textContent = error.message;
      }
    };

    host.querySelector('#revokeOtherSessions').addEventListener('click', async event => {
      if (!window.confirm('Sign out all other devices? This device will remain signed in.')) return;
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const result = await req('/api/auth/sessions/others/revoke', {
          method: 'POST',
          headers: { 'X-CSRF-Token': csrf() }
        });
        status.textContent = `${result.revoked} other session${result.revoked === 1 ? '' : 's'} signed out.`;
        await refresh();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
    await refresh();
  }

  window.AdminSessions = { render };
})();