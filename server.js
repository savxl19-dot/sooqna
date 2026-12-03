/* سوقنا — marketplace for Syrians in Turkey (Turso/libSQL persistent edition, v2: PWA + pro design + seller details) */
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
`CREATE TABLE IF NOT EXISTS comments(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL, user_id INTEGER NOT NULL, body TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')))`,
`CREATE TABLE IF NOT EXISTS offers(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL, listing_id INTEGER NOT NULL, buyer_id INTEGER NOT NULL,
  amount REAL NOT NULL, status TEXT DEFAULT 'pending', counter_amount REAL,
  created_at TEXT DEFAULT (datetime('now')))`,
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
function starSmall(r){ return r.avg==null ? '<span class="muted">بائع جديد</span>' : `<span class="st">★ ${r.avg}</span> <span class="muted">(${r.count} تقييم)</span>`; }
function featuredBadge(l){ return l.featured ? '<span class="fbadge">⭐ مميز</span>' : ''; }
function waDigits(p){ let d = String(p||'').replace(/\D/g,''); if(d.startsWith('00')) d = d.slice(2); if(d.startsWith('0')) d = '90'+d.slice(1); return d; }

const CSS = `*{box-sizing:border-box;margin:0;padding:0}
:root{--bg:#05070f;--bg2:#0a0f1e;--card:rgba(255,255,255,.045);--card2:rgba(255,255,255,.07);--line:rgba(255,255,255,.09);--line2:rgba(34,211,238,.35);--ink:#eef2ff;--mut:#8b93b0;--t1:#22d3ee;--t2:#8b5cf6;--t3:#06b6d4;--gold:#fbbf24;--gold2:#f59e0b;--wa:#22c55e;--danger:#f87171;--ok:#34d399;--rad:20px;--rad2:26px;--sh:0 2px 10px rgba(0,0,0,.35);--sh2:0 14px 44px rgba(0,0,0,.5),0 0 0 1px rgba(34,211,238,.12);--glow:0 6px 24px rgba(34,211,238,.35)}
html{scroll-behavior:smooth}
body{font-family:'Cairo',system-ui,sans-serif;background:var(--bg);color:var(--ink);direction:rtl;line-height:1.65;-webkit-font-smoothing:antialiased;overflow-x:hidden}
body:before{content:'';position:fixed;inset:0;z-index:-2;background:radial-gradient(900px 500px at 85% -5%,rgba(139,92,246,.16),transparent 60%),radial-gradient(800px 480px at 5% 15%,rgba(34,211,238,.13),transparent 60%),radial-gradient(700px 600px at 50% 110%,rgba(6,182,212,.09),transparent 60%),var(--bg)}
body:after{content:'';position:fixed;inset:0;z-index:-1;pointer-events:none;background-image:linear-gradient(rgba(255,255,255,.025) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.025) 1px,transparent 1px);background-size:44px 44px;mask-image:radial-gradient(ellipse 90% 60% at 50% 0%,#000 30%,transparent 75%)}
body:after{background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80' viewBox='0 0 80 80' fill='none' stroke='#22d3ee' stroke-opacity='.10' stroke-width='1'%3E%3Cpath d='M40 6l8 14 14-8-2 16 16 4-12 11 12 11-16 4 2 16-14-8-8 14-8-14-14 8 2-16-16-4 12-11-12-11 16-4-2-16 14 8z'/%3E%3Ccircle cx='40' cy='40' r='7'/%3E%3C/svg%3E"),linear-gradient(rgba(255,255,255,.02) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.02) 1px,transparent 1px);background-size:80px 80px,44px 44px,44px 44px}
.hero:after{content:'';position:absolute;left:0;right:0;bottom:0;height:150px;z-index:0;background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 800 140' preserveAspectRatio='xMidYMax slice'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='0' y2='1'%3E%3Cstop offset='0' stop-color='#22d3ee' stop-opacity='.35'/%3E%3Cstop offset='1' stop-color='#8b5cf6' stop-opacity='.05'/%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath fill='url(#g)' d='M0 140V108h40V92h14V70h6V92h14v16h30V96q28-44 56 0v12h20V60h5l-3-18 3 18h5v48h26V98h24V82q36-54 72 0v26h22V48h6V28l3-14 3 14v20h6v60h28V94h40v14h24q30-58 60 0v-10h26V76h6V50h6v26h6v22h28V86h34v22h18V64h5l-3-16 3 16h5v44h30V92q26-40 52 0v16h36V100h40v8h30V88h26v20h40v32z'/%3E%3C/svg%3E") bottom center/cover no-repeat;opacity:.6;pointer-events:none}.hero>*{z-index:1}
a{color:var(--t1);text-decoration:none}
::selection{background:rgba(34,211,238,.3)}
.container{max-width:1100px;margin:0 auto;padding:0 16px}
.topbar{background:rgba(5,7,15,.72);backdrop-filter:blur(18px) saturate(1.4);-webkit-backdrop-filter:blur(18px) saturate(1.4);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:50}
.topbar .row{display:flex;align-items:center;gap:14px;padding:10px 16px;flex-wrap:wrap}
.logo{font-size:27px;font-weight:900;color:var(--ink);letter-spacing:-.5px}
.logo span{background:linear-gradient(120deg,var(--t1),var(--t2));-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 0 14px rgba(34,211,238,.45))}
.topbar nav{display:flex;align-items:center;gap:14px;margin-inline-start:auto;font-size:14.5px;font-weight:600;flex-wrap:wrap}
.topbar nav a{color:var(--ink);opacity:.85;transition:.15s}
.topbar nav a:hover{opacity:1;color:var(--t1)}
.navlink{transition:.15s}
.admin-link{color:var(--gold)!important}
.hsearch{flex:1;min-width:170px;max-width:430px}
.hsearch input,.bigsearch input,.filters input,.chatform input,form input,form select,form textarea{width:100%;padding:12px 16px;border:1px solid var(--line);border-radius:14px;font-family:inherit;font-size:14.5px;background:rgba(255,255,255,.05);color:var(--ink);transition:.2s}
.hsearch input::placeholder,form input::placeholder,form textarea::placeholder,.bigsearch input::placeholder{color:var(--mut)}
.hsearch input:focus,.bigsearch input:focus,form input:focus,form select:focus,form textarea:focus{outline:none;border-color:var(--t1);box-shadow:0 0 0 3px rgba(34,211,238,.18),0 0 18px rgba(34,211,238,.12);background:rgba(255,255,255,.07)}
form select option{background:var(--bg2);color:var(--ink)}
.hsearch input{border-radius:999px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid var(--line);cursor:pointer;font-family:inherit;font-weight:800;border-radius:14px;padding:11px 22px;font-size:15px;transition:.2s;color:var(--ink);background:var(--card2)}
.btn:hover{transform:translateY(-1px);border-color:var(--line2)}
.btn.primary{background:linear-gradient(120deg,var(--t3),var(--t2));color:#fff;border:none;box-shadow:var(--glow)}
.btn.primary:hover{box-shadow:0 8px 30px rgba(34,211,238,.5)}
.btn.ghost{background:transparent;border:1.5px solid var(--t1);color:var(--t1)}
.btn.ghost:hover{background:rgba(34,211,238,.1)}
.btn.danger{background:rgba(248,113,113,.15);border:1px solid rgba(248,113,113,.4);color:var(--danger)}
.btn.wa{background:linear-gradient(120deg,#16a34a,#22c55e);color:#fff;border:none;box-shadow:0 6px 22px rgba(34,197,94,.35)}
.btn.gold{background:linear-gradient(120deg,var(--gold2),var(--gold));color:#1a1207;border:none;box-shadow:0 6px 22px rgba(251,191,36,.3)}
.btn.dark{background:var(--card2);border:1px solid var(--line);color:var(--ink)}
.btn.sm{padding:7px 15px;font-size:13.5px;border-radius:11px}
.btn.block{width:100%;margin-top:12px}
.hero{background:linear-gradient(165deg,rgba(139,92,246,.14) 0%,rgba(6,182,212,.1) 50%,transparent 100%);border-bottom:1px solid var(--line);margin:0 -16px;padding:56px 20px 44px;text-align:center;color:var(--ink);position:relative;overflow:hidden}
.hero:before{content:'';position:absolute;inset:0;background:radial-gradient(600px 320px at 85% 0%,rgba(139,92,246,.22),transparent),radial-gradient(520px 280px at 8% 95%,rgba(34,211,238,.16),transparent);animation:aurora 9s ease-in-out infinite alternate}
@keyframes aurora{from{opacity:.7;transform:translateY(0)}to{opacity:1;transform:translateY(-10px)}}
.hero>*{position:relative}
.hero h1{font-size:38px;font-weight:900;line-height:1.35}
.hero h1 span{background:linear-gradient(120deg,var(--t1),var(--t2));-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 0 20px rgba(34,211,238,.4))}
.hero p{color:var(--mut);margin:14px auto 26px;font-size:17px;max-width:560px}
.bigsearch{display:flex;gap:10px;max-width:660px;margin:0 auto;background:rgba(255,255,255,.05);backdrop-filter:blur(14px);border:1px solid var(--line);padding:10px;border-radius:20px;box-shadow:0 16px 50px rgba(0,0,0,.45)}
.bigsearch input{flex:2;min-width:180px;border:none;background:transparent}
.bigsearch input:focus{box-shadow:none;background:transparent}
.bigsearch select{flex:1;min-width:110px;border:none;background:rgba(255,255,255,.06);border-radius:12px;font-family:inherit;padding:11px;font-size:14.5px;color:var(--ink)}
.hero .stats{margin-top:22px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
.hero .stats span{background:rgba(255,255,255,.05);border:1px solid var(--line);border-radius:999px;padding:6px 17px;font-size:13.5px;color:var(--mut);backdrop-filter:blur(8px)}
.hero .stats b{color:var(--t1);font-size:15px}
.heroinstall{margin-top:20px}
.cats{display:flex;gap:10px;flex-wrap:wrap;margin:26px 0 6px}
.cat{background:var(--card);border:1px solid var(--line);border-radius:15px;padding:10px 17px;font-size:14px;font-weight:700;color:var(--ink);display:flex;align-items:center;gap:8px;box-shadow:var(--sh);transition:.2s;backdrop-filter:blur(8px)}
.cat:hover{transform:translateY(-2px);border-color:var(--line2);box-shadow:0 6px 22px rgba(34,211,238,.15)}
.cat span{font-size:19px}
.sect{margin:30px 0 14px;font-size:21px;font-weight:900;display:flex;align-items:center;gap:10px}
.sect:before{content:'';width:5px;height:22px;border-radius:4px;background:linear-gradient(180deg,var(--t1),var(--t2));box-shadow:0 0 12px rgba(34,211,238,.5)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:18px;margin-bottom:34px}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--rad);overflow:hidden;color:var(--ink);transition:.22s;display:block;box-shadow:var(--sh);backdrop-filter:blur(10px)}
.card:hover{transform:translateY(-5px);box-shadow:var(--sh2);border-color:var(--line2)}
.thumb{height:175px;background:linear-gradient(135deg,rgba(139,92,246,.12),rgba(34,211,238,.1));display:flex;align-items:center;justify-content:center;overflow:hidden;position:relative}
.thumb img{width:100%;height:100%;object-fit:cover}
.noimg{font-size:52px;opacity:.85;filter:drop-shadow(0 4px 14px rgba(34,211,238,.3))}
.noimg.big{font-size:74px}
.big{font-size:40px}
.pricechip{position:absolute;bottom:10px;inset-inline-start:10px;background:rgba(5,7,15,.78);border:1px solid rgba(34,211,238,.3);color:var(--t1);font-weight:800;font-size:14px;padding:4px 13px;border-radius:999px;backdrop-filter:blur(6px)}
.fbadge{position:absolute;top:10px;inset-inline-end:10px;background:linear-gradient(120deg,var(--gold2),var(--gold));color:#1a1207;font-weight:800;font-size:12.5px;padding:3px 12px;border-radius:999px;box-shadow:0 4px 14px rgba(251,191,36,.4)}
.cbody{padding:14px 16px 16px}
.ctitle{font-weight:800;font-size:15.5px;margin-bottom:6px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.cmeta{color:var(--mut);font-size:13px}
.csell{display:flex;align-items:center;gap:7px;margin-top:10px;padding-top:10px;border-top:1px solid var(--line);font-size:13px;color:var(--mut)}
.csell .avatar{width:26px;height:26px;font-size:13px}
.csell .stars{font-size:12px}
.avatar{width:44px;height:44px;border-radius:50%;background:linear-gradient(135deg,var(--t3),var(--t2));color:#fff;font-weight:900;font-size:20px;display:flex;align-items:center;justify-content:center;flex-shrink:0;box-shadow:0 0 0 2px rgba(34,211,238,.25),0 4px 14px rgba(139,92,246,.3)}
.vbadge{display:inline-block;background:rgba(34,211,238,.12);border:1px solid rgba(34,211,238,.4);color:var(--t1);font-size:11.5px;font-weight:800;padding:1px 9px;border-radius:999px;vertical-align:middle}
.stars{color:var(--gold);letter-spacing:1px}
.panel{background:var(--card);border:1px solid var(--line);border-radius:var(--rad);padding:20px;box-shadow:var(--sh);backdrop-filter:blur(10px);margin-bottom:16px}
.detail{display:grid;grid-template-columns:1.35fr 1fr;gap:20px;margin-top:22px}
@media(max-width:820px){.detail{grid-template-columns:1fr}}
.gallery{background:var(--card);border:1px solid var(--line);border-radius:var(--rad);overflow:hidden;margin-bottom:16px;display:flex;flex-wrap:wrap;gap:8px;padding:8px}
.gallery .main{width:100%;height:340px;object-fit:cover;border-radius:14px;background:rgba(255,255,255,.03)}
.thumbi{width:72px;height:56px;object-fit:cover;border-radius:10px;cursor:pointer;opacity:.55;border:2px solid transparent;transition:.2s}
.thumbi.on,.thumbi:hover{opacity:1;border-color:var(--t1)}
.gallery .noimg{width:100%;height:300px;display:flex;align-items:center;justify-content:center}
.cprice{color:var(--t1);font-weight:900;font-size:21px}
.cprice.xl{font-size:30px;filter:drop-shadow(0 0 16px rgba(34,211,238,.35))}
.ltitle{font-size:25px;font-weight:900;margin:8px 0 4px}
.desc{white-space:pre-wrap;color:#c4cadd;font-size:15px}
.seller{display:flex;align-items:center;gap:12px;color:var(--ink);margin-bottom:6px}
.seller:hover{color:var(--t1)}
.sellactions{margin-top:14px;display:flex;flex-direction:column;gap:10px}
.phonerow{display:flex;align-items:center;gap:10px;background:rgba(255,255,255,.05);border:1px solid var(--line);border-radius:12px;padding:10px 14px;direction:ltr;justify-content:center;font-weight:800;font-size:16.5px;letter-spacing:.5px;color:var(--ink)}
.note{background:rgba(251,191,36,.07);border:1px solid rgba(251,191,36,.25);color:#fcd34d;border-radius:12px;padding:10px 14px;font-size:13.5px;margin-top:10px}
.ok{background:rgba(52,211,153,.1);border:1px solid rgba(52,211,153,.35);color:var(--ok);border-radius:12px;padding:10px 14px;font-size:14px;font-weight:700;margin-top:10px}
.err{background:rgba(248,113,113,.1);border:1px solid rgba(248,113,113,.4);color:var(--danger);border-radius:12px;padding:10px 14px;font-size:14px;margin:10px 0}
.warn{background:rgba(251,191,36,.07);border:1px solid rgba(251,191,36,.3);color:#fcd34d;border-radius:14px;padding:12px 16px;font-size:14px;margin-top:14px}
.safe{display:flex;gap:10px;align-items:flex-start}
.muted{color:var(--mut)}
.empty{text-align:center;padding:56px 20px;color:var(--mut)}
.empty .big{margin-bottom:12px}
.filters{display:flex;gap:10px;flex-wrap:wrap;margin:18px 0 6px}
.filters input,.filters select{flex:1;min-width:130px}
.formp{max-width:520px;margin:26px auto}
.formp h2{margin-bottom:16px;font-size:23px;font-weight:900}
form label{display:block;font-size:13.5px;font-weight:700;color:var(--mut);margin:13px 0 5px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px;margin:20px 0}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:var(--rad);padding:18px;text-align:center;backdrop-filter:blur(10px)}
.kpi b{display:block;font-size:28px;font-weight:900;background:linear-gradient(120deg,var(--t1),var(--t2));-webkit-background-clip:text;background-clip:text;color:transparent}
.kpi span{color:var(--mut);font-size:13px}
.tbl{width:100%;border-collapse:collapse;font-size:14px;margin-top:10px}
.tbl th{color:var(--mut);font-size:12.5px;text-align:right;padding:9px 10px;border-bottom:1px solid var(--line)}
.tbl td{padding:10px;border-bottom:1px solid rgba(255,255,255,.05);vertical-align:middle}
.tbl tr:hover td{background:rgba(255,255,255,.03)}
.tabs{display:flex;gap:8px;margin:18px 0;flex-wrap:wrap}
.tabs a{padding:8px 18px;border-radius:999px;font-size:14px;font-weight:700;color:var(--mut);border:1px solid var(--line);background:var(--card)}
.tabs a.on{background:linear-gradient(120deg,rgba(34,211,238,.18),rgba(139,92,246,.18));border-color:var(--line2);color:var(--ink)}
.row{display:flex;align-items:center;gap:12px}
.rowbtns{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
.st{display:inline-block;font-size:12px;font-weight:800;padding:2px 11px;border-radius:999px;border:1px solid var(--line);color:var(--mut)}
.st.on{color:var(--ok);border-color:rgba(52,211,153,.4);background:rgba(52,211,153,.08)}
.st.off{color:var(--danger);border-color:rgba(248,113,113,.4);background:rgba(248,113,113,.08)}
.chatwrap{max-width:760px;margin:20px auto}
.chathead{display:flex;align-items:center;gap:12px;margin-bottom:12px}
.chatbox{background:var(--card);border:1px solid var(--line);border-radius:var(--rad);padding:16px;height:52vh;overflow-y:auto;backdrop-filter:blur(10px)}
.msg{max-width:75%;margin-bottom:10px;padding:10px 15px;border-radius:16px;font-size:14.5px;background:rgba(255,255,255,.06);border:1px solid var(--line)}
.msg.me{margin-inline-start:auto;background:linear-gradient(120deg,rgba(6,182,212,.2),rgba(139,92,246,.2));border-color:rgba(34,211,238,.3)}
.msg .muted{font-size:11px;display:block;margin-top:3px}
.chatform{display:flex;gap:10px;margin-top:12px}
.thread{display:flex;align-items:center;gap:12px;padding:13px 16px;background:var(--card);border:1px solid var(--line);border-radius:16px;margin-bottom:10px;color:var(--ink);transition:.18s}
.thread:hover{border-color:var(--line2);transform:translateY(-1px)}
.thread b{font-size:15px}
.mavatar{width:42px;height:42px;border-radius:50%;background:linear-gradient(135deg,var(--t3),var(--t2));color:#fff;font-weight:900;display:flex;align-items:center;justify-content:center;flex-shrink:0}
.ratebox{display:flex;gap:6px;font-size:26px;margin:8px 0}
.ratebox button{background:none;border:none;cursor:pointer;color:var(--mut);transition:.15s;font-size:26px}
.ratebox button.on,.ratebox button:hover{color:var(--gold);transform:scale(1.15)}
.review{border-top:1px solid var(--line);padding:12px 0}
.vform{background:var(--card);border:1px dashed var(--line2);border-radius:var(--rad);padding:18px;margin:14px 0}
.vrow{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.perks{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:14px;margin:18px 0}
.perks .panel{margin:0;text-align:center}
.ic{font-size:34px;margin-bottom:8px;filter:drop-shadow(0 4px 12px rgba(34,211,238,.35))}
.pricebox{display:flex;align-items:center;gap:10px}
.gold-k{color:var(--gold)}
.danger-t{color:var(--danger)}
.bnav{display:none;position:fixed;bottom:12px;inset-inline:12px;z-index:60;background:rgba(10,15,30,.8);backdrop-filter:blur(20px) saturate(1.5);-webkit-backdrop-filter:blur(20px) saturate(1.5);border:1px solid var(--line);border-radius:24px;padding:8px 6px;box-shadow:0 12px 40px rgba(0,0,0,.55)}
.bnav a{flex:1;display:flex;flex-direction:column;align-items:center;gap:2px;color:var(--mut);font-size:11px;font-weight:700;padding:5px 0;border-radius:16px}
.bnav a.on{color:var(--t1)}
.bnav a svg{width:22px;height:22px}
.bnav .fab{width:52px;height:52px;margin-top:-26px;border-radius:50%;background:linear-gradient(135deg,var(--t3),var(--t2));color:#fff;font-size:26px;box-shadow:0 8px 26px rgba(34,211,238,.5),0 0 0 5px rgba(5,7,15,.9)}
@media(max-width:760px){.bnav{display:flex}.topbar nav .navlink{display:none}body{padding-bottom:86px}.hero h1{font-size:30px}}
.footer{border-top:1px solid var(--line);margin-top:44px;padding:34px 16px 40px;text-align:center;color:var(--mut);font-size:13.5px;background:linear-gradient(180deg,transparent,rgba(139,92,246,.05))}
.footer .logo{font-size:22px}
.footer .btn{margin-top:14px}
.toast{position:fixed;bottom:100px;left:50%;transform:translateX(-50%);background:rgba(10,15,30,.92);border:1px solid var(--line2);color:var(--ink);padding:11px 22px;border-radius:999px;font-size:14px;font-weight:700;z-index:99;box-shadow:0 8px 30px rgba(0,0,0,.5);backdrop-filter:blur(12px)}
img{max-width:100%}
input[type=file]{color:var(--mut)}
::-webkit-scrollbar{width:9px;height:9px}
::-webkit-scrollbar-thumb{background:rgba(255,255,255,.12);border-radius:99px}
::-webkit-scrollbar-thumb:hover{background:rgba(34,211,238,.35)}
.reels{scroll-snap-type:y mandatory;overflow-y:auto;height:calc(100dvh - 120px);border-radius:var(--rad);scrollbar-width:none}
.reels::-webkit-scrollbar{display:none}
.reel{position:relative;scroll-snap-align:start;height:calc(100dvh - 120px);border-radius:var(--rad);overflow:hidden;margin-bottom:10px;background:#000}
.rmedia{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
.rmedia video,.rmedia img{width:100%;height:100%;object-fit:contain;background:#000}
.rover{position:absolute;inset-inline:0;bottom:0;padding:18px 16px 20px;background:linear-gradient(0deg,rgba(0,0,0,.82),transparent);color:#fff}
.rprice{font-weight:900;font-size:22px;color:var(--t1);filter:drop-shadow(0 0 12px rgba(34,211,238,.5))}
.rtitle{font-weight:800;font-size:17px;margin:2px 0}
.rmeta{color:rgba(255,255,255,.75);font-size:13px}
.rbtns{margin-top:10px;display:flex;gap:8px}
.rhint{text-align:center;color:var(--mut);font-size:12.5px;margin-top:8px}
video.main{width:100%;max-height:340px;background:#000;border-radius:14px}
.offer{background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.35);border-radius:14px;padding:12px 15px;margin-bottom:12px;font-size:14.5px}
.offer.acc{background:rgba(52,211,153,.1);border-color:rgba(52,211,153,.4);color:var(--ok);font-size:15px}
.offer.dec{background:rgba(248,113,113,.08);border-color:rgba(248,113,113,.3);color:var(--danger)}
.cmnt{display:flex;gap:10px;align-items:flex-start;padding:10px 0;border-bottom:1px solid rgba(255,255,255,.05);font-size:14.5px}
.cmnt:last-of-type{border-bottom:none}
@media(max-width:760px){.reels,.reel{height:calc(100svh - 250px);min-height:380px}.rhint{display:none}.rover{padding-bottom:calc(112px + env(safe-area-inset-bottom))}.rbtns{flex-wrap:wrap}.rbtns .btn{flex:1 1 auto;justify-content:center}.rmeta{line-height:1.6}
.panel{overflow-x:auto}.tbl,.tbl tbody{display:block;width:100%}.tbl tr:has(th){display:none}.tbl tr{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;padding:11px 4px;border-bottom:1px solid rgba(255,255,255,.07)}.tbl td{display:inline-block;padding:0;border:0;font-size:14px;max-width:100%;overflow-wrap:anywhere}.tbl td form{display:inline}.tbl td .btn{margin:2px 0}.tabs{flex-wrap:nowrap;overflow-x:auto;gap:6px;scrollbar-width:none;padding-bottom:4px}.tabs a{white-space:nowrap;padding:7px 14px;font-size:13px;flex:0 0 auto}.sect{font-size:20px}}
@media(max-width:560px){.bigsearch{flex-wrap:wrap}.bigsearch input{flex:1 1 100%;min-width:0}.bigsearch select{flex:1 1 auto}.bigsearch .btn{flex:1 1 100%;margin-top:2px}}
body:before{background:radial-gradient(1.5px 1.5px at 20px 30px,rgba(255,255,255,.55),transparent 60%),radial-gradient(1px 1px at 120px 90px,rgba(255,255,255,.4),transparent 60%),radial-gradient(1.5px 1.5px at 210px 170px,rgba(103,232,249,.55),transparent 60%),radial-gradient(1px 1px at 270px 40px,rgba(255,255,255,.35),transparent 60%),radial-gradient(900px 520px at 88% -8%,rgba(139,92,246,.26),transparent 62%),radial-gradient(760px 520px at 4% 12%,rgba(34,211,238,.20),transparent 62%),radial-gradient(700px 520px at 60% 108%,rgba(236,72,153,.11),transparent 62%),linear-gradient(180deg,#060a18,#04060d);background-size:300px 220px,300px 220px,300px 220px,300px 220px,auto,auto,auto,auto}
.auth{position:relative;min-height:calc(100svh - 250px);display:grid;place-items:center;padding:22px 0 40px}
.auth .orb{position:absolute;border-radius:50%;filter:blur(46px);opacity:.55;pointer-events:none;will-change:transform}
.auth .o1{width:240px;height:240px;background:#8b5cf6;top:2%;right:6%;animation:fl1 14s ease-in-out infinite alternate}
.auth .o2{width:220px;height:220px;background:#22d3ee;bottom:4%;left:4%;animation:fl2 17s ease-in-out infinite alternate}
@keyframes fl1{to{transform:translate3d(-40px,50px,0) scale(1.12)}}
@keyframes fl2{to{transform:translate3d(50px,-40px,0) scale(1.15)}}
.acard{position:relative;width:100%;max-width:410px;padding:30px 26px 26px;border-radius:26px;background:linear-gradient(160deg,rgba(255,255,255,.075),rgba(255,255,255,.02));border:1px solid rgba(255,255,255,.12);backdrop-filter:blur(18px) saturate(1.4);-webkit-backdrop-filter:blur(18px) saturate(1.4);box-shadow:0 24px 70px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.12);animation:aIn .7s cubic-bezier(.2,.8,.2,1) both}
.acard:before{content:'';position:absolute;inset:-1px;border-radius:27px;padding:1px;background:linear-gradient(120deg,rgba(34,211,238,.9),rgba(139,92,246,.9),rgba(236,72,153,.6),rgba(34,211,238,.9));background-size:300% 300%;animation:bd 6s linear infinite;-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;opacity:.75;pointer-events:none}
@keyframes bd{to{background-position:300% 0}}
@keyframes aIn{from{opacity:0;transform:translateY(26px) scale(.97)}to{opacity:1;transform:none}}
@keyframes aUp{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
.acard .alogo{text-align:center;font-size:44px;font-weight:900;line-height:1.1;animation:aUp .6s .1s both}
.acard .alogo span{background:linear-gradient(120deg,var(--t1),var(--t2));-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 0 18px rgba(34,211,238,.45))}
.acard h2{text-align:center;font-size:21px;font-weight:900;margin:6px 0 2px;animation:aUp .6s .16s both}
.acard .asub{text-align:center;color:var(--mut);font-size:14px;margin-bottom:8px;animation:aUp .6s .2s both}
.acard form>*{animation:aUp .55s both}.acard form>*:nth-child(1){animation-delay:.24s}.acard form>*:nth-child(2){animation-delay:.3s}.acard form>*:nth-child(3){animation-delay:.36s}.acard form>*:nth-child(4){animation-delay:.42s}.acard form>*:nth-child(5){animation-delay:.48s}.acard form>*:nth-child(6){animation-delay:.54s}
.acard form label{margin:14px 0 6px}
.fld{position:relative;display:block}
.fld svg{position:absolute;inset-inline-start:14px;top:50%;width:19px;height:19px;margin-top:-9.5px;stroke:var(--mut);fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;transition:stroke .25s;pointer-events:none}
.fld input,.fld select{width:100%;padding-inline-start:44px!important;height:50px;border-radius:15px;background:rgba(5,8,18,.55);border:1px solid rgba(255,255,255,.1);transition:border-color .25s,box-shadow .25s,background .25s}
.fld input:focus,.fld select:focus{outline:none;border-color:rgba(34,211,238,.75);box-shadow:0 0 0 4px rgba(34,211,238,.13),0 0 24px rgba(34,211,238,.18);background:rgba(5,8,18,.8)}
.fld:focus-within svg{stroke:var(--t1)}
.fld .eye{position:absolute;inset-inline-end:8px;top:50%;margin-top:-18px;width:36px;height:36px;border:0;background:none;color:var(--mut);font-size:17px;cursor:pointer;border-radius:10px}
.fld.pw input{padding-inline-end:46px!important}
.acard .abtn{position:relative;overflow:hidden;width:100%;height:52px;margin-top:20px;border:0;border-radius:15px;font:inherit;font-size:16.5px;font-weight:900;color:#fff;cursor:pointer;background:linear-gradient(120deg,#06b6d4,#6366f1 55%,#a855f7);background-size:180% 100%;box-shadow:0 10px 30px rgba(99,102,241,.45);transition:transform .2s,box-shadow .25s,background-position .5s}
.acard .abtn:hover{background-position:100% 0;box-shadow:0 14px 38px rgba(99,102,241,.6)}.acard .abtn:active{transform:scale(.97)}
.acard .abtn:after{content:'';position:absolute;top:0;bottom:0;width:60px;left:-90px;background:linear-gradient(100deg,transparent,rgba(255,255,255,.4),transparent);transform:skewX(-20deg);animation:shn 3.6s 1.2s ease-in-out infinite}
@keyframes shn{0%,55%{left:-90px}100%{left:130%}}
.acard .aalt{text-align:center;color:var(--mut);font-size:14px;margin-top:18px}
.acard .aalt a{color:var(--t1);font-weight:800}
.acard .hint{color:var(--mut);font-size:12.5px;margin-top:5px}
@media(prefers-reduced-motion:reduce){.auth .orb,.acard,.acard:before,.acard *,.acard .abtn:after{animation:none!important}}
@media(max-width:560px){.auth .orb{filter:blur(36px);opacity:.4}.acard{padding:26px 20px 22px;border-radius:22px;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}.acard .alogo{font-size:38px}}
`;

/* ---------- PWA assets (icons inlined at build, meta token injected at deploy) ---------- */
const GOOGLE_SITE_VERIFICATION = '__GSC_TOKEN__';
const SITE_URL = process.env.SITE_URL || 'https://sooqna-9lxp.onrender.com';
const ICON192 = Buffer.from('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', 'base64');
const ICON512 = Buffer.from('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', 'base64');
const OGIMG = Buffer.from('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uq3UXRVrqt1F1BKipuouq3UXRViVW6glQSipJUEqLqt1FWJUEqCVUlS1WuoVbpdGlkVbpdBZFW6XQWRVul0FkVbpdBZFW6XQWRVul0FkVbpdBZFW6XQWRVul0FkVbpdBZFW6XQWRVul0FkVbpdBZFW6XQWRVul0FkVbpdBZFW6XQWRVul0FkVbpdBZFW6XQWRVul0FkVbpdBZFW6XQWRVul0FkVbpdBZFW6XQWRVul0FkVbpdBZFW6XQWRVul0FkVbpdBZFW6XQWRVul0FkVbpdBZFW6XQWRVul0FkVbpdBZFW6XQWRVul0FkVbpdBZFW6XQWRVul0FkVbpdBZFW6XQWRVul0FkVbpdBtF0uiL0PlF1N0RAul0RAul0RAul0RAul0RBF0uiIF1F0RFLqLoiCLpdEUVF1F0RFLqt0RBF0uiKKi6i6IioJUXRFFRdRdERUKLoiKi6i6IoqLqt0RFLqpKIoqLqLoiKi6i6IiqkqLoiioKi6Io0i6glERUEqpKIoqLqLoiKgqLoiiwhERFEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREH/9k=', 'base64');
const ICON512M = Buffer.from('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', 'base64');

const PWA_SCRIPT = `
if('serviceWorker' in navigator){window.addEventListener('load',function(){navigator.serviceWorker.register('/sw.js').catch(function(){})})}
var dP=null;
window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();dP=e;});
function installApp(){
  if(window.matchMedia('(display-mode: standalone)').matches||navigator.standalone){alert('التطبيق منزّل عندك بالفعل ✔');return;}
  if(dP){dP.prompt();dP.userChoice.then(function(){dP=null;});return;}
  var ios=/iphone|ipad|ipod/i.test(navigator.userAgent);
  alert(ios?'لتثبيت التطبيق على آيفون: من سفاري اضغط زر المشاركة ثم اختر "إضافة إلى الشاشة الرئيسية"':'لتثبيت التطبيق: من قائمة المتصفح ⋮ اختر "تثبيت التطبيق" أو "إضافة إلى الشاشة الرئيسية"');
}
document.addEventListener('DOMContentLoaded',function(){
  var p=location.pathname;
  document.querySelectorAll('.bnav a[data-p]').forEach(function(a){ if(p===a.dataset.p||(a.dataset.p!=='/'&&p.indexOf(a.dataset.p)===0)) a.classList.add('on'); });
});
`;

function layout(title, user, body, opts={}){
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)} | سوقنا</title>
<meta name="description" content="سوقنا — سوق السوريين في تركيا: بيع واشتري سيارات، عقارات، هواتف وأثاث بالعربي، مع دردشة مباشرة وحسابات موثّقة.">
<link rel="canonical" href="${SITE_URL+esc(opts.canon||'')}">
<meta property="og:site_name" content="سوقنا">
<meta property="og:title" content="${esc(opts.ogTitle||title)+' | سوقنا'}">
<meta property="og:description" content="${esc(opts.ogDesc||'سوق السوريين في تركيا: بيع واشتري بالعربي بسهولة وأمان.')}">
<meta property="og:type" content="${opts.ogType||'website'}">
<meta property="og:url" content="${SITE_URL+esc(opts.canon||'')}">
<meta property="og:image" content="${SITE_URL+esc(opts.ogImage||'/og.jpg')}">
${opts.ogImage?'':'<meta property="og:image:type" content="image/jpeg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="سوقنا - سوق السوريين في تركيا">'}
<meta name="twitter:image" content="${SITE_URL+esc(opts.ogImage||'/og.jpg')}">
<meta name="twitter:card" content="summary_large_image">
${opts.jsonld?'<script type="application/ld+json">'+opts.jsonld+'</script>':''}
<meta name="theme-color" content="#05070f">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" type="image/png" href="/icon-192.png">
<link rel="apple-touch-icon" href="/icon-192.png">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="سوقنا">
${GOOGLE_SITE_VERIFICATION?'<meta name="google-site-verification" content="'+esc(GOOGLE_SITE_VERIFICATION)+'">':''}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body>
<header class="topbar">
  <div class="container row">
    <a class="logo" href="/">سوق<span>نا</span></a>
    <form class="hsearch" action="/listings" method="get">
      <input name="q" placeholder="ابحث عن أي شيء… موبايل، بيت، سيارة">
    </form>
    <nav>
      <button type="button" class="btn dark sm navlink" onclick="installApp()">📲 نزّل التطبيق</button>
      <a class="btn primary sm" href="/post">+ أضف إعلان</a>
      ${user ? `<a class="navlink" href="/messages">💬 رسائلي</a>
        ${user.role==='admin' ? '<a href="/admin" class="admin-link navlink">🛡️ الإدارة</a>' : ''}
        <a class="navlink" href="/account">${esc(user.name)}</a>
        <a class="navlink" href="/logout">خروج</a>`
      : `<a class="navlink" href="/login">دخول</a><a class="btn ghost sm" href="/register">حساب جديد</a>`}
    </nav>
  </div>
</header>
<main class="container">${body}</main>
<footer><div class="container">
  <b>سوقنا</b> — سوق السوريين في تركيا 🇸🇾🇹🇷<br>
  <div style="margin:14px 0"><button type="button" class="btn primary sm" onclick="installApp()">📲 نزّل التطبيق على موبايلك</button></div>
  <span class="muted">بيع واشتري بسهولة وأمان · منصة من تطوير طلال محمد · ${new Date().getFullYear()}</span>
</div></footer>
<nav class="bnav">
  <a href="/" data-p="/"><span class="ic">🏠</span>الرئيسية</a>
  <a href="/reels" data-p="/reels"><span class="ic">🎬</span>ريلز</a>
  <a class="fab" href="/post" aria-label="أضف إعلان">+</a>
  <a href="/messages" data-p="/messages"><span class="ic">💬</span>رسائلي</a>
  ${user&&user.role==='admin'?'<a href="/admin" data-p="/admin"><span class="ic">🛡️</span>الإدارة</a>':''}
  <a href="${user?'/account':'/login'}" data-p="/account"><span class="ic">👤</span>${user?'حسابي':'دخول'}</a>
</nav>
<script>${PWA_SCRIPT}${opts.script||''}</script>
</body></html>`;
}

async function listingCard(l){
  const img = await get('SELECT id FROM images WHERE listing_id=? ORDER BY id LIMIT 1', l.id);
  const vbadge = l.video_url ? '<span class="fbadge" style="inset-inline-end:auto;inset-inline-start:10px;background:linear-gradient(120deg,#06b6d4,#8b5cf6);color:#fff">🎬 فيديو</span>' : '';
  const seller = await get('SELECT id,name,verified,city FROM users WHERE id=?', l.user_id);
  const r = await ratingOf(seller.id);
  return `<a class="card" href="/listing/${l.id}">
    <div class="thumb">${img?`<img src="/img/${img.id}" alt="" loading="lazy">`:'<div class="noimg">'+(CAT_ICON[l.category]||'📦')+'</div>'}
      <div class="pricechip">${l.price!=null? esc(String(l.price))+' ₺':'تواصل للسعر'}</div></div>
    <div class="cbody">
      ${vbadge}${featuredBadge(l)}
      <div class="ctitle">${esc(l.title)}</div>
      <div class="cmeta">📍 ${esc(l.city)} · ${esc(l.category)}</div>
      <div class="csell"><span class="mavatar">${esc(seller.name[0])}</span><span>${esc(seller.name)}</span>${seller.verified?' <span class="vbadge">✔</span>':''}<span style="margin-inline-start:auto">${starSmall(r)}</span></div>
    </div></a>`;
}
async function cards(rows){ const out = []; for(const l of rows) out.push(await listingCard(l)); return out.join(''); }

const app = express();
app.use(express.urlencoded({ extended: true }));
async function cldUploadVideo(buffer, mime){
  const cloud = process.env.CLOUDINARY_CLOUD_NAME, key = process.env.CLOUDINARY_API_KEY, sec = process.env.CLOUDINARY_API_SECRET;
  if(!cloud || !key || !sec) return { error: 'no-env' };
  const ts = Math.floor(Date.now()/1000);
  const toSign = 'folder=sooqna&timestamp=' + ts + sec;
  const sig = crypto.createHash('sha1').update(toSign).digest('hex');
  const fd = new FormData();
  fd.append('file', new Blob([buffer], { type: mime || 'video/mp4' }), 'video.' + ((mime||'').includes('webm') ? 'webm' : 'mp4'));
  fd.append('api_key', key); fd.append('timestamp', String(ts)); fd.append('folder', 'sooqna'); fd.append('signature', sig);
  try{
    const r = await fetch('https://api.cloudinary.com/v1_1/' + cloud + '/video/upload', { method: 'POST', body: fd });
    const j = await r.json();
    if(j.secure_url) return { url: j.secure_url };
    return { error: (j.error && j.error.message) || 'upload-failed' };
  }catch(e){ return { error: String(e && e.message || e) }; }
}
function cldVideo(url, w){
  if(!url) return '';
  return url.replace('/upload/', '/upload/f_mp4,q_auto,ac_aac' + (w ? ',w_' + w : '') + '/');
}

const upload = multer({ storage: multer.memoryStorage(), limits: { files: 6, fileSize: 50*1024*1024 } });
const uploadPost = upload.fields([{name:'photos',maxCount:5},{name:'video',maxCount:1}]);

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

/* ---------- PWA routes ---------- */
app.get('/manifest.webmanifest', (req,res)=>{
  res.setHeader('Content-Type','application/manifest+json');
  res.setHeader('Cache-Control','public, max-age=86400');
  res.send(JSON.stringify({
    name:'سوقنا — سوق السوريين في تركيا', short_name:'سوقنا',
    description:'بيع واشتري أي شيء بأي مدينة تركية: إعلانات بالعربي، دردشة مباشرة، حسابات موثّقة.',
    dir:'rtl', lang:'ar', start_url:'/', scope:'/', display:'standalone', orientation:'portrait',
    background_color:'#05070f', theme_color:'#05070f',
    icons:[
      {src:'/icon-192.png',sizes:'192x192',type:'image/png'},
      {src:'/icon-512.png',sizes:'512x512',type:'image/png'},
      {src:'/icon-512-maskable.png',sizes:'512x512',type:'image/png',purpose:'maskable'}
    ]
  }));
});
app.get('/sw.js', (req,res)=>{
  res.setHeader('Content-Type','application/javascript');
  res.setHeader('Cache-Control','no-cache');
  res.send(`const CACHE='sooqna-v2';
const STATIC=['/manifest.webmanifest','/icon-192.png','/icon-512.png','/offline'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(STATIC)));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))));self.clients.claim()});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  if(u.pathname.startsWith('/img/')||u.pathname.startsWith('/icon')){e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request).then(resp=>{const cp=resp.clone();caches.open(CACHE).then(c=>c.put(e.request,cp));return resp})));return}
  if(e.request.mode==='navigate'){e.respondWith(fetch(e.request).catch(()=>caches.match('/offline')))}
});`);
});
app.get('/googlebb521dc11ff8adf0.html', (req,res)=>{
  res.setHeader('Content-Type','text/html');
  res.send('google-site-verification: googlebb521dc11ff8adf0.html');
});
app.get('/robots.txt', (req,res)=>{
  res.setHeader('Content-Type','text/plain; charset=utf-8');
  res.send('User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /account\nDisallow: /messages\nDisallow: /thread\nDisallow: /post\nDisallow: /login\nDisallow: /register\n\nSitemap: '+SITE_URL+'/sitemap.xml\n');
});
app.get('/sitemap.xml', async (req,res)=>{
  const ls = await all("SELECT id, created_at FROM listings WHERE status='active' ORDER BY id DESC LIMIT 2000");
  const urls = [['/','daily','1.0'],['/listings','hourly','0.9'],['/register','monthly','0.4'],['/login','monthly','0.2']]
    .map(([p,cf,pr])=>`  <url><loc>${SITE_URL}${p}</loc><changefreq>${cf}</changefreq><priority>${pr}</priority></url>`);
  for(const l of ls) urls.push(`  <url><loc>${SITE_URL}/listing/${l.id}</loc><lastmod>${String(l.created_at).slice(0,10)}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>`);
  res.setHeader('Content-Type','application/xml; charset=utf-8');
  res.send('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+urls.join('\n')+'\n</urlset>');
});
app.get('/offline', (req,res)=>{
  res.send(layout('ما في اتصال', req.user, '<div class="panel empty"><div class="big">📡</div><h2>ما في اتصال بالإنترنت</h2><p>تأكد من الشبكة وجرب مرة تانية.</p></div>'));
});
function serveIcon(b){ return (req,res)=>{ res.setHeader('Content-Type','image/png'); res.setHeader('Cache-Control','public, max-age=604800'); res.send(b); }; }
app.get('/og.jpg', (req,res)=>{ res.setHeader('Content-Type','image/jpeg'); res.setHeader('Cache-Control','public, max-age=86400'); res.send(OGIMG); });
app.get('/icon-192.png', serveIcon(ICON192));
app.get('/icon-512.png', serveIcon(ICON512));
app.get('/icon-512-maskable.png', serveIcon(ICON512M));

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
  const countL = (await get("SELECT COUNT(*) c FROM listings WHERE status='active'")).c;
  const countU = (await get('SELECT COUNT(*) c FROM users')).c;
  const body = `
  <section class="hero">
    <h1>بيع واشتري أي شيء،<br><span>بأي مدينة تركية</span></h1>
    <p>السوق العربي الأول للسوريين في تركيا: إعلانات بالعربي، دردشة مباشرة مع البائع، وحسابات موثّقة.</p>
    <form action="/listings" method="get" class="bigsearch">
      <input name="q" placeholder="شو بدك تشتري اليوم؟">
      <select name="city"><option value="">كل المدن</option>${CITIES.filter(c=>c!=='الكل').map(c=>`<option>${c}</option>`).join('')}</select>
      <button class="btn primary">بحث</button>
    </form>
    <div class="stats"><span><b>${countL}</b> إعلان</span><span><b>${countU}</b> مستخدم</span><span>يعمل بكل المدن التركية 🇹🇷</span></div>
    <div class="heroinstall"><button type="button" class="btn gold" onclick="installApp()">📲 نزّل التطبيق على موبايلك</button></div>
  </section>
  <section class="cats">${CATEGORIES.map(c=>`<a class="cat" href="/listings?category=${encodeURIComponent(c)}"><span>${CAT_ICON[c]}</span>${c}</a>`).join('')}</section>
  <h2 class="sect">أحدث الإعلانات</h2>
  <div class="grid">${await cards(latest) || '<div class="panel empty"><div class="big">📦</div>لا إعلانات بعد — كن أول من ينشر!</div>'}</div>`;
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
  <form class="filters" method="get" action="/listings" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:18px">
    <input name="q" value="${esc(q)}" placeholder="بحث…" style="flex:2;min-width:170px">
    <select name="category" style="flex:1;min-width:130px"><option value="">كل الأقسام</option>${CATEGORIES.map(c=>`<option ${c===category?'selected':''}>${c}</option>`).join('')}</select>
    <select name="city" style="flex:1;min-width:130px"><option value="">كل المدن</option>${CITIES.filter(c=>c!=='الكل').map(c=>`<option ${c===city?'selected':''}>${c}</option>`).join('')}</select>
    <button class="btn primary sm">تصفية</button>
  </form>
  <div class="grid">${await cards(rows) || '<div class="panel empty"><div class="big">🔍</div>لا نتائج مطابقة — جرّب كلمات تانية.</div>'}</div>`;
  res.send(layout('تصفح الإعلانات', req.user, body));
});

/* ---------- Listing detail ---------- */
app.get('/listing/:id', async (req,res)=>{
  const l = await get('SELECT * FROM listings WHERE id=?', req.params.id);
  if(!l) return res.status(404).send(layout('غير موجود', req.user, '<div class="panel empty"><div class="big">🔍</div><h2>الإعلان غير موجود</h2></div>'));
  const imgs = await all('SELECT id FROM images WHERE listing_id=?', l.id);
  const cmts = await all('SELECT comments.*, users.name un, users.verified uv FROM comments JOIN users ON users.id=comments.user_id WHERE listing_id=? ORDER BY comments.id DESC LIMIT 30', l.id);
  cmts.reverse();
  const vidTag = l.video_url ? `<video class="main" src="${cldVideo(l.video_url, 720)}" controls playsinline preload="metadata"></video>` : '';
  const s = await get('SELECT id,name,verified,created_at,city,phone FROM users WHERE id=?', l.user_id);
  const r = await ratingOf(s.id);
  const mine = req.user && req.user.id === s.id;
  const wa = waDigits(s.phone);
  const sellerCard = `<div class="panel">
    <a class="seller" href="/user/${s.id}">
      <div class="avatar">${esc(s.name[0])}</div>
      <div><b style="font-size:17px">${esc(s.name)}</b> ${s.verified?'<span class="vbadge">✔ موثّق</span>':''}<br>
      <span class="stars">${stars(r.avg)}</span> <span class="muted">${r.count} تقييم</span><br>
      <span class="muted">📍 ${esc(s.city||l.city)} · عضو منذ ${esc(String(s.created_at).slice(0,10))}</span></div>
    </a>
    ${wa ? `<div class="sellactions">
      <div class="phonerow">📞 ${esc(s.phone)}</div>
      <a class="btn wa" href="https://wa.me/${wa}" target="_blank" rel="noopener">💬 تواصل واتساب مع البائع</a>
      <a class="btn ghost" href="tel:${wa}">📞 اتصال مباشر</a>
    </div>` : `<div class="note">البائع ما ضاف رقم هاتف — التواصل عبر رسائل الموقع فقط.</div>`}
  </div>`;
  const body = `<div class="detail">
    <div>
      <div class="gallery">${vidTag}${imgs.length? imgs.map((p,i)=> (i===0 && !vidTag)? `<img class="main" id="mainimg" src="/img/${p.id}">` : `<img class="thumbi" src="/img/${p.id}" onclick="document.getElementById('mainimg').src=this.src;document.querySelectorAll('.thumbi').forEach(t=>t.classList.remove('on'));this.classList.add('on')">`).join('') : '<div class="noimg big">'+(CAT_ICON[l.category]||'📦')+'</div>'}</div>
      <div class="panel"><h3 style="margin-bottom:8px">الوصف</h3><p class="desc">${esc(l.description||'')}</p></div>
    </div>
    <div>
      <div class="panel">
        <div class="cprice xl">${l.price!=null? esc(String(l.price))+' ₺':'تواصل للسعر'}</div>
        <h1 class="ltitle">${esc(l.title)}</h1>
        <div class="cmeta">📍 ${esc(l.city)} · ${esc(l.category)} · ${esc(String(l.created_at).slice(0,10))}</div>
        ${mine ? (l.featured ? '<div class="ok">إعلانك مميز ويظهر بالأعلى ⭐</div>' : `<a class="btn gold block" href="/listing/${l.id}/promote">⭐ ميّز إعلانك — ارفعه للأعلى</a>`) : `<form method="post" action="/listing/${l.id}/contact"><button class="btn primary block">💬 مراسلة البائع بالموقع</button></form>`}
        ${featuredBadge(l) ? '<div style="margin-top:8px">'+featuredBadge(l)+'</div>' : ''}
      </div>
      ${mine ? '' : sellerCard}
      ${mine ? '' : `<div class="panel">
        <h3 style="margin-bottom:8px">💰 فاوض على السعر</h3>
        <form method="post" action="/listing/${l.id}/offer" class="vrow">
          <input name="amount" type="number" min="1" step="1" required placeholder="عرضك بالليرة" style="flex:1;min-width:120px">
          <button class="btn gold sm">أرسل العرض</button>
        </form>
        <span class="muted" style="font-size:12.5px">العرض بيوصل للبائع عبر رسائل الموقع وهو بيرد: قبول، رفض، أو عرض مضاد.</span>
      </div>`}
      <div class="panel safe">🛡️ <b>نصائح أمان:</b> قابل البائع بمكان عام، وما تحوّل مصاري قبل ما تشوف الغرض.</div>
      <div class="panel" id="comments">
        <h3 style="margin-bottom:10px">التعليقات (${cmts.length})</h3>
        ${cmts.map(c=>`<div class="cmnt">
          <div class="avatar" style="width:32px;height:32px;font-size:15px">${esc(c.un[0])}</div>
          <div style="flex:1"><b>${esc(c.un)}</b> ${c.uv?'<span class="vbadge">✔</span>':''} <span class="muted" style="font-size:11.5px">${esc(String(c.created_at).slice(0,16))}</span><br>${esc(c.body)}</div>
          ${(req.user && (req.user.id===c.user_id || req.user.id===l.user_id || req.user.role==='admin')) ? `<form method="post" action="/comment/${c.id}/del" onsubmit="return confirm('حذف التعليق؟')"><button class="btn danger sm">حذف</button></form>` : ''}
        </div>`).join('') || '<span class="muted">لا تعليقات بعد — كون أول واحد يعلّق.</span>'}
        ${req.user ? `<form method="post" action="/listing/${l.id}/comment" class="chatform" style="margin-top:14px">
          <input name="body" required maxlength="500" autocomplete="off" placeholder="اكتب تعليقك…">
          <button class="btn primary">تعليق</button>
        </form>` : '<a class="btn ghost block" href="/login">سجّل دخولك لتعلّق</a>'}
      </div>
    </div>
  </div>`;
  const plainDesc = String(l.description||'').replace(/\s+/g,' ').slice(0,150);
  const jsonld = JSON.stringify({'@context':'https://schema.org','@type':'Product',name:String(l.title),description:plainDesc,category:String(l.category||''),image:imgs.length?imgs.map(p=>SITE_URL+'/img/'+p.id):undefined,offers:{'@type':'Offer',priceCurrency:'TRY',price:l.price!=null?l.price:undefined,availability:'https://schema.org/InStock',url:SITE_URL+'/listing/'+l.id},brand:undefined,seller:{'@type':'Person',name:String(s.name)}});
  res.send(layout(l.title, req.user, body, { canon:'/listing/'+l.id, ogTitle:l.title, ogDesc:plainDesc+' — '+(l.price!=null? l.price+' ₺':'تواصل للسعر')+' في '+l.city, ogType:'product', ogImage:imgs.length?('/img/'+imgs[0].id):'', jsonld }));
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
    <label>فيديو (اختياري، حتى 50MB — يظهر بالريلز 🎬)<input type="file" name="video" accept="video/mp4,video/webm,video/quicktime"></label>
    <button class="btn primary block">نشر الإعلان</button>
  </form></div>`;
  res.send(layout('أضف إعلان', req.user, body));
});
app.post('/post', uploadPost, async (req,res)=>{
  if(needAuth(req,res)) return;
  const { title, description, price, category, city } = req.body;
  let videoUrl = null;
  const vf = req.files && req.files.video && req.files.video[0];
  if(vf){
    const up = await cldUploadVideo(vf.buffer, vf.mimetype);
    if(up.error) return res.send(layout('خطأ', req.user, '<div class="panel formp"><div class="err">فشل رفع الفيديو — جرّب ملف أصغر أو صيغة MP4. الإعلان ما اتنشر.</div><a class="btn ghost block" href="/post">رجوع</a></div>'));
    videoUrl = up.url;
  }
  const info = await run('INSERT INTO listings(user_id,title,description,price,category,city,video_url) VALUES(?,?,?,?,?,?,?)',
    req.user.id, title||'', description||'', price===''?null:Number(price), category, city, videoUrl);
  const lid = Number(info.lastInsertRowid);
  for(const f of ((req.files && req.files.photos) || [])){
    await run('INSERT INTO images(listing_id,mime,data) VALUES(?,?,?)', lid, f.mimetype||'image/jpeg', f.buffer);
  }
  res.redirect('/listing/'+lid);
});

/* ---------- Auth ---------- */
app.get('/register', (req,res)=> res.send(layout('حساب جديد', req.user, authForm('register', req.query.err))));
app.post('/register', async (req,res)=>{
  const { phone, password, city } = req.body;
  const uname = String(req.body.username||'').trim().toLowerCase();
  const name = String(req.body.name||'').trim() || uname;
  if(!uname || !password) return res.redirect('/register?err=1');
  if(!/^[\p{L}\p{N}_.\-]{3,24}$/u.test(uname)) return res.redirect('/register?err=4');
  if(String(password).length < 6) return res.redirect('/register?err=5');
  const ex = await get('SELECT * FROM users WHERE LOWER(email)=?', uname);
  if(ex){
    /* double-tap / retry after a slow load: same username + same password just signs in */
    if(!ex.banned && hashPass(password, ex.salt) === ex.pass_hash){ await login(res, ex.id); return res.redirect('/'); }
    return res.redirect('/register?err=2');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const info = await run('INSERT INTO users(name,email,phone,pass_hash,salt,city) VALUES(?,?,?,?,?,?)',
    name, uname, phone||'', hashPass(password,salt), salt, city||'');
  await login(res, Number(info.lastInsertRowid));
  res.redirect('/');
});
app.get('/login', (req,res)=> res.send(layout('تسجيل الدخول', req.user, authForm('login', req.query.err))));
app.post('/login', async (req,res)=>{
  const password = req.body.password;
  const ident = String(req.body.username || req.body.email || '').trim().toLowerCase();
  const u = await get('SELECT * FROM users WHERE LOWER(email)=?', ident);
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
  const errs = {1:'البيانات ناقصة أو غلط',2:'اسم المستخدم هذا مأخوذ، جرّب اسم ثاني',3:'هذا الحساب محظور',4:'اسم المستخدم لازم يكون 3 إلى 24 حرف: حروف أو أرقام أو _ . -  بدون مسافات',5:'كلمة السر لازم تكون 6 أحرف على الأقل'};
  const R = mode==='register';
  const ic = {
    user:'<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg>',
    lock:'<svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>',
    badge:'<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="9" cy="11" r="2.2"/><path d="M14 10h4M14 14h3M6 16c.6-1.6 5.4-1.6 6 0"/></svg>',
    phone:'<svg viewBox="0 0 24 24"><rect x="7" y="2" width="10" height="20" rx="3"/><path d="M11 18h2"/></svg>',
    pin:'<svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>'
  };
  return `<div class="auth"><i class="orb o1"></i><i class="orb o2"></i>
  <div class="acard"><div class="alogo">سوق<span>نا</span></div>
  <h2>${R?'أنشئ حسابك':'أهلاً فيك من جديد'}</h2>
  <div class="asub">${R?'اسم مستخدم وكلمة سر بس، بدون إيميل':'سجّل دخولك لتكمل'}</div>
  ${err?`<div class="err">${errs[err]||'خطأ'}</div>`:''}
  <form method="post" action="/${mode}" onsubmit="var b=this.querySelector('.abtn');if(b.disabled)return false;b.disabled=true;b.style.opacity=.65;b.textContent='جاري المعالجة…'">
    <div><label>اسم المستخدم</label><span class="fld">${ic.user}<input name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required ${R?'placeholder="مثال: ahmad_92" minlength="3" maxlength="24"':'placeholder="اسم المستخدم"'}></span>${R?'<div class="hint">حروف أو أرقام أو _ . - (من 3 إلى 24)</div>':''}</div>
    <div><label>كلمة السر</label><span class="fld pw">${ic.lock}<input name="password" id="pw" type="password" autocomplete="${R?'new-password':'current-password'}" required minlength="6" placeholder="${R?'6 أحرف على الأقل':'كلمة السر'}"><button type="button" class="eye" aria-label="إظهار" onclick="var i=document.getElementById('pw');i.type=i.type==='password'?'text':'password'">👁</button></span></div>
    ${R?`<div><label>الاسم الظاهر (اختياري)</label><span class="fld">${ic.badge}<input name="name" placeholder="مثال: أحمد"></span></div>
    <div><label>رقم الواتساب (اختياري)</label><span class="fld">${ic.phone}<input name="phone" type="tel" placeholder="+90…"></span></div>
    <div><label>المدينة</label><span class="fld">${ic.pin}<select name="city">${CITIES.filter(c=>c!=='الكل').map(c=>`<option>${c}</option>`).join('')}</select></span></div>`:''}
    <button class="abtn">${R?'إنشاء الحساب':'دخول'}</button>
  </form>
  <div class="aalt">${R?'عندك حساب؟ <a href="/login">ادخل</a>':'ما عندك حساب؟ <a href="/register">سجّل هون</a>'}</div>
  </div></div>`;
}

/* ---------- Account / verification ---------- */
app.get('/account', async (req,res)=>{
  if(needAuth(req,res)) return;
  const u = req.user;
  const mine = await all('SELECT * FROM listings WHERE user_id=? ORDER BY id DESC', u.id);
  const v = await get('SELECT * FROM verifications WHERE user_id=? ORDER BY id DESC LIMIT 1', u.id);
  const r = await ratingOf(u.id);
  const nThreads = (await get('SELECT COUNT(*) c FROM threads WHERE buyer_id=?', u.id)).c
    + (await get('SELECT COUNT(*) c FROM threads JOIN listings ON listings.id=threads.listing_id WHERE listings.user_id=?', u.id)).c;
  const ok = req.query.ok ? '<div class="ok">تم حفظ التعديلات ✔</div>' : '';
  const err = req.query.err ? '<div class="err">كلمة السر الحالية غلط.</div>' : '';
  const body = `<h2 class="sect">حسابي</h2>
  <div class="kpis">
    <div class="kpi"><b>${mine.length}</b><span>إعلان</span></div>
    <div class="kpi"><b>${nThreads}</b><span>محادثة</span></div>
    <div class="kpi"><b>${r.count}</b><span>تقييم</span></div>
  </div>
  <div class="panel">
    <b style="font-size:17px">${esc(u.name)}</b> ${u.verified?'<span class="vbadge">✔ موثّق</span>':''} · ${esc(u.email)} · 📍 ${esc(u.city||'')}<br>
    <span class="stars">${stars(r.avg)}</span> <span class="muted">${r.count} تقييم</span>
    ${u.phone?`<br><span class="muted">📞 ${esc(u.phone)}</span>`:'<br><span class="note">ما ضفت رقم هاتف — المشترين ما رح يقدروا يتواصلوا معك واتساب. الرقم بينضاف من صفحة التسجيل للحسابات الجديدة.</span>'}
    <div style="margin-top:12px">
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
  <div class="grid">${await cards(mine) || '<div class="panel empty"><div class="big">📦</div>ما عندك إعلانات. <a href="/post">أضف أول إعلان</a></div>'}</div>
  <h3 class="sect">إعدادات الحساب</h3>
  <div class="panel">
    ${ok}${err}
    <form method="post" action="/account/update">
      <label>الاسم<input name="name" value="${esc(u.name)}" required maxlength="60"></label>
      <label>المدينة<select name="city">${CITIES.filter(c=>c!=='الكل').map(c=>`<option ${c===u.city?'selected':''}>${c}</option>`).join('')}</select></label>
      <label>رقم الهاتف (واتساب) — اتركه فارغاً لإخفائه<input name="phone" value="${esc(u.phone||'')}" placeholder="+90…"></label>
      <label>كلمة سر جديدة (اتركها فارغة إذا ما بدك تغيّرها)<input name="new_password" type="password" minlength="6" placeholder="••••••"></label>
      <label>كلمة السر الحالية (مطلوبة فقط لتغيير كلمة السر)<input name="cur_password" type="password" placeholder="••••••"></label>
      <button class="btn primary block">حفظ التعديلات</button>
    </form>
  </div>
  ${req.user.role==='admin'?'<a class="btn primary block" href="/admin" style="text-align:center;margin-bottom:10px">🛡️ لوحة الإدارة</a>':''}
  <a class="btn danger block" href="/logout" style="text-align:center">تسجيل الخروج</a>`;
  res.send(layout('حسابي', req.user, body));
});
app.post('/verify', async (req,res)=>{
  if(needAuth(req,res)) return;
  await run('INSERT INTO verifications(user_id,full_name,id_number) VALUES(?,?,?)',
    req.user.id, req.body.full_name||'', req.body.id_number||'');
  res.redirect('/account');
});


app.post('/account/update', async (req,res)=>{
  if(needAuth(req,res)) return;
  const u = req.user;
  const { name, city, phone, new_password, cur_password } = req.body;
  if(new_password){
    const row = await get('SELECT pass_hash,salt FROM users WHERE id=?', u.id);
    if(hashPass(cur_password||'', row.salt)!==row.pass_hash) return res.redirect('/account?err=1');
    const salt = crypto.randomBytes(16).toString('hex');
    await run('UPDATE users SET pass_hash=?, salt=? WHERE id=?', hashPass(new_password, salt), salt, u.id);
  }
  await run('UPDATE users SET name=?, city=?, phone=? WHERE id=?', (name||u.name).slice(0,60), city||u.city, (phone==null? u.phone : String(phone).slice(0,30)), u.id);
  res.redirect('/account?ok=1');
});

app.post('/listing/:id/comment', async (req,res)=>{
  if(needAuth(req,res)) return;
  const l = await get('SELECT * FROM listings WHERE id=?', req.params.id);
  if(!l) return res.redirect('/');
  const body = (req.body.body||'').trim().slice(0,500);
  if(body) await run('INSERT INTO comments(listing_id,user_id,body) VALUES(?,?,?)', l.id, req.user.id, body);
  res.redirect('/listing/'+l.id+'#comments');
});
app.post('/comment/:id/del', async (req,res)=>{
  if(needAuth(req,res)) return;
  const c = await get('SELECT * FROM comments WHERE id=?', req.params.id);
  if(!c) return res.redirect('/');
  const l = await get('SELECT * FROM listings WHERE id=?', c.listing_id);
  if(req.user.id!==c.user_id && req.user.id!==l.user_id && req.user.role!=='admin') return res.redirect('/listing/'+c.listing_id);
  await run('DELETE FROM comments WHERE id=?', c.id);
  res.redirect('/listing/'+c.listing_id+'#comments');
});

/* ---------- Negotiation ---------- */
app.post('/listing/:id/offer', async (req,res)=>{
  if(needAuth(req,res)) return;
  const l = await get('SELECT * FROM listings WHERE id=?', req.params.id);
  if(!l || l.user_id===req.user.id) return res.redirect('/');
  const amount = Number(req.body.amount);
  if(!amount || amount<=0) return res.redirect('/listing/'+l.id);
  await run('INSERT OR IGNORE INTO threads(listing_id,buyer_id) VALUES(?,?)', l.id, req.user.id);
  const t = await get('SELECT * FROM threads WHERE listing_id=? AND buyer_id=?', l.id, req.user.id);
  await run("UPDATE offers SET status='declined' WHERE thread_id=? AND status IN ('pending','countered')", t.id);
  await run('INSERT INTO offers(thread_id,listing_id,buyer_id,amount) VALUES(?,?,?,?)', t.id, l.id, req.user.id, amount);
  await run('INSERT INTO messages(thread_id,sender_id,body) VALUES(?,?,?)', t.id, req.user.id, '💰 عرض سعر: '+amount+' ₺');
  res.redirect('/thread/'+t.id);
});
app.post('/offer/:id/respond', async (req,res)=>{
  if(needAuth(req,res)) return;
  const o = await get('SELECT * FROM offers WHERE id=?', req.params.id);
  if(!o) return res.redirect('/messages');
  const l = await get('SELECT * FROM listings WHERE id=?', o.listing_id);
  const t = await get('SELECT * FROM threads WHERE id=?', o.thread_id);
  const action = req.body.action;
  const isSeller = req.user.id===l.user_id, isBuyer = req.user.id===o.buyer_id;
  let note = null;
  if(o.status==='pending' && isSeller){
    if(action==='accept'){ await run("UPDATE offers SET status='accepted' WHERE id=?", o.id); note = '✅ قبل البائع العرض: '+o.amount+' ₺ — اتفقنا 🤝'; }
    else if(action==='decline'){ await run("UPDATE offers SET status='declined' WHERE id=?", o.id); note = '❌ رفض البائع العرض ('+o.amount+' ₺).'; }
    else if(action==='counter'){
      const ca = Number(req.body.counter_amount);
      if(ca && ca>0){ await run("UPDATE offers SET status='countered', counter_amount=? WHERE id=?", ca, o.id); note = '🔁 عرض مضاد من البائع: '+ca+' ₺ (كان عرضك '+o.amount+' ₺)'; }
    }
  } else if(o.status==='countered' && isBuyer){
    if(action==='accept'){ await run("UPDATE offers SET status='accepted' WHERE id=?", o.id); note = '✅ قبل المشتري العرض المضاد: '+o.counter_amount+' ₺ — اتفقنا 🤝'; }
    else if(action==='decline'){ await run("UPDATE offers SET status='declined' WHERE id=?", o.id); note = '❌ رفض المشتري العرض المضاد.'; }
  }
  if(note) await run('INSERT INTO messages(thread_id,sender_id,body) VALUES(?,?,?)', t.id, req.user.id, note);
  res.redirect('/thread/'+t.id);
});

/* ---------- Reels feed ---------- */
app.get('/reels', async (req,res)=>{
  const ls = await all("SELECT * FROM listings WHERE status='active' ORDER BY (video_url IS NOT NULL) DESC, id DESC LIMIT 60");
  const slides = [];
  for(const l of ls){
    const s = await get('SELECT id,name,verified,city FROM users WHERE id=?', l.user_id);
    const img = await get('SELECT id FROM images WHERE listing_id=? ORDER BY id LIMIT 1', l.id);
    const media = l.video_url
      ? `<video src="${cldVideo(l.video_url, 720)}" autoplay muted loop playsinline preload="metadata"></video>`
      : img ? `<img src="/img/${img.id}" loading="lazy">` : `<div class="noimg big">${CAT_ICON[l.category]||'📦'}</div>`;
    slides.push(`<section class="reel" data-id="${l.id}">
      <div class="rmedia">${media}</div>
      <div class="rover">
        <div class="rprice">${l.price!=null? esc(String(l.price))+' ₺':'تواصل للسعر'}</div>
        <div class="rtitle">${esc(l.title)}</div>
        <div class="rmeta">📍 ${esc(l.city)} · ${esc(s.name)} ${s.verified?'✔':''}</div>
        <div class="rbtns">
          <a class="btn primary sm" href="/listing/${l.id}">شوف الإعلان</a>
          <form method="post" action="/listing/${l.id}/contact" style="display:inline"><button class="btn ghost sm">💬 راسل البائع</button></form>
        </div>
      </div>
    </section>`);
  }
  const body = `<div class="reels">${slides.join('') || '<div class="panel empty"><div class="big">🎬</div>لسا ما في إعلانات بالريلز. <a href="/post">أضف إعلان</a></div>'}</div>
  <div class="rhint">اسحب لفوق/لتحت 🎬</div>`;
  res.send(layout('ريلز', req.user, body, { nav: 'reels' }));
});

/* ---------- Public profile ---------- */
app.get('/user/:id', async (req,res)=>{
  const u = await get('SELECT id,name,verified,city,created_at,phone FROM users WHERE id=?', req.params.id);
  if(!u) return res.status(404).send(layout('غير موجود', req.user, '<div class="panel empty"><div class="big">🔍</div><h2>المستخدم غير موجود</h2></div>'));
  const mine = await all('SELECT * FROM listings WHERE user_id=? AND status=? ORDER BY id DESC', u.id,'active');
  const r = await ratingOf(u.id);
  const rts = await all('SELECT ratings.*, users.name rn FROM ratings JOIN users ON users.id=ratings.rater_id WHERE rated_id=? ORDER BY ratings.id DESC LIMIT 10', u.id);
  const wa = waDigits(u.phone);
  const body = `<div class="panel seller xl"><div class="avatar big">${esc(u.name[0])}</div>
    <div><h2 style="font-weight:900">${esc(u.name)} ${u.verified?'<span class="vbadge">✔ موثّق</span>':''}</h2>
    <span class="stars">${stars(r.avg)}</span> <span class="muted">${r.count} تقييم</span><br>
    <span class="muted">📍 ${esc(u.city||'')} · عضو منذ ${esc(String(u.created_at).slice(0,10))}</span>
    ${wa?`<div class="sellactions"><div class="phonerow">📞 ${esc(u.phone)}</div>
      <a class="btn wa" href="https://wa.me/${wa}" target="_blank" rel="noopener">💬 تواصل واتساب</a></div>`:''}
    </div></div>
  <h3 class="sect">إعلانات ${esc(u.name)}</h3>
  <div class="grid">${await cards(mine) || '<div class="panel muted">لا إعلانات نشطة.</div>'}</div>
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
  const body = `<h2 class="sect">رسائلي</h2>${parts.join('') || '<div class="panel empty"><div class="big">💬</div>لا محادثات بعد.</div>'}`;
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
  const off = await get('SELECT * FROM offers WHERE thread_id=? ORDER BY id DESC LIMIT 1', t.id);
  const isSellerHere = req.user.id===l.user_id;
  let offerCard = '';
  if(off){
    if(off.status==='accepted') offerCard = `<div class="offer acc">🤝 تم الاتفاق على <b>${off.counter_amount||off.amount} ₺</b></div>`;
    else if(off.status==='declined') offerCard = `<div class="offer dec">العرض الأخير (${off.amount} ₺) انرفض — فيك تقدّم عرض جديد من صفحة الإعلان.</div>`;
    else if(off.status==='pending') offerCard = isSellerHere
      ? `<div class="offer"><b>💰 عرض سعر من المشتري: ${off.amount} ₺</b>
         <div class="rowbtns"><form method="post" action="/offer/${off.id}/respond"><input type="hidden" name="action" value="accept"><button class="btn primary sm">قبول</button></form>
         <form method="post" action="/offer/${off.id}/respond"><input type="hidden" name="action" value="decline"><button class="btn danger sm">رفض</button></form></div>
         <form method="post" action="/offer/${off.id}/respond" class="vrow" style="margin-top:8px"><input type="hidden" name="action" value="counter"><input name="counter_amount" type="number" min="1" required placeholder="عرض مضاد بالليرة" style="flex:1;min-width:110px"><button class="btn gold sm">أرسل العرض المضاد</button></form></div>`
      : `<div class="offer">💰 عرضك <b>${off.amount} ₺</b> — بانتظار رد البائع…</div>`;
    else if(off.status==='countered') offerCard = isSellerHere
      ? `<div class="offer">🔁 عرضك المضاد <b>${off.counter_amount} ₺</b> — بانتظار رد المشتري…</div>`
      : `<div class="offer"><b>🔁 البائع طلب ${off.counter_amount} ₺</b> (عرضك كان ${off.amount} ₺)
         <div class="rowbtns"><form method="post" action="/offer/${off.id}/respond"><input type="hidden" name="action" value="accept"><button class="btn primary sm">قبول ${off.counter_amount} ₺</button></form>
         <form method="post" action="/offer/${off.id}/respond"><input type="hidden" name="action" value="decline"><button class="btn danger sm">رفض</button></form></div></div>`;
  }
  const rated = await get('SELECT id FROM ratings WHERE rater_id=? AND thread_id=?', req.user.id, t.id);
  const body = `<div class="chatwrap">
  <div class="panel chathead">
    <div class="avatar">${esc(other.name[0])}</div>
    <div><b>${esc(other.name)}</b> ${other.verified?'<span class="vbadge">✔ موثّق</span>':''}<br>
    <a class="muted" href="/listing/${l.id}">${esc(l.title)} · ${l.price!=null? l.price+' ₺':''}</a></div>
  </div>
  ${offerCard}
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
    try{ await db.execute("ALTER TABLE listings ADD COLUMN video_url TEXT"); }catch(e){}
    await seed();
    const PORT = process.env.PORT || 3000;
    app.listen(PORT, ()=>console.log('sooqna on http://localhost:'+PORT+' (db: '+(process.env.TURSO_DB_URL?'turso':'local file')+')'));
  }catch(e){ console.error('BOOT FAILED', e); process.exit(1); }
})();
