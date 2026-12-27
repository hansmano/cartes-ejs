'use strict';
/*
 * Envoi des emails. Le premier service configuré dans .env (ou dans les variables de l'hébergeur) est utilisé :
 *   1. BREVO_API_KEY  -> API Brevo (gratuit, 300 emails/jour, pas besoin de nom de domaine)
 *   2. RESEND_API_KEY -> API Resend (nécessite un nom de domaine vérifié)
 *   3. SMTP_HOST      -> serveur SMTP classique (Gmail...). Souvent bloqué par les hébergeurs gratuits.
 *   4. rien           -> les emails ne partent pas : ils sont enregistrés dans data/outbox/ (pour tester).
 */
const fs = require('node:fs');
const path = require('node:path');

let transporter = null;

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function provider() {
  if (process.env.BREVO_API_KEY) return 'brevo';
  if (process.env.RESEND_API_KEY) return 'resend';
  if (process.env.SMTP_HOST) return 'smtp';
  return null;
}

// "EJS - Cartes <cartes@exemple.com>" -> { name: 'EJS - Cartes', email: 'cartes@exemple.com' }
function parseFrom(value) {
  const v = String(value || '').trim().replace(/^"|"$/g, '');
  const m = v.match(/^(.*?)\s*<([^>]+)>$/);
  return m ? { name: m[1].replace(/^"|"$/g, '').trim(), email: m[2].trim() } : { name: '', email: v };
}

async function postJson(url, headers, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`${url} a répondu ${res.status} : ${(await res.text()).slice(0, 300)}`);
}

async function sendMail({ to, subject, text, html }) {
  const from = parseFrom(process.env.MAIL_FROM || process.env.SMTP_USER);
  const p = provider();
  if ((p === 'brevo' || p === 'resend') && !from.email.includes('@')) {
    throw new Error("MAIL_FROM manquant ou invalide : indiquez l'adresse d'expédition, ex. EJS <adresse@exemple.com>");
  }

  switch (p) {
    case 'brevo':
      return postJson('https://api.brevo.com/v3/smtp/email', { 'api-key': process.env.BREVO_API_KEY }, {
        sender: { name: from.name || 'EJS', email: from.email },
        to: [{ email: to }],
        subject,
        htmlContent: html,
        textContent: text,
      });

    case 'resend':
      return postJson('https://api.resend.com/emails', { Authorization: `Bearer ${process.env.RESEND_API_KEY}` }, {
        from: from.name ? `${from.name} <${from.email}>` : from.email,
        to: [to],
        subject,
        html,
        text,
      });

    case 'smtp': {
      if (!transporter) {
        const nodemailer = require('nodemailer');
        const port = Number(process.env.SMTP_PORT) || 587;
        transporter = nodemailer.createTransport({
          host: process.env.SMTP_HOST,
          port,
          secure: process.env.SMTP_SECURE === 'true' || port === 465,
          auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
        });
      }
      await transporter.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text, html });
      return;
    }

    default: {
      const outbox = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'outbox');
      fs.mkdirSync(outbox, { recursive: true });
      const file = path.join(outbox, `${new Date().toISOString().replace(/[:.]/g, '-')}.html`);
      fs.writeFileSync(file, `<p><b>À :</b> ${escapeHtml(to)}<br><b>Objet :</b> ${escapeHtml(subject)}</p><hr>${html}`);
      console.log(`\n[EMAIL NON ENVOYÉ - aucun service d'email configuré] À : ${to} | ${subject}\n${text}\n(copie : ${file})\n`);
    }
  }
}

module.exports = { sendMail, escapeHtml, emailProvider: provider };
