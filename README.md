# EJS – Carte de membre

A website where EJS members request their member card, and an admin approves each one.

## How it works

**For a member**
1. They enter their **last name, first name and email**. The name must be in the member list.
2. They receive an email with a confirmation link (valid 24 hours). The link opens a form where they add their **phone number and photo**, with a live **preview of their card**.
3. Their request is now **pending**. When an admin approves it, they receive their **member ID** (`EJS-2026-0001`, …) and a personal link to view, download (PNG) or print their card.

**For the admin** – `http://localhost:3000/admin`
- **En attente** (pending): check that the photo really is that member, then **Valider** (approve) or **Refuser** (refuse, with an optional reason sent to the member).
- **Validées** (approved): see a card, resend its link to the member, or **Supprimer** (delete) it.

**Printing the cards** – `/admin/impression` (button "Imprimer les cartes (A4)")
- All approved cards, 10 per A4 sheet, at real size (85.6 × 54 mm). Filter by class, click a card to leave it out. Print at **100 %** scale, not "fit to page".
- The EJS stamp is added there once (a photo or scan on white paper: the background is removed). It goes under "Le Directeur Général", with room to sign by hand.
- The stamp appears **only on the printed cards**, never on the member's online card, so nobody can copy it. It is stored in `cachet.png` in the data folder.

**Protection against fakes**
- One request per member. Once a request is pending or approved, nobody can make another one with that name. The site tells them to contact the EJS committee.
- Only an admin can delete a card. After that, the real member can request again.
- A member who lost their link can have it resent, but only to the email already on file, never to a new address.
- Each card has a **QR code**. Scanning it opens a page on the site that shows the official photo and details, with "Carte valide" (valid) or "Carte non valide" (invalid). An edited image, or a card that was deleted, is spotted right away.
- Too many wrong names or wrong admin passwords from the same connection are blocked for 15 minutes.

## Start the site

Requires Node.js 20.12 or newer.

```powershell
npm install
```

```powershell
npm start
```

## Online – GitHub + Render + Neon (free)

- **Code**: GitHub repository `hansmano/cartes-ejs` (public). Every change pushed to GitHub is put online by Render automatically.
- **Member list**: never on GitHub (the repository is public). In Render → **cartes-ejs** → **Environment** → **Secret Files**, add a file named `members.csv` with the content of `data/members.csv`. To change the list, edit that secret file (the site reads it from `/etc/secrets/members.csv`).
- **Logo**: stored on GitHub as text (`public/logo.jpg.b64`); `scripts/decode-assets.js` turns it back into `logo.jpg` when Render builds the site.
- **Site**: Render web service `cartes-ejs` (free plan), set up from `render.yaml`. It goes to sleep after 15 minutes without visitors and takes about a minute to wake up.
- **Data**: Neon Postgres database (free plan). Requests, cards, photos and the stamp (`cachet.png`) are all stored there (tables `ejs_store` and `ejs_files`), so nothing is lost when Render restarts.
- **Settings**: Render → service **cartes-ejs** → **Environment** (same names as in `.env`, plus `DATABASE_URL` from Neon). Changing a variable restarts the site.
- **Emails** go through **Brevo**: set `BREVO_API_KEY` and `MAIL_FROM`.
- **To publish a change** (new member list, logo, code): commit and push to GitHub (`git add -A`, `git commit -m "..."`, `git push`).

Without `DATABASE_URL` (on your computer), the site keeps using the `data/` folder, which is handy for testing.

## Settings – `.env`

All settings are in the `.env` file (`.env.example` explains each line):

| Setting | What it is |
|---|---|
| `ADMIN_PASSWORD` | Password of the admin page. A random one was generated, so open `.env` to see it or change it. |
| `ADMIN_EMAIL` | Optional: gets an email for each new request. |
| `PUBLIC_URL` | The site's real address once it is online (used in emails and in the QR codes). |
| `EJS_SEASON` | Year shown on cards and used in IDs. |
| `SMTP_*`, `MAIL_FROM` | The email account used to send emails. |

**Emails:** until `SMTP_HOST` is filled in, emails are **not sent**. They are saved in `data/outbox/` and printed in the terminal, which is handy for testing. With Gmail, use `smtp.gmail.com`, port `465`, your Gmail address, and an *app password* (Google account → Security → 2-step verification → App passwords).

Restart the site after changing `.env`. Never share this file: it contains the passwords.

## The member list – `data/members.csv`

Replace the example lines with your real members (Excel → save as **CSV, semicolon separated**). Columns:

| Column | Required | Example |
|---|---|---|
| `nom` | yes | Diallo |
| `prenom` | yes | Aminata |
| `classe` | yes | 2nde A |
| `date_naissance` | recommended | 14/03/2010 |
| `age` | if no birth date | 16 |

Write **all** of a member's last names in `nom` and all first names in `prenom` (e.g. `Ndiaye Fall` ; `Mame Diarra Awa`).

How names are checked:
- The member types their last name(s) and **all** their first names, in the right order. **What they type is what is printed on the card** (last name in capitals, first names with a capital letter).
- The list can be incomplete or in another order: `LAMAH HONORE` in the list lets `LAMAH` + `Louis Honoré` through. Every word of the list must be in what they typed. Accents, capitals, hyphens and one wrong letter in long words don't matter.
- If they type fewer names than the list has, the site asks them to write all their names.
- If several members match, the site asks for their **class**.
- On the admin page, each request shows the name typed and, below, the name in the EJS list, so you can check them before approving.

## Saved data

- Online: everything is in the Neon database (`ejs_store`: requests and cards; `ejs_files`: photos named `NOM_Prenoms_CLASSE_xxxxxxxx.jpg` and the stamp).
- On your computer (no `DATABASE_URL`): `data/db.json` (requests and cards) and `data/photos/` (members' photos).

These contain personal data: keep them private and back them up.

## Customising

- **Logo**: `public/logo.jpg` (ENSEA Junior Services). Replace this file to change it on the pages, the card and the emails.
- **Colours**: navy `#0a0f78`, mid blue `#2443a8`, sky blue `#5dbcec` (from the logo), at the top of `public/style.css` and `public/card.js`.
- **Card design**: `public/card.js` (colours at the top).
