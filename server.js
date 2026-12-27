'use strict';
/*
 * EJS - Carte de membre
 * `npm start` puis http://localhost:3000  (administration : http://localhost:3000/admin)
 *
 * Parcours d'un membre :
 *   1. il donne son nom, son prénom et son email -> un lien de confirmation lui est envoyé ;
 *   2. le lien ouvre le formulaire téléphone + photo -> la demande passe "en attente" ;
 *   3. un administrateur vérifie la photo et valide -> le membre reçoit son N° et le lien de sa carte.
 * Une fois une demande déposée pour un membre, personne d'autre ne peut en refaire une à son nom :
 * seul un administrateur peut la supprimer.
 *
 * Fichiers :
 *   .env              : réglages (mot de passe admin, adresse publique du site, serveur email)
 *   data/members.csv  : la liste officielle des membres
 *   data/db.json      : demandes et cartes (créé automatiquement)
 *   data/photos/      : photos des membres (créé automatiquement)
 *   data/cachet.png   : cachet de l'EJS (ajouté depuis /admin/impression)
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ENV_FILE = path.join(__dirname, '.env');
if (typeof process.loadEnvFile === 'function' && fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const QRCode = require('qrcode');
const { sendMail, escapeHtml, emailProvider } = require('./lib/mailer');
const { createStorage } = require('./lib/storage');

const PORT = Number(process.env.PORT) || 3000;
const SEASON = process.env.EJS_SEASON || '2026';
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || '';

// Données (demandes, cartes, photos, cachet) : dans la base Postgres si DATABASE_URL est défini (en ligne),
// sinon dans le dossier DATA_DIR (par défaut data/, pour les tests). Voir lib/storage.js.
// La liste des membres, elle, est livrée avec le site dans data/members.csv.
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const storage = createStorage({ dataDir: DATA_DIR, databaseUrl: process.env.DATABASE_URL });
const PUBLIC_DIR = path.join(__dirname, 'public');
// Liste des membres : jamais sur GitHub (dépôt public). En ligne, c'est un « Secret File » Render nommé
// members.csv (lu dans /etc/secrets/) ; sur l'ordinateur, data/members.csv. MEMBERS_FILE permet d'imposer un chemin.
const MEMBERS_FILE = process.env.MEMBERS_FILE
  || ['/etc/secrets/members.csv', path.join(__dirname, 'members.csv')].find(f => fs.existsSync(f))
  || path.join(__dirname, 'data', 'members.csv');
const CACHET = 'cachet.png'; // cachet de l'EJS, ajouté depuis la page d'impression
const photoKey = card => `photos/${card.photo}`;

const MAX_BODY = 6 * 1024 * 1024;
const MAX_PHOTO = 3 * 1024 * 1024;
const REQUEST_TTL = 24 * 60 * 60 * 1000;   // le lien de confirmation par email est valable 24 h
const ADMIN_SESSION_TTL = 8 * 60 * 60 * 1000;


/* ====================== Liste des membres ====================== */

function normalize(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0];
  const sep = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === sep) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim() !== ''));
}

const HEADER_ALIASES = {
  nom: ['nom', 'name', 'last name', 'lastname', 'nom de famille'],
  prenom: ['prenom', 'prenoms', 'first name', 'firstname'],
  classe: ['classe', 'class', 'classroom'],
  naissance: ['date naissance', 'date de naissance', 'naissance', 'birthdate', 'date of birth', 'dob'],
  age: ['age'],
};

let membersCache = { mtimeMs: -1, list: [] };

// Relit members.csv seulement s'il a changé : on peut le modifier sans redémarrer.
function loadMembers() {
  const stat = fs.statSync(MEMBERS_FILE);
  if (stat.mtimeMs === membersCache.mtimeMs) return membersCache.list;

  const buf = fs.readFileSync(MEMBERS_FILE);
  let text = buf.toString('utf8');
  if (text.includes('�')) text = new TextDecoder('windows-1252').decode(buf); // CSV Excel

  const rows = parseCsv(text);
  const header = (rows.shift() || []).map(normalize);
  const col = {};
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    col[key] = header.findIndex(h => aliases.includes(h));
  }
  if (col.nom < 0 || col.prenom < 0 || col.classe < 0) {
    throw new Error('members.csv doit contenir au moins les colonnes : nom, prenom, classe');
  }
  const list = rows.map(r => {
    const get = k => (col[k] >= 0 ? String(r[col[k]] ?? '').trim() : '');
    const m = { nom: get('nom'), prenom: get('prenom'), classe: get('classe'), naissance: get('naissance'), age: get('age') };
    m.key = [m.nom, m.prenom, m.classe].map(normalize).join('|');
    return m;
  }).filter(m => m.nom && m.prenom && m.classe);

  membersCache = { mtimeMs: stat.mtimeMs, list };
  return list;
}

const nameWords = s => normalize(s).split(' ').filter(Boolean);

// Écart d'au plus une lettre entre deux mots (faute de frappe dans la liste ou dans la saisie).
function oneEditApart(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}
const sameWord = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && oneEditApart(a, b));

/*
 * Le membre écrit son nom et TOUS ses prénoms, dans le bon ordre (c'est ce qui sera imprimé sur la carte).
 * La liste de l'EJS, elle, peut être incomplète ou dans un autre ordre ("LAMAH HONORE" pour
 * "LAMAH Louis Honoré"). Un membre de la liste correspond si CHACUN des mots de la liste se retrouve
 * dans ce qu'il a tapé, quel que soit l'ordre ou la case (une lettre d'écart tolérée sur les mots longs).
 * Les mots tapés en plus de la liste sont acceptés : l'administrateur voit les deux versions avant de valider.
 */
const MAX_NAME_WORDS = 10;
function listWords(m) { return [...new Set([...nameWords(m.nom), ...nameWords(m.prenom)])]; }
function coveredBy(words, typed) { return words.every(w => typed.some(t => sameWord(w, t))); }

function findMembersByName(nom, prenom) {
  const typed = [...nameWords(nom), ...nameWords(prenom)];
  const full = loadMembers().filter(m => coveredBy(listWords(m), typed));
  if (!full.length) return { matches: [], partial: loadMembers().some(m => coveredBy(typed, listWords(m))) };
  // Si plusieurs fiches conviennent ("KOUADIO MOISE" et "KOUADIO MOISE OLIVIER"), on garde les plus complètes.
  const best = Math.max(...full.map(m => listWords(m).length));
  return { matches: full.filter(m => listWords(m).length === best), partial: false };
}

// Choisit LE membre qui correspond, ou explique pourquoi ce n'est pas possible.
function resolveMember({ nom, prenom, classe }, onNotFound) {
  if (!nameWords(nom).length || !nameWords(prenom).length) {
    throw new HttpError(400, 'Merci de remplir votre nom et vos prénoms.');
  }
  if (nameWords(nom).length + nameWords(prenom).length > MAX_NAME_WORDS) {
    throw new HttpError(400, 'Nom trop long. Écrivez seulement votre nom et vos prénoms.');
  }
  let { matches, partial } = findMembersByName(nom, prenom);
  if (!matches.length) {
    if (onNotFound) onNotFound();
    if (partial) {
      throw new HttpError(404, "Il manque une partie de votre nom. Écrivez votre nom et tous vos prénoms, comme sur votre pièce d'identité.");
    }
    throw new HttpError(404, "Aucun membre de l'EJS ne porte ce nom. Vérifiez l'orthographe ou contactez le bureau de l'EJS.");
  }
  if (matches.length > 1 && classe) matches = matches.filter(m => normalize(m.classe) === normalize(classe));
  if (matches.length > 1 && !classe) {
    const classes = [...new Set(matches.map(m => m.classe))].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
    if (classes.length > 1) {
      throw new HttpError(409, 'Plusieurs membres correspondent à ce nom. Choisissez votre classe.', { needClasse: true, classes });
    }
  }
  if (matches.length > 1) {
    throw new HttpError(409, "Plusieurs membres de la même classe correspondent à ce nom. Contactez le bureau de l'EJS.");
  }
  if (!matches.length) throw new HttpError(404, "Aucun membre de cette classe ne porte ce nom. Vérifiez votre classe ou contactez le bureau de l'EJS.");
  return matches[0];
}

// Mise en forme du nom tapé par le membre : NOM en majuscules, Prénoms avec une majuscule à chaque mot
// (seulement si tout a été tapé en majuscules ou en minuscules ; sinon on respecte sa saisie).
const tidy = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 80);
function formatNom(s) { return tidy(s).toLocaleUpperCase('fr'); }
function formatPrenom(s) {
  const t = tidy(s);
  if (t !== t.toLocaleUpperCase('fr') && t !== t.toLocaleLowerCase('fr')) return t;
  return t.toLocaleLowerCase('fr').replace(/(^|[\s'’-])(\p{L})/gu, (_, sep, c) => sep + c.toLocaleUpperCase('fr'));
}
const listName = m => `${m.nom} ${m.prenom}`.trim();

function memberByKey(key) {
  return loadMembers().find(m => m.key === key) || null;
}

function parseDate(s) {
  s = String(s || '').trim();
  let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return { y: +m[1], m: +m[2], d: +m[3] };
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) return { y: +m[3], m: +m[2], d: +m[1] };
  return null;
}

function ageOf(member) {
  const b = parseDate(member.naissance);
  if (b) {
    const now = new Date();
    const month = now.getMonth() + 1;
    let age = now.getFullYear() - b.y;
    if (month < b.m || (month === b.m && now.getDate() < b.d)) age--;
    return age;
  }
  const n = parseInt(member.age, 10);
  return Number.isFinite(n) ? n : null;
}

/* ====================== Base de données (voir lib/storage.js) ====================== */

// Renvoie une copie des demandes et cartes : on la modifie, puis on l'enregistre avec saveDb().
function loadDb() {
  return storage.load();
}

function saveDb(db) {
  const now = Date.now();
  for (const [t, r] of Object.entries(db.requests)) if (r.exp < now) delete db.requests[t];
  return storage.save(db);
}

const cardForMember = (db, key) => Object.values(db.cards).find(c => c.memberKey === key) || null;
const randomToken = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url');

async function deleteCard(db, uid) {
  const card = db.cards[uid];
  if (!card) return null;
  delete db.cards[uid];
  await storage.deleteFile(photoKey(card));
  return card;
}

// Nom du fichier photo : NOM_Prenoms_CLASSE_xxxxxxxx.jpg (les 8 derniers caractères évitent les doublons).
const slug = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
function photoFileName(c) {
  return `${[slug(String(c.nom).toUpperCase()), slug(c.prenom), slug(c.classe)].filter(Boolean).join('_').slice(0, 90)}_${String(c.uid).slice(0, 8)}.jpg`;
}

// Renomme une seule fois les anciennes photos "uid.jpg" avec le nom du membre.
async function renameOldPhotos() {
  const db = loadDb();
  let changed = 0;
  for (const card of Object.values(db.cards)) {
    if (card.photo !== `${card.uid}.jpg`) continue;
    if (!(await storage.hasFile(photoKey(card)))) continue;
    const name = photoFileName(card);
    await storage.renameFile(photoKey(card), `photos/${name}`);
    card.photo = name;
    changed++;
  }
  if (changed) { await saveDb(db); console.log(`${changed} photo(s) renommée(s) avec le nom du membre.`); }
}

async function photoDataUrl(card) {
  const data = await storage.getFile(photoKey(card));
  return data ? `data:image/jpeg;base64,${data.toString('base64')}` : null;
}

function maskEmail(email) {
  const [user, domain] = String(email).split('@');
  return `${user.slice(0, 2)}${'•'.repeat(Math.max(1, user.length - 2))}@${domain}`;
}

const cardLink = card => `${PUBLIC_URL}/carte/${card.cardToken}`;
const checkLink = card => `${PUBLIC_URL}/v/${card.verifyCode}`;

/* ====================== Emails ====================== */

function emailHtml(title, paragraphs, button) {
  const p = paragraphs.map(t => `<p style="margin:0 0 14px;line-height:1.5">${t}</p>`).join('');
  const b = button
    ? `<p style="margin:22px 0"><a href="${escapeHtml(button.url)}" style="background:#0a0f78;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block">${escapeHtml(button.label)}</a></p>
       <p style="margin:0 0 14px;color:#5f6b7a;font-size:13px">Si le bouton ne fonctionne pas, copiez ce lien :<br>${escapeHtml(button.url)}</p>`
    : '';
  return `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:auto;color:#1b2430">
    <div style="background:#0a0f78;color:#fff;padding:14px 20px;border-bottom:4px solid #5dbcec;border-radius:10px 10px 0 0">
      <img src="${escapeHtml(PUBLIC_URL)}/logo.jpg" alt="EJS" width="44" height="44" style="vertical-align:middle;background:#fff;border-radius:8px;padding:2px;margin-right:10px">
      <b>ENSEA Junior Services</b> · Carte de membre ${escapeHtml(SEASON)}</div>
    <div style="padding:20px;border:1px solid #dde3ea;border-top:0;border-radius:0 0 10px 10px">
      <h2 style="margin:0 0 14px;font-size:20px">${escapeHtml(title)}</h2>${p}${b}</div></div>`;
}

function emailText(title, paragraphs, button) {
  const strip = s => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  return [title, '', ...paragraphs.map(strip), ...(button ? ['', `${button.label} : ${button.url}`] : [])].join('\n');
}

function mail(to, subject, title, paragraphs, button) {
  return sendMail({ to, subject, html: emailHtml(title, paragraphs, button), text: emailText(title, paragraphs, button) });
}

function notifyAdmin(subject, paragraphs) {
  if (!ADMIN_EMAIL) return;
  mail(ADMIN_EMAIL, subject, subject, paragraphs, { label: "Ouvrir l'administration", url: `${PUBLIC_URL}/admin` })
    .catch(err => console.error('Email admin non envoyé :', err.message));
}

/* ====================== Anti-abus ====================== */

function makeLimiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, 60_000).unref();
  return {
    blocked(key) { const h = hits.get(key); return Boolean(h && h.reset > Date.now() && h.count >= max); },
    hit(key) {
      const now = Date.now(), h = hits.get(key);
      if (!h || h.reset < now) hits.set(key, { count: 1, reset: now + windowMs }); else h.count++;
    },
  };
}

const lookupFailures = makeLimiter(10, 15 * 60 * 1000); // noms introuvables
const emailsSent = makeLimiter(8, 60 * 60 * 1000);      // emails envoyés à la demande d'une même IP
const loginFailures = makeLimiter(5, 15 * 60 * 1000);   // mauvais mots de passe admin

// Derrière le proxy de l'hébergeur (TRUST_PROXY=1), on lit l'adresse réelle du visiteur dans les en-têtes
// du proxy ; sinon tous les visiteurs auraient l'adresse du proxy.
const TRUST_PROXY = process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';
function clientIp(req) {
  if (TRUST_PROXY) {
    // Render (derrière Cloudflare) donne l'adresse réelle du visiteur dans True-Client-IP / CF-Connecting-IP.
    const direct = String(req.headers['true-client-ip'] || req.headers['cf-connecting-ip'] || '').trim();
    if (direct) return direct;
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
    if (forwarded.length) return forwarded[forwarded.length - 1];
  }
  return req.socket.remoteAddress || 'unknown';
}

/* ====================== HTTP ====================== */

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

function sendJson(res, status, obj, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(obj));
}

function readJson(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) {
    return Promise.reject(new HttpError(415, 'Requête invalide.'));
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(new HttpError(413, 'Fichier trop volumineux.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(new HttpError(400, 'Requête invalide.')); }
    });
    req.on('error', reject);
  });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[0-9 ().-]{8,20}$/;
const PHOTO_RE = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/;

function checkEmail(email) {
  email = String(email || '').trim();
  if (!EMAIL_RE.test(email) || email.length > 254) throw new HttpError(400, 'Adresse email invalide.');
  return email;
}

function lockedError(card) {
  return card.status === 'approved'
    ? new HttpError(409, "Une carte a déjà été créée à ce nom. Si c'est la vôtre, vous pouvez recevoir à nouveau le lien sur l'adresse email enregistrée. Sinon, contactez le bureau de l'EJS.", { canResend: true })
    : new HttpError(409, "Une demande de carte est déjà en attente de validation à ce nom. Si ce n'est pas vous, contactez le bureau de l'EJS.");
}

/* ---------- Membre ---------- */

// Étape 1 : nom + prénom + email -> envoi du lien de confirmation
async function apiRequest(req, res) {
  const ip = clientIp(req);
  if (lookupFailures.blocked(ip)) throw new HttpError(429, 'Trop de tentatives. Réessayez dans 15 minutes.');
  const body = await readJson(req);
  const email = checkEmail(body.email);
  const member = resolveMember(body, () => lookupFailures.hit(ip));

  const db = loadDb();
  const existing = cardForMember(db, member.key);
  if (existing) throw lockedError(existing);

  if (emailsSent.blocked(ip)) throw new HttpError(429, "Trop d'emails envoyés. Réessayez dans une heure.");
  emailsSent.hit(ip);

  const token = randomToken();
  db.requests[token] = { memberKey: member.key, email, nom: formatNom(body.nom), prenom: formatPrenom(body.prenom), exp: Date.now() + REQUEST_TTL };
  await saveDb(db);

  await mail(email, 'Confirmez votre adresse – Carte de membre EJS', `Bonjour ${formatPrenom(body.prenom)},`, [
    `Vous avez demandé votre carte de membre EJS ${escapeHtml(SEASON)}.`,
    'Cliquez sur le bouton ci-dessous pour confirmer votre adresse email et ajouter votre photo. Ce lien est valable 24 heures.',
    "Si vous n'êtes pas à l'origine de cette demande, ignorez simplement cet email.",
  ], { label: 'Confirmer mon email', url: `${PUBLIC_URL}/?confirm=${token}` });

  sendJson(res, 200, { email });
}

// Renvoie le lien de la carte à l'adresse déjà enregistrée (jamais à une nouvelle adresse)
async function apiResend(req, res) {
  const ip = clientIp(req);
  if (lookupFailures.blocked(ip)) throw new HttpError(429, 'Trop de tentatives. Réessayez dans 15 minutes.');
  const body = await readJson(req);
  const member = resolveMember(body, () => lookupFailures.hit(ip));
  const card = cardForMember(loadDb(), member.key);
  if (!card || card.status !== 'approved') throw new HttpError(404, 'Aucune carte validée à ce nom.');
  if (emailsSent.blocked(ip)) throw new HttpError(429, "Trop d'emails envoyés. Réessayez dans une heure.");
  emailsSent.hit(ip);
  await sendCardEmail(card);
  sendJson(res, 200, { email: maskEmail(card.email) });
}

function getRequest(db, token) {
  const r = db.requests[String(token || '')];
  if (!r || r.exp < Date.now()) throw new HttpError(410, 'Ce lien a expiré ou a déjà été utilisé. Recommencez votre demande.');
  const member = memberByKey(r.memberKey);
  if (!member) throw new HttpError(404, "Ce membre n'est plus dans la liste de l'EJS.");
  const existing = cardForMember(db, member.key);
  if (existing) throw lockedError(existing);
  return { r, member };
}

// Étape 2a : le lien de l'email est ouvert
function apiConfirm(req, res, url) {
  const { r, member } = getRequest(loadDb(), url.searchParams.get('token'));
  sendJson(res, 200, { member: { nom: r.nom || member.nom, prenom: r.prenom || member.prenom, classe: member.classe, season: SEASON }, email: r.email });
}

// Étape 2b : téléphone + photo -> demande en attente de validation
async function apiSubmit(req, res) {
  const body = await readJson(req);
  const db = loadDb();
  const { r, member } = getRequest(db, body.token);

  const phone = String(body.phone || '').trim();
  const digits = phone.replace(/\D/g, '');
  if (!PHONE_RE.test(phone) || digits.length < 8 || digits.length > 15) throw new HttpError(400, 'Numéro de téléphone invalide.');

  const m = String(body.photo || '').match(PHOTO_RE);
  if (!m) throw new HttpError(400, 'Merci de choisir une photo.');
  const photo = Buffer.from(m[1], 'base64');
  if (photo.length > MAX_PHOTO) throw new HttpError(400, 'Photo trop volumineuse.');
  if (!(photo[0] === 0xff && photo[1] === 0xd8 && photo[2] === 0xff)) throw new HttpError(400, 'Format de photo invalide.');

  const uid = crypto.randomUUID();
  const nom = r.nom || member.nom, prenom = r.prenom || member.prenom;
  const photoName = photoFileName({ uid, nom, prenom, classe: member.classe });
  await storage.putFile(`photos/${photoName}`, photo);
  db.cards[uid] = {
    uid,
    status: 'pending',
    id: null,
    memberKey: member.key,
    nom,
    prenom,
    listName: listName(member),
    classe: member.classe,
    email: r.email,
    phone,
    photo: photoName,
    createdAt: new Date().toISOString(),
  };
  for (const [t, other] of Object.entries(db.requests)) if (other.memberKey === member.key) delete db.requests[t];
  await saveDb(db);

  const card = db.cards[uid];
  notifyAdmin(`Nouvelle demande de carte : ${card.prenom} ${card.nom}`, [
    `${escapeHtml(card.prenom)} ${escapeHtml(card.nom)} (${escapeHtml(member.classe)}) attend la validation de sa carte.`,
    `Nom dans la liste de l'EJS : ${escapeHtml(card.listName)}`,
  ]);
  sendJson(res, 200, { ok: true });
}

async function cardPayload(card) {
  return {
    id: card.id,
    season: SEASON,
    nom: card.nom,
    prenom: card.prenom,
    classe: card.classe,
    photo: await photoDataUrl(card),
    qr: await QRCode.toDataURL(checkLink(card), { margin: 0, width: 640, errorCorrectionLevel: 'M', color: { dark: '#0a0f78' } }),
  };
}

// Page "ma carte" (lien reçu par email après validation)
async function apiCard(req, res, url) {
  const t = url.searchParams.get('t') || '';
  const card = Object.values(loadDb().cards).find(c => c.status === 'approved' && c.cardToken === t);
  if (!card) throw new HttpError(404, "Cette carte n'existe pas ou a été annulée.");
  sendJson(res, 200, { card: await cardPayload(card) });
}

// Page de vérification ouverte par le QR code
async function apiCheck(req, res, url) {
  const c = url.searchParams.get('c') || '';
  const card = Object.values(loadDb().cards).find(x => x.status === 'approved' && x.verifyCode === c);
  if (!card) return sendJson(res, 200, { valid: false });
  sendJson(res, 200, {
    valid: true,
    card: { id: card.id, season: SEASON, nom: card.nom, prenom: card.prenom, classe: card.classe, photo: await photoDataUrl(card), approvedAt: card.approvedAt },
  });
}

/* ---------- Administration ---------- */

const adminSessions = new Map(); // token -> expiration

function isAdmin(req) {
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)ejs_admin=([^;]+)/);
  const exp = m && adminSessions.get(m[1]);
  return Boolean(exp && exp > Date.now());
}

function requireAdmin(req) {
  if (!isAdmin(req)) throw new HttpError(401, 'Connectez-vous à nouveau.');
}

function sameSecret(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

async function apiAdminLogin(req, res) {
  if (!ADMIN_PASSWORD) throw new HttpError(503, "L'administration est désactivée : définissez ADMIN_PASSWORD dans le fichier .env puis redémarrez.");
  const ip = clientIp(req);
  if (loginFailures.blocked(ip)) throw new HttpError(429, 'Trop de tentatives. Réessayez dans 15 minutes.');
  const { password } = await readJson(req);
  if (!sameSecret(password || '', ADMIN_PASSWORD)) {
    loginFailures.hit(ip);
    throw new HttpError(401, 'Mot de passe incorrect.');
  }
  const token = randomToken(32);
  adminSessions.set(token, Date.now() + ADMIN_SESSION_TTL);
  const secure = PUBLIC_URL.startsWith('https:') ? '; Secure' : '';
  sendJson(res, 200, { ok: true }, {
    'Set-Cookie': `ejs_admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${ADMIN_SESSION_TTL / 1000}${secure}`,
  });
}

function apiAdminLogout(req, res) {
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)ejs_admin=([^;]+)/);
  if (m) adminSessions.delete(m[1]);
  sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'ejs_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
}

function apiAdminCards(req, res) {
  requireAdmin(req);
  const cards = Object.values(loadDb().cards)
    .map(c => ({
      uid: c.uid, status: c.status, id: c.id, nom: c.nom, prenom: c.prenom, listName: c.listName || null, classe: c.classe,
      email: c.email, phone: c.phone, createdAt: c.createdAt, approvedAt: c.approvedAt || null,
      cardUrl: c.status === 'approved' ? cardLink(c) : null,
    }))
    .sort((a, b) => (a.status === b.status ? a.createdAt.localeCompare(b.createdAt) : a.status === 'pending' ? -1 : 1));
  sendJson(res, 200, { cards, smtp: Boolean(emailProvider()) });
}

// Liste officielle des membres avec l'état de leur carte, toujours calculée à partir des données du moment.
const STATUS_LABEL = { none: 'Pas de demande', pending: 'En attente', approved: 'Carte validée' };
function membersOverview() {
  const cards = Object.values(loadDb().cards);
  const byKey = new Map(cards.map(c => [c.memberKey, c]));
  const keys = new Set();
  const rows = loadMembers().map(m => {
    keys.add(m.key);
    const c = byKey.get(m.key);
    return {
      listName: listName(m), classe: m.classe, status: c ? c.status : 'none',
      nom: c ? c.nom : '', prenom: c ? c.prenom : '', id: c?.id || '', email: c?.email || '', phone: c?.phone || '', photo: c?.photo || '',
      date: c ? (c.approvedAt || c.createdAt) : '',
    };
  });
  // Cartes dont le membre n'est plus dans la liste (liste modifiée depuis) : on les montre quand même.
  for (const c of cards) if (!keys.has(c.memberKey)) {
    rows.push({ listName: c.listName || '(retiré de la liste)', classe: c.classe, status: c.status, nom: c.nom, prenom: c.prenom,
      id: c.id || '', email: c.email, phone: c.phone, photo: c.photo, date: c.approvedAt || c.createdAt, removed: true });
  }
  return rows.sort((a, b) => a.classe.localeCompare(b.classe, 'fr', { numeric: true }) || a.listName.localeCompare(b.listName, 'fr'));
}

function apiAdminMembers(req, res) {
  requireAdmin(req);
  sendJson(res, 200, { members: membersOverview() });
}

// Export Excel (CSV ; avec BOM pour que les accents s'affichent bien) des membres qui ont fait une demande
// ou ont leur carte, selon les filtres de la page admin : ?classe=…&status=pending|approved&q=…
function apiAdminMembersCsv(req, res, url) {
  requireAdmin(req);
  // scope : "all" = toute la liste des actionnaires, "cards" = cartes validées, sinon demandes + cartes
  const scope = url.searchParams.get('scope') || 'requests';
  const classe = url.searchParams.get('classe') || '';
  const status = scope === 'cards' ? 'approved' : url.searchParams.get('status') || '';
  const q = normalize(url.searchParams.get('q') || '');
  const rows = membersOverview().filter(r => (scope === 'all' || r.status !== 'none')
    && (!classe || r.classe === classe)
    && (!status || r.status === status)
    && (!q || [r.listName, r.nom, r.prenom, r.classe, r.id, r.email, r.phone].some(v => normalize(v).includes(q))));
  const cell = v => { const s = String(v ?? ''); return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [['NOM', 'Prénoms', 'Classe', 'Statut', 'N° de membre', 'Email', 'Téléphone', 'Date', 'Nom dans la liste', 'Fichier photo']]
    .concat(rows.map(r => [r.nom, r.prenom, r.classe, STATUS_LABEL[r.status] + (r.removed ? ' (hors liste)' : ''),
      r.id, r.email, r.phone, r.date ? r.date.slice(0, 10) : '', r.listName, r.photo]));
  const csv = '\ufeff' + lines.map(l => l.map(cell).join(';')).join('\r\n') + '\r\n';
  const day = new Date().toISOString().slice(0, 10);
  const label = scope === 'all' ? 'liste' : status === 'approved' ? 'cartes' : status === 'pending' ? 'en-attente' : status === 'none' ? 'sans-demande' : 'demandes';
  const part = [classe, label].filter(Boolean)
    .map(s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9-]+/g, '-')).join('_');
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="actionnaires-EJS${part ? '_' + part : ''}_${day}.csv"`,
    'Cache-Control': 'private, no-store',
  });
  res.end(csv);
}

async function apiAdminPhoto(req, res, url) {
  requireAdmin(req);
  const card = loadDb().cards[url.searchParams.get('uid') || ''];
  const data = card && await storage.getFile(photoKey(card));
  if (!data) throw new HttpError(404, 'Introuvable.');
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' });
  res.end(data);
}

/* Impression : les cartes validées sont mises en page sur des feuilles A4 par /admin/impression. */

async function apiAdminCard(req, res, url) {
  requireAdmin(req);
  const card = loadDb().cards[url.searchParams.get('uid') || ''];
  if (!card || card.status !== 'approved') throw new HttpError(404, "Cette carte n'existe pas ou n'est pas validée.");
  sendJson(res, 200, { card: await cardPayload(card) });
}

// Le cachet n'est jamais public : il n'est donné qu'à l'administrateur connecté, pour la carte imprimée.
async function apiAdminCachet(req, res) {
  requireAdmin(req);
  const data = await storage.getFile(CACHET);
  sendJson(res, 200, { image: data ? `data:image/png;base64,${data.toString('base64')}` : null });
}

async function apiAdminSaveCachet(req, res) {
  requireAdmin(req);
  const { image } = await readJson(req);
  if (image === null) {
    await storage.deleteFile(CACHET);
    return sendJson(res, 200, { ok: true });
  }
  const m = String(image || '').match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  const png = m && Buffer.from(m[1], 'base64');
  if (!png || png.length > MAX_PHOTO || png.readUInt32BE(0) !== 0x89504e47) throw new HttpError(400, 'Image du cachet invalide.');
  await storage.putFile(CACHET, png);
  sendJson(res, 200, { ok: true });
}

function sendCardEmail(card) {
  return mail(card.email, `Votre carte de membre EJS ${SEASON} est prête`, `Bonjour ${card.prenom},`, [
    `Votre demande a été validée. Votre numéro de membre est <b>${escapeHtml(card.id)}</b>.`,
    'Cliquez sur le bouton ci-dessous pour voir, télécharger ou imprimer votre carte. Gardez ce lien pour vous.',
  ], { label: 'Voir ma carte', url: cardLink(card) });
}

async function apiAdminAction(req, res, action) {
  requireAdmin(req);
  const { uid, reason } = await readJson(req);
  const db = loadDb();
  const card = db.cards[String(uid || '')];
  if (!card) throw new HttpError(404, "Cette demande n'existe plus.");

  if (action === 'approve') {
    if (card.status !== 'pending') throw new HttpError(409, 'Cette carte est déjà validée.');
    card.status = 'approved';
    card.id = `EJS-${SEASON}-${String(db.nextNumber++).padStart(4, '0')}`;
    card.cardToken = randomToken();
    card.verifyCode = randomToken(12);
    card.approvedAt = new Date().toISOString();
    await saveDb(db);
    let emailed = true;
    try { await sendCardEmail(card); } catch (err) { emailed = false; console.error('Email non envoyé :', err.message); }
    return sendJson(res, 200, { ok: true, id: card.id, emailed });
  }

  if (action === 'reject') {
    if (card.status !== 'pending') throw new HttpError(409, 'Utilisez « Supprimer » pour une carte déjà validée.');
    await deleteCard(db, card.uid);
    await saveDb(db);
    const why = String(reason || '').trim().slice(0, 500);
    let emailed = true;
    try {
      await mail(card.email, 'Votre demande de carte EJS', `Bonjour ${card.prenom},`, [
        "Votre demande de carte de membre n'a pas été acceptée.",
        ...(why ? [`Motif : ${escapeHtml(why)}`] : []),
        "Vous pouvez faire une nouvelle demande sur le site ou contacter le bureau de l'EJS.",
      ], { label: 'Faire une nouvelle demande', url: `${PUBLIC_URL}/` });
    } catch (err) { emailed = false; console.error('Email non envoyé :', err.message); }
    return sendJson(res, 200, { ok: true, emailed });
  }

  if (action === 'delete') {
    await deleteCard(db, card.uid);
    await saveDb(db);
    return sendJson(res, 200, { ok: true });
  }

  if (action === 'resend') {
    if (card.status !== 'approved') throw new HttpError(409, "Cette carte n'est pas encore validée.");
    await sendCardEmail(card);
    return sendJson(res, 200, { ok: true });
  }

  throw new HttpError(404, 'Action inconnue.');
}

/* ---------- Fichiers du site ---------- */

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, pathname) {
  let rel = pathname;
  if (rel === '/') rel = '/index.html';
  else if (rel === '/admin') rel = '/admin.html';
  else if (rel === '/admin/impression') rel = '/impression.html';
  else if (/^\/carte\/[\w-]+$/.test(rel)) rel = '/carte.html';
  else if (/^\/v\/[\w-]+$/.test(rel)) rel = '/verifier.html';

  const file = path.normalize(path.join(PUBLIC_DIR, decodeURIComponent(rel)));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Page introuvable'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
}

const routes = {
  'POST /api/request': apiRequest,
  'POST /api/resend': apiResend,
  'GET /api/confirm': apiConfirm,
  'POST /api/submit': apiSubmit,
  'GET /api/card': apiCard,
  'GET /api/check': apiCheck,
  'POST /api/admin/login': apiAdminLogin,
  'POST /api/admin/logout': apiAdminLogout,
  'GET /api/admin/cards': apiAdminCards,
  'GET /api/admin/photo': apiAdminPhoto,
  'GET /api/admin/card': apiAdminCard,
  'GET /api/admin/cachet': apiAdminCachet,
  'POST /api/admin/cachet': apiAdminSaveCachet,
  'GET /api/admin/members': apiAdminMembers,
  'GET /api/admin/members.csv': apiAdminMembersCsv,
  'POST /api/admin/approve': (req, res) => apiAdminAction(req, res, 'approve'),
  'POST /api/admin/reject': (req, res) => apiAdminAction(req, res, 'reject'),
  'POST /api/admin/delete': (req, res) => apiAdminAction(req, res, 'delete'),
  'POST /api/admin/resend': (req, res) => apiAdminAction(req, res, 'resend'),
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const handler = routes[`${req.method} ${url.pathname}`];
    if (handler) return await handler(req, res, url);
    if (url.pathname.startsWith('/api/')) throw new HttpError(404, 'Introuvable.');
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    return serveStatic(req, res, url.pathname);
  } catch (err) {
    if (!(err instanceof HttpError)) console.error(err);
    if (res.headersSent) return;
    if (err instanceof HttpError) sendJson(res, err.status, { error: err.message, ...err.extra });
    else sendJson(res, 500, { error: "Erreur du serveur. Si le problème continue, contactez l'EJS." });
  }
});

async function start() {
  await storage.init();
  try { await renameOldPhotos(); } catch (e) { console.error('Renommage des photos impossible :', e.message); }
  server.listen(PORT, onListening);
}

start().catch(err => {
  console.error('Le site ne peut pas démarrer :', err.message);
  process.exit(1);
});

function onListening() {
  try {
    console.log(`${loadMembers().length} membres chargés depuis ${MEMBERS_FILE}`);
  } catch (e) {
    console.error('Problème avec data/members.csv :', e.message);
  }
  if (!ADMIN_PASSWORD) console.warn('ATTENTION : ADMIN_PASSWORD manquant dans .env, la page admin est désactivée.');
  const mailer = emailProvider();
  if (!mailer) {
    console.warn("ATTENTION : aucun service d'email configuré, les emails sont enregistrés dans data/outbox/ au lieu d'être envoyés.");
  } else {
    console.log(`Envoi des emails : ${mailer}`);
    if ((mailer === 'brevo' || mailer === 'resend') && !process.env.MAIL_FROM) {
      console.warn("ATTENTION : MAIL_FROM manquant, les emails seront refusés. Ajoutez l'adresse d'expédition dans les variables.");
    }
    if (mailer === 'brevo' && String(process.env.BREVO_API_KEY).startsWith('xsmtpsib-')) {
      console.warn('ATTENTION : BREVO_API_KEY est une clé SMTP (xsmtpsib-). Il faut une clé API Brevo (xkeysib-).');
    }
  }
  console.log(`Données enregistrées dans : ${storage.where()}`);
  console.log(`Site des cartes EJS : ${PUBLIC_URL}   (administration : ${PUBLIC_URL}/admin)`);
}
