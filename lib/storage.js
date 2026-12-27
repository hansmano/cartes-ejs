'use strict';
/*
 * Où sont enregistrées les données du site (demandes, cartes, photos, cachet) :
 *   - DATABASE_URL défini (en ligne, base Postgres Neon) : dans Postgres.
 *       table ejs_store : les demandes et les cartes, en un seul document JSON (clé "db")
 *       table ejs_files : les photos ("photos/NOM_Prenoms_CLASSE_xxxx.jpg") et le cachet ("cachet.png")
 *   - sinon (tests sur l'ordinateur) : dans le dossier DATA_DIR (data/db.json, data/photos/, data/cachet.png).
 * Un seul serveur tourne à la fois : il garde les demandes en mémoire et les enregistre à chaque modification,
 * les enregistrements passant l'un après l'autre.
 */
const fs = require('node:fs');
const path = require('node:path');

const empty = () => ({ nextNumber: 1, cards: {}, requests: {} });
function tidy(db) {
  db = db && typeof db === 'object' ? db : empty();
  db.nextNumber ||= 1;
  db.cards ||= {};
  db.requests ||= {};
  return db;
}

function createStorage({ dataDir, databaseUrl }) {
  let db = empty();
  let pool = null;
  let queue = Promise.resolve();
  const file = name => path.join(dataDir, name);

  async function init() {
    if (databaseUrl) {
      const { Pool } = require('pg');
      const local = /@(localhost|127\.0\.0\.1)[:/]/.test(databaseUrl) || /sslmode=disable/.test(databaseUrl);
      pool = new Pool({ connectionString: databaseUrl, ssl: local ? false : { rejectUnauthorized: false }, max: 4 });
      pool.on('error', err => console.error('Base de données :', err.message));
      await pool.query(`CREATE TABLE IF NOT EXISTS ejs_store (
        key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`);
      await pool.query(`CREATE TABLE IF NOT EXISTS ejs_files (
        name text PRIMARY KEY, data bytea NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`);
      const { rows } = await pool.query("SELECT value FROM ejs_store WHERE key = 'db'");
      db = tidy(rows[0] && rows[0].value);
    } else {
      fs.mkdirSync(file('photos'), { recursive: true });
      try {
        db = tidy(JSON.parse(fs.readFileSync(file('db.json'), 'utf8')));
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
        db = empty();
      }
    }
  }

  // Une copie : on la modifie, puis on l'enregistre avec save() (comme l'ancien fichier db.json).
  const load = () => structuredClone(db);

  function save(next) {
    db = structuredClone(next);
    const json = JSON.stringify(db);
    const write = async () => {
      if (pool) {
        await pool.query(`INSERT INTO ejs_store (key, value, updated_at) VALUES ('db', $1::jsonb, now())
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [json]);
      } else {
        fs.writeFileSync(file('db.json.tmp'), JSON.stringify(JSON.parse(json), null, 2));
        fs.renameSync(file('db.json.tmp'), file('db.json'));
      }
    };
    const done = queue.then(write);
    queue = done.catch(err => console.error('Enregistrement des demandes impossible :', err.message));
    return done;
  }

  async function putFile(name, data) {
    if (pool) {
      await pool.query(`INSERT INTO ejs_files (name, data, updated_at) VALUES ($1, $2, now())
        ON CONFLICT (name) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [name, data]);
    } else {
      fs.mkdirSync(path.dirname(file(name)), { recursive: true });
      fs.writeFileSync(file(name), data);
    }
  }

  async function getFile(name) {
    if (pool) {
      const { rows } = await pool.query('SELECT data FROM ejs_files WHERE name = $1', [name]);
      return rows[0] ? rows[0].data : null;
    }
    try { return fs.readFileSync(file(name)); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  }

  async function hasFile(name) {
    if (pool) return (await pool.query('SELECT 1 FROM ejs_files WHERE name = $1', [name])).rowCount > 0;
    return fs.existsSync(file(name));
  }

  async function deleteFile(name) {
    if (pool) await pool.query('DELETE FROM ejs_files WHERE name = $1', [name]);
    else fs.rmSync(file(name), { force: true });
  }

  async function renameFile(from, to) {
    if (pool) await pool.query('UPDATE ejs_files SET name = $2, updated_at = now() WHERE name = $1', [from, to]);
    else if (fs.existsSync(file(from))) fs.renameSync(file(from), file(to));
  }

  const where = () => (pool ? 'base de données Postgres (DATABASE_URL)' : dataDir);
  return { init, load, save, putFile, getFile, hasFile, deleteFile, renameFile, where };
}

module.exports = { createStorage };
