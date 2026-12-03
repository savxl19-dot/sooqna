/* سوقنا — MVP marketplace for Syrians in Turkey (Turso/libSQL persistent edition) */
const express = require('express');
const { createClient } = require('@libsql/client');
const multer = require('multer');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const ROOT = __dirname;

const db = createClient({
  url: process.env.TURSO_DB_URL || 'file:' + path.join(ROOT, 'sooqna.db'),
  authToken: process.env.TURSO_AUTH_TOKEN || undefined,
});

/* ---------- tiny async data helpers ---------- */
async function run(sql, ...args){ return db.execute({ sql, args }); }
async function get(sql, ...args){ const r = await db.execute({ sql, args }); return r.rows[0]; }
async function all(sql, ...args){ const r = await db.execute({ sql, args }); return r.rows; }
function buf(v){ if(v==null) return null; if(Buffer.isBuffer(v)) return v; if(v instanceof ArrayBuffer) return Buffer.from(v); if(Array.isArray(v)) return Buffer.from(v); return Buffer.from(String(v)); }

const SCHEMA = [
`CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, phone TEXT,
  pass_hash TEXT NOT NULL, salt TEXT NOT NULL,
  role TEXT DEFAULT 'user', verified INTEGER DEFAULT 0, banned INTEGER DEFAULT 0,
  city TEXT, created_at TEXT DEFAULT (datetime('now')))`,
`CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at TEXT DEFAULT (datetime('now')))`,
`CREATE TABLE IF NOT EXISTS listings(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, title TEXT NOT NULL, description TEXT,
  price REAL, category TEXT, city TEXT, status TEXT DEFAULT 'active',
  featured INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')))`,
`CREATE TABLE IF NOT EXISTS images(
  id INTEGER PRIMARY KEY AUTOINCREMENT, listing_id INTEGER NOT NULL,
  mime TEXT DEFAULT 'image/jpeg', data BLOB NOT NULL)`,
`CREATE TABLE IF NOT EXISTS threads(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL, buyer_id INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(listing_id, buyer_id))`,
`CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL, sender_id INTEGER NOT NULL, body TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')))`,
`CREATE TABLE IF NOT EXISTS verifications(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, full_name TEXT NOT NULL, id_number TEXT NOT NULL,
  status TEXT DEFAULT 'pending', created_at TEXT DEFAULT (datetime('now')))`,
`CREATE TABLE IF NOT EXISTS ratings(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rater_id INTEGER NOT NULL, rated_id INTEGER NOT NULL, thread_id INTEGER,
  score INTEGER NOT NULL, comment TEXT, created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(rater_id, thread_id))`,
`CREATE TABLE IF NOT EXISTS promotions(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  plan TEXT DEFAULT 'feature7', status TEXT DEFAULT 'pending',
  created_at TEXT DEFAULT (datetime('now')))`
];

const CATEGORIES = ['سيارات','عقارات','هواتف','إلكترونيات','أثاث ومنزل','ملابس','خدمات','ألعاب وأطفال','أخرى'];
const CITIES = ['إسطنبول','أنقرة','غازي عنتاب','شانلي أورفة','هاتاي','مرسين','بورصة','إزمير','كيليس','أضنة','قونيا','الكل'];
const CAT_ICON = {'سيارات':'🚗','عقارات':'🏠','هواتف':'📱','إلكترونيات':'💻','أثاث ومنزل':'🛋️','ملابس':'👕','خدمات':'🛠️','ألعاب وأطفال':'🧸','أخرى':'📦'};

function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function hashPass(pw, salt){ return crypto.scryptSync(pw, salt, 64).toString('hex'); }
async function ratingOf(uid){
  const r = await get('SELECT AVG(score) a, COUNT(*) c FROM ratings WHERE rated_id=?', uid);
  return { avg: r.a ? Math.round(r.a*10)/10 : null, count: r.c };
}
function stars(avg){ if(avg==null) return '<span class="muted">جديد</span>'; const f=Math.round(avg); return '★'.repeat(f)+'☆'.repeat(5-f)+' <span class="muted">('+avg+')</span>'; }
function featuredBadge(l){ return l.featured ? '<span class="fbadge">⭐ مميز</span>' : ''; }

const CSS = `*{box-sizing:border-box;margin:0;padding:0}
:root{--teal:#0f766e;--teal2:#14b8a6;--ink:#0f172a;--mut:#64748b;--bg:#f1f5f9;--card:#fff;--line:#e2e8f0;--danger:#dc2626}
body{font-family:'Cairo',system-ui,sans-serif;background:var(--bg);color:var(--ink);direction:rtl;line-height:1.6}
a{color:var(--teal);text-decoration:none}
.container{max-width:1080px;margin:0 auto;padding:0 16px}
.topbar{background:#fff;border-bottom:1px solid var(--line);position:sticky;top:0;z-index:10;box-shadow:0 1px 4px rgba(0,0,0,.04)}
.topbar .row{display:flex;align-items:center;gap:14px;padding:10px 16px;flex-wrap:wrap}
.logo{font-size:26px;font-weight:800;color:var(--ink)}
.logo span{color:var(--teal2)}
.topbar nav{display:flex;align-items:center;gap:14px;margin-inline-start:auto;font-size:14px;flex-wrap:wrap}
.hsearch{flex:1;min-width:180px;max-width:420px}
.hsearch input,.bigsearch input,.filters input,.chatform input,form input,form select,form textarea{width:100%;padding:10px 14px;border:1px solid var(--line);border-radius:10px;font-family:inherit;font-size:14px;background:#fff}
.hsearch input{border-radius:999px;background:var(--bg)}
.btn{display:inline-block;border:none;cursor:pointer;font-family:inherit;font-weight:700;border-radius:10px;padding:10px 20px;font-size:15px}
.btn.primary{background:linear-gradient(135deg,var(--teal),var(--teal2));color:#fff}
.btn.ghost{background:#fff;border:1px solid var(--teal);color:var(--teal)}
.btn.danger{background:var(--danger);color:#fff}
.btn.sm{padding:6px 14px;font-size:13px}
.btn.block{width:100%;margin-top:12px}
.hero{text-align:center;padding:48px 16px 32px;background:linear-gradient(180deg,#ccfbf1 0%,var(--bg) 100%);border-radius:0 0 24px 24px;margin:0 -16px;padding-top:40px}
.hero h1{font-size:34px;font-weight:800}
.hero h1 span{color:var(--teal)}
.hero p{color:var(--mut);margin:10px 0 20px;font-size:17px}
.bigsearch{display:flex;gap:8px;max-width:640px;margin:0 auto;flex-wrap:wrap}
.bigsearch input{flex:2;min-width:200px;padding:14px}
.bigsearch select{flex:1;min-width:120px;padding:14px;border:1px solid var(--line);border-radius:10px;font-family:inherit}
.hero .stats{margin-top:16px;color:var(--mut);font-size:14px}
.hero .stats b{color:var(--teal);font-size:17px}
.cats{display:flex;gap:10px;flex-wrap:wrap;margin:24px 0}
.cat{background:#fff;border:1px solid var(--line);border-radius:12px;padding:10px 16px;font-size:14px;font-weight:600;color:var(--ink);display:flex;align-items:center;gap:8px}
.cat span{font-size:18px}
.sect{margin:26px 0 14px;font-size:21px;font-weight:800}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:16px;margin-bottom:32px}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;overflow:hidden;color:var(--ink);transition:.15s;display:block}
.card:hover{transform:translateY(-3px);box-shadow:0 8px 24px rgba(15,118,110,.12)}
.thumb{height:160px;background:#e2e8f0;display:flex;align-items:center;justify-content:center;overflow:hidden}
.thumb img{width:100%;height:100%;object-fit:cover}
.noimg{font-size:56px;color:#94a3b8}
.noimg.big{height:320px;font-size:100px;display:flex;align-items:center;justify-content:center;background:#e2e8f0;border-radius:14px}
.cbody{padding:12px}
.ctitle{font-weight:700;font-size:15px;min-height:44px}
.cprice{color:var(--teal);font-weight:800;font-size:17px;margin:4px 0}
.cprice.xl{font-size:28px}
.cmeta{color:var(--mut);font-size:12.5px}
.vbadge{background:#ccfbf1;color:#0f766e;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;display:inline-block}
.muted{color:var(--mut);font-size:13px}
.panel{background:#fff;border:1px solid var(--line);border-radius:14px;padding:18px;margin-bottom:14px}
.formp{max-width:520px;margin:30px auto}
.formp h2{margin-bottom:16px}
.formp label{display:block;margin-bottom:12px;font-weight:600;font-size:14px}
.formp input,.formp select,.formp textarea{margin-top:4px}
.err{background:#fee2e2;color:#991b1b;border-radius:10px;padding:10px;margin-bottom:12px;font-size:14px}
.ok{background:#d1fae5;color:#065f46;border-radius:10px;padding:8px 14px;font-size:14px;display:inline-block}
.note{background:#fef9c3;color:#854d0e;border-radius:10px;padding:8px 14px;font-size:14px;margin-top:10px}
.detail{display:grid;grid-template-columns:1.4fr 1fr;gap:18px;margin-top:24px}
@media(max-width:800px){.detail{grid-template-columns:1fr}}
.gallery img.main{width:100%;border-radius:14px;max-height:420px;object-fit:cover}
.gallery img:not(.main){width:80px;height:60px;object-fit:cover;border-radius:8px;margin-top:8px;margin-inline-end:8px}
.ltitle{font-size:22px;margin:8px 0}
.desc{white-space:pre-wrap;color:#334155;font-size:15px}
.seller{display:flex;gap:14px;align-items:center;color:var(--ink)}
.seller.xl{align-items:center}
.avatar{width:48px;height:48px;border-radius:50%;background:linear-gradient(135deg,var(--teal),var(--teal2));color:#fff;font-weight:800;font-size:20px;display:flex;align-items:center;justify-content:center;flex-shrink:0}
.avatar.big{width:72px;height:72px;font-size:30px}
.safe{background:#fffbeb;border-color:#fde68a;font-size:14px}
.stars{color:#f59e0b;font-size:15px}
.thread{display:flex;gap:12px;align-items:center;color:var(--ink)}
.thread:hover{border-color:var(--teal2)}
.chatwrap{max-width:680px;margin:20px auto}
.chathead{display:flex;gap:12px;align-items:center}
.chatbox{background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px;height:380px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;margin-bottom:10px}
.msg{max-width:75%;background:#f1f5f9;border-radius:14px 14px 14px 2px;padding:8px 14px;align-self:flex-start;font-size:15px}
.msg.me{background:linear-gradient(135deg,var(--teal),var(--teal2));color:#fff;align-self:flex-end;border-radius:14px 14px 2px 14px}
.msg span{display:block;font-size:11px;opacity:.7;margin-top:2px}
.chatform{display:flex;gap:8px;margin-bottom:12px}
.ratebox{font-size:14px}
.ratebox form{display:flex;gap:8px;margin-top:8px;flex-wrap:wrap}
.ratebox input{flex:1}
.vform{margin-top:10px;display:flex;gap:8px;flex-wrap:wrap}
.vform b{width:100%}
.vform input{flex:1;min-width:160px}
.tabs{display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap}
.tabs a{padding:8px 18px;border-radius:999px;background:#fff;border:1px solid var(--line);color:var(--ink);font-weight:600;font-size:14px}
.tabs a.on{background:var(--teal);color:#fff;border-color:var(--teal)}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:10px}
.kpi{background:var(--bg);border-radius:12px;padding:18px;text-align:center;color:var(--mut);font-size:14px}
.kpi b{display:block;font-size:28px;color:var(--teal)}
.kpi.warn b{color:#d97706}
.tbl{width:100%;border-collapse:collapse;font-size:14px}
.tbl th,.tbl td{padding:10px;border-bottom:1px solid var(--line);text-align:right}
.tbl th{background:var(--bg);font-weight:700}
.danger-t{color:var(--danger);font-weight:700}
.vrow{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.rowbtns{display:flex;gap:8px}
.review p{color:#334155;margin-top:4px}
footer{border-top:1px solid var(--line);margin-top:40px;padding:24px 0;color:var(--mut);font-size:14px;text-align:center}
.admin-link{font-weight:700}
.fbadge{background:linear-gradient(135deg,#f59e0b,#fbbf24);color:#451a03;font-size:11px;font-weight:800;padding:3px 10px;border-radius:999px;display:inline-block;margin-bottom:6px}
.btn.gold{background:linear-gradient(135deg,#d97706,#f59e0b);color:#fff}
.perks{margin:12px 0;padding-inline-start:20px;color:#334155;font-size:15px}
.pricebox{text-align:center;font-size:34px;font-weight:800;color:#d97706;margin:14px 0}
.gold-k b{color:#d97706}
@media(max-width:640px){
  .hero h1{font-size:25px}
  .topbar nav{gap:10px;font-size:13px}
  .grid{grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
  .ctitle{font-size:13.5px;min-height:40px}
  .thumb{height:120px}
  .bigsearch{flex-direction:column}
}
`;

function layout(title, user, body, opts={}){
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | سوقنا</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body>
<header class="topbar">
  <div class="container row">
    <a class="logo" href="/">سوق<span>نا</span></a>
    <form class="hsearch" action="/listings" method="get">
      <input name="q" placeholder="ابحث عن أي شيء… موبايل، بيت، سيارة">
    </form>
    <nav>
      <a class="btn primary sm" href="/post">+ أضف إعلان</a>
      ${user ? `<a href="/messages">💬 رسائلي</a>
        ${user.role==='admin' ? '<a href="/admin" class="admin-link">🛡️ الإدارة</a>' : ''}
        <a href="/account">${esc(user.name)}</a>
        <a href="/logout">خروج</a>`
      : `<a href="/login">دخول</a><a class="btn ghost sm" href="/register">حساب جديد</a>`}
    </nav>
  </div>
</header>
<main class="container">${body}</main>
<footer><div class="container">
  <b>سوقنا</b> — سوق السوريين في تركيا · بيع واشتري بسهولة وأمان 🇸🇾🇹🇷<br>
  <span class="muted">منصة من تطوير طلال محمد · ${new Date().getFullYear()}</span>
</div></footer>
${opts.script?`<script>${opts.script}</script>`:''}
</body></html>`;
}

async function listingCard(l){
  const img = await get('SELECT id FROM images WHERE listing_id=? ORDER BY id LIMIT 1', l.id);
  const seller = await get('SELECT id,name,verified FROM users WHERE id=?', l.user_id);
  return `<a class="card" href="/listing/${l.id}">
    <div class="thumb">${img?`<img src="/img/${img.id}" alt="">`:'<div class="noimg">'+(CAT_ICON[l.category]||'📦')+'</div>'}</div>
    <div class="cbody">
      ${featuredBadge(l)}
      <div class="ctitle">${esc(l.title)}</div>
      <div class="cprice">${l.price!=null? esc(String(l.price))+' ₺':'تواصل للسعر'}</div>
      <div class="cmeta">📍 ${esc(l.city)} · ${esc(l.category)}</div>
      <div class="cmeta">${esc(seller.name)} ${seller.verified?'<span class="vbadge">✔ موثّق</span>':''}</div>
    </div></a>`;
}
async function cards(rows){ const out = []; for(const l of rows) out.push(await listingCard(l)); return out.join(''); }

const app = express();
app.use(express.urlencoded({ extended: true }));
const upload = multer({ storage: multer.memoryStorage(), limits: { files: 5, fileSize: 8*1024*1024 } });

async function currentUser(req){
  const m = /(?:^|;\s*)sid=([a-f0-9]+)/.exec(req.headers.cookie || '');
  if(!m) return null;
  const s = await get('SELECT * FROM sessions WHERE token=?', m[1]);
  if(!s) return null;
  const u = await get('SELECT * FROM users WHERE id=?', s.user_id);
  return (u && !u.banned) ? u : null;
}
app.use(async (req,res,next)=>{ try{ req.user = await currentUser(req); next(); }catch(e){ next(e); } });
function needAuth(req,res){ if(!req.user){ res.redirect('/login'); return true; } return false; }
function needAdmin(req,res){ if(!req.user || req.user.role!=='admin'){ res.status(403).send(layout('ممنوع', req.user, '<div class="panel"><h2>هذه الصفحة للإدارة فقط</h2></div>')); return true; } return false; }

/* ---------- Images ---------- */
app.get('/img/:id', async (req,res)=>{
  const img = await get('SELECT mime, data FROM images WHERE id=?', req.params.id);
  if(!img) return res.status(404).end();
  res.setHeader('Content-Type', img.mime || 'image/jpeg');
  res.setHeader('Cache-Control','public, max-age=31536000, immutable');
  res.send(buf(img.data));
});

/* ---------- Home ---------- */
app.get('/', async (req,res)=>{
  const latest = await all('SELECT * FROM listings WHERE status=? ORDER BY featured DESC, id DESC LIMIT 12','active');
  const countL = (await get('SELECT COUNT(*) c FROM listings')).c;
  const countU = (await get('SELECT COUNT(*) c FROM users')).c;
  const body = `
  <section class="hero">
    <h1>بيع واشتري أي شيء، <span>بأي مدينة تركية</span></h1>
    <p>سوق مخصص للسوريين في تركيا: إعلانات بالعربي، دردشة مباشرة مع البائع، وحسابات موثّقة.</p>
    <form action="/listings" method="get" class="bigsearch">
      <input name="q" placeholder="شو بدك تشتري اليوم؟">
      <select name="city"><option value="">كل المدن</option>${CITIES.filter(c=>c!=='الكل').map(c=>`<option>${c}</option>`).join('')}</select>
      <button class="btn primary">بحث</button>
    </form>
    <div class="stats"><b>${countL}</b> إعلان · <b>${countU}</b> مستخدم · يعمل في كل المدن التركية</div>
  </section>
  <section class="cats">${CATEGORIES.map(c=>`<a class="cat" href="/listings?category=${encodeURIComponent(c)}"><span>${CAT_ICON[c]}</span>${c}</a>`).join('')}</section>
  <h2 class="sect">أحدث الإعلانات</h2>
  <div class="grid">${await cards(latest) || '<div class="panel">لا إعلانات بعد — كن أول من ينشر!</div>'}</div>`;
  res.send(layout('الرئيسية', req.user, body));
});

/* ---------- Browse ---------- */
app.get('/listings', async (req,res)=>{
  const { q='', category='', city='' } = req.query;
  let sql = 'SELECT * FROM listings WHERE status=?'; const args=['active'];
  if(q){ sql += ' AND (title LIKE ? OR description LIKE ?)'; args.push('%'+q+'%','%'+q+'%'); }
  if(category){ sql += ' AND category=?'; args.push(category); }
  if(city){ sql += ' AND city=?'; args.push(city); }
  sql += ' ORDER BY featured DESC, id DESC LIMIT 60';
  const rows = await all(sql, ...args);
  const body = `<h2 class="sect">الإعلانات ${q?`عن "${esc(q)}"`:''}</h2>
  <form class="filters" method="get" action="/listings">
    <input name="q" value="${esc(q)}" placeholder="بحث…">
    <select name="category"><option value="">كل الأقسام</option>${CATEGORIES.map(c=>`<option ${c===category?'selected':''}>${c}</option>`).join('')}</select>
    <select name="city"><option value="">كل المدن</option>${CITIES.filter(c=>c!=='الكل').map(c=>`<option ${c===city?'selected':''}>${c}</option>`).join('')}</select>
    <button class="btn primary sm">تصفية</button>
  </form>
  <div class="grid">${await cards(rows) || '<div class="panel">لا نتائج مطابقة.</div>'}</div>`;
  res.send(layout('تصفح الإعلانات', req.user, body));
});

/* ---------- Listing detail ---------- */
app.get('/listing/:id', async (req,res)=>{
  const l = await get('SELECT * FROM listings WHERE id=?', req.params.id);
  if(!l) return res.status(404).send(layout('غير موجود', req.user, '<div class="panel"><h2>الإعلان غير موجود</h2></div>'));
  const imgs = await all('SELECT id FROM images WHERE listing_id=?', l.id);
  const s = await get('SELECT id,name,verified,created_at,city FROM users WHERE id=?', l.user_id);
  const r = await ratingOf(s.id);
  const mine = req.user && req.user.id === s.id;
  const body = `<div class="detail">
    <div>
      <div class="gallery">${imgs.length? imgs.map((p,i)=>`<img class="${i===0?'main':''}" src="/img/${p.id}">`).join('') : '<div class="noimg big">'+(CAT_ICON[l.category]||'📦')+'</div>'}</div>
      <div class="panel"><h3>الوصف</h3><p class="desc">${esc(l.description||'')}</p></div>
    </div>
    <div>
      <div class="panel">
        <div class="cprice xl">${l.price!=null? esc(String(l.price))+' ₺':'تواصل للسعر'}</div>
        <h1 class="ltitle">${esc(l.title)}</h1>
        <div class="cmeta">📍 ${esc(l.city)} · ${esc(l.category)} · ${esc(String(l.created_at).slice(0,10))}</div>
        ${mine ? (l.featured ? '<div class="ok">إعلانك مميز ويظهر بالأعلى ⭐</div>' : `<a class="btn gold block" href="/listing/${l.id}/promote">⭐ ميّز إعلانك — ارفعه للأعلى</a>`) : `<form method="post" action="/listing/${l.id}/contact"><button class="btn primary block">💬 مراسلة البائع</button></form>`}
        ${featuredBadge(l) ? '<div style="margin-top:8px">'+featuredBadge(l)+'</div>' : ''}
      </div>
      <a class="panel seller" href="/user/${s.id}">
        <div class="avatar">${esc(s.name[0])}</div>
        <div><b>${esc(s.name)}</b> ${s.verified?'<span class="vbadge">✔ موثّق</span>':''}<br>
        <span class="stars">${stars(r.avg)}</span> <span class="muted">${r.count} تقييم</span><br>
        <span class="muted">عضو منذ ${esc(String(s.created_at).slice(0,10))} · ${esc(s.city||'')}</span></div>
      </a>
      <div class="panel safe">🛡️ <b>نصائح أمان:</b> قابل البائع بمكان عام، وما تحوّل مصاري قبل ما تشوف الغرض.</div>
    </div>
  </div>`;
  res.send(layout(l.title, req.user, body));
});

/* ---------- Post ad ---------- */
app.get('/post', (req,res)=>{
  if(needAuth(req,res)) return;
  const body = `<div class="panel formp"><h2>أضف إعلان جديد</h2>
  <form method="post" action="/post" enctype="multipart/form-data">
    <label>عنوان الإعلان<input name="title" required maxlength="120" placeholder="مثال: iPhone 13 بحالة ممتازة"></label>
    <label>القسم<select name="category">${CATEGORIES.map(c=>`<option>${c}</option>`).join('')}</select></label>
    <label>المدينة<select name="city">${CITIES.filter(c=>c!=='الكل').map(c=>`<option>${c}</option>`).join('')}</select></label>
    <label>السعر (ليرة تركية)<input name="price" type="number" min="0" step="1" placeholder="اتركه فارغاً للتفاوض"></label>
    <label>الوصف<textarea name="description" rows="5" placeholder="حالة الغرض، سبب البيع، طريقة التسليم…"></textarea></label>
    <label>صور (حتى 5)<input type="file" name="photos" accept="image/*" multiple></label>
    <button class="btn primary block">نشر الإعلان</button>
  </form></div>`;
  res.send(layout('أضف إعلان', req.user, body));
});
app.post('/post', upload.array('photos', 5), async (req,res)=>{
  if(needAuth(req,res)) return;
  const { title, description, price, category, city } = req.body;
  const info = await run('INSERT INTO listings(user_id,title,description,price,category,city) VALUES(?,?,?,?,?,?)',
    req.user.id, title||'', description||'', price===''?null:Number(price), category, city);
  const lid = Number(info.lastInsertRowid);
  for(const f of (req.files||[])){
    await run('INSERT INTO images(listing_id,mime,data) VALUES(?,?,?)', lid, f.mimetype||'image/jpeg', f.buffer);
  }
  res.redirect('/listing/'+lid);
});

/* ---------- Auth ---------- */
app.get('/register', (req,res)=> res.send(layout('حساب جديد', req.user, authForm('register', req.query.err))));
app.post('/register', async (req,res)=>{
  const { name, email, phone, password, city } = req.body;
  if(!name || !email || !password) return res.redirect('/register?err=1');
  if(await get('SELECT id FROM users WHERE email=?', email)) return res.redirect('/register?err=2');
  const salt = crypto.randomBytes(16).toString('hex');
  const info = await run('INSERT INTO users(name,email,phone,pass_hash,salt,city) VALUES(?,?,?,?,?,?)',
    name, email, phone||'', hashPass(password,salt), salt, city||'');
  await login(res, Number(info.lastInsertRowid));
  res.redirect('/');
});
app.get('/login', (req,res)=> res.send(layout('تسجيل الدخول', req.user, authForm('login', req.query.err))));
app.post('/login', async (req,res)=>{
  const { email, password } = req.body;
  const u = await get('SELECT * FROM users WHERE email=?', email||'');
  if(!u || hashPass(password||'', u.salt) !== u.pass_hash) return res.redirect('/login?err=1');
  if(u.banned) return res.redirect('/login?err=3');
  await login(res, u.id);
  res.redirect('/');
});
app.get('/logout', async (req,res)=>{
  const m = /(?:^|;\s*)sid=([a-f0-9]+)/.exec(req.headers.cookie || '');
  if(m) await run('DELETE FROM sessions WHERE token=?', m[1]);
  res.setHeader('Set-Cookie','sid=; Path=/; Max-Age=0'); res.redirect('/');
});
async function login(res, uid){
  const t = crypto.randomBytes(24).toString('hex');
  await run('INSERT INTO sessions(token,user_id) VALUES(?,?)', t, uid);
  res.setHeader('Set-Cookie', `sid=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);
}
function authForm(mode, err){
  const errs = {1:'البيانات ناقصة أو غلط',2:'هذا الإيميل مسجل من قبل',3:'هذا الحساب محظور'};
  return `<div class="panel formp"><h2>${mode==='login'?'تسجيل الدخول':'إنشاء حساب جديد'}</h2>
  ${err?`<div class="err">${errs[err]||'خطأ'}</div>`:''}
  <form method="post" action="/${mode}">
    ${mode==='register'?`<label>الاسم<input name="name" required></label>
    <label>رقم الهاتف (واتساب)<input name="phone" placeholder="+90…"></label>
    <label>المدينة<select name="city">${CITIES.filter(c=>c!=='الكل').map(c=>`<option>${c}</option>`).join('')}</select></label>`:''}
    <label>الإيميل<input name="email" type="email" required></label>
    <label>كلمة السر<input name="password" type="password" required minlength="6"></label>
    <button class="btn primary block">${mode==='login'?'دخول':'إنشاء الحساب'}</button>
  </form>
  ${mode==='login'?'<p class="muted">ما عندك حساب؟ <a href="/register">سجّل هون</a></p>':'<p class="muted">عندك حساب؟ <a href="/login">ادخل</a></p>'}
  </div>`;
}

/* ---------- Account / verification ---------- */
app.get('/account', async (req,res)=>{
  if(needAuth(req,res)) return;
  const u = req.user;
  const mine = await all('SELECT * FROM listings WHERE user_id=? ORDER BY id DESC', u.id);
  const v = await get('SELECT * FROM verifications WHERE user_id=? ORDER BY id DESC LIMIT 1', u.id);
  const r = await ratingOf(u.id);
  const body = `<h2 class="sect">حسابي</h2>
  <div class="panel">
    <b>${esc(u.name)}</b> ${u.verified?'<span class="vbadge">✔ موثّق</span>':''} · ${esc(u.email)} · ${esc(u.city||'')}<br>
    <span class="stars">${stars(r.avg)}</span> <span class="muted">${r.count} تقييم</span>
    <div style="margin-top:10px">
    ${u.verified ? '<span class="ok">حسابك موثّق ✔</span>'
      : v && v.status==='pending' ? '<span class="note">طلب التوثيق قيد المراجعة من الإدارة…</span>'
      : `<form method="post" action="/verify" class="vform">
          <b>وثّق حسابك</b> <span class="muted">(يكسب ثقة المشترين)</span><br>
          <input name="full_name" placeholder="الاسم الكامل كما في الكيملك/الإقامة" required>
          <input name="id_number" placeholder="رقم الكيملك / الإقامة" required>
          <button class="btn ghost sm">إرسال طلب توثيق</button>
        </form>`}
    </div>
  </div>
  <h3 class="sect">إعلاناتي (${mine.length})</h3>
  <div class="grid">${await cards(mine) || '<div class="panel">ما عندك إعلانات. <a href="/post">أضف أول إعلان</a></div>'}</div>`;
  res.send(layout('حسابي', req.user, body));
});
app.post('/verify', async (req,res)=>{
  if(needAuth(req,res)) return;
  await run('INSERT INTO verifications(user_id,full_name,id_number) VALUES(?,?,?)',
    req.user.id, req.body.full_name||'', req.body.id_number||'');
  res.redirect('/account');
});

/* ---------- Public profile ---------- */
app.get('/user/:id', async (req,res)=>{
  const u = await get('SELECT id,name,verified,city,created_at FROM users WHERE id=?', req.params.id);
  if(!u) return res.status(404).send(layout('غير موجود', req.user, '<div class="panel"><h2>المستخدم غير موجود</h2></div>'));
  const mine = await all('SELECT * FROM listings WHERE user_id=? AND status=? ORDER BY id DESC', u.id,'active');
  const r = await ratingOf(u.id);
  const rts = await all('SELECT ratings.*, users.name rn FROM ratings JOIN users ON users.id=ratings.rater_id WHERE rated_id=? ORDER BY ratings.id DESC LIMIT 10', u.id);
  const body = `<div class="panel seller xl"><div class="avatar big">${esc(u.name[0])}</div>
    <div><h2>${esc(u.name)} ${u.verified?'<span class="vbadge">✔ موثّق</span>':''}</h2>
    <span class="stars">${stars(r.avg)}</span> <span class="muted">${r.count} تقييم</span><br>
    <span class="muted">📍 ${esc(u.city||'')} · عضو منذ ${esc(String(u.created_at).slice(0,10))}</span></div></div>
  <h3 class="sect">إعلانات ${esc(u.name)}</h3>
  <div class="grid">${await cards(mine) || '<div class="panel">لا إعلانات نشطة.</div>'}</div>
  <h3 class="sect">التقييمات</h3>
  ${rts.map(t=>`<div class="panel review"><b>${esc(t.rn)}</b> <span class="stars">${'★'.repeat(t.score)}</span><p>${esc(t.comment||'')}</p></div>`).join('') || '<div class="panel muted">لا تقييمات بعد.</div>'}`;
  res.send(layout(u.name, req.user, body));
});

/* ---------- Promote (paid feature) ---------- */
app.get('/listing/:id/promote', async (req,res)=>{
  if(needAuth(req,res)) return;
  const l = await get('SELECT * FROM listings WHERE id=?', req.params.id);
  if(!l || l.user_id !== req.user.id) return res.redirect('/');
  const pend = await get("SELECT id FROM promotions WHERE listing_id=? AND status='pending'", l.id);
  const body = `<div class="panel formp">
    <h2>⭐ ميّز إعلانك</h2>
    <p>الإعلان المميز يظهر <b>فوق كل الإعلانات</b> بالصفحة الرئيسية ونتائج البحث، وبيشوفه كل المسجلين بالموقع.</p>
    <ul class="perks"><li>ظهور أول بالرئيسية والبحث مع شارة ⭐ مميز</li><li>مشاهدات أكثر بـ 10 أضعاف</li><li>مدة التمييز: 7 أيام</li></ul>
    <div class="pricebox">50 ₺ <span class="muted">/ 7 أيام</span></div>
    ${pend ? '<div class="note">طلبك قيد المراجعة، رح يتواصل معك طلال لإتمام الدفع والتفعيل.</div>'
      : `<form method="post" action="/listing/${l.id}/promote"><button class="btn gold block">طلب التمييز — <b>"${esc(l.title.slice(0,40))}"</b></button></form>
         <p class="muted" style="margin-top:10px">بعد الطلب يتواصل معك صاحب المنصة (طلال محمد) واتساب لإتمام الدفع الرمزي وتفعيل الإعلان خلال دقائق.</p>`}
  </div>`;
  res.send(layout('ميّز إعلانك', req.user, body));
});
app.post('/listing/:id/promote', async (req,res)=>{
  if(needAuth(req,res)) return;
  const l = await get('SELECT * FROM listings WHERE id=?', req.params.id);
  if(!l || l.user_id !== req.user.id) return res.redirect('/');
  await run("INSERT INTO promotions(listing_id,user_id) SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM promotions WHERE listing_id=? AND status='pending')", l.id, req.user.id, l.id);
  res.redirect('/listing/'+l.id+'/promote');
});

/* ---------- Chat ---------- */
app.post('/listing/:id/contact', async (req,res)=>{
  if(needAuth(req,res)) return;
  const l = await get('SELECT * FROM listings WHERE id=?', req.params.id);
  if(!l) return res.redirect('/');
  await run('INSERT OR IGNORE INTO threads(listing_id,buyer_id) VALUES(?,?)', l.id, req.user.id);
  const t = await get('SELECT * FROM threads WHERE listing_id=? AND buyer_id=?', l.id, req.user.id);
  res.redirect('/thread/'+t.id);
});
app.get('/messages', async (req,res)=>{
  if(needAuth(req,res)) return;
  const rows = await all(`
    SELECT threads.*, listings.title lt, listings.user_id seller_id,
      (SELECT body FROM messages WHERE thread_id=threads.id ORDER BY id DESC LIMIT 1) lastmsg,
      (SELECT COUNT(*) FROM messages WHERE thread_id=threads.id) mc
    FROM threads JOIN listings ON listings.id=threads.listing_id
    WHERE threads.buyer_id=? OR listings.user_id=? ORDER BY threads.id DESC`, req.user.id, req.user.id);
  const parts = [];
  for(const t of rows){
    const other = await get('SELECT id,name,verified FROM users WHERE id=?', t.buyer_id===req.user.id? t.seller_id : t.buyer_id);
    parts.push(`<a class="panel thread" href="/thread/${t.id}">
      <div class="avatar">${esc(other.name[0])}</div>
      <div><b>${esc(other.name)}</b> ${other.verified?'<span class="vbadge">✔</span>':''} <span class="muted">· ${esc(t.lt)}</span><br>
      <span class="muted">${esc((t.lastmsg||'ابدأ المحادثة').slice(0,60))} (${t.mc})</span></div></a>`);
  }
  const body = `<h2 class="sect">رسائلي</h2>${parts.join('') || '<div class="panel">لا محادثات بعد.</div>'}`;
  res.send(layout('رسائلي', req.user, body));
});
app.get('/thread/:id', async (req,res)=>{
  if(needAuth(req,res)) return;
  const t = await get('SELECT * FROM threads WHERE id=?', req.params.id);
  if(!t) return res.redirect('/messages');
  const l = await get('SELECT * FROM listings WHERE id=?', t.listing_id);
  if(req.user.id !== t.buyer_id && req.user.id !== l.user_id) return res.redirect('/messages');
  const other = await get('SELECT id,name,verified FROM users WHERE id=?', req.user.id===t.buyer_id? l.user_id : t.buyer_id);
  const msgs = await all('SELECT * FROM messages WHERE thread_id=? ORDER BY id', t.id);
  const rated = await get('SELECT id FROM ratings WHERE rater_id=? AND thread_id=?', req.user.id, t.id);
  const body = `<div class="chatwrap">
  <div class="panel chathead">
    <div class="avatar">${esc(other.name[0])}</div>
    <div><b>${esc(other.name)}</b> ${other.verified?'<span class="vbadge">✔ موثّق</span>':''}<br>
    <a class="muted" href="/listing/${l.id}">${esc(l.title)} · ${l.price!=null? l.price+' ₺':''}</a></div>
  </div>
  <div class="chatbox" id="chatbox">
    ${msgs.map(m=>`<div class="msg ${m.sender_id===req.user.id?'me':''}"><div>${esc(m.body)}</div><span>${esc(String(m.created_at).slice(11,16))}</span></div>`).join('')}
  </div>
  <form class="chatform" method="post" action="/thread/${t.id}/message">
    <input name="body" autocomplete="off" required placeholder="اكتب رسالتك…">
    <button class="btn primary">إرسال</button>
  </form>
  <div class="panel ratebox">
    ${rated ? '<span class="ok">قيّمت هذه المحادثة ✔</span>' : `<b>قيّم ${esc(other.name)} بعد التعامل:</b>
    <form method="post" action="/thread/${t.id}/rate">
      <select name="score"><option value="5">★★★★★</option><option value="4">★★★★</option><option value="3">★★★</option><option value="2">★★</option><option value="1">★</option></select>
      <input name="comment" placeholder="كيف كان تعاملك معه؟">
      <button class="btn ghost sm">إرسال التقييم</button>
    </form>`}
  </div></div>`;
  res.send(layout('محادثة', req.user, body, { script: `var b=document.getElementById('chatbox'); if(b) b.scrollTop=b.scrollHeight; setTimeout(()=>location.reload(), 8000);` }));
});
app.post('/thread/:id/message', async (req,res)=>{
  if(needAuth(req,res)) return;
  const t = await get('SELECT * FROM threads WHERE id=?', req.params.id);
  if(!t) return res.redirect('/messages');
  const l = await get('SELECT * FROM listings WHERE id=?', t.listing_id);
  if(req.user.id !== t.buyer_id && req.user.id !== l.user_id) return res.redirect('/messages');
  if((req.body.body||'').trim()) await run('INSERT INTO messages(thread_id,sender_id,body) VALUES(?,?,?)', t.id, req.user.id, req.body.body.trim());
  res.redirect('/thread/'+t.id);
});
app.post('/thread/:id/rate', async (req,res)=>{
  if(needAuth(req,res)) return;
  const t = await get('SELECT * FROM threads WHERE id=?', req.params.id);
  if(!t) return res.redirect('/messages');
  const l = await get('SELECT * FROM listings WHERE id=?', t.listing_id);
  if(req.user.id !== t.buyer_id && req.user.id !== l.user_id) return res.redirect('/messages');
  const other = req.user.id===t.buyer_id? l.user_id : t.buyer_id;
  await run('INSERT OR IGNORE INTO ratings(rater_id,rated_id,thread_id,score,comment) VALUES(?,?,?,?,?)',
    req.user.id, other, t.id, Math.max(1,Math.min(5,Number(req.body.score)||5)), (req.body.comment||'').slice(0,300));
  res.redirect('/thread/'+t.id);
});

/* ---------- Admin ---------- */
app.get('/admin', async (req,res)=>{
  if(needAdmin(req,res)) return;
  const tab = req.query.tab || 'dash';
  const nU = (await get('SELECT COUNT(*) c FROM users')).c;
  const nL = (await get('SELECT COUNT(*) c FROM listings')).c;
  const nM = (await get('SELECT COUNT(*) c FROM messages')).c;
  const pendV = await all("SELECT * FROM verifications WHERE status='pending'");
  const pendP = await all("SELECT promotions.*, listings.title lt, users.name un, users.phone up FROM promotions JOIN listings ON listings.id=promotions.listing_id JOIN users ON users.id=promotions.user_id WHERE promotions.status='pending'");
  let inner = '';
  if(tab==='dash'){
    const latest = await all('SELECT listings.*, users.name un FROM listings JOIN users ON users.id=listings.user_id ORDER BY listings.id DESC LIMIT 8');
    inner = `<div class="kpis">
      <div class="kpi"><b>${nU}</b>مستخدم</div><div class="kpi"><b>${nL}</b>إعلان</div>
      <div class="kpi"><b>${nM}</b>رسالة</div><div class="kpi warn"><b>${pendV.length}</b>طلب توثيق معلّق</div>
      <div class="kpi gold-k"><b>${pendP.length}</b>طلب تمييز معلّق</div></div>
    <h3 class="sect">أحدث الإعلانات</h3>
    <table class="tbl"><tr><th>الإعلان</th><th>الناشر</th><th>المدينة</th><th>السعر</th><th></th></tr>
    ${latest.map(l=>`<tr><td><a href="/listing/${l.id}">${esc(l.title)}</a></td><td>${esc(l.un)}</td><td>${esc(l.city)}</td><td>${l.price??'-'} ₺</td>
      <td><form method="post" action="/admin/listing/${l.id}/delete" onsubmit="return confirm('حذف الإعلان؟')"><button class="btn danger sm">حذف</button></form></td></tr>`).join('')}</table>`;
  } else if(tab==='users'){
    const us = await all('SELECT * FROM users ORDER BY id DESC');
    inner = `<table class="tbl"><tr><th>#</th><th>الاسم</th><th>الإيميل</th><th>المدينة</th><th>الحالة</th><th></th></tr>
    ${us.map(u=>`<tr><td>${u.id}</td><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${esc(u.city||'')}</td>
      <td>${u.banned?'<span class="danger-t">محظور</span>':u.verified?'<span class="vbadge">✔ موثّق</span>':u.role==='admin'?'🛡️ إدمن':'عادي'}</td>
      <td>${u.role!=='admin'?`<form method="post" action="/admin/user/${u.id}/${u.banned?'unban':'ban'}"><button class="btn ${u.banned?'ghost':'danger'} sm">${u.banned?'فك الحظر':'حظر'}</button></form>`:''}</td></tr>`).join('')}</table>`;
  } else if(tab==='verify'){
    const rows = [];
    for(const v of pendV){
      const u = await get('SELECT name,email FROM users WHERE id=?', v.user_id);
      rows.push(`<div class="panel vrow"><div><b>${esc(v.full_name)}</b> · كيملك/إقامة: <code>${esc(v.id_number)}</code><br>
      <span class="muted">الحساب: ${esc(u.name)} (${esc(u.email)}) · ${esc(v.created_at)}</span></div>
      <div class="rowbtns">
        <form method="post" action="/admin/verify/${v.id}/approve"><button class="btn primary sm">قبول ✔</button></form>
        <form method="post" action="/admin/verify/${v.id}/reject"><button class="btn danger sm">رفض ✖</button></form>
      </div></div>`);
    }
    inner = `<h3 class="sect">طلبات التوثيق المعلّقة (${pendV.length})</h3>${rows.join('') || '<div class="panel muted">لا طلبات معلّقة.</div>'}`;
  } else if(tab==='promo'){
    const featured = await all('SELECT listings.*, users.name un FROM listings JOIN users ON users.id=listings.user_id WHERE featured=1 ORDER BY listings.id DESC');
    inner = `<h3 class="sect">طلبات التمييز المعلّقة (${pendP.length})</h3>
    ${pendP.map(p=>`<div class="panel vrow"><div>⭐ <b>${esc(p.lt)}</b><br><span class="muted">الناشر: ${esc(p.un)} · ${esc(p.up||'بدون هاتف')} · ${esc(p.created_at)}</span></div>
      <div class="rowbtns">
        <form method="post" action="/admin/promo/${p.id}/approve"><button class="btn primary sm">تفعيل ✔ (تم الدفع)</button></form>
        <form method="post" action="/admin/promo/${p.id}/reject"><button class="btn danger sm">رفض</button></form>
      </div></div>`).join('') || '<div class="panel muted">لا طلبات معلّقة.</div>'}
    <h3 class="sect">الإعلانات المميزة حالياً (${featured.length})</h3>
    ${featured.map(l=>`<div class="panel vrow"><div>⭐ <a href="/listing/${l.id}"><b>${esc(l.title)}</b></a> <span class="muted">· ${esc(l.un)} · ${esc(l.city)}</span></div>
      <form method="post" action="/admin/listing/${l.id}/unfeature"><button class="btn ghost sm">إيقاف التمييز</button></form></div>`).join('') || '<div class="panel muted">لا إعلانات مميزة حالياً.</div>'}`;
  } else if(tab==='listings'){
    const ls = await all('SELECT listings.*, users.name un FROM listings JOIN users ON users.id=listings.user_id ORDER BY listings.id DESC');
    inner = `<table class="tbl"><tr><th>#</th><th>الإعلان</th><th>الناشر</th><th>القسم</th><th>الحالة</th><th></th></tr>
    ${ls.map(l=>`<tr><td>${l.id}</td><td><a href="/listing/${l.id}">${esc(l.title)}</a></td><td>${esc(l.un)}</td><td>${esc(l.category)}</td><td>${l.status==='active'?'نشط':'محذوف'}</td>
      <td>${l.status==='active'?`<form method="post" action="/admin/listing/${l.id}/delete"><button class="btn danger sm">حذف</button></form>`:''}</td></tr>`).join('')}</table>`;
  }
  const tabs = [['dash','اللوحة'],['users','المستخدمون'],['verify','التوثيق'+(pendV.length?` (${pendV.length})`:'')],['promo','الترويج ⭐'+(pendP.length?` (${pendP.length})`:'')],['listings','الإعلانات']];
  const body = `<h2 class="sect">🛡️ لوحة تحكم الإدارة</h2>
  <div class="tabs">${tabs.map(([k,n])=>`<a class="${k===tab?'on':''}" href="/admin?tab=${k}">${n}</a>`).join('')}</div>
  <div class="panel">${inner}</div>`;
  res.send(layout('الإدارة', req.user, body));
});
app.post('/admin/verify/:id/approve', async (req,res)=>{
  if(needAdmin(req,res)) return;
  const v = await get('SELECT * FROM verifications WHERE id=?', req.params.id);
  if(v){ await run("UPDATE verifications SET status='approved' WHERE id=?", v.id); await run('UPDATE users SET verified=1 WHERE id=?', v.user_id); }
  res.redirect('/admin?tab=verify');
});
app.post('/admin/verify/:id/reject', async (req,res)=>{
  if(needAdmin(req,res)) return;
  await run("UPDATE verifications SET status='rejected' WHERE id=?", req.params.id);
  res.redirect('/admin?tab=verify');
});
app.post('/admin/user/:id/ban', async (req,res)=>{ if(needAdmin(req,res)) return; await run('UPDATE users SET banned=1 WHERE id=?', req.params.id); res.redirect('/admin?tab=users'); });
app.post('/admin/user/:id/unban', async (req,res)=>{ if(needAdmin(req,res)) return; await run('UPDATE users SET banned=0 WHERE id=?', req.params.id); res.redirect('/admin?tab=users'); });
app.post('/admin/listing/:id/delete', async (req,res)=>{ if(needAdmin(req,res)) return; await run("UPDATE listings SET status='deleted' WHERE id=?", req.params.id); res.redirect(req.headers.referer||'/admin?tab=listings'); });
app.post('/admin/promo/:id/approve', async (req,res)=>{
  if(needAdmin(req,res)) return;
  const p = await get('SELECT * FROM promotions WHERE id=?', req.params.id);
  if(p){ await run("UPDATE promotions SET status='approved' WHERE id=?", p.id); await run('UPDATE listings SET featured=1 WHERE id=?', p.listing_id); }
  res.redirect('/admin?tab=promo');
});
app.post('/admin/promo/:id/reject', async (req,res)=>{ if(needAdmin(req,res)) return; await run("UPDATE promotions SET status='rejected' WHERE id=?", req.params.id); res.redirect('/admin?tab=promo'); });
app.post('/admin/listing/:id/unfeature', async (req,res)=>{ if(needAdmin(req,res)) return; await run('UPDATE listings SET featured=0 WHERE id=?', req.params.id); res.redirect('/admin?tab=promo'); });

/* ---------- Seed ---------- */
function svgImg(text, c1, c2, icon){
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="800" height="600" fill="url(#g)"/><text x="400" y="270" font-size="120" text-anchor="middle">${icon}</text><text x="400" y="400" font-size="44" font-family="sans-serif" fill="#fff" text-anchor="middle" font-weight="bold">${text}</text></svg>`);
}
async function seed(){
  if((await get('SELECT COUNT(*) c FROM users')).c > 0) return;
  const salt = crypto.randomBytes(16).toString('hex');
  const adminPass = process.env.ADMIN_PASS || crypto.randomBytes(6).toString('hex');
  await run('INSERT INTO users(name,email,phone,pass_hash,salt,role,verified,city) VALUES(?,?,?,?,?,?,?,?)',
    'طلال محمد','admin@sooqna.app','+905319138754',hashPass(adminPass,salt),salt,'admin',1,'إسطنبول');
  try{ fs.writeFileSync(path.join(ROOT,'ADMIN.txt'), 'admin@sooqna.app / '+adminPass+'\n'); }catch(e){}

  const mkUser = async (name,email,city,verified)=>{
    const s = crypto.randomBytes(16).toString('hex');
    const r = await run('INSERT INTO users(name,email,pass_hash,salt,verified,city) VALUES(?,?,?,?,?,?)',
      name,email,hashPass('demo1234',s),s,verified,city);
    return Number(r.lastInsertRowid);
  };
  const ahmed = await mkUser('أحمد الحموي','ahmed@demo.com','إسطنبول',1);
  const sara  = await mkUser('سارة العبدالله','sara@demo.com','غازي عنتاب',1);
  const omar  = await mkUser('عمر الشامي','omar@demo.com','بورصة',0);

  const mkListing = async (uid,title,desc,price,cat,city,icon,c1,c2)=>{
    const r = await run('INSERT INTO listings(user_id,title,description,price,category,city) VALUES(?,?,?,?,?,?)',
      uid,title,desc,price,cat,city);
    const id = Number(r.lastInsertRowid);
    await run('INSERT INTO images(listing_id,mime,data) VALUES(?,?,?)', id, 'image/svg+xml', svgImg(title.slice(0,26), c1, c2, icon));
    return id;
  };
  const l1 = await mkListing(ahmed,'iPhone 13 بحالة ممتازة','آيفون 13 ذاكرة 128، بطارية 89%، مع العلبة والكفالة. استعمال شخصي خفيف، بدون خدوش. التسليم يد بيد بإسطنبول أو شحن لكل تركيا.',24500,'هواتف','إسطنبول','📱','#0f766e','#14b8a6');
  const l2 = await mkListing(sara,'غرفة نوم تركية كاملة','غرفة نوم خشب زان: سرير + خزانة 6 أبواب + كومودينو. استعمال سنة وحدة، البيع بسبب السفر.',18000,'أثاث ومنزل','غازي عنتاب','🛋️','#7c2d12','#ea580c');
  const l3 = await mkListing(ahmed,'توصيل ونقل أثاث داخل إسطنبول','خدمة نقل أثاث وتوصيل مشتريات داخل إسطنبول بسيارة فان. أسعار مناسبة للسوريين والتعامل بالعربي.',500,'خدمات','إسطنبول','🛠️','#1e3a8a','#3b82f6');
  const l4 = await mkListing(omar,'لابتوب Lenovo للدراسة','لابتوب لينوفو i5 جيل عاشر، رام 16، SSD 512. منيح للجامعة والشغل أونلاين.',11000,'إلكترونيات','بورصة','💻','#4a044e','#a855f7');
  const l5 = await mkListing(sara,'فساتين أطفال جديدة بالجملة','فساتين أطفال قياسات 2-8 سنوات، جودة ممتازة، السعر للقطعة ويوجد خصم للجملة.',150,'ملابس','غازي عنتاب','👕','#831843','#ec4899');
  const l6 = await mkListing(omar,'سيارة Fiat Egea 2018','فيات إيجيا 2018 ديزل، ماشية 120 ألف، صيانة وكالة، بدون حوادث مسجلة.',485000,'سيارات','بورصة','🚗','#064e3b','#10b981');
  await run('UPDATE listings SET featured=1 WHERE id=?', l1);
  await run("INSERT INTO promotions(listing_id,user_id,status) VALUES(?,?,'approved')", l1, ahmed);
  await run('INSERT INTO promotions(listing_id,user_id) VALUES(?,?)', l4, omar);

  await run('INSERT INTO threads(listing_id,buyer_id) VALUES(?,?)', l1, omar);
  const t1 = (await get('SELECT id FROM threads WHERE listing_id=? AND buyer_id=?', l1, omar)).id;
  const msg = (sid,b)=>run('INSERT INTO messages(thread_id,sender_id,body) VALUES(?,?,?)', t1, sid, b);
  await msg(omar,'السلام عليكم أخي، الجهاز متوفر؟');
  await msg(ahmed,'وعليكم السلام، اي متوفر. بحالته ما في ولا خدش.');
  await msg(omar,'ممتاز. بسعر 24000 بتتنازل؟');
  await msg(ahmed,'آخر سعر 24000 مع كفر وحماية هدية. متى بتقدر تجي تشوفو؟');
  await msg(omar,'بكرا المسا بمنطقة الفاتح منيح؟');
  await run('INSERT INTO ratings(rater_id,rated_id,thread_id,score,comment) VALUES(?,?,?,?,?)',
    omar,ahmed,t1,5,'تعامل راقي والجهاز مثل الوصف تماماً، أنصح فيه.');
  await run('INSERT INTO verifications(user_id,full_name,id_number) VALUES(?,?,?)', omar,'عمر محمد الشامي','99*******48');
  console.log('seeded.');
}

/* ---------- Boot ---------- */
(async ()=>{
  try{
    await db.batch(SCHEMA.map(sql=>({ sql, args: [] })), 'write');
    await seed();
    const PORT = process.env.PORT || 3000;
    app.listen(PORT, ()=>console.log('sooqna on http://localhost:'+PORT+' (db: '+(process.env.TURSO_DB_URL?'turso':'local file')+')'));
  }catch(e){ console.error('BOOT FAILED', e); process.exit(1); }
})();
