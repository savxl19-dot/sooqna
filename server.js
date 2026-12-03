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
@media(max-width:560px){.bigsearch{flex-wrap:wrap}.bigsearch input{flex:1 1 100%;min-width:0}.bigsearch select{flex:1 1 auto}.bigsearch .btn{flex:1 1 100%;margin-top:2px}}`;

/* ---------- PWA assets (icons inlined at build, meta token injected at deploy) ---------- */
const GOOGLE_SITE_VERIFICATION = '__GSC_TOKEN__';
const SITE_URL = process.env.SITE_URL || 'https://sooqna-9lxp.onrender.com';
const ICON192 = Buffer.from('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', 'base64');
const ICON512 = Buffer.from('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', 'base64');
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
${opts.ogImage?'<meta property="og:image" content="'+SITE_URL+esc(opts.ogImage)+'">':''}
<meta name="twitter:card" content="${opts.ogImage?'summary_large_image':'summary'}">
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
  ${mode==='login'?'<p class="muted" style="margin-top:12px">ما عندك حساب؟ <a href="/register">سجّل هون</a></p>':'<p class="muted" style="margin-top:12px">عندك حساب؟ <a href="/login">ادخل</a></p>'}
  </div>`;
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
