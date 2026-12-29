/*
 * Dessin de la carte de membre sur un <canvas>.
 * Format carte bancaire (85,6 x 54 mm). Les positions sont données sur une base de 1012 x 638 (300 dpi),
 * mais l'image est dessinée deux fois plus fine (600 dpi) pour que les petits textes soient nets à l'impression.
 * Repère : 12 unités = 1 mm environ.
 *
 * drawCard(canvas, carte, options) : recto. drawBack(canvas, carte, options) : verso (même dessin pour tous).
 * drawCard options :
 *   preview : true  -> aperçu pour le membre (mention APERÇU, sans numéro ni QR code)
 *   square  : true  -> coins droits, pour la planche A4 à découper
 *   official: true  -> carte à signer : laisse la place de la signature et pose le cachet (options.cachet)
 */
(function () {
  const W = 1012, H = 638, SCALE = 2;
  const DPI = 600;
  // Couleurs du logo ENSEA Junior Services
  const C = {
    navy: '#0a0f78',   // bleu marine des lettres
    navy2: '#2443a8',  // bleu intermédiaire (dégradé)
    sky: '#5dbcec',    // bleu ciel du toit
    ink: '#0d1350',
    label: '#3f5c96',
  };
  const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif';
  const MONO = 'Consolas, "Roboto Mono", Menlo, "Courier New", monospace';

  function loadImage(src) {
    return new Promise(resolve => {
      if (!src) return resolve(null);
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  // Logo de l'EJS : public/logo.jpg (si absent, "EJS" est écrit à la place).
  let logoPromise = null;
  function getLogo() {
    if (!logoPromise) logoPromise = loadImage('/logo.jpg');
    return logoPromise;
  }

  function spacing(ctx, px) {
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${px}px`;
  }

  // Écrit le texte en réduisant la taille si besoin pour tenir dans maxWidth.
  function fitText(ctx, text, x, y, maxWidth, size, weight, color, family = FONT) {
    let s = size;
    do {
      ctx.font = `${weight} ${s}px ${family}`;
      if (ctx.measureText(text).width <= maxWidth) break;
      s -= 0.5;
    } while (s > 14);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y, maxWidth);
  }

  function field(ctx, name, value, x, y, maxWidth, size = 26) {
    ctx.font = `600 14px ${FONT}`;
    ctx.fillStyle = C.label;
    spacing(ctx, 1.5);
    ctx.fillText(name.toUpperCase(), x, y);
    spacing(ctx, 0);
    fitText(ctx, value, x, y + 30, maxWidth, size, 700, C.ink);
  }

  function drawCover(ctx, img, x, y, w, h) {
    const r = Math.max(w / img.width, h / img.height);
    const sw = w / r, sh = h / r;
    ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
  }

  function drawContain(ctx, img, x, y, w, h) {
    const s = Math.min(w / img.width, h / img.height);
    const dw = img.width * s, dh = img.height * s;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }

  /* ---------- Fond aux couleurs de l'EJS ---------- */

  function drawBackground(ctx, logo) {
    const bg = ctx.createLinearGradient(0, 90, W, H);
    bg.addColorStop(0, '#f3f9fe');
    bg.addColorStop(0.5, '#d9eefb');
    bg.addColorStop(1, '#a8d8f4');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Fines vagues entrelacées, comme sur une carte officielle
    ctx.save();
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 26; i++) {
      ctx.strokeStyle = i % 2 ? 'rgba(10,15,120,.075)' : 'rgba(36,130,200,.13)';
      ctx.beginPath();
      for (let x = 0; x <= W; x += 8) {
        const t = x / W;
        const y = 370 + Math.sin(t * Math.PI * 2.2 + i * 0.13) * (150 - i * 8) + (i - 13) * 7;
        if (x) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    // Logo en filigrane ("multiply" efface son fond blanc), sans son texte, au-dessus de la zone de signature
    if (logo) {
      ctx.save();
      ctx.globalAlpha = 0.1;
      ctx.globalCompositeOperation = 'multiply';
      const sh = logo.height * 0.835, h = 262, w = (logo.width / sh) * h;
      ctx.drawImage(logo, 0, 0, logo.width, sh, W - 34 - w, 128, w, h);
      ctx.restore();
    }
  }

  // Bandeau du haut : sa courbe reprend celle du toit du logo.
  function drawHeader(ctx, logo, season) {
    const band = (left, dip, right) => {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(W, 0);
      ctx.lineTo(W, right);
      ctx.quadraticCurveTo(W * 0.52, dip, 0, left);
      ctx.closePath();
    };
    band(143, 108, 120);
    ctx.fillStyle = C.sky;
    ctx.fill();
    band(134, 100, 108);
    const grad = ctx.createLinearGradient(0, 0, W, 60);
    grad.addColorStop(0, C.navy);
    grad.addColorStop(0.6, '#16249a');
    grad.addColorStop(1, C.navy2);
    ctx.fillStyle = grad;
    ctx.fill();

    // Toit du logo, en transparence
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(93,188,236,.22)';
    ctx.beginPath();
    ctx.moveTo(560, 132);
    ctx.lineTo(792, 10);
    ctx.lineTo(1060, 132);
    ctx.quadraticCurveTo(800, 84, 560, 132);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.07)';
    ctx.beginPath();
    ctx.moveTo(560, 132);
    ctx.lineTo(792, 10);
    ctx.lineTo(826, 25);
    ctx.fill();
    ctx.restore();

    // Logo
    const lx = 38, ly = 14, ls = 92;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(lx, ly, ls, ls, 14);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.clip();
    if (logo) drawContain(ctx, logo, lx + 4, ly + 4, ls - 8, ls - 8);
    else {
      ctx.textAlign = 'center';
      fitText(ctx, 'EJS', lx + ls / 2, ly + 58, ls - 10, 34, 800, C.navy);
    }
    ctx.restore();
    ctx.textAlign = 'left';

    ctx.fillStyle = '#ffffff';
    ctx.font = `700 27px ${FONT}`;
    spacing(ctx, 1);
    ctx.fillText('ENSEA JUNIOR SERVICES', 150, 54);
    ctx.fillStyle = '#a9dcf6';
    ctx.font = `600 17px ${FONT}`;
    spacing(ctx, 4);
    ctx.fillText('CARTE DE MEMBRE', 151, 84);

    // Saison
    ctx.textAlign = 'right';
    ctx.font = `600 13px ${FONT}`;
    spacing(ctx, 2);
    ctx.fillText('SAISON', W - 40, 44);
    spacing(ctx, 0);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 28px ${FONT}`;
    ctx.fillText(String(season || ''), W - 42, 74);
    ctx.textAlign = 'left';
  }

  function drawFooter(ctx) {
    const band = (left, dip, right) => {
      ctx.beginPath();
      ctx.moveTo(0, H);
      ctx.lineTo(0, left);
      ctx.quadraticCurveTo(W * 0.5, dip, W, right);
      ctx.lineTo(W, H);
      ctx.closePath();
    };
    band(594, 612, 598);
    ctx.fillStyle = C.sky;
    ctx.fill();
    band(600, 618, 604);
    const grad = ctx.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, C.navy);
    grad.addColorStop(1, C.navy2);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.9)';
    ctx.font = `400 13px ${FONT}`;
    ctx.textAlign = 'center';
    spacing(ctx, 0.5);
    ctx.fillText('Carte personnelle et non transférable', W / 2, H - 9);
    spacing(ctx, 0);
    ctx.textAlign = 'left';
  }

  function drawPhoto(ctx, photo, x, y, w, h) {
    ctx.save();
    ctx.shadowColor = 'rgba(10,15,120,.28)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
    ctx.beginPath();
    ctx.roundRect(x - 5, y - 5, w + 10, h + 10, 16);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 12);
    ctx.fillStyle = '#cfe4f3';
    ctx.fill();
    ctx.clip();
    if (photo) drawCover(ctx, photo, x, y, w, h);
    else {
      // Silhouette tant que la photo n'est pas choisie
      ctx.fillStyle = '#9cbdd8';
      ctx.beginPath();
      ctx.arc(x + w / 2, y + h * 0.4, w * 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(x + w / 2, y + h, w * 0.38, h * 0.34, 0, Math.PI, 0);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawQr(ctx, qr, x, y, size) {
    ctx.beginPath();
    ctx.roundRect(x - 9, y - 9, size + 18, size + 18, 10);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.textAlign = 'center';
    if (qr) ctx.drawImage(qr, x, y, size, size);
    else {
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = '#9cbdd8';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 4, y + 4, size - 8, size - 8);
      ctx.restore();
      ctx.fillStyle = C.label;
      ctx.font = `600 15px ${FONT}`;
      ctx.fillText('QR code', x + size / 2, y + size / 2 + 5);
    }
    ctx.fillStyle = C.label;
    ctx.font = `600 12px ${FONT}`;
    ctx.fillText('Scanner pour vérifier', x + size / 2, y + size + 27);
    ctx.textAlign = 'left';
  }

  async function drawCard(canvas, card, options = {}) {
    const [photo, logo, qr, cachet] = await Promise.all([
      loadImage(card.photo),
      getLogo(),
      options.preview ? null : loadImage(card.qr),
      options.official ? loadImage(options.cachet) : null,
    ]);
    canvas.width = W * SCALE;
    canvas.height = H * SCALE;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.imageSmoothingQuality = 'high';

    ctx.save();
    if (!options.square) {
      ctx.beginPath();
      ctx.roundRect(0, 0, W, H, 37); // coins arrondis de 3,2 mm, comme une carte bancaire
      ctx.clip();
    }

    drawBackground(ctx, logo);
    drawHeader(ctx, logo, card.season);
    drawFooter(ctx);

    // Photo et numéro de membre
    const px = 46, py = 168, pw = 232, ph = 290;
    drawPhoto(ctx, photo, px, py, pw, ph);
    const grad = ctx.createLinearGradient(px, 0, px + pw, 0);
    grad.addColorStop(0, C.navy);
    grad.addColorStop(1, C.navy2);
    ctx.beginPath();
    ctx.roundRect(px - 5, 482, pw + 10, 78, 12);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#a9dcf6';
    ctx.font = `600 13px ${FONT}`;
    spacing(ctx, 2);
    ctx.fillText('N° DE MEMBRE', px + pw / 2, 508);
    spacing(ctx, 0);
    fitText(ctx, card.id || `EJS-${card.season}-····`, px + pw / 2, 541, pw - 16, 25, 700, '#ffffff', MONO);
    ctx.textAlign = 'left';

    // Informations
    const tx = 322, tw = W - tx - 44;
    field(ctx, 'Nom', String(card.nom || '').toUpperCase(), tx, 186, tw, 28);
    field(ctx, 'Prénoms', String(card.prenom || ''), tx, 254, tw);
    field(ctx, 'Classe', String(card.classe || ''), tx, 322, tw);

    drawQr(ctx, qr, tx + 9, 406, 142);

    // Signature du Directeur Général
    const sx = 530, sw = W - 44 - sx, sc = sx + sw / 2;
    ctx.textAlign = 'center';
    ctx.fillStyle = C.ink;
    ctx.font = `600 19px ${FONT}`;
    ctx.fillText('Le Directeur Général', sc, 414);
    if (cachet) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      drawContain(ctx, cachet, sc - 175, 424, 350, 162); // centré sous « Le Directeur Général » (cachet + signature)
      ctx.restore();
    } else if (!options.official) {
      ctx.fillStyle = C.label;
      ctx.font = `italic 400 14px ${FONT}`;
      ctx.fillText('Cachet et signature sur la carte imprimée', sc, 500);
    }
    ctx.textAlign = 'left';

    if (options.preview) {
      ctx.save();
      ctx.translate(W / 2 + 60, H / 2 + 30);
      ctx.rotate(-0.36);
      ctx.textAlign = 'center';
      ctx.font = `800 130px ${FONT}`;
      spacing(ctx, 16);
      ctx.fillStyle = 'rgba(10,15,120,.13)';
      ctx.fillText('APERÇU', 0, 40);
      spacing(ctx, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  /* ---------- Verso (le même pour tous les membres) ---------- */

  // Texte sur plusieurs lignes ; renvoie la position de la ligne suivante.
  function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
    let line = '';
    for (const word of text.split(' ')) {
      const test = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(test).width > maxWidth) {
        ctx.fillText(line, x, y);
        line = word;
        y += lineHeight;
      } else line = test;
    }
    if (line) ctx.fillText(line, x, y);
    return y + lineHeight;
  }

  const RULES = [
    'Cette carte est strictement personnelle : elle ne peut être ni prêtée ni cédée.',
    "Elle atteste la qualité de membre de l'ENSEA Junior Services pour la saison indiquée.",
    "Elle doit être présentée à toute demande d'un responsable de l'EJS.",
    'Son authenticité se vérifie en scannant le QR code au recto.',
  ];
  const ADDRESS = 'Cité Toucan, Rue A48 – Cocody, Abidjan';

  async function drawBack(canvas, card = {}, options = {}) {
    const logo = await getLogo();
    canvas.width = W * SCALE;
    canvas.height = H * SCALE;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.imageSmoothingQuality = 'high';

    ctx.save();
    if (!options.square) {
      ctx.beginPath();
      ctx.roundRect(0, 0, W, H, 37);
      ctx.clip();
    }

    // Fond clair et doux
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#fbfdff');
    bg.addColorStop(0.55, '#eef7fd');
    bg.addColorStop(1, '#dcf0fb');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 18; i++) {
      ctx.strokeStyle = 'rgba(36,130,200,.06)';
      ctx.beginPath();
      for (let x = 0; x <= W; x += 8) {
        const t = x / W;
        const y = 400 + Math.sin(t * Math.PI * 2 + i * 0.15) * (120 - i * 6) + (i - 9) * 8;
        if (x) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    // Panneau bleu ciel très léger à gauche, bord courbe comme le toit du logo
    const panel = (right, bulge) => {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(right, 0);
      ctx.quadraticCurveTo(right + bulge, H / 2, right, H);
      ctx.lineTo(0, H);
      ctx.closePath();
    };
    panel(300, 40);
    const soft = ctx.createLinearGradient(0, 0, 0, H);
    soft.addColorStop(0, 'rgba(93,188,236,.20)');
    soft.addColorStop(1, 'rgba(93,188,236,.30)');
    ctx.fillStyle = soft;
    ctx.fill();
    ctx.strokeStyle = 'rgba(93,188,236,.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(300, 0);
    ctx.quadraticCurveTo(340, H / 2, 300, H);
    ctx.stroke();

    // Logo
    const cx = 160, ls = 172, lx = cx - ls / 2, ly = 78;
    ctx.save();
    ctx.shadowColor = 'rgba(10,15,120,.12)';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 6;
    ctx.beginPath();
    ctx.roundRect(lx, ly, ls, ls, 22);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(lx, ly, ls, ls, 22);
    ctx.clip();
    if (logo) drawContain(ctx, logo, lx + 8, ly + 8, ls - 16, ls - 16);
    else {
      ctx.textAlign = 'center';
      fitText(ctx, 'EJS', cx, ly + 104, ls - 20, 60, 800, C.navy);
    }
    ctx.restore();

    ctx.textAlign = 'center';
    ctx.fillStyle = C.navy;
    ctx.font = `800 32px ${FONT}`;
    spacing(ctx, 3);
    ctx.fillText('ENSEA', cx, 310);
    ctx.font = `700 20px ${FONT}`;
    spacing(ctx, 2);
    ctx.fillText('JUNIOR SERVICES', cx, 340);
    spacing(ctx, 0);
    ctx.fillStyle = C.label;
    ctx.font = `italic 400 15px ${FONT}`;
    ctx.fillText("Junior-Entreprise de l'ENSEA", cx, 368);

    // Saison
    ctx.strokeStyle = 'rgba(63,92,150,.3)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 70, 402);
    ctx.lineTo(cx + 70, 402);
    ctx.stroke();
    ctx.fillStyle = C.label;
    ctx.font = `600 13px ${FONT}`;
    spacing(ctx, 3);
    ctx.fillText('SAISON', cx, 432);
    spacing(ctx, 0);
    ctx.fillStyle = C.navy;
    ctx.font = `700 30px ${FONT}`;
    ctx.fillText(String(card.season || ''), cx, 466);
    ctx.textAlign = 'left';

    // Conditions d'utilisation
    const tx = 372, tw = W - tx - 48;
    ctx.fillStyle = C.label;
    ctx.font = `700 15px ${FONT}`;
    spacing(ctx, 2.5);
    ctx.fillText("CONDITIONS D'UTILISATION", tx, 96);
    spacing(ctx, 0);
    ctx.fillStyle = C.sky;
    ctx.fillRect(tx, 108, 64, 4);

    let y = 156;
    for (const rule of RULES) {
      ctx.fillStyle = C.sky;
      ctx.beginPath();
      ctx.arc(tx + 6, y - 6, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = C.ink;
      ctx.font = `400 19px ${FONT}`;
      y = wrapText(ctx, rule, tx + 24, y, tw - 24, 27) + 14;
    }

    // Carte trouvée
    y += 26;
    ctx.beginPath();
    ctx.roundRect(tx - 4, y - 32, tw + 8, 88, 14);
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(93,188,236,.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = C.navy;
    ctx.font = `700 18px ${FONT}`;
    ctx.fillText("Carte trouvée ? Merci de la remettre au bureau de l'EJS :", tx + 14, y, tw - 20);
    ctx.fillStyle = C.ink;
    ctx.font = `400 18px ${FONT}`;
    ctx.fillText(ADDRESS, tx + 14, y + 30, tw - 20);

    // Bas de carte : fin bandeau bleu ciel
    ctx.beginPath();
    ctx.moveTo(0, H);
    ctx.lineTo(0, 600);
    ctx.quadraticCurveTo(W * 0.5, 614, W, 598);
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fillStyle = 'rgba(93,188,236,.35)';
    ctx.fill();
    ctx.fillStyle = C.navy;
    ctx.font = `500 13px ${FONT}`;
    ctx.textAlign = 'center';
    spacing(ctx, 0.5);
    const site = typeof location !== 'undefined' && /^https?:$/.test(location.protocol) ? location.host : '';
    ctx.fillText(site ? `Vérifier une carte : ${site}` : 'Carte personnelle et non transférable', W / 2, H - 11);
    spacing(ctx, 0);
    ctx.textAlign = 'left';

    ctx.restore();
  }

  /* ---------- PNG à la bonne taille ---------- */

  // Inscrit la résolution (600 dpi) dans le PNG : ouvert dans Word ou imprimé, il fait 85,6 x 54 mm
  // au lieu de remplir toute la page.
  function crc32(bytes) {
    let c = ~0;
    for (const b of bytes) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  }

  async function toPng(canvas) {
    const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
    const src = new Uint8Array(await blob.arrayBuffer());
    const chunk = new Uint8Array(21);
    const v = new DataView(chunk.buffer);
    const perMetre = Math.round(DPI / 0.0254);
    v.setUint32(0, 9);
    chunk.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
    v.setUint32(8, perMetre);
    v.setUint32(12, perMetre);
    chunk[16] = 1;
    v.setUint32(17, crc32(chunk.subarray(4, 17)));
    return new Blob([src.subarray(0, 33), chunk, src.subarray(33)], { type: 'image/png' }); // 33 = signature + IHDR
  }

  window.EJSCard = { drawCard, drawBack, toPng, WIDTH: W, HEIGHT: H };
})();
