/* Planches A4 : toutes les cartes validées, 10 par feuille, prêtes à imprimer, signer et découper. */
(function () {
  const $ = s => document.querySelector(s);
  const PER_SHEET = 10;
  let cards = [];            // cartes validées, par N° de membre
  let cachet = null;         // image du cachet (data URL)
  let run = 0;               // pour abandonner un rendu dépassé (changement de classe pendant le chargement)
  let busy = false;
  const off = new Set();     // cartes décochées
  const payloads = new Map();

  async function api(path, body) {
    const res = await fetch(path, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (res.status === 401) { location.href = '/admin'; throw new Error('Connectez-vous.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erreur.');
    return data;
  }

  function showError(msg) {
    $('#error').textContent = msg || '';
    $('#error').hidden = !msg;
  }

  const shown = () => cards.filter(c => !$('#classe').value || c.classe === $('#classe').value);
  const selected = () => shown().filter(c => !off.has(c.uid));

  function updateSummary(progress) {
    const n = selected().length;
    const sheets = Math.ceil(n / PER_SHEET);
    $('#summary').textContent = progress
      || (shown().length ? `${n} carte${n > 1 ? 's' : ''} · ${sheets} feuille${sheets > 1 ? 's' : ''} A4` : 'Aucune carte validée');
    $('#printBtn').disabled = busy || n === 0;
  }

  // Remplit les feuilles avec les éléments donnés, les uns à la suite des autres
  function layout(slots) {
    const sheets = [];
    for (let i = 0; i < slots.length; i += PER_SHEET) {
      const sheet = document.createElement('div');
      sheet.className = 'sheet';
      sheet.append(...slots.slice(i, i + PER_SHEET));
      sheets.push(sheet);
    }
    $('#sheets').replaceChildren(...sheets);
  }

  function toggle(slot, uid) {
    if (off.has(uid)) off.delete(uid); else off.add(uid);
    syncSlot(slot, uid);
    updateSummary();
  }

  function syncSlot(slot, uid) {
    slot.classList.toggle('off', off.has(uid));
    slot.setAttribute('aria-pressed', String(!off.has(uid)));
  }

  async function render() {
    const mine = ++run;
    busy = true;
    showError('');
    for (const img of document.querySelectorAll('.slot img')) URL.revokeObjectURL(img.src);
    const canvas = document.createElement('canvas');
    const list = shown(), slots = [];
    try {
      for (const c of list) {
        updateSummary(`Préparation ${slots.length + 1} / ${list.length}…`);
        if (!payloads.has(c.uid)) payloads.set(c.uid, (await api(`/api/admin/card?uid=${encodeURIComponent(c.uid)}`)).card);
        await window.EJSCard.drawCard(canvas, payloads.get(c.uid), { square: true, official: true, cachet });
        const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.95));
        if (mine !== run) return;
        const slot = document.createElement('button');
        slot.type = 'button';
        slot.className = 'slot';
        slot.dataset.uid = c.uid;
        const img = new Image();
        img.alt = `Carte ${c.id} – ${c.nom} ${c.prenom}`;
        img.src = URL.createObjectURL(blob);
        slot.append(img);
        slot.addEventListener('click', () => toggle(slot, c.uid));
        syncSlot(slot, c.uid);
        slots.push(slot);
      }
      layout(slots);
      await Promise.all(slots.map(s => s.firstChild.decode().catch(() => {})));
    } catch (err) {
      if (mine === run) showError(err.message);
    } finally {
      if (mine === run) { busy = false; updateSummary(); }
    }
  }

  // À l'impression, les cartes décochées disparaissent et les suivantes remontent ; tout revient ensuite.
  let allSlots = null;
  window.addEventListener('beforeprint', () => {
    allSlots = [...document.querySelectorAll('.slot')];
    layout(allSlots.filter(s => !off.has(s.dataset.uid)));
  });
  window.addEventListener('afterprint', () => { if (allSlots) layout(allSlots); allSlots = null; });

  /* ---------- Cachet ---------- */

  // Efface le papier autour du cachet et recadre au plus près de l'encre.
  async function cleanCachet(file) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch { throw new Error('Impossible de lire cette image. Essayez un fichier JPG ou PNG.'); }
    finally { URL.revokeObjectURL(url); }
    const k = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h), px = data.data;

    // Couleur du papier = valeur médiane sur le bord de l'image
    const edge = [[], [], []];
    const add = (x, y) => { const i = (y * w + x) * 4; for (let j = 0; j < 3; j++) edge[j].push(px[i + j]); };
    for (let x = 0; x < w; x++) { add(x, 0); add(x, h - 1); }
    for (let y = 0; y < h; y++) { add(0, y); add(w - 1, y); }
    const paper = edge.map(a => a.sort((p, q) => p - q)[a.length >> 1]);

    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
      const ink = Math.max(paper[0] - px[i], paper[1] - px[i + 1], paper[2] - px[i + 2]);
      const a = Math.min(1, Math.max(0, (ink - 28) / 60));
      px[i + 3] = Math.round(a * 255);
      if (a > 0.5) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    if (x1 - x0 < 20 || y1 - y0 < 20) throw new Error("Aucun cachet visible sur cette image. Prenez-le en photo sur une feuille blanche, bien éclairée.");
    ctx.putImageData(data, 0, 0);
    const out = document.createElement('canvas');
    out.width = x1 - x0 + 1;
    out.height = y1 - y0 + 1;
    out.getContext('2d').drawImage(canvas, -x0, -y0);
    return out.toDataURL('image/png');
  }

  function showCachet() {
    const box = $('#cachetBox');
    if (cachet) {
      const img = new Image();
      img.src = cachet;
      img.alt = "Cachet de l'EJS";
      box.replaceChildren(img);
    } else box.textContent = 'Pas de cachet';
    $('#cachetRemove').hidden = !cachet;
  }

  async function saveCachet(image) {
    await api('/api/admin/cachet', { image });
    cachet = image;
    showCachet();
    await render();
  }

  $('#cachetInput').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try { showError(''); await saveCachet(await cleanCachet(file)); } catch (err) { showError(err.message); }
  });
  $('#cachetRemove').addEventListener('click', () => {
    if (confirm('Retirer le cachet des cartes ?')) saveCachet(null).catch(err => showError(err.message));
  });

  /* ---------- Commandes ---------- */

  $('#classe').addEventListener('change', render);
  const setAll = on => {
    for (const c of shown()) if (on) off.delete(c.uid); else off.add(c.uid);
    document.querySelectorAll('.slot').forEach(s => syncSlot(s, s.dataset.uid));
    updateSummary(busy ? $('#summary').textContent : '');
  };
  $('#allBtn').addEventListener('click', () => setAll(true));
  $('#noneBtn').addEventListener('click', () => setAll(false));
  $('#printBtn').addEventListener('click', () => window.print());

  (async () => {
    try {
      const [list, stamp] = await Promise.all([api('/api/admin/cards'), api('/api/admin/cachet')]);
      cards = list.cards.filter(c => c.status === 'approved').sort((a, b) => a.id.localeCompare(b.id));
      cachet = stamp.image;
      const classes = [...new Set(cards.map(c => c.classe))].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
      $('#classe').append(...classes.map(c => new Option(c, c)));
      showCachet();
      await render();
    } catch (err) { showError(err.message); }
  })();
})();
