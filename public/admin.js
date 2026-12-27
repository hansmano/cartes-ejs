(function () {
  const $ = s => document.querySelector(s);
  let cards = [];
  let members = [];
  let tab = 'pending';
  const STATUS = { none: 'Pas de demande', pending: 'En attente', approved: 'Carte validée' };

  async function api(path, body) {
    const opts = body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    };
    const res = await fetch(path, opts);
    let data = {};
    try { data = await res.json(); } catch { /* vide */ }
    if (res.status === 401 && path !== '/api/admin/login') { showLogin(); throw new Error(data.error); }
    if (!res.ok) throw new Error(data.error || 'Erreur.');
    return data;
  }

  function showLogin() {
    $('#loginPanel').hidden = false;
    $('#dashboard').hidden = true;
    $('#logoutBtn').hidden = true;
    $('#printLink').hidden = true;
  }

  function toast(msg, isError) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.toggle('bad', Boolean(isError));
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 6000);
  }

  const fmtDate = iso => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

  function el(tag, props = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const c of children) if (c != null) e.append(c);
    return e;
  }

  function render() {
    const pending = cards.filter(c => c.status === 'pending');
    const approved = cards.filter(c => c.status === 'approved');
    $('#countPending').textContent = pending.length;
    $('#countApproved').textContent = approved.length;
    $('#countMembers').textContent = members.filter(m => !m.removed).length;
    document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    $('#membersBar').hidden = tab !== 'members';

    const q = $('#search').value.trim().toLowerCase();
    if (tab === 'members') return renderMembers(q);
    const shown = (tab === 'pending' ? pending : approved).filter(c =>
      !q || [c.nom, c.prenom, c.listName, c.classe, c.id, c.email, c.phone].some(v => String(v || '').toLowerCase().includes(q)));

    const list = $('#list');
    list.replaceChildren();
    for (const c of shown) list.append(renderItem(c));

    $('#empty').hidden = shown.length > 0;
    $('#empty').textContent = q ? 'Aucun résultat.' : tab === 'pending' ? 'Aucune demande en attente.' : 'Aucune carte validée pour le moment.';
  }

  function fillClasses() {
    const select = $('#classeFilter');
    const current = select.value;
    const classes = [...new Set(members.map(m => m.classe))].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
    select.replaceChildren(new Option('Toutes les classes', ''), ...classes.map(c => new Option(c, c)));
    if (classes.includes(current)) select.value = current;
  }

  // Liste officielle des membres avec l'état de leur carte
  function renderMembers(q) {
    const st = $('#statusFilter').value;
    const cl = $('#classeFilter').value;
    const shown = members.filter(m => (!st || m.status === st) && (!cl || m.classe === cl) &&
      (!q || [m.listName, m.nom, m.prenom, m.classe, m.id, m.email, m.phone].some(v => String(v || '').toLowerCase().includes(q))));
    // Résumé calculé sur la classe choisie
    const inClasse = members.filter(m => !cl || m.classe === cl);
    const n = s => inClasse.filter(m => m.status === s).length;
    $('#membersSummary').textContent = `${cl || 'Toutes classes'} : ${n('approved')} validées · ${n('pending')} en attente · ${n('none')} sans demande`;

    // Trois exports, tous selon la classe et la recherche affichées :
    //  - la liste des actionnaires (avec le filtre de statut), - les demandes et cartes, - les cartes validées seules.
    const exportLink = (id, scope, rows, text, empty) => {
      const p = new URLSearchParams();
      if (scope) p.set('scope', scope);
      if (cl) p.set('classe', cl);
      if (st && scope !== 'cards' && !(scope === '' && st === 'none')) p.set('status', st);
      if (q) p.set('q', q);
      const a = $(id);
      a.href = `/api/admin/members.csv${p.toString() ? '?' + p : ''}`;
      a.textContent = `${text} (${rows})`;
      a.classList.toggle('disabled', rows === 0);
      a.setAttribute('aria-disabled', String(rows === 0));
      a.title = rows ? '' : empty;
    };
    const matchesQ = m => !q || [m.listName, m.nom, m.prenom, m.classe, m.id, m.email, m.phone].some(v => String(v || '').toLowerCase().includes(q));
    const base = members.filter(m => (!cl || m.classe === cl) && matchesQ(m));
    exportLink('#exportAll', 'all', shown.length, 'Liste des actionnaires', 'Aucun actionnaire dans cette sélection');
    exportLink('#exportBtn', '', shown.filter(m => m.status !== 'none').length, 'Demandes et cartes', 'Aucune demande dans cette sélection');
    exportLink('#exportCards', 'cards', base.filter(m => m.status === 'approved').length, 'Cartes validées', 'Aucune carte validée dans cette sélection');

    const head = el('tr', {}, ...['Nom dans la liste', 'Classe', 'Statut', 'Nom sur la carte', 'N°', 'Email', 'Téléphone'].map(t => el('th', {}, t)));
    const body = el('tbody');
    for (const m of shown) {
      body.append(el('tr', {},
        el('td', {}, m.listName),
        el('td', {}, m.classe),
        el('td', {}, el('span', { class: `status ${m.status}` }, STATUS[m.status] + (m.removed ? ' (hors liste)' : ''))),
        el('td', {}, m.nom ? `${m.nom} ${m.prenom}` : '—'),
        el('td', { class: 'mono' }, m.id || '—'),
        el('td', {}, m.email || '—'),
        el('td', {}, m.phone || '—'),
      ));
    }
    const table = el('div', { class: 'table-wrap' }, el('table', { class: 'members-table' }, el('thead', {}, head), body));
    $('#list').replaceChildren(table);
    $('#empty').hidden = shown.length > 0;
    $('#empty').textContent = 'Aucun membre ne correspond.';
  }

  function renderItem(c) {
    const photoUrl = `/api/admin/photo?uid=${encodeURIComponent(c.uid)}`;
    const photo = el('button', { type: 'button', class: 'admin-photo', title: 'Agrandir la photo', onclick: () => {
      $('#photoBig').src = photoUrl;
      $('#photoBig').alt = `Photo de ${c.prenom} ${c.nom}`;
      $('#photoDialog').showModal();
    } }, el('img', { src: photoUrl, alt: `Photo de ${c.prenom} ${c.nom}`, loading: 'lazy' }));

    const info = el('div', { class: 'admin-info' },
      el('strong', {}, `${c.nom.toUpperCase()} ${c.prenom}`),
      c.listName ? el('div', { class: 'meta small' }, `Dans la liste de l'EJS : ${c.listName}`) : null,
      el('div', { class: 'meta' }, c.classe),
      el('div', { class: 'meta' }, c.email),
      el('div', { class: 'meta' }, c.phone),
      el('div', { class: 'meta small' }, c.status === 'pending' ? `Demandé le ${fmtDate(c.createdAt)}` : `Validée le ${fmtDate(c.approvedAt)}`),
      c.id ? el('div', { class: 'id-tag' }, c.id) : null,
    );

    const actions = el('div', { class: 'admin-actions' });
    if (c.status === 'pending') {
      actions.append(
        el('button', { type: 'button', class: 'btn primary', onclick: e => act(e.currentTarget, 'approve', c) }, 'Valider'),
        el('button', { type: 'button', class: 'btn danger', onclick: e => act(e.currentTarget, 'reject', c) }, 'Refuser'),
      );
    } else {
      actions.append(
        el('a', { class: 'btn ghost', href: c.cardUrl, target: '_blank', rel: 'noopener' }, 'Voir la carte'),
        el('button', { type: 'button', class: 'btn ghost', onclick: e => act(e.currentTarget, 'resend', c) }, 'Renvoyer le lien'),
        el('button', { type: 'button', class: 'btn danger', onclick: e => act(e.currentTarget, 'delete', c) }, 'Supprimer'),
      );
    }
    return el('article', { class: 'admin-item' }, photo, info, actions);
  }

  async function act(button, action, c) {
    const who = `${c.prenom} ${c.nom}`;
    const body = { uid: c.uid };
    if (action === 'reject') {
      const reason = prompt(`Refuser la demande de ${who} ?\nMotif envoyé au membre (facultatif) :`, 'La photo ne correspond pas au membre.');
      if (reason === null) return;
      body.reason = reason;
    }
    if (action === 'delete' && !confirm(`Supprimer définitivement la carte ${c.id} de ${who} ?\nLa carte et son QR code ne seront plus valables, et ce nom pourra refaire une demande.`)) return;

    button.disabled = true;
    try {
      const res = await api(`/api/admin/${action}`, body);
      const mailNote = res.emailed === false ? " (attention : l'email n'a pas pu être envoyé)" : '';
      toast({
        approve: `Carte de ${who} validée : ${res.id}. Le lien a été envoyé par email${mailNote}.`,
        reject: `Demande de ${who} refusée${mailNote}.`,
        delete: `Carte de ${who} supprimée.`,
        resend: `Lien renvoyé à ${c.email}.`,
      }[action], res.emailed === false);
      await refresh();
    } catch (err) {
      toast(err.message, true);
      button.disabled = false;
    }
  }

  async function refresh() {
    const [data, m] = await Promise.all([api('/api/admin/cards'), api('/api/admin/members')]);
    cards = data.cards;
    members = m.members;
    fillClasses();
    $('#smtpNotice').hidden = data.smtp;
    $('#loginPanel').hidden = true;
    $('#dashboard').hidden = false;
    $('#logoutBtn').hidden = false;
    $('#printLink').hidden = false;
    render();
  }

  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.currentTarget;
    const err = form.querySelector('.error');
    err.hidden = true;
    try {
      await api('/api/admin/login', { password: form.password.value });
      form.reset();
      await refresh();
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    }
  });

  $('#logoutBtn').addEventListener('click', async () => {
    await api('/api/admin/logout', {});
    cards = [];
    showLogin();
  });

  document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; render(); }));
  $('#search').addEventListener('input', render);
  $('#statusFilter').addEventListener('change', render);
  $('#classeFilter').addEventListener('change', render);
  ['#exportAll', '#exportBtn', '#exportCards'].forEach(id =>
    $(id).addEventListener('click', e => { if (e.currentTarget.classList.contains('disabled')) e.preventDefault(); }));

  refresh().catch(() => showLogin());
})();
