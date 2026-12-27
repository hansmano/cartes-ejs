(function () {
  const $ = sel => document.querySelector(sel);
  const state = { token: null, photo: null, member: null };
  const panels = ['step1', 'step1sent', 'step2', 'step3', 'stepError'];
  const stepOf = { step1: 1, step1sent: 1, step2: 2, step3: 3, stepError: 1 };

  function show(id) {
    for (const p of panels) $('#' + p).hidden = p !== id;
    const n = stepOf[id];
    document.querySelectorAll('[data-step-dot]').forEach(li => {
      const k = Number(li.dataset.stepDot);
      li.classList.toggle('active', k === n);
      li.classList.toggle('done', k < n || (id === 'step3' && k === 3));
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setError(form, msg) {
    const el = form.querySelector('.error');
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  async function api(path, options) {
    const res = await fetch(path, options);
    let data = {};
    try { data = await res.json(); } catch { /* réponse vide */ }
    if (!res.ok) throw Object.assign(new Error(data.error || 'Une erreur est survenue. Réessayez.'), { data });
    return data;
  }

  const postJson = (path, body) =>
    api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  async function withBusy(button, fn) {
    const text = button.textContent;
    button.disabled = true;
    button.textContent = 'Veuillez patienter…';
    try { await fn(); } finally {
      button.disabled = false;
      button.textContent = text;
    }
  }

  const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

  /* ---------- Étape 1 : demande ---------- */

  const requestForm = $('#requestForm');

  // Affiché seulement si plusieurs membres correspondent aux noms tapés.
  function showClasseChoice(classes) {
    const select = requestForm.classe;
    const previous = select.value;
    select.replaceChildren(new Option('Choisissez votre classe…', ''), ...classes.map(c => new Option(c, c)));
    if (classes.includes(previous)) select.value = previous;
    $('#classeField').hidden = false;
    select.focus();
  }

  function hideClasseChoice() {
    $('#classeField').hidden = true;
    requestForm.classe.replaceChildren(new Option('Choisissez votre classe…', ''));
  }

  // Si on change les noms, la liste de classes proposée n'est plus forcément la bonne.
  ['nom', 'prenom'].forEach(n => requestForm[n].addEventListener('input', hideClasseChoice));

  requestForm.addEventListener('submit', e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(requestForm));
    $('#resendBtn').hidden = true;
    $('#resendOk').hidden = true;
    if (!data.nom.trim() || !data.prenom.trim()) return setError(requestForm, 'Merci de remplir votre nom et vos prénoms.');
    if (!validEmail(data.email.trim())) return setError(requestForm, 'Adresse email invalide.');
    if (!$('#classeField').hidden && !data.classe) return setError(requestForm, 'Merci de choisir votre classe.');
    setError(requestForm, '');
    withBusy(requestForm.querySelector('button[type="submit"]'), async () => {
      try {
        const res = await postJson('/api/request', data);
        $('#sentEmail').textContent = res.email;
        show('step1sent');
      } catch (err) {
        setError(requestForm, err.message);
        $('#resendBtn').hidden = !err.data?.canResend;
        if (err.data?.needClasse) showClasseChoice(err.data.classes);
      }
    });
  });

  $('#resendBtn').addEventListener('click', e => {
    const data = Object.fromEntries(new FormData(requestForm));
    withBusy(e.currentTarget, async () => {
      try {
        const res = await postJson('/api/resend', { nom: data.nom, prenom: data.prenom, classe: data.classe });
        setError(requestForm, '');
        $('#resendBtn').hidden = true;
        $('#resendOk').textContent = `Le lien de votre carte a été envoyé à ${res.email}.`;
        $('#resendOk').hidden = false;
      } catch (err) {
        setError(requestForm, err.message);
      }
    });
  });

  /* ---------- Étape 2 : lien de confirmation ouvert ---------- */

  async function openConfirmation(token) {
    try {
      const res = await api(`/api/confirm?token=${encodeURIComponent(token)}`);
      state.token = token;
      const m = res.member;
      $('#memberName').textContent = `${m.prenom} ${m.nom.toUpperCase()}`;
      $('#memberInfo').textContent = `Nom imprimé sur la carte · ${m.classe} · email confirmé`;
      $('#cardForm').email.value = res.email;
      state.member = m;
      show('step2');
      drawPreview();
    } catch (err) {
      $('#linkError').textContent = err.message;
      show('stepError');
    }
  }

  // Aperçu de la carte, redessiné à chaque changement de photo
  function drawPreview() {
    return window.EJSCard.drawCard($('#livePreview'), { ...state.member, photo: state.photo }, { preview: true });
  }

  // Recadre la photo en portrait 4:5 et la réduit (600 x 750) pour un envoi léger.
  function preparePhoto(file) {
    return new Promise((resolve, reject) => {
      if (!file.type.startsWith('image/')) return reject(new Error("Ce fichier n'est pas une image."));
      if (file.size > 25 * 1024 * 1024) return reject(new Error('Image trop lourde (25 Mo maximum).'));
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const w = 600, h = 750;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        const r = Math.max(w / img.naturalWidth, h / img.naturalHeight);
        const sw = w / r, sh = h / r;
        const sx = (img.naturalWidth - sw) / 2;
        const sy = Math.max(0, (img.naturalHeight - sh) * 0.35); // garde le haut (le visage)
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', 0.88));
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Impossible de lire cette image. Essayez une photo JPG ou PNG.'));
      };
      img.src = url;
    });
  }

  $('#photoInput').addEventListener('change', async e => {
    const file = e.target.files[0];
    const form = $('#cardForm');
    if (!file) return;
    try {
      state.photo = await preparePhoto(file);
      $('#photoPreview').src = state.photo;
      $('#photoPreview').hidden = false;
      $('#photoPlaceholder strong').textContent = 'Changer de photo';
      setError(form, '');
    } catch (err) {
      state.photo = null;
      $('#photoPreview').hidden = true;
      $('#photoPlaceholder strong').textContent = 'Choisir une photo';
      setError(form, err.message);
    }
    drawPreview();
  });

  const drop = $('#photoDrop');
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, () => drop.classList.add('drag')));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, () => drop.classList.remove('drag')));

  $('#cardForm').addEventListener('submit', e => {
    e.preventDefault();
    const form = e.currentTarget;
    const phone = form.phone.value.trim();
    const digits = phone.replace(/\D/g, '');
    if (!/^\+?[0-9 ().-]{8,20}$/.test(phone) || digits.length < 8 || digits.length > 15) {
      return setError(form, 'Numéro de téléphone invalide.');
    }
    if (!state.photo) return setError(form, 'Merci de choisir une photo.');
    setError(form, '');
    withBusy(form.querySelector('button[type="submit"]'), async () => {
      try {
        await postJson('/api/submit', { token: state.token, phone, photo: state.photo });
        await drawPreview();
        $('#sentPreview').src = $('#livePreview').toDataURL('image/png');
        history.replaceState(null, '', '/');
        show('step3');
      } catch (err) {
        setError(form, err.message);
      }
    });
  });

  document.querySelectorAll('[data-restart]').forEach(btn => btn.addEventListener('click', () => {
    history.replaceState(null, '', '/');
    state.token = null;
    state.photo = null;
    requestForm.reset();
    hideClasseChoice();
    setError(requestForm, '');
    show('step1');
  }));

  const confirmToken = new URLSearchParams(location.search).get('confirm');
  if (confirmToken) openConfirmation(confirmToken);
})();
