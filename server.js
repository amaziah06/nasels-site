const express = require('express'), crypto = require('crypto'), fs = require('fs'), path = require('path'), multer = require('multer');
const app = express();
app.set('trust proxy', 1);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
app.use(express.urlencoded({ extended: true }));
app.get('/static/:f', (req, res, next) => {
  const f = ['style.css', 'logo.png'].includes(req.params.f) && [__dirname, path.join(__dirname, 'public')].map(d => path.join(d, req.params.f)).find(p => fs.existsSync(p));
  f ? res.sendFile(f) : next();
});

const SECRET = process.env.SESSION_SECRET || 'change-this-secret';
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'Nasels@2026';

/* ---------- storage: Postgres on Render (DATABASE_URL), JSON files locally ---------- */
let pool = null;
const DB = process.env.DATABASE_URL;
if (DB) { const { Pool } = require('pg'); pool = new Pool({ connectionString: DB, ssl: /\.render\.com|sslmode=require/.test(DB) ? { rejectUnauthorized: false } : false }); }
const DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(path.join(DIR, 'files'), { recursive: true });
async function init() {
  if (!pool) return;
  await pool.query('create table if not exists kv(k text primary key, v jsonb not null)');
  await pool.query('create table if not exists files(id text primary key, data bytea not null)');
}
async function get(k, def) {
  if (pool) { const r = await pool.query('select v from kv where k=$1', [k]); return r.rows[0] ? r.rows[0].v : def; }
  try { return JSON.parse(fs.readFileSync(path.join(DIR, k + '.json'))); } catch { return def; }
}
async function set(k, v) {
  if (pool) await pool.query('insert into kv values($1,$2) on conflict(k) do update set v=$2', [k, JSON.stringify(v)]);
  else fs.writeFileSync(path.join(DIR, k + '.json'), JSON.stringify(v));
}
async function saveFile(id, buf) {
  if (pool) await pool.query('insert into files values($1,$2)', [id, buf]); else fs.writeFileSync(path.join(DIR, 'files', id), buf);
}
async function loadFile(id) {
  if (pool) { const r = await pool.query('select data from files where id=$1', [id]); return r.rows[0]?.data; }
  try { return fs.readFileSync(path.join(DIR, 'files', id)); } catch { return null; }
}
async function dropFile(id) {
  if (pool) await pool.query('delete from files where id=$1', [id]); else fs.rmSync(path.join(DIR, 'files', id), { force: true });
}

/* ---------- admin login (signed cookie, no server memory needed) ---------- */
const sign = s => crypto.createHmac('sha256', SECRET).update(s).digest('hex');
function isAdmin(req) {
  const m = (req.headers.cookie || '').match(/(?:^|; )adm=([^;]+)/);
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  return +exp > Date.now() && sig === sign(exp);
}
const scrypt = (p, salt) => crypto.scryptSync(p, salt, 32).toString('hex');
function userId(req) {
  const m = (req.headers.cookie || '').match(/(?:^|; )usr=([^;]+)/);
  if (!m) return null;
  const [id, exp, sig] = m[1].split('.');
  return +exp > Date.now() && sig === sign(id + '.' + exp) ? id : null;
}
const cookie = (req, name, val, days) => `${name}=${val}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${days * 86400}${req.secure ? '; Secure' : ''}`;
function userCookie(req, id) { const exp = String(Date.now() + 6 * 36e5); return `usr=${id}.${exp}.${sign(id + '.' + exp)}; HttpOnly; SameSite=Lax; Path=/${req.secure ? '; Secure' : ''}`; }
const need = (req, res, next) => isAdmin(req) ? next() : res.redirect('/admin');
const w = f => (req, res, next) => f(req, res, next).catch(next);

/* ---------- content config ---------- */
const COURSES = [
  ['GST 111', 'Communication in English'], ['ELS 101', 'A Survey of the English Language'], ['ELS 103', 'Spoken English Practical'],
  ['ELS 105', 'Introduction to General Linguistics'], ['ELS 107', 'Introduction to Creative Writing 1'], ['ELS 111', 'Introduction to Literary Studies'],
  ['ELS 113', 'Introduction to Igbo Oral Literature'], ['ELS 115', 'Introduction to African Prose Literature'], ['GST 121', 'Use of Library']
];
const slug = c => c.replace(' ', '').toLowerCase();
const SECTIONS = {
  assignments: { label: 'Assignments', one: 'assignment', intro: 'Assignments given in each course. Check the deadline before you start.', fields: [['title', 'Assignment title'], ['details', 'Instructions', 'textarea'], ['due', 'Deadline (optional)']] },
  textbooks: { label: 'Textbooks', one: 'textbook', intro: 'Textbooks we are expected to buy, by course.', fields: [['title', 'Textbook title'], ['author', 'Author (optional)'], ['details', 'Note (price, where to buy, edition)', 'textarea']] },
  notes: { label: 'PDF Notes', one: 'PDF note', intro: 'Download lecture notes and materials for each course.', fields: [['title', 'Note title']], file: true },
  announcements: { label: 'Announcements', one: 'announcement', noCourse: true, fields: [['text', 'Announcement', 'textarea']] },
  dues: { label: 'Class Dues', one: 'class due', noCourse: true, fields: [['title', 'What is it for?'], ['amount', 'Amount in naira'], ['details', 'Details', 'textarea'], ['due', 'Pay before (optional)']] }
};
const DEFAULT_PAY = { bank: 'OPay Digital Services Limited (OPay)', number: '8033562498', name: 'SAMUEL OGECHUKWU ATUH', amount: '500' };

/* ---------- html helpers ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nl = s => esc(s).replace(/\n/g, '<br>');
const fmt = t => new Date(t).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' });
const NAV = [['/', 'Home'], ['/courses', 'Courses'], ['/assignments', 'Assignments'], ['/textbooks', 'Textbooks'], ['/notes', 'PDF Notes'], ['/announcements', 'Announcements'], ['/register', 'Class List'], ['/dues', 'Class Dues']];
function page(req, title, body, bare) {
  const admin = isAdmin(req), loggedIn = admin || userId(req);
  const nav = bare ? '' : NAV.map(([h, l]) => `<a href="${h}" ${req.path === h ? 'class="on"' : ''}>${l}</a>`).join('') + (admin ? '<a class="pill" href="/admin">Admin</a>' : '') + (loggedIn ? '<a class="out" href="/logout">Log out</a>' : '');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · NASELS</title><link rel="icon" href="/static/logo.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@500;700;800&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/static/style.css?v=3"></head><body class="${bare ? 'auth' : ''}">
<header><div class="top"><img src="/static/logo.png" alt="NASELS logo"><div><b>NASELS Class Hub</b><small>100 LEVEL · ENGLISH &amp; LITERATURE</small></div></div><nav>${nav}</nav></header>
<main>${body}</main><footer>NASELS · Department of English Language &amp; Literature Studies<br>Language · Literature · Culture</footer></body></html>`;
}
const BADGE = { assignments: 'ASSIGNMENT', textbooks: 'TEXTBOOK', notes: 'NOTE' };
function itemHtml(sec, it, admin) {
  let h;
  if (sec === 'announcements') h = `<p>${nl(it.text)}</p><small>${fmt(it.created)}</small>`;
  else if (sec === 'dues') h = `<h3>${esc(it.title)} ${it.amount ? `<span class="pill">₦${esc(it.amount)}</span>` : ''}</h3>${it.details ? `<p>${nl(it.details)}</p>` : ''}${it.due ? `<small class="due">Pay before: ${esc(it.due)}</small>` : ''}`;
  else h = `<div class="meta"><span class="badge b-${sec}">${BADGE[sec]}</span><span class="code">${esc(it.course)}</span><span class="date">${new Date(it.created).toLocaleDateString('en-GB')}</span></div><h3>${esc(it.title)}</h3>${it.author ? `<small>by ${esc(it.author)}</small>` : ''}${it.details ? `<p>${nl(it.details)}</p>` : ''}${it.due ? `<small class="due">Deadline: ${esc(it.due)}</small>` : ''}${it.fileId ? `<p><a class="btn" href="/file/${it.fileId}" target="_blank" rel="noopener">Open PDF</a></p>` : ''}`;
  if (admin) h += `<form method="post" action="/delete/${sec}/${it.id}" onsubmit="return confirm('Delete this ${SECTIONS[sec].one}?')"><button class="del">Delete</button></form>`;
  return `<article class="${sec === 'announcements' ? 'note' : 'card'}">${h}</article>`;
}
function addForm(sec, course) {
  const S = SECTIONS[sec];
  const courseField = S.noCourse ? '' : course ? `<input type="hidden" name="course" value="${esc(course)}">`
    : `<label>Course<select name="course">${COURSES.map(c => `<option value="${c[0]}">${c[0]} – ${c[1]}</option>`).join('')}</select></label>`;
  const fields = S.fields.map(([n, l, t], i) => `<label>${l}${t === 'textarea' ? `<textarea name="${n}" rows="4" ${i === 0 ? 'required' : ''}></textarea>` : `<input name="${n}" ${i === 0 ? 'required' : ''}>`}</label>`).join('');
  return `<details class="admin-box"><summary>Add ${S.one}</summary><form method="post" action="/add/${sec}" enctype="multipart/form-data">${courseField}${fields}${S.file ? '<label>PDF file (max 15 MB)<input type="file" name="file" accept="application/pdf" required></label>' : ''}<button>Post ${S.one}</button></form></details>`;
}
const list = (sec, items, admin, empty) => items.length ? items.map(i => itemHtml(sec, i, admin)).join('') : `<p class="empty">${empty || 'Nothing posted yet.'}</p>`;

/* ---------- gate: everyone must log in or create an account first ---------- */
app.use((req, res, next) => {
  if (isAdmin(req) || userId(req) || ['/login', '/signup', '/logout'].includes(req.path) || req.path.startsWith('/static/')) return next();
  res.redirect('/login');
});
const tries = new Map();
const loginForm = (req, msg) => page(req, 'Log in', `<div class="narrow"><img class="auth-logo" src="/static/logo.png" alt="NASELS logo"><h1>Welcome back</h1>${msg || ''}
<form method="post" action="/login"><label>Email<input name="u" autocomplete="username" required></label><label>Password<input type="password" name="p" autocomplete="current-password" required></label><button>Log in</button></form>
<p>New here? <a href="/signup">Create an account</a></p></div>`, true);
app.get('/login', (req, res) => {
  if (!req.query.admin && userId(req)) return res.redirect('/');
  res.send(loginForm(req, req.query.bad ? '<div class="msg bad">Wrong email or password.</div>' : ''));
});
app.post('/login', w(async (req, res) => {
  const ip = req.ip, t = tries.get(ip) || { n: 0, at: Date.now() };
  if (Date.now() - t.at > 9e5) { t.n = 0; t.at = Date.now(); }
  if (t.n >= 10) return res.status(429).send(page(req, 'Too many tries', '<h1>Too many tries</h1><p>Wait 15 minutes and try again.</p>', true));
  const u = String(req.body.u || '').trim(), p = String(req.body.p || '');
  if (u === ADMIN_USER && p === ADMIN_PASS) {
    const exp = String(Date.now() + 14 * 864e5);
    res.setHeader('Set-Cookie', cookie(req, 'adm', `${exp}.${sign(exp)}`, 14));
    return res.redirect('/admin');
  }
  const user = (await get('users', [])).find(x => x.email === u.toLowerCase());
  if (user && scrypt(p, user.salt) === user.hash) { res.setHeader('Set-Cookie', userCookie(req, user.id)); return res.redirect('/'); }
  t.n++; tries.set(ip, t); res.redirect('/login?bad=1');
}));
const signupForm = (req, msg) => page(req, 'Create account', `<div class="narrow"><img class="auth-logo" src="/static/logo.png" alt="NASELS logo"><h1>Create your account</h1><p>First time here? Fill this once. Your name is added to the class list.</p>${msg || ''}
<form method="post" action="/signup"><label>Full name<input name="fullName" autocomplete="name" required maxlength="80" placeholder="Surname Firstname Othername"></label><label>Email<input type="email" name="email" autocomplete="email" required></label><label>Password (at least 6 characters)<input type="password" name="p" autocomplete="new-password" required minlength="6"></label><input class="hp" name="website" tabindex="-1" autocomplete="off"><button>Create account</button></form>
<p>Already have an account? <a href="/login">Log in</a></p></div>`, true);
app.get('/signup', (req, res) => res.send(signupForm(req)));
app.post('/signup', w(async (req, res) => {
  if (req.body.website) return res.redirect('/login');
  const name = String(req.body.fullName || '').replace(/\s+/g, ' ').trim().slice(0, 80), email = String(req.body.email || '').trim().toLowerCase().slice(0, 120), p = String(req.body.p || '');
  const bad = m => res.send(signupForm(req, `<div class="msg bad">${m}</div>`));
  if (name.split(' ').length < 2) return bad('Enter your full name (first and last name).');
  if (!/^\S+@\S+\.\S+$/.test(email)) return bad('Enter a valid email address.');
  if (p.length < 6) return bad('Password must be at least 6 characters.');
  const users = await get('users', []);
  if (users.some(x => x.email === email) || email === ADMIN_USER.toLowerCase()) return bad('That email already has an account. Log in instead.');
  const salt = crypto.randomBytes(16).toString('hex'), user = { id: crypto.randomUUID(), name, email, salt, hash: scrypt(p, salt), created: Date.now() };
  users.push(user); await set('users', users);
  const st = await get('students', []);
  if (!st.some(x => x.name.toLowerCase() === name.toLowerCase())) { st.push({ id: crypto.randomUUID(), name, email, created: Date.now() }); await set('students', st); }
  res.setHeader('Set-Cookie', userCookie(req, user.id)); res.redirect('/');
}));

/* ---------- public pages ---------- */
app.get('/', w(async (req, res) => {
  const ann = (await get('announcements', [])).slice(0, 5), admin = isAdmin(req), uid = userId(req);
  const me = admin ? 'Administrator' : ((await get('users', [])).find(x => x.id === uid) || {}).name || 'there';
  const [a, t, n] = await Promise.all(['assignments', 'textbooks', 'notes'].map(k => get(k, [])));
  const latest = [...a.map(x => ['assignments', x]), ...t.map(x => ['textbooks', x]), ...n.map(x => ['notes', x])].sort((p, q) => q[1].created - p[1].created).slice(0, 6);
  const stat = (v, l) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`;
  res.send(page(req, 'Home', `<div class="hero"><img class="hero-logo" src="/static/logo.png" alt=""><h1>NASELS <em>Class Hub</em></h1><p>Hello ${esc(me)}. Assignments, textbooks, notes and class dues for every course, all in one place. 100 Level.</p><a class="btn" href="/courses">Browse courses</a></div>
<div class="stats">${stat(COURSES.length, 'Courses')}${stat(a.length, 'Assignments')}${stat(t.length, 'Textbooks')}${stat(n.length, 'Notes')}</div>
<h2 class="rule">Daily announcements</h2><div class="board">${admin ? addForm('announcements') : ''}${list('announcements', ann, admin, 'No announcement today. Check back later.')}<a href="/announcements">See all announcements</a></div>
<h2 class="rule">Latest posts</h2>${latest.length ? latest.map(([k, i]) => itemHtml(k, i, admin)).join('') : '<p class="empty">Nothing posted yet.</p>'}
<h2 class="rule">Explore</h2><div class="grid">${[['/courses', 'Courses', 'All 9 courses this semester', '📚'], ['/assignments', 'Assignments', 'What is due, per course', '📝'], ['/textbooks', 'Textbooks', 'What to buy, per course', '📖'], ['/notes', 'PDF Notes', 'Download course materials', '📄'], ['/register', 'Class List', 'See or add your full name', '👥'], ['/dues', 'Class Dues', 'Amount and account number', '💳']].map(([h, t, d, i]) => `<a class="tile" href="${h}"><i class="ic">${i}</i><b>${t}</b><span>${d}</span></a>`).join('')}</div>`));
}));

app.get('/courses', (req, res) => res.send(page(req, 'Courses', `<h1>Courses</h1><p class="lead">Pick a course to see its assignments, textbooks and notes.</p><div class="grid">${COURSES.map(([c, t]) => `<a class="tile course" href="/course/${slug(c)}"><b>${c}</b><span>${t}</span></a>`).join('')}</div>`)));

app.get('/course/:code', w(async (req, res) => {
  const c = COURSES.find(x => slug(x[0]) === req.params.code); if (!c) return res.status(404).send(page(req, 'Not found', '<h1>Course not found</h1>'));
  const admin = isAdmin(req); let body = `<h1>${c[0]}</h1><p class="lead">${c[1]}</p>`;
  for (const sec of ['assignments', 'textbooks', 'notes']) {
    const items = (await get(sec, [])).filter(i => i.course === c[0]);
    body += `<section><h2>${SECTIONS[sec].label}</h2>${admin ? addForm(sec, c[0]) : ''}${list(sec, items, admin)}</section>`;
  }
  res.send(page(req, c[0], body));
}));

app.get(['/assignments', '/textbooks', '/notes'], w(async (req, res) => {
  const sec = req.path.slice(1), S = SECTIONS[sec], admin = isAdmin(req), all = await get(sec, []);
  let body = `<h1>${S.label}</h1><p class="lead">${S.intro}</p>${admin ? addForm(sec) : ''}`;
  for (const [c, t] of COURSES) body += `<section><h2><a href="/course/${slug(c)}">${c}</a> <span>${t}</span></h2>${list(sec, all.filter(i => i.course === c), admin)}</section>`;
  res.send(page(req, S.label, body));
}));

app.get('/announcements', w(async (req, res) => {
  const admin = isAdmin(req);
  res.send(page(req, 'Announcements', `<h1>Announcements</h1>${admin ? addForm('announcements') : ''}<div class="board">${list('announcements', await get('announcements', []), admin, 'No announcements yet.')}</div>`));
}));

app.get('/dues', w(async (req, res) => {
  const admin = isAdmin(req), p = await get('pay', DEFAULT_PAY);
  const settings = admin ? `<details class="admin-box"><summary>Edit payment account</summary><form method="post" action="/settings">${[['amount', 'Class dues amount (₦)'], ['bank', 'Bank'], ['number', 'Account number'], ['name', 'Account name']].map(([n, l]) => `<label>${l}<input name="${n}" value="${esc(p[n])}" required></label>`).join('')}<button>Save account</button></form></details>` : '';
  res.send(page(req, 'Class Dues', `<h1>Class dues</h1>${settings}
<div class="pay"><h2>Pay ₦${esc(p.amount)} class dues</h2><div class="num" id="acct">${esc(p.number)}</div><div>${esc(p.name)}</div><div>${esc(p.bank)}</div><p><button type="button" onclick="navigator.clipboard.writeText('${esc(p.number)}').then(()=>this.textContent='Copied')">Copy account number</button></p><small style="color:#e8dcfb">After paying, keep your receipt and show it to the class rep.</small></div>
<h2>Other dues</h2>${admin ? addForm('dues') : ''}${list('dues', await get('dues', []), admin, 'No other dues posted.')}`));
}));

app.get('/register', (req, res) => res.send(page(req, 'Class List', `<h1>Class list</h1><p class="lead">Write your full name once so you are added to the class list.</p>
${req.query.ok ? '<div class="msg">Done. Your name is on the class list.</div>' : ''}${req.query.dup ? '<div class="msg bad">That name is already on the list.</div>' : ''}${req.query.err ? '<div class="msg bad">Enter your full name (first and last name).</div>' : ''}
<form class="narrow" method="post" action="/register"><label>Full name<input name="fullName" autocomplete="name" required maxlength="80" placeholder="Surname Firstname Othername"></label><input class="hp" name="website" tabindex="-1" autocomplete="off"><button>Add my name</button></form>`)));
app.post('/register', w(async (req, res) => {
  if (req.body.website) return res.redirect('/register?ok=1');
  const name = String(req.body.fullName || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (name.split(' ').length < 2) return res.redirect('/register?err=1');
  const s = await get('students', []);
  if (s.some(x => x.name.toLowerCase() === name.toLowerCase())) return res.redirect('/register?dup=1');
  s.push({ id: crypto.randomUUID(), name, created: Date.now() }); await set('students', s);
  res.redirect('/register?ok=1');
}));

app.get('/file/:id', w(async (req, res) => {
  if (!/^[0-9a-f-]{36}$/.test(req.params.id)) return res.sendStatus(404);
  const d = await loadFile(req.params.id); if (!d) return res.sendStatus(404);
  res.type('application/pdf').set('Content-Disposition', 'inline').send(d);
}));

/* ---------- admin ---------- */
app.get('/admin', w(async (req, res) => {
  if (!isAdmin(req)) return res.redirect('/login?admin=1');
  const n = (await get('students', [])).length;
  res.send(page(req, 'Admin', `<h1>Admin</h1><p class="lead">You are logged in. Open any page to post: you will see the "Add" boxes there.</p><div class="grid"><a class="tile" href="/admin/students"><b>Class list</b><span>${n} registered name${n === 1 ? '' : 's'}</span></a><a class="tile" href="/dues"><b>Class dues</b><span>Edit account or post dues</span></a><a class="tile" href="/announcements"><b>Announcements</b><span>Post today's notice</span></a><a class="tile" href="/courses"><b>Courses</b><span>Post assignments, textbooks, notes</span></a></div>`));
}));
app.get('/logout', (req, res) => { res.setHeader('Set-Cookie', ['adm=; Path=/; Max-Age=0', 'usr=; Path=/; Max-Age=0']); res.redirect('/login'); });

app.get('/admin/students', need, w(async (req, res) => {
  const s = await get('students', []);
  res.send(page(req, 'Class list', `<h1>Class list (${s.length})</h1><p><a class="btn" href="/admin/students.csv">Download CSV</a></p><table><tr><th>#</th><th>Full name</th><th>Email</th><th>Added</th><th></th></tr>${s.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.name)}</td><td>${esc(x.email || '')}</td><td>${new Date(x.created).toLocaleDateString('en-GB')}</td><td><form method="post" action="/admin/students/${x.id}/delete" onsubmit="return confirm('Remove this name?')"><button class="del">Remove</button></form></td></tr>`).join('')}</table>`));
}));
app.get('/admin/students.csv', need, w(async (req, res) => {
  const s = await get('students', []);
  res.type('text/csv').set('Content-Disposition', 'attachment; filename=class-list.csv').send('No,Full name,Email,Date\n' + s.map((x, i) => `${i + 1},"${x.name.replace(/"/g, '""')}",${x.email || ''},${new Date(x.created).toISOString().slice(0, 10)}`).join('\n'));
}));
app.post('/admin/students/:id/delete', need, w(async (req, res) => {
  await set('students', (await get('students', [])).filter(x => x.id !== req.params.id)); res.redirect('/admin/students');
}));
app.post('/settings', need, w(async (req, res) => {
  const p = {}; for (const k of ['amount', 'bank', 'number', 'name']) p[k] = String(req.body[k] || '').trim().slice(0, 100);
  await set('pay', p); res.redirect('/dues');
}));
app.post('/add/:sec', need, upload.single('file'), w(async (req, res) => {
  const S = SECTIONS[req.params.sec]; if (!S) return res.sendStatus(404);
  const it = { id: crypto.randomUUID(), created: Date.now() };
  if (!S.noCourse) { it.course = (COURSES.find(c => c[0] === req.body.course) || [])[0]; if (!it.course) return res.status(400).send('Choose a course'); }
  S.fields.forEach(([n]) => it[n] = String(req.body[n] || '').trim().slice(0, 3000));
  if (S.file) {
    if (!req.file || !/pdf/i.test(req.file.mimetype)) return res.status(400).send('Please upload a PDF file');
    it.fileId = crypto.randomUUID(); await saveFile(it.fileId, req.file.buffer);
  }
  const l = await get(req.params.sec, []); l.unshift(it); await set(req.params.sec, l);
  res.redirect(req.get('referer') || '/' + req.params.sec);
}));
app.post('/delete/:sec/:id', need, w(async (req, res) => {
  if (!SECTIONS[req.params.sec]) return res.sendStatus(404);
  const l = await get(req.params.sec, []), it = l.find(x => x.id === req.params.id);
  if (it?.fileId) await dropFile(it.fileId);
  await set(req.params.sec, l.filter(x => x.id !== req.params.id));
  res.redirect(req.get('referer') || '/');
}));

app.use((err, req, res, next) => { console.error(err); res.status(500).send(page(req, 'Error', '<h1>Something went wrong</h1><p>Go back and try again.</p>')); });
const PORT = process.env.PORT || 3000;
init().then(() => app.listen(PORT, () => console.log('NASELS site on ' + PORT))).catch(e => { console.error(e); process.exit(1); });
