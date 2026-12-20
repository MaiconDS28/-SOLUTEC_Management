// ==================== ESTADO & PERSISTÊNCIA ====================
let db = null;
let me = null;
let cur = 'painel';
let adminTab = 'media';

let np = {
  src: 'ag',
  a: '',
  c: '',
  sv: '',
  v: '',
  desc: '0',
  pag: 'Pix',
  obs: '',
  e: '',
  items: [],
  deductStock: true
};

let agendaFilter = { q: '', period: 'all' };
let stockFilter  = { q: '', cat: '', low: false };
let solFilter    = 'pending';
let notaQuery    = '';
let AD = '';
let VP = {};
let preServ = '';
let SH = {};
let igApiCache = null;
let draggingAgendaId = null;
let pendingQuoteFiles = [];

function normalizeDB(raw, persist = false) {
  const def = defaultDB();
  db = raw ? { ...def, ...raw } : def;
  for (const k in def) if (db[k] == null) db[k] = def[k];
  db.site = { ...def.site, ...(db.site || {}) };
  if (!db.site.addr)   db.site.addr   = def.site.addr;
  if (!db.site.mapUrl) db.site.mapUrl = def.site.mapUrl;
  if (!db.site.ig)     db.site.ig     = def.site.ig;
  db.media = { ...def.media, ...(db.media || {}) };
  db.media.servIcons = db.media.servIcons || {};
  db.nota  = { ...def.nota, ...(db.nota || {}) };
  db.seq   = { ...def.seq, ...(db.seq || {}) };
  db.movs  = db.movs  || [];
  db.notas = db.notas || [];
  db.sol   = db.sol   || [];
  db.cl    = db.cl    || [];
  db.ag    = db.ag    || [];
  db.gal   = db.gal   || [];
  db.busySlots = db.busySlots || [];
  db.nota.next = db.nota.next || 1;

  db.cl.forEach(c => { c.cid = c.cid || nextCode('c', 'CLI'); });
  db.ag.forEach(a => {
    a.sid = a.sid || nextCode('s', 'SRV');
    a.aid = a.aid || nextCode('a', 'AGD');
    if (!a.ci && a.c) a.ci = findOrCreateClient(a.c, '', a.v).id;
  });

  if (persist) saveDB(true);
}

function applyPublicState(pubData) {
  const def = defaultDB();
  if (!db) db = def;
  db.site      = { ...def.site, ...(pubData.site || {}) };
  db.media     = { ...def.media, ...(pubData.media || {}), servIcons: (pubData.media && pubData.media.servIcons) || {} };
  db.pages     = pubData.pages || {};
  db.serv      = Array.isArray(pubData.serv) && pubData.serv.length ? pubData.serv : def.serv;
  db.gal       = Array.isArray(pubData.gal) ? pubData.gal : [];
  db.busySlots = Array.isArray(pubData.busySlots) ? pubData.busySlots : [];
}

function loadLocalDB() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (e) { raw = null; }
  normalizeDB(raw, false);
}

function saveDB(silent = false) {
  if (!SolutecAPI.online) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch (e) {
      if (!silent) toast('Armazenamento local cheio! Reduza imagens ou use o servidor backend.', 'err');
    }
    return;
  }
  if (me && SolutecAPI.getToken()) {
    SolutecAPI.saveState(db).then(ok => {
      if (!ok && !silent) toast('Falha ao salvar no servidor. Verifique sua sessão.', 'err');
    });
  }
}

function getStorageStats() {
  try {
    const raw = SolutecAPI.online ? JSON.stringify(db || {}) : (localStorage.getItem(STORAGE_KEY) || '');
    const kb = Math.round((raw.length * 2) / 1024);
    const maxKb = 5120;
    const pct = Math.min(100, Math.round((kb / maxKb) * 100));
    return { kb, maxKb, pct };
  } catch (e) {
    return { kb: 0, maxKb: 5120, pct: 0 };
  }
}

function syncBadgeHtml() {
  const s = SolutecAPI.syncStatus;
  if (!SolutecAPI.online) return '<span id="sync-pill" class="sync-pill offline">🟡 Modo offline (local)</span>';
  if (s === 'saving') return '<span id="sync-pill" class="sync-pill saving">⏳ Salvando no servidor…</span>';
  if (s === 'error')  return '<span id="sync-pill" class="sync-pill error">🔴 Erro ao sincronizar</span>';
  return '<span id="sync-pill" class="sync-pill saved">🟢 Servidor sincronizado</span>';
}

SolutecAPI.onStatusChange = () => {
  const el = $('#sync-pill');
  if (!el) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = syncBadgeHtml();
  el.replaceWith(tmp.firstElementChild);
};

SolutecAPI.onPreservedSols = (sols) => {
  if (!db || !Array.isArray(sols) || !sols.length) return;
  const existingIds = new Set((db.sol || []).map(x => x.id));
  let added = 0;
  sols.forEach(item => {
    if (item && item.id && !existingIds.has(item.id)) {
      db.sol.push(item);
      existingIds.add(item.id);
      added++;
    }
  });
  if (added > 0) {
    toast(`📨 ${added} nova(s) solicitação(ões) recebida(s) pelo site!`);
    if (me && (cur === 'sol' || cur === 'painel')) renderApp();
  }
};

async function refreshFromServer(silent = false) {
  if (!SolutecAPI.online || !me || !SolutecAPI.getToken()) return;
  if (SolutecAPI.syncStatus === 'saving') return;
  const prevPending = (db.sol || []).filter(x => !x.s).length;
  const privData = await SolutecAPI.fetchPrivateState();
  if (!privData) {
    if (!silent) toast('Não foi possível sincronizar com o servidor.', 'err');
    return;
  }
  normalizeDB(privData, false);
  const nextPending = (db.sol || []).filter(x => !x.s).length;
  if (!silent) {
    toast('Dados atualizados do servidor!');
    renderApp();
  } else if (nextPending > prevPending) {
    toast(`📨 ${nextPending - prevPending} nova(s) solicitação(ões) no site!`);
    if (cur === 'sol' || cur === 'painel') renderApp();
  }
}

setInterval(() => {
  if (!me || !SolutecAPI.online || document.hidden) return;
  if (location.hash.slice(1) !== 'funcionarios') return;
  if (document.querySelector('.mo')) return;
  const active = document.activeElement;
  if (active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)) return;
  refreshFromServer(true);
}, 45000);

// ==================== UTILITÁRIOS ====================
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const today = () => iso(new Date());
const fd = d => d ? d.split('-').reverse().join('/') : '';
const wd = d => WK[new Date(d + 'T12:00').getDay()] + ' ' + fd(d).slice(0, 5);
const money = v => 'R$ ' + (+v || 0).toFixed(2).replace('.', ',');
const nf = n => 'NF-' + String(n).padStart(6, '0');
const digits = s => String(s || '').replace(/\D/g, '');
const waLink = (phone, text) => {
  const num = digits(phone);
  if (!num) return '#';
  const full = num.startsWith('55') && num.length >= 12 ? num : '55' + num;
  return 'https://wa.me/' + full + '?text=' + encodeURIComponent(text);
};
const waShop = text => waLink(db.site.phone, text);
const safeUrl = u => /^https:\/\//i.test(u || '') ? u : '';
const can = act => me && (me.role === 'adm' || !!(db.perms[me.role] || {})[act]);
const isAdm = () => me && me.role === 'adm';
const nextCode = (k, prefix) => prefix + '-' + String(db.seq[k] = (db.seq[k] || 0) + 1).padStart(4, '0');
const getClient = id => db.cl.find(c => c.id === id) || {};
const clientCode = id => getClient(id).cid || '—';

const getLogoSrc = () => (db && db.media && db.media.logo) || DEFAULT_LOGO;
const getWmSrc   = () => (db && db.media && db.media.wm)   || getLogoSrc();

function formatPhoneStr(val) {
  const d = digits(val).slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

function maskPhoneInput(el) {
  if (!el) return;
  el.value = formatPhoneStr(el.value);
}

function formatPlateStr(val) {
  const clean = String(val || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7);
  if (clean.length <= 3) return clean;
  return clean.slice(0, 3) + '-' + clean.slice(3);
}

function getShopOpenStatus() {
  const now = new Date();
  const day = now.getDay();
  const open = String(db.site.open || '08:00').slice(0, 5);
  const close = String(db.site.close || '18:00').slice(0, 5);
  const curHm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  const isOpen = day !== 0 && curHm >= open && curHm < close;
  return {
    open: isOpen,
    label: isOpen ? `🟢 Aberto agora · até ${close}` : `🔴 Fechado · abre ${open} (Seg–Sáb)`
  };
}

function isImageSrc(val) {
  const s = String(val || '');
  return s.startsWith('data:image/') || s.startsWith('assets/') || s.startsWith('/assets/') || /^https?:\/\//i.test(s);
}
function renderIconHtml(icon) {
  if (isImageSrc(icon)) return `<img src="${esc(icon)}" alt="">`;
  return esc(icon || '');
}

function findOrCreateClient(name, phone = '', veh = '', plate = '') {
  name = String(name || '').trim();
  let c = db.cl.find(x => x.n.trim().toLowerCase() === name.toLowerCase());
  if (!c) {
    c = { id: uid(), cid: nextCode('c', 'CLI'), n: name, t: phone, v: veh, p: plate, doc: '', obs: '' };
    db.cl.push(c);
  } else {
    if (phone && !c.t) c.t = phone;
    if (veh && !c.v) c.v = veh;
    if (plate && !c.p) c.p = plate;
  }
  return c;
}

function getPageMeta(scope, id) {
  const src = scope === 'pub' ? PB : PD;
  const key = scope === 'pub' ? 'pub_' + id : id;
  const o = db.pages[key] || db.pages[id] || {};
  const d = src[id];
  return { icon: o.icon || d[0], title: o.title || d[1], sub: o.sub || d[2], ac: d[3] };
}

function toast(msg, type = 'ok') {
  const box = $('#toasts');
  if (!box) return;
  const el = document.createElement('div');
  el.className = 'toast ' + (type === 'err' ? 'err' : type === 'warn' ? 'warn' : '');
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 220); }, 3400);
}

function toggleDrawer(force) {
  const next = typeof force === 'boolean' ? force : !document.body.classList.contains('drawer-open');
  document.body.classList.toggle('drawer-open', next);
}

function openLightbox(src, title = '') {
  const m = document.createElement('div');
  m.className = 'mo';
  m.innerHTML = `
    <div style="text-align:center">
      <img class="lb-img" src="${esc(src)}" alt="${esc(title)}">
      ${title ? `<p style="color:#fff;font-weight:600;margin:10px 0 0">${esc(title)}</p>` : ''}
      <button type="button" class="g" style="margin-top:12px" data-close>✕ Fechar</button>
    </div>`;
  const close = () => m.remove();
  m.querySelector('[data-close]').onclick = close;
  m.onclick = e => { if (e.target === m) close(); };
  m.onkeydown = e => { if (e.key === 'Escape') close(); };
  document.body.appendChild(m);
  m.querySelector('[data-close]').focus();
}

function compressImageToDataUrl(file, maxDim, quality) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = reject;
    r.onload = () => {
      const im = new Image();
      im.onerror = reject;
      im.onload = () => {
        const s = Math.min(1, maxDim / Math.max(im.width, im.height));
        const c = document.createElement('canvas');
        c.width  = Math.max(1, Math.round(im.width * s));
        c.height = Math.max(1, Math.round(im.height * s));
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        const isPng = file.type === 'image/png';
        resolve(isPng ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', quality));
      };
      im.src = r.result;
    };
    r.readAsDataURL(file);
  });
}

function prepareImageForUpload(file, maxDim = 1600, quality = 0.82) {
  return new Promise(resolve => {
    if (!file || file.type === 'image/gif' || file.size <= 1.8 * 1024 * 1024) {
      resolve(file);
      return;
    }
    const r = new FileReader();
    r.onerror = () => resolve(file);
    r.onload = () => {
      const im = new Image();
      im.onerror = () => resolve(file);
      im.onload = () => {
        const s = Math.min(1, maxDim / Math.max(im.width, im.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(im.width * s));
        c.height = Math.max(1, Math.round(im.height * s));
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        const outType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        c.toBlob(blob => {
          if (!blob || blob.size >= file.size) {
            resolve(file);
            return;
          }
          const ext = outType === 'image/png' ? '.png' : '.jpg';
          const base = (file.name || 'foto').replace(/\.[^.]+$/, '');
          try {
            resolve(new File([blob], base + ext, { type: outType }));
          } catch (e) {
            blob.name = base + ext;
            resolve(blob);
          }
        }, outType, quality);
      };
      im.src = r.result;
    };
    r.readAsDataURL(file);
  });
}

function pickImage(maxDim, quality, cb) {
  const f = document.createElement('input');
  f.type = 'file';
  f.accept = 'image/jpeg,image/png,image/webp,image/gif';
  f.onchange = async () => {
    const rawFile = f.files[0];
    if (!rawFile) return;
    if (SolutecAPI.online) {
      const readyFile = await prepareImageForUpload(rawFile, Math.max(maxDim, 1200), Math.max(quality, 0.82));
      const uploadedUrl = await SolutecAPI.uploadImage(readyFile, false);
      if (uploadedUrl) { cb(uploadedUrl); return; }
      toast(SolutecAPI.lastUploadError || 'Erro ao enviar imagem para o servidor.', 'err');
      return;
    }
    try {
      const dataUrl = await compressImageToDataUrl(rawFile, maxDim, quality);
      cb(dataUrl);
    } catch (e) {
      toast('Não foi possível ler a imagem selecionada.', 'err');
    }
  };
  f.click();
}

// ==================== INSTAGRAM & MAPS EMBED HELPERS ====================
function getInstagramHandle() {
  const raw = safeUrl(db.site.ig);
  if (!raw) return '';
  const m = raw.match(/instagram\.com\/([A-Za-z0-9._]+)/i);
  if (!m) return '';
  const user = m[1];
  if (['p', 'reel', 'tv', 'stories', 'explore'].includes(user.toLowerCase())) return '';
  return user;
}

function getInstagramProfileEmbedUrl() {
  const user = getInstagramHandle();
  return user ? `https://www.instagram.com/${user}/embed` : '';
}

function getInstagramPostEmbedUrl(u) {
  const raw = safeUrl(u);
  if (!raw) return '';
  const m = raw.match(/instagram\.com\/(p|reel|tv)\/([A-Za-z0-9_-]+)/i);
  return m ? `https://www.instagram.com/${m[1]}/${m[2]}/embed` : '';
}

function getMapEmbedSrc() {
  if (db.site.mapEmbed && /^https:\/\//i.test(db.site.mapEmbed.trim())) {
    return db.site.mapEmbed.trim();
  }
  const q = db.site.addr || 'Valparaíso de Goiás - GO';
  return 'https://maps.google.com/maps?q=' + encodeURIComponent(q) + '&t=&z=16&ie=UTF8&iwloc=&output=embed';
}

function getMapOpenUrl() {
  if (safeUrl(db.site.mapUrl)) return safeUrl(db.site.mapUrl);
  if (db.site.addr) return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(db.site.addr);
  return '';
}

function getMapDirectionsUrl() {
  if (db.site.addr) return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(db.site.addr);
  return getMapOpenUrl();
}

// ==================== TEMA CLARO / ESCURO ====================
function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === 'dark' || saved === 'light') {
    document.documentElement.setAttribute('data-theme', saved);
  }
}

function toggleTheme() {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark' ||
    (!document.documentElement.getAttribute('data-theme') && matchMedia('(prefers-color-scheme:dark)').matches);
  const next = isDark ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
  toast(next === 'dark' ? 'Tema escuro ativado' : 'Tema claro ativado');
}

// ==================== MARCA D'ÁGUA ====================
function updateWatermark() {
  const wmImg = $('#wm');
  if (wmImg) wmImg.src = getWmSrc();
  const n = esc(db.site.name);
  const car = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="#7d8591" stroke-width="3"><path d="M4 78H24C26 60 56 60 58 78H150C152 60 182 60 184 78H204V62C204 54 194 50 180 48L154 28C148 22 142 20 134 20H86C78 20 72 22 66 28L44 46C26 48 10 52 4 60Z"/><path d="M60 46L84 26H134L150 46Z"/><circle cx="41" cy="78" r="13"/><circle cx="167" cy="78" r="13"/></g>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="380">${car(20, 20, 1.1)}${car(300, 210, 1.1)}<text x="270" y="80" font-family="Impact,Arial Black,sans-serif" font-size="44" fill="#d10f1a" opacity=".8">${n}</text><text x="20" y="190" font-family="Arial,sans-serif" font-size="15" font-weight="700" fill="#7d8591">POLIMENTOS • PARABRISAS • ESTÉTICA</text><text x="40" y="340" font-family="Impact,sans-serif" font-size="30" fill="#7d8591" opacity=".7">${n}</text><text x="310" y="330" font-family="Arial,sans-serif" font-size="13" fill="#7d8591">VIDROS AUTOMOTIVOS • BRILHO E PROTEÇÃO</text></svg>`;
  document.documentElement.style.setProperty('--wm', 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")');
}

// ==================== WIDGET CHAT WHATSAPP ====================
const WA_QUICK_TOPICS = [
  'Orçamento de para-brisa',
  'Reparo de trinca',
  'Polimento técnico',
  'Localização e horários'
];

function renderWaWidget(show) {
  const root = $('#wa-widget-root');
  if (!root) return;
  if (!show || !db.site.waChatOn) {
    root.innerHTML = '';
    return;
  }
  root.innerHTML = `
  <div id="wa-chat" aria-label="Chat WhatsApp">
    <div class="wa-head">
      <img src="${esc(getLogoSrc())}" alt="">
      <div>
        <b>Atendimento ${esc(db.site.name)}</b>
        <small>🟢 Online · Responde no WhatsApp</small>
      </div>
      <button type="button" onclick="toggleWaChat(false)" title="Fechar">✕</button>
    </div>
    <div class="wa-body">
      <div class="wa-bub">${esc(db.site.waChatMsg)}</div>
      <div class="wa-quick">
        ${WA_QUICK_TOPICS.map((tp, idx) => `<button type="button" onclick="setWaQuick(${idx})">${esc(tp)}</button>`).join('')}
      </div>
    </div>
    <div class="wa-foot">
      <input id="wac-name" placeholder="Seu nome (opcional)">
      <textarea id="wac-msg" rows="2" placeholder="Digite sua mensagem..."></textarea>
      <button type="button" class="wa-send" onclick="sendWaChat()">💬 Iniciar conversa no WhatsApp</button>
    </div>
  </div>
  <button id="wa-fab" type="button" onclick="toggleWaChat()" title="Falar no WhatsApp">
    💬 <span>WhatsApp</span>
  </button>`;
}

function toggleWaChat(force) {
  const box = $('#wa-chat');
  if (!box) return;
  const willOpen = typeof force === 'boolean' ? force : !box.classList.contains('open');
  box.classList.toggle('open', willOpen);
  if (willOpen) {
    const inp = $('#wac-msg');
    if (inp) inp.focus();
  }
}

function setWaQuick(idx) {
  const inp = $('#wac-msg');
  const topic = WA_QUICK_TOPICS[idx] || '';
  if (!inp || !topic) return;
  inp.value = `Olá! Gostaria de informações sobre: ${topic}.`;
  inp.focus();
}

function sendWaChat() {
  const name = ($('#wac-name')?.value || '').trim();
  const text = ($('#wac-msg')?.value || '').trim();
  if (!text) { toast('Digite uma mensagem ou escolha uma opção rápida.', 'warn'); return; }
  const full = name ? `Olá, sou ${name}! ${text}` : text;
  window.open(waShop(full), '_blank', 'noopener,noreferrer');
  toggleWaChat(false);
}

// ==================== MODAIS ====================
function modal(title, fields, values, onSave, extraHtml = '') {
  const m = document.createElement('div');
  m.className = 'mo';
  const inputsHtml = fields.map(f => {
    const [key, label, type, opt] = f;
    const val = values[key] ?? '';
    if (type === 'select') {
      return `<label>${esc(label)}<select data-k="${esc(key)}">${opt.map(o => {
        const ov = Array.isArray(o) ? o[0] : o;
        const ol = Array.isArray(o) ? o[1] : o;
        return `<option value="${esc(ov)}" ${ov == val ? 'selected' : ''}>${esc(ol)}</option>`;
      }).join('')}</select></label>`;
    }
    if (type === 'area') {
      return `<label>${esc(label)}<textarea data-k="${esc(key)}" rows="3">${esc(val)}</textarea></label>`;
    }
    return `<label>${esc(label)}<input data-k="${esc(key)}" type="${esc(type)}" value="${esc(val)}" ${opt || ''}></label>`;
  }).join('');

  m.innerHTML = `<div class="md"><h3>${esc(title)}</h3>${inputsHtml}${extraHtml}<div class="bt"><button type="button" class="g" data-cancel>Cancelar</button><button type="button" class="p" data-ok>Salvar</button></div></div>`;
  document.body.appendChild(m);

  const close = () => m.remove();
  const run = () => {
    const out = {};
    m.querySelectorAll('[data-k]').forEach(el => out[el.dataset.k] = el.value);
    if (onSave(out) !== false) close();
  };

  m.querySelector('[data-cancel]').onclick = close;
  m.querySelector('[data-ok]').onclick = run;
  m.onclick = e => { if (e.target === m) close(); };
  m.onkeydown = e => {
    if (e.key === 'Escape') close();
    if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') run();
  };

  // Auto-mask tel inputs inside modal
  m.querySelectorAll('input[type="tel"]').forEach(el => {
    el.addEventListener('input', () => maskPhoneInput(el));
  });

  const first = m.querySelector('input,select,textarea');
  if (first) first.focus();
  return m;
}

const confirmAsk = (title, fn) => modal(title, [], {}, () => { fn(); });

function infoModal(title, html, wide = false) {
  const m = document.createElement('div');
  m.className = 'mo';
  m.innerHTML = `<div class="md ${wide ? 'wide' : ''}"><h3>${esc(title)}</h3>${html}<div class="bt"><button type="button" class="p">Fechar</button></div></div>`;
  m.querySelector('button').onclick = () => m.remove();
  m.onclick = e => { if (e.target === m) m.remove(); };
  m.onkeydown = e => { if (e.key === 'Escape') m.remove(); };
  document.body.appendChild(m);
}

// ==================== AUTENTICAÇÃO ====================
function showLogin() {
  renderWaWidget(false);
  updateWatermark();
  toggleDrawer(false);
  $('#app').innerHTML = `
  <div class="lg">
    <video src="${DEFAULT_VID}" autoplay muted loop playsinline></video>
    <div class="lc">
      <img src="${esc(getLogoSrc())}" alt="${esc(db.site.name)}">
      <h2>Acesso ao sistema</h2>
      <label>Usuário<input id="lu" autocomplete="username" placeholder="Digite seu usuário"></label>
      <label>Senha<input id="lp" type="password" autocomplete="current-password" placeholder="••••••••"></label>
      <p id="le"></p>
      <button id="login-btn" class="p" style="width:100%" onclick="doLogin()">Entrar no painel</button>
      <small>${SolutecAPI.online
        ? 'Autenticação protegida via servidor FastAPI.'
        : 'Modo offline: acesso padrão <b>adm / adm123</b>, <b>dono / dono123</b> ou <b>func / func123</b>.'}</small>
      <div style="margin-top:14px;display:flex;gap:8px;justify-content:space-between">
        <a class="g" href="#inicio">← Voltar ao site</a>
        <button type="button" class="g" onclick="toggleTheme()">🌓 Tema</button>
      </div>
    </div>
  </div>`;
  $('#lu').focus();
  $('#lp').onkeydown = e => e.key === 'Enter' && doLogin();
  $('#lu').onkeydown = e => e.key === 'Enter' && $('#lp').focus();
}

async function doLogin() {
  const userVal = ($('#lu')?.value || '').trim();
  const passVal = $('#lp')?.value || '';
  const errEl = $('#le');
  const btnEl = $('#login-btn');
  if (!userVal || !passVal) {
    if (errEl) errEl.textContent = 'Informe usuário e senha.';
    return;
  }

  if (SolutecAPI.online) {
    if (btnEl) { btnEl.disabled = true; btnEl.textContent = 'Verificando…'; }
    const res = await SolutecAPI.login(userVal, passVal);
    if (!res.ok) {
      if (btnEl) { btnEl.disabled = false; btnEl.textContent = 'Entrar no painel'; }
      if (errEl) errEl.textContent = res.error || 'Usuário ou senha incorretos.';
      return;
    }
    const privData = await SolutecAPI.fetchPrivateState();
    if (!privData) {
      if (btnEl) { btnEl.disabled = false; btnEl.textContent = 'Entrar no painel'; }
      if (errEl) errEl.textContent = 'Erro ao carregar dados do servidor.';
      return;
    }
    normalizeDB(privData, false);
    me = res.user;
    cur = 'painel';
    toast('Bem-vindo, ' + me.n + '!');
    renderApp();
    return;
  }

  // Fallback offline
  const u = db.users.find(x => x.u === userVal && x.p === passVal);
  if (!u) {
    if (errEl) errEl.textContent = 'Usuário ou senha incorretos. Confira e tente novamente.';
    return;
  }
  me = u;
  try { sessionStorage.setItem('sm', u.u); } catch (e) {}
  cur = 'painel';
  toast('Bem-vindo, ' + u.n + '!');
  renderApp();
}

async function logout() {
  me = null;
  SolutecAPI.logout();
  try { sessionStorage.removeItem('sm'); } catch (e) {}
  if (SolutecAPI.online) {
    const pub = await SolutecAPI.fetchPublicState();
    if (pub) applyPublicState(pub);
  }
  location.hash = 'inicio';
}

const go = page => {
  cur = (page === 'admin' && !isAdm()) ? 'painel' : page;
  toggleDrawer(false);
  renderApp();
};
const saveAndRender = () => { saveDB(); renderApp(); };
const btn = (act, label, fn, cls = 's') => can(act) ? `<button type="button" class="${cls}" onclick="${fn}">${label}</button>` : '';

// ==================== SHELL INTERNO ====================
function renderApp() {
  if (!me) { showLogin(); return; }
  if (cur === 'admin' && !isAdm()) cur = 'painel';
  renderWaWidget(false);
  toggleDrawer(false);

  const ids = Object.keys(PD).filter(i => i !== 'admin' || isAdm());
  const p = getPageMeta('adm', cur);
  const pendSol = db.sol.filter(x => !x.s).length;
  updateWatermark();

  $('#app').innerHTML = `
  <div id="mob-bar">
    <button type="button" class="mob-menu-btn" onclick="toggleDrawer()" aria-label="Menu">☰</button>
    <img src="${esc(getLogoSrc())}" alt="${esc(db.site.name)}">
    <b>${esc(db.site.name)}</b>
    <button type="button" class="s" onclick="toggleTheme()" title="Tema">🌓</button>
  </div>
  <div id="drawer-backdrop" onclick="toggleDrawer(false)"></div>
  <aside>
    <div class="brand">
      <img src="${esc(getLogoSrc())}" alt="${esc(db.site.name)}">
      <b class="chrome">${esc(db.site.name)}</b>
      <small>${esc(db.site.tag)}</small>
    </div>
    <nav>
      ${ids.map(i => {
        const q = getPageMeta('adm', i);
        const badge = i === 'sol' && pendSol ? `<span class="pill">${pendSol}</span>` : '';
        return `<button class="nv ${i === cur ? 'on' : ''}" style="--ac:${q.ac}" onclick="go('${i}')"><span>${renderIconHtml(q.icon)}</span><em>${esc(q.title)}</em>${badge}</button>`;
      }).join('')}
    </nav>
    <div class="me">
      <div><b>${esc(me.n)}</b><small>${ROLES[me.role]}</small></div>
      ${syncBadgeHtml()}
      <div class="me-btns">
        ${SolutecAPI.online ? '<button type="button" onclick="openChangePasswordModal()">🔑 Alterar minha senha</button>' : ''}
        <button type="button" onclick="toggleTheme()">🌓 Alternar tema</button>
        <button type="button" onclick="location.hash='inicio'">🌐 Ver site público</button>
        <button type="button" onclick="logout()">🚪 Sair</button>
      </div>
    </div>
  </aside>
  <main style="--ac:${p.ac}">
    <header>
      <div class="head-left">
        <span class="ic">${renderIconHtml(p.icon)}</span>
        <div><h1>${esc(p.title)}</h1><p>${esc(p.sub)}</p></div>
      </div>
      <div class="head-right">
        ${SolutecAPI.online ? '<button type="button" class="s" onclick="refreshFromServer(false)" title="Buscar atualizações do servidor">🔄 Atualizar</button>' : ''}
        <span class="mut">📅 ${fd(today())}</span>
      </div>
    </header>
    <section id="ct"></section>
    <footer id="tk"></footer>
  </main>`;

  VIEWS[cur]();
  renderTicker();
}

let tickerIdx = 0;
function renderTicker() {
  const el = $('#tk');
  if (!el || !db || !db.site) return;
  const msgs = db.site.msgs || [];
  el.innerHTML = `<b>DICA</b>${esc(msgs[tickerIdx % Math.max(1, msgs.length)] || '')}`;
}
setInterval(() => { tickerIdx++; renderTicker(); }, 6000);

// ==================== CHARTS HELPERS ====================
function buildRevenueChartHtml() {
  const now = new Date();
  const months = [];
  for (let offset = 5; offset >= 0; offset--) {
    const dt = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const key = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0');
    const total = db.notas
      .filter(n => (n.d || '').startsWith(key))
      .reduce((acc, n) => acc + (+n.val || 0), 0);
    months.push({ key, label: MONTHS_PT[dt.getMonth()], total });
  }
  const maxVal = Math.max(1, ...months.map(m => m.total));

  return `
  <div class="chart-bars">
    ${months.map(m => {
      const h = Math.round((m.total / maxVal) * 100);
      const shortVal = m.total >= 1000 ? 'R$' + (m.total / 1000).toFixed(1) + 'k' : (m.total > 0 ? 'R$' + Math.round(m.total) : '—');
      return `
      <div class="chart-col" title="${m.label}: ${money(m.total)}">
        <span class="chart-val">${shortVal}</span>
        <div class="chart-bar-wrap"><div class="chart-bar" style="height:${m.total > 0 ? Math.max(6, h) : 0}%"></div></div>
        <span class="chart-lbl">${m.label}</span>
      </div>`;
    }).join('')}
  </div>`;
}

function buildPaymentBreakdownHtml() {
  if (!db.notas.length) return '<p class="mut">Emita notas para visualizar o resumo por forma de pagamento.</p>';
  const totals = {};
  let grand = 0;
  db.notas.forEach(n => {
    const k = n.pag || 'Outro';
    totals[k] = (totals[k] || 0) + (+n.val || 0);
    grand += (+n.val || 0);
  });
  const rows = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  return rows.map(([label, val]) => {
    const pct = grand > 0 ? Math.round((val / grand) * 100) : 0;
    return `
    <div class="pay-row">
      <div class="pay-row-top"><span><b>${esc(label)}</b></span><span>${money(val)} (${pct}%)</span></div>
      <div class="bar-wrap"><div class="bar-fill" style="width:${pct}%;background:var(--info)"></div></div>
    </div>`;
  }).join('');
}

// ==================== VIEWS INTERNAS ====================
const VIEWS = {
  painel() {
    const td = today();
    const ym = td.slice(0, 7);
    const hojeCount = db.ag.filter(a => a.d === td).length;
    const emServ    = db.ag.filter(a => a.s === 1).length;
    const pendSol   = db.sol.filter(x => !x.s).length;
    const lowItems  = db.it.filter(i => i.q <= i.m);
    const fatMes    = db.notas.filter(n => (n.d || '').startsWith(ym)).reduce((acc, n) => acc + (+n.val || 0), 0);

    const nextAg = db.ag.filter(a => a.s < 2)
      .sort((a, b) => (a.d + a.t).localeCompare(b.d + b.t)).slice(0, 6);
    const recentSol = db.sol.filter(x => !x.s).slice(-5).reverse();

    $('#ct').innerHTML = `
    <div class="tb">
      ${btn('add', '＋ Novo agendamento', 'editAgenda()', 'p')}
      ${btn('add', '＋ Novo cliente', 'editClient()', 'g')}
      <button class="g" onclick="go('nota')">🧾 Emitir nota</button>
      ${pendSol ? `<button class="g" onclick="go('sol')">📨 Ver ${pendSol} solicitação(ões)</button>` : ''}
    </div>
    <div class="grid-kpi">
      <div class="card"><div class="mut">Hoje</div><div class="kpi">${hojeCount}</div><div class="mut">agendamentos</div></div>
      <div class="card" style="--ac:#3f7cac"><div class="mut">Em serviço</div><div class="kpi">${emServ}</div><div class="mut">veículos na oficina</div></div>
      <div class="card" style="--ac:#0e8fa3"><div class="mut">Solicitações</div><div class="kpi">${pendSol}</div><div class="mut">pendentes do site</div></div>
      <div class="card" style="--ac:#25855a"><div class="mut">Faturamento do mês</div><div class="kpi" style="font-size:26px">${money(fatMes)}</div><div class="mut">${ym.split('-').reverse().join('/')}</div></div>
      <div class="card" style="--ac:#c98200"><div class="mut">Estoque baixo</div><div class="kpi">${lowItems.length}</div><div class="mut">itens no mínimo</div></div>
      <div class="card" style="--ac:#7a4fd1"><div class="mut">Clientes</div><div class="kpi">${db.cl.length}</div><div class="mut">cadastrados</div></div>
    </div>
    <div class="two">
      <div class="card" style="--ac:#25855a">
        <h3>📈 Faturamento (últimos 6 meses)</h3>
        ${buildRevenueChartHtml()}
      </div>
      <div class="card" style="--ac:#3f7cac">
        <h3>💳 Receita por forma de pagamento</h3>
        ${buildPaymentBreakdownHtml()}
      </div>
    </div>
    <div class="two">
      <div class="card">
        <h3>Próximos serviços</h3>
        ${nextAg.length ? nextAg.map(a => {
          const cl = getClient(a.ci);
          return `
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;border-bottom:1px solid var(--line);padding:7px 0;flex-wrap:wrap">
            <span><b>${fd(a.d)} ${esc(a.t)}</b> · ${esc(a.c)} · ${esc(a.sv)}</span>
            <span style="display:flex;gap:5px;align-items:center">
              <span class="bd ${a.s === 1 ? 'info' : 'warn'}">${STATUS[a.s]}</span>
              ${btn('move', '▶', `moveAgenda('${a.id}',1)`)}
              ${cl.t ? `<a class="s" target="_blank" rel="noopener noreferrer" href="${waLink(cl.t, 'Olá ' + a.c + '! Sobre seu agendamento na ' + db.site.name + ' em ' + fd(a.d) + ' às ' + a.t + '.')}" title="WhatsApp">💬</a>` : ''}
            </span>
          </div>`;
        }).join('') : '<p class="mut">Nenhum agendamento pendente. Abra a Agenda para marcar o primeiro.</p>'}
      </div>
      <div class="card">
        <h3>Solicitações pendentes do site</h3>
        ${recentSol.length ? recentSol.map(x => `
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;border-bottom:1px solid var(--line);padding:7px 0">
            <span><span class="bd info">${esc(x.k)}</span> <b>${esc(x.n)}</b> · ${esc(x.sv)}</span>
            <button class="s" onclick="go('sol')">Abrir</button>
          </div>`).join('') : '<p class="mut">Nenhuma solicitação pendente no momento.</p>'}
      </div>
    </div>
    <div class="card" style="--ac:#c98200">
      <h3>Itens para repor</h3>
      ${lowItems.length
        ? `<div class="tb" style="margin:0">${lowItems.map(i => `
            <span style="display:inline-flex;align-items:center;gap:6px;background:var(--bg);border:1px solid var(--line);padding:5px 9px;border-radius:99px">
              <span class="bd">${esc(i.n)} · ${i.q}/${i.m}</span>
              ${btn('est', '＋ Repor', `moveStock('${i.id}',1)`)}
            </span>`).join('')}</div>`
        : '<span class="bd ok">✔ Estoque todo em dia</span>'}
    </div>`;
  },

  agenda() {
    $('#ct').innerHTML = `
    <div class="tb">
      ${btn('add', '＋ Novo agendamento', 'editAgenda()', 'p')}
      <input id="ag-q" style="max-width:280px" placeholder="Buscar cliente, placa, veículo ou serviço" value="${esc(agendaFilter.q)}" oninput="agendaFilter.q=this.value;drawAgendaBoard()">
      <select style="max-width:190px" onchange="agendaFilter.period=this.value;drawAgendaBoard()">
        <option value="all" ${agendaFilter.period === 'all' ? 'selected' : ''}>Todos os períodos</option>
        <option value="today" ${agendaFilter.period === 'today' ? 'selected' : ''}>Somente hoje</option>
        <option value="week" ${agendaFilter.period === 'week' ? 'selected' : ''}>Próximos 7 dias</option>
        <option value="month" ${agendaFilter.period === 'month' ? 'selected' : ''}>Este mês</option>
      </select>
      ${can('move') ? '<span class="mut">💡 Arraste os cards entre colunas para mudar o status</span>' : ''}
    </div>
    <div id="ag-board" class="cols"></div>`;
    drawAgendaBoard();
  },

  clientes() {
    $('#ct').innerHTML = `
    <div class="tb">
      ${btn('add', '＋ Novo cliente', 'editClient()', 'p')}
      <input id="q" placeholder="Buscar por nome, CPF/CNPJ, placa, veículo ou telefone" style="max-width:360px" oninput="drawClients()">
      <button class="g" onclick="exportClientsCSV()">⬇️ Exportar CSV</button>
    </div>
    <div class="tw">
      <table>
        <thead><tr><th>ID</th><th>Cliente</th><th>Telefone</th><th>Veículo</th><th>Placa</th><th>Histórico</th><th>Ações</th></tr></thead>
        <tbody id="tb"></tbody>
      </table>
    </div>`;
    drawClients();
  },

  estoque() {
    const cats = [...new Set(db.it.map(i => i.cat).filter(Boolean))].sort();
    const totalVal = db.it.reduce((s, i) => s + (i.q * i.v), 0);
    const totalUn  = db.it.reduce((s, i) => s + i.q, 0);
    const lowCount = db.it.filter(i => i.q <= i.m).length;

    $('#ct').innerHTML = `
    <div class="grid-kpi">
      <div class="card"><div class="mut">Produtos</div><div class="kpi">${db.it.length}</div><div class="mut">itens cadastrados</div></div>
      <div class="card" style="--ac:#3f7cac"><div class="mut">Unidades</div><div class="kpi">${totalUn}</div><div class="mut">em estoque</div></div>
      <div class="card" style="--ac:#25855a"><div class="mut">Valor em estoque</div><div class="kpi" style="font-size:26px">${money(totalVal)}</div><div class="mut">total estimado</div></div>
      <div class="card" style="--ac:#d10f1a"><div class="mut">Em alerta</div><div class="kpi">${lowCount}</div><div class="mut">abaixo ou no mínimo</div></div>
    </div>
    <div class="tb">
      ${btn('add', '＋ Novo item', 'editItem()', 'p')}
      <input id="est-q" style="max-width:250px" placeholder="Buscar produto..." value="${esc(stockFilter.q)}" oninput="stockFilter.q=this.value;drawStockGrid()">
      <select style="max-width:175px" onchange="stockFilter.cat=this.value;drawStockGrid()">
        <option value="">Todas categorias</option>
        ${cats.map(c => `<option value="${esc(c)}" ${stockFilter.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
      </select>
      <label class="chk" style="margin:0"><input type="checkbox" ${stockFilter.low ? 'checked' : ''} onchange="stockFilter.low=this.checked;drawStockGrid()"> Só estoque baixo</label>
      <button class="g" onclick="showStockHistory()">📜 Histórico (${db.movs.length})</button>
      <button class="g" onclick="exportStockCSV()">⬇️ CSV</button>
    </div>
    <div id="est-grid" class="grid"></div>`;
    drawStockGrid();
  },

  sol() {
    const list = db.sol.slice().reverse().filter(x => {
      if (solFilter === 'pending') return !x.s;
      if (solFilter === 'done') return !!x.s;
      return true;
    });

    $('#ct').innerHTML = `
    <div class="tb">
      <button class="s ${solFilter === 'pending' ? 'on' : ''}" onclick="solFilter='pending';VIEWS.sol()">Pendentes (${db.sol.filter(x => !x.s).length})</button>
      <button class="s ${solFilter === 'done' ? 'on' : ''}" onclick="solFilter='done';VIEWS.sol()">Atendidas (${db.sol.filter(x => x.s).length})</button>
      <button class="s ${solFilter === 'all' ? 'on' : ''}" onclick="solFilter='all';VIEWS.sol()">Todas (${db.sol.length})</button>
    </div>
    <div class="tw">
      <table>
        <thead><tr><th>Tipo</th><th>Status</th><th>Cliente</th><th>Telefone</th><th>Veículo</th><th>Serviço</th><th>Detalhe / Fotos</th><th>Ações</th></tr></thead>
        <tbody>
        ${list.map(x => {
          const imgs = Array.isArray(x.imgs) ? x.imgs : [];
          const imgsHtml = imgs.length
            ? `<div style="display:flex;gap:4px;margin-top:4px">${imgs.map((src, idx) => `<button type="button" class="s" onclick="openLightbox('${esc(src)}','Foto ${idx + 1} · ${esc(x.n)}')">🖼️ ${idx + 1}</button>`).join('')}</div>`
            : (x.f ? ` · ${x.f} foto(s)` : '');
          return `
          <tr>
            <td><span class="bd info">${esc(x.k)}</span></td>
            <td><span class="bd ${x.s ? 'ok' : 'warn'}">${x.s ? 'Atendida' : 'Pendente'}</span></td>
            <td><b>${esc(x.n)}</b></td>
            <td>${esc(x.t)}</td>
            <td>${esc(x.v || '—')}</td>
            <td>${esc(x.sv)}</td>
            <td style="white-space:normal;min-width:180px">
              ${x.k === 'Visita' ? fd(x.d) + ' ' + esc(x.h) : esc(x.x || '—')}
              ${imgsHtml}
            </td>
            <td>
              <a class="s" target="_blank" rel="noopener noreferrer" href="${waLink(x.t, 'Olá ' + x.n + ', aqui é da ' + db.site.name + ' sobre sua solicitação de ' + x.sv + '.')}" title="WhatsApp">💬</a>
              ${!x.s ? btn('add', '📅 Agendar', `scheduleFromSol('${x.id}')`) : ''}
              ${!x.s ? btn('edit', '✔ Atendida', `markSolDone('${x.id}')`) : ''}
              ${btn('del', '🗑', `deleteSol('${x.id}')`, 's x')}
            </td>
          </tr>`;
        }).join('') || '<tr><td colspan="8" class="mut">Nenhuma solicitação nesta aba.</td></tr>'}
        </tbody>
      </table>
    </div>`;
  },

  gal() {
    $('#ct').innerHTML = `
    <div class="tb">
      ${btn('add', '📷 Adicionar foto', 'addGalleryPhoto()', 'p')}
      ${btn('add', '📷 Post/Reel do Instagram', 'addGalleryLink(true)', 'g')}
      ${btn('add', '▶️ Outro link de vídeo', 'addGalleryLink(false)', 'g')}
    </div>
    <div class="grid">
      ${db.gal.map(x => {
        const isIg = !!getInstagramPostEmbedUrl(x.u);
        return `
        <div class="card">
          <div class="ph ${x.k === 'img' ? 'zoomable' : ''}" ${x.k === 'img' ? `onclick="openLightbox('${esc(x.src)}','${esc(x.t)}')"` : ''}>
            ${x.k === 'img' ? `<img src="${esc(x.src)}" alt="${esc(x.t)}">` : isIg ? '📸' : '▶️'}
          </div>
          <b>${esc(x.t)}</b> ${isIg ? '<span class="bd info">Instagram Embed</span>' : ''}
          ${x.k === 'lnk' && safeUrl(x.u) ? `<div class="mut"><a target="_blank" rel="noopener noreferrer" href="${esc(safeUrl(x.u))}">Abrir link ↗</a></div>` : ''}
          <div class="tb" style="margin:8px 0 0">
            ${btn('edit', '✎ Título', `editGalleryTitle('${x.id}')`)}
            ${btn('del', '🗑', `deleteGalleryItem('${x.id}')`, 's x')}
          </div>
        </div>`;
      }).join('') || '<p class="mut">Nenhuma publicação na galeria. Adicione fotos ou links do Instagram para aparecerem no site.</p>'}
    </div>`;
  },

  nota() {
    const n = db.nota;
    const src = np.src || 'ag';
    const ed = can('nota');
    const field = (k, l, area) => `<label>${l}${area ? `<textarea rows="2" oninput="updateNotaCfg('${k}',this.value)">${esc(n[k])}</textarea>` : `<input value="${esc(n[k])}" oninput="updateNotaCfg('${k}',this.value)">`}</label>`;
    const agOpt = a => `<option value="${a.id}" ${np.a === a.id ? 'selected' : ''}>${a.sid} · ${esc(a.c)} · ${esc(a.sv)} · ${fd(a.d)}</option>`;

    const picker = src === 'ag'
      ? `<label>Agendamento<select onchange="selectNotaAgenda(this.value)"><option value="">Selecione…</option>${db.ag.slice().reverse().map(agOpt).join('')}</select></label>`
      : `<label>Cliente do cadastro<select onchange="np.c=this.value;np.a='';np.e='';VIEWS.nota()"><option value="">Selecione…</option>${db.cl.map(c => `<option value="${c.id}" ${np.c === c.id ? 'selected' : ''}>${c.cid} · ${esc(c.n)}</option>`).join('')}</select></label>
         <label>Serviço registrado do cliente<select onchange="selectNotaAgenda(this.value)"><option value="">Serviço avulso</option>${db.ag.filter(a => a.ci === np.c).map(agOpt).join('')}</select></label>
         ${np.a ? '' : `<label>Descrição do serviço avulso<input value="${esc(np.sv)}" oninput="np.sv=this.value;np.e='';renderNotaPreview()"></label>`}`;

    const totalEmitido = db.notas.reduce((s, o) => s + (+o.val || 0), 0);

    $('#ct').innerHTML = `
    <div class="two">
      <div>
        <div class="card">
          <h3>Emitir nota / recibo / OS</h3>
          <label>Número da próxima nota<input type="number" min="1" value="${n.next}" ${isAdm() ? 'onchange="setNextNota(this.value)"' : 'disabled'}></label>
          <label>Origem do cliente
            <select onchange="np.src=this.value;np.a='';np.c='';np.e='';VIEWS.nota()">
              <option value="ag" ${src === 'ag' ? 'selected' : ''}>Pelo agendamento</option>
              <option value="cl" ${src === 'cl' ? 'selected' : ''}>Pelo cadastro de clientes</option>
            </select>
          </label>
          ${picker}

          <div style="margin:12px 0;padding:12px;border:1px solid var(--line);border-radius:9px;background:var(--bg)">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;flex-wrap:wrap">
              <b style="font-size:13.5px">Itens adicionais / Peças (opcional)</b>
              <div style="display:flex;gap:6px">
                <button type="button" class="s" onclick="addNotaCustomItem()">＋ Item livre</button>
                <button type="button" class="s" onclick="addNotaStockItem()">📦 Do estoque</button>
              </div>
            </div>
            <div id="nota-items-editor"></div>
            ${np.items.some(it => it.stockId) ? `<label class="chk" style="margin:6px 0 0;font-size:12.5px"><input type="checkbox" ${np.deductStock ? 'checked' : ''} onchange="np.deductStock=this.checked"> Dar baixa automática no estoque ao emitir</label>` : ''}
          </div>

          <div class="two" style="gap:10px">
            <label>Valor do serviço principal (R$)<input type="number" step="0.01" min="0" value="${esc(np.v)}" oninput="np.v=this.value;np.e='';renderNotaPreview()"></label>
            <label>Desconto (R$)<input type="number" step="0.01" min="0" value="${esc(np.desc)}" oninput="np.desc=this.value;np.e='';renderNotaPreview()"></label>
          </div>
          <label>Forma de pagamento
            <select onchange="np.pag=this.value;np.e='';renderNotaPreview()">
              ${PAY_METHODS.map(pm => `<option ${np.pag === pm ? 'selected' : ''}>${pm}</option>`).join('')}
            </select>
          </label>
          <label>Observações (opcional)<input value="${esc(np.obs)}" placeholder="Ex.: Garantia 90 dias, peça original..." oninput="np.obs=this.value;np.e='';renderNotaPreview()"></label>
          <div class="tb" style="margin:6px 0 0">
            <button class="p" onclick="emitNota()">🖨 Emitir e imprimir</button>
            <button class="g" onclick="clearNotaDraft()">↺ Limpar</button>
          </div>
        </div>
        ${ed ? `
        <div class="card">
          <h3>Modelo da nota</h3>
          ${field('head', 'Título')}
          ${field('sub', 'Subtítulo', true)}
          ${field('terms', 'Termos e garantia', true)}
          ${field('foot', 'Rodapé')}
          <label class="chk"><input type="checkbox" ${n.ph ? 'checked' : ''} onchange="updateNotaCfg('ph',this.checked?1:0)"> Mostrar telefone e endereço da oficina</label>
        </div>` : '<div class="card"><p class="mut">Seu perfil permite emitir e imprimir. Peça ao Dono ou ADM para alterar o modelo.</p></div>'}
      </div>
      <div id="pv"></div>
    </div>
    <div class="card">
      <div class="tb" style="justify-content:space-between;margin-bottom:10px">
        <h3>Notas emitidas (${db.notas.length} · Total: ${money(totalEmitido)})</h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <input id="nota-q" style="max-width:240px" placeholder="Buscar nº, cliente ou serviço" value="${esc(notaQuery)}" oninput="notaQuery=this.value;drawNotasTable()">
          <button class="g" onclick="exportNotasCSV()">⬇️ CSV</button>
        </div>
      </div>
      <div class="tw">
        <table>
          <thead><tr><th>Nº</th><th>Data</th><th>Cliente</th><th>Serviço</th><th>Pagto</th><th>Valor</th><th>Ações</th></tr></thead>
          <tbody id="notas-tbody"></tbody>
        </table>
      </div>
    </div>`;
    renderNotaItemsEditor();
    renderNotaPreview();
    drawNotasTable();
  },

  admin() {
    const tabDefs = [
      ['media', '🖼️ Identidade & Mídia'],
      ['integ', '🔌 Integrações & Mapa'],
      ['site',  '🌐 Site & Serviços'],
      ['users', '👥 Usuários & Permissões'],
      ['pages', '🧭 Páginas'],
      ['sys',   '💾 Backup & Sistema']
    ];
    $('#ct').innerHTML = `
    <div class="tabs">
      ${tabDefs.map(([k, lbl]) => `<button type="button" class="tab-btn ${adminTab === k ? 'on' : ''}" onclick="adminTab='${k}';VIEWS.admin()">${lbl}</button>`).join('')}
    </div>
    <div id="adm-body"></div>`;
    renderAdminTab();
  }
};

// ==================== SUB-RENDERS (SEM PERDER FOCO DE BUSCA) ====================
function drawAgendaBoard() {
  const board = $('#ag-board');
  if (!board) return;
  const td = today();
  const d7 = iso(new Date(Date.now() + 7 * 86400000));
  const ym = td.slice(0, 7);
  const q  = agendaFilter.q.toLowerCase().trim();
  const movable = can('move');

  const filtered = db.ag.filter(a => {
    if (agendaFilter.period === 'today' && a.d !== td) return false;
    if (agendaFilter.period === 'week'  && (a.d < td || a.d > d7)) return false;
    if (agendaFilter.period === 'month' && !(a.d || '').startsWith(ym)) return false;
    if (q) {
      const hay = `${a.c} ${a.v} ${a.sv} ${a.sid} ${a.aid} ${a.obs || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const cardHtml = a => {
    const cl = getClient(a.ci);
    const msg = a.s === 2
      ? `Olá ${a.c}! Seu veículo (${a.v || 'serviço ' + a.sv}) está pronto para retirada na ${db.site.name}.`
      : `Olá ${a.c}! Confirmando seu agendamento na ${db.site.name} para ${fd(a.d)} às ${a.t} (${a.sv}).`;
    const waBtn = cl.t ? `<a class="s" target="_blank" rel="noopener noreferrer" href="${waLink(cl.t, msg)}" title="WhatsApp">💬</a>` : '';
    return `
    <div class="it" style="--ac:${['#e0a100', '#3f7cac', '#25855a'][a.s]}"
      ${movable ? `draggable="true" ondragstart="onAgendaDragStart(event,'${a.id}')" ondragend="onAgendaDragEnd(event)"` : ''}>
      <div style="display:flex;justify-content:space-between;gap:6px;align-items:flex-start">
        <b>${esc(a.c)}</b>
        ${a.val ? `<span class="bd ok">${money(a.val)}</span>` : ''}
      </div>
      <div class="mut">${fd(a.d)} às ${esc(a.t)} · ${esc(a.v || 'Veículo não informado')}</div>
      <div style="margin:4px 0;font-weight:500">${esc(a.sv)}</div>
      ${a.obs ? `<div class="mut" style="font-size:12px;margin-bottom:4px">📝 ${esc(a.obs)}</div>` : ''}
      <div class="mut" style="font-size:11.5px">${a.sid} · ${clientCode(a.ci)} · ${a.aid}</div>
      <div class="r">
        ${a.s > 0 ? btn('move', '◀', `moveAgenda('${a.id}',-1)`) : ''}
        ${a.s < 2 ? btn('move', '▶', `moveAgenda('${a.id}',1)`) : ''}
        ${btn('move', '📆', `rescheduleAgenda('${a.id}')`)}
        ${waBtn}
        <button class="s" title="Emitir nota" onclick="openNotaFromAgenda('${a.id}')">🧾</button>
        ${btn('edit', '✎', `editAgenda('${a.id}')`)}
        ${btn('del', '🗑', `deleteAgenda('${a.id}')`, 's x')}
      </div>
    </div>`;
  };

  board.innerHTML = STATUS.map((s, i) => {
    const list = filtered.filter(a => a.s === i).sort((a, b) => (a.d + a.t).localeCompare(b.d + b.t));
    return `
    <div class="col c${i + 1}"
      ${movable ? `ondragover="onAgendaDragOver(event)" ondragleave="onAgendaDragLeave(event)" ondrop="onAgendaDrop(event,${i})"` : ''}>
      <h3><span>${s}</span><span class="bd" style="background:rgba(255,255,255,.18)">${list.length}</span></h3>
      <div class="b">${list.map(cardHtml).join('') || '<span class="mut">Nenhum serviço nesta etapa</span>'}</div>
    </div>`;
  }).join('');
}

function onAgendaDragStart(e, id) {
  draggingAgendaId = id;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', id);
  e.currentTarget.classList.add('dragging');
}
function onAgendaDragEnd(e) {
  e.currentTarget.classList.remove('dragging');
  document.querySelectorAll('.col.drag-over').forEach(el => el.classList.remove('drag-over'));
  draggingAgendaId = null;
}
function onAgendaDragOver(e) {
  e.preventDefault();
  e.currentTarget.classList.add('drag-over');
}
function onAgendaDragLeave(e) {
  e.currentTarget.classList.remove('drag-over');
}
function onAgendaDrop(e, targetStatus) {
  e.preventDefault();
  e.currentTarget.classList.remove('drag-over');
  const id = draggingAgendaId || e.dataTransfer.getData('text/plain');
  const a = db.ag.find(x => x.id === id);
  if (!a || a.s === targetStatus) return;
  a.s = targetStatus;
  toast(`Movido para: ${STATUS[targetStatus]}`);
  saveDB();
  drawAgendaBoard();
}

function drawStockGrid() {
  const grid = $('#est-grid');
  if (!grid) return;
  const q = stockFilter.q.toLowerCase().trim();
  const list = db.it.filter(i => {
    if (stockFilter.low && i.q > i.m) return false;
    if (stockFilter.cat && i.cat !== stockFilter.cat) return false;
    if (q && !(i.n + ' ' + i.cat).toLowerCase().includes(q)) return false;
    return true;
  });

  grid.innerHTML = list.map(i => {
    const ratio = i.m > 0 ? Math.min(100, Math.round((i.q / (i.m * 2.5)) * 100)) : 100;
    const barColor = i.q <= i.m ? 'var(--red)' : i.q <= i.m * 1.5 ? 'var(--warn)' : 'var(--ok)';
    return `
    <div class="card hoverable">
      <div class="ph ${i.img ? 'zoomable' : ''}" ${i.img ? `onclick="openLightbox('${esc(i.img)}','${esc(i.n)}')"` : ''}>
        ${i.img ? `<img src="${esc(i.img)}" alt="${esc(i.n)}">` : '🧰'}
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
        <b>${esc(i.n)}</b>
        ${i.q <= i.m ? '<span class="bd">Baixo</span>' : '<span class="bd ok">OK</span>'}
      </div>
      <div class="mut">${esc(i.cat)} · ${money(i.v)}</div>
      <div class="kpi" style="font-size:28px">${i.q}<span class="mut"> un. (mín. ${i.m})</span></div>
      <div class="bar-wrap"><div class="bar-fill" style="width:${ratio}%;background:${barColor}"></div></div>
      <div class="tb" style="margin:10px 0 0;gap:5px">
        ${btn('est', '＋ Entrada', `moveStock('${i.id}',1)`)}
        ${btn('est', '− Saída', `moveStock('${i.id}',-1)`)}
        ${btn('edit', '📷', `uploadItemPhoto('${i.id}')`)}
        ${i.img ? btn('edit', '✕ Foto', `removeItemPhoto('${i.id}')`) : ''}
        ${btn('edit', '✎', `editItem('${i.id}')`)}
        ${btn('del', '🗑', `deleteItem('${i.id}')`, 's x')}
      </div>
    </div>`;
  }).join('') || '<p class="mut">Nenhum item encontrado com esses filtros.</p>';
}

function drawNotasTable() {
  const tbody = $('#notas-tbody');
  if (!tbody) return;
  const q = notaQuery.toLowerCase().trim();
  const notasList = db.notas.slice().reverse().filter(o => {
    if (!q) return true;
    return `${nf(o.num)} ${o.n} ${o.sv} ${o.sid} ${o.pag || ''}`.toLowerCase().includes(q);
  });

  tbody.innerHTML = notasList.map(o => {
    const cl = getClient(o.ci);
    const waMsg = `Olá ${o.n}! Segue o resumo do seu recibo ${nf(o.num)} na ${db.site.name}:\nServiço: ${o.sv}\nData: ${fd(o.d)}\nPagamento: ${o.pag || '—'}\nTotal: ${money(o.val)}`;
    return `
    <tr>
      <td><b>${nf(o.num)}</b></td>
      <td>${fd(o.d)}</td>
      <td>${esc(o.n)}</td>
      <td>${esc(o.sv)}</td>
      <td>${esc(o.pag || '—')}</td>
      <td><b>${money(o.val)}</b></td>
      <td>
        <button class="s" title="Reimprimir" onclick="reprintNota('${o.id}')">🖨</button>
        ${cl.t ? `<a class="s" target="_blank" rel="noopener noreferrer" href="${waLink(cl.t, waMsg)}" title="Enviar no WhatsApp">💬</a>` : ''}
        ${isAdm() ? `<button class="s" onclick="editNotaNum('${o.id}')">✎ Nº</button>` : ''}
        ${btn('del', '🗑', `deleteNota('${o.id}')`, 's x')}
      </td>
    </tr>`;
  }).join('') || '<tr><td colspan="7" class="mut">Nenhuma nota emitida.</td></tr>';
}

// ==================== SUB-TABS DO ADMIN ====================
function renderAdminTab() {
  const box = $('#adm-body');
  if (!box) return;
  const siteInp = (k, l, ph = '') => `<label>${l}<input value="${esc(db.site[k])}" placeholder="${esc(ph)}" onchange="updateSiteField('${k}',this.value)"></label>`;

  if (adminTab === 'media') {
    box.innerHTML = `
    <div class="card">
      <h3>🖼️ Imagens e Ícones do Site</h3>
      <p class="mut" style="margin-bottom:12px">Altere diretamente as imagens exibidas no site público, login e painel.</p>
      <div class="img-row">
        <div class="img-thumb"><img src="${esc(getLogoSrc())}" alt="Logo"></div>
        <div style="flex:1;min-width:180px"><b>Logo principal</b><div class="mut">Menu lateral, login, nota fiscal e chat WhatsApp</div></div>
        <button class="p" onclick="uploadSiteMedia('logo', 520)">📷 Trocar logo</button>
        ${db.media.logo ? `<button class="g" onclick="resetSiteMedia('logo')">↺ Padrão</button>` : ''}
      </div>
      <div class="img-row">
        <div class="img-thumb"><img src="${esc(getWmSrc())}" alt="Marca d'água"></div>
        <div style="flex:1;min-width:180px"><b>Imagem de marca d'água (fundo)</b><div class="mut">Se vazia, usa automaticamente a Logo principal</div></div>
        <button class="g" onclick="uploadSiteMedia('wm', 640)">📷 Trocar fundo</button>
        ${db.media.wm ? `<button class="g" onclick="resetSiteMedia('wm')">↺ Usar logo</button>` : ''}
      </div>
      <div class="img-row">
        <div class="img-thumb">${db.media.hero ? `<img src="${esc(db.media.hero)}" alt="Destaque">` : '🎬'}</div>
        <div style="flex:1;min-width:180px"><b>Mídia de destaque da página Início (Hero)</b><div class="mut">${db.media.hero ? 'Usando imagem personalizada' : 'Usando vídeo padrão embutido'}</div></div>
        <button class="g" onclick="uploadSiteMedia('hero', 720)">📷 Enviar foto</button>
        ${db.media.hero ? `<button class="g" onclick="resetSiteMedia('hero')">↺ Voltar ao vídeo</button>` : ''}
      </div>

      <h3 style="margin:16px 0 8px;font-size:16px">Ícones / Imagens dos Serviços</h3>
      <div class="grid">
        ${db.serv.map((s, idx) => {
          const title = s.split('|')[0];
          const custom = db.media.servIcons[idx];
          return `
          <div class="img-row" style="margin:0;flex-direction:column;align-items:flex-start">
            <div style="display:flex;align-items:center;gap:10px;width:100%">
              <div class="img-thumb">${custom ? `<img src="${esc(custom)}" alt="">` : SERV_ICONS[idx % SERV_ICONS.length]}</div>
              <b style="font-size:14px">${esc(title)}</b>
            </div>
            <div class="tb" style="margin:0;gap:6px">
              <button class="s" onclick="uploadServIcon(${idx})">📷 Imagem</button>
              ${custom ? `<button class="s x" onclick="resetServIcon(${idx})">↺ Emoji</button>` : ''}
            </div>
          </div>`;
        }).join('')}
      </div>

      <h3 style="margin:16px 0 8px;font-size:16px">Imagens dos Produtos (Estoque)</h3>
      <div class="grid">
        ${db.it.map(i => `
        <div class="img-row" style="margin:0;flex-direction:column;align-items:flex-start">
          <div style="display:flex;align-items:center;gap:10px;width:100%">
            <div class="img-thumb">${i.img ? `<img src="${esc(i.img)}" alt="">` : '🧰'}</div>
            <div style="min-width:0"><b style="font-size:14px">${esc(i.n)}</b><div class="mut">${esc(i.cat)}</div></div>
          </div>
          <div class="tb" style="margin:0;gap:6px">
            <button class="s" onclick="uploadItemPhoto('${i.id}')">📷 Trocar foto</button>
            ${i.img ? `<button class="s x" onclick="removeItemPhoto('${i.id}')">✕ Remover</button>` : ''}
          </div>
        </div>`).join('')}
      </div>
    </div>`;
    return;
  }

  if (adminTab === 'integ') {
    box.innerHTML = `
    <div class="card">
      <h3>🔌 APIs e Integrações (Instagram, Chat WhatsApp e Google Maps)</h3>
      <div class="two">
        <div>
          <h3 style="font-size:16px;margin-bottom:8px">📷 Instagram Interno</h3>
          ${siteInp('ig', 'Link do perfil Instagram', 'https://www.instagram.com/solutec.polimentos_e_parabrisa/')}
          <label class="chk" style="margin-bottom:12px">
            <input type="checkbox" ${db.site.igEmbed ? 'checked' : ''} onchange="db.site.igEmbed=this.checked?1:0;saveDB();toast('Configuração salva')">
            Exibir feed do Instagram incorporado no site (Galeria)
          </label>
          <label>Token Instagram Graph API (opcional · visível apenas para ADM)
            <input type="password" value="${esc(db.site.igToken)}" placeholder="Cole o Access Token da Meta (se possuir)" onchange="db.site.igToken=this.value.trim();igApiCache=null;saveDB();toast('Token salvo')">
          </label>
          <p class="mut" style="margin-top:-4px;margin-bottom:14px">Sem token, o site usa o embed nativo do Instagram + posts/reels cadastrados na Galeria.</p>

          <h3 style="font-size:16px;margin-bottom:8px">💬 Chat Flutuante WhatsApp</h3>
          <label class="chk" style="margin-bottom:10px">
            <input type="checkbox" ${db.site.waChatOn ? 'checked' : ''} onchange="db.site.waChatOn=this.checked?1:0;saveDB();toast('Chat atualizado')">
            Ativar botão/chat flutuante do WhatsApp no site público
          </label>
          <label>Mensagem de boas-vindas do chat
            <textarea rows="2" onchange="db.site.waChatMsg=this.value;saveDB();toast('Mensagem salva')">${esc(db.site.waChatMsg)}</textarea>
          </label>
        </div>

        <div>
          <h3 style="font-size:16px;margin-bottom:8px">📍 Mapa e Localização</h3>
          ${siteInp('addr', 'Endereço completo (usado no mapa embutido)', 'Quadra ac, 401...')}
          ${siteInp('mapUrl', 'Link direto do Google Maps', 'https://maps.app.goo.gl/...')}
          ${siteInp('mapEmbed', 'URL de Embed personalizada (opcional)', 'Se vazio, gera automaticamente pelo endereço')}
          <div class="map-box" style="height:220px;margin-top:8px">
            <iframe loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="${esc(getMapEmbedSrc())}"></iframe>
          </div>
        </div>
      </div>
    </div>`;
    return;
  }

  if (adminTab === 'site') {
    box.innerHTML = `
    <div class="card">
      <h3>🌐 Parâmetros gerais da oficina e site público</h3>
      <div class="two">
        <div>
          ${siteInp('name', 'Nome da empresa')}
          ${siteInp('tag', 'Subtítulo da marca')}
          ${siteInp('phone', 'Telefone / WhatsApp')}
          ${siteInp('doc', 'CNPJ ou CPF da oficina (opcional · exibido no recibo)', '00.000.000/0001-00')}
          ${siteInp('pixKey', 'Chave Pix (opcional · exibida no recibo quando Pagto = Pix)', 'Telefone, CNPJ, e-mail ou chave aleatória')}
          ${siteInp('slogan', 'Slogan')}
          <div class="two" style="gap:10px">
            ${siteInp('open', 'Abertura (hh:mm)')}
            ${siteInp('close', 'Fechamento (hh:mm)')}
          </div>
        </div>
        <div>
          ${siteInp('fb', 'Facebook (https://…)')}
          ${siteInp('tt', 'TikTok (https://…)')}
          ${siteInp('yt', 'YouTube (https://…)')}
          <label>Apresentação da empresa<textarea rows="5" onchange="updateSiteField('about',this.value)">${esc(db.site.about)}</textarea></label>
        </div>
      </div>
      <div class="two" style="margin-top:8px">
        <label>Serviços (um por linha: Título | descrição)<textarea id="adm-serv" rows="6">${esc(db.serv.join('\n'))}</textarea></label>
        <label>Recomendações aos clientes (uma por linha)<textarea id="adm-msgs" rows="6">${esc(db.site.msgs.join('\n'))}</textarea></label>
      </div>
      <button class="p" onclick="saveAdminTextLists()">💾 Salvar serviços e dicas</button>
    </div>`;
    return;
  }

  if (adminTab === 'users') {
    const rolesEdit = ['dono', 'func'];
    box.innerHTML = `
    <div class="card">
      <h3>👥 Usuários e Permissões</h3>
      <div class="tb"><button class="p" onclick="editUser()">＋ Novo usuário</button></div>
      <div class="tw" style="margin-bottom:16px">
        <table>
          <thead><tr><th>Nome</th><th>Usuário</th><th>Perfil</th><th>Senha</th><th>Ações</th></tr></thead>
          <tbody>
          ${db.users.map((u, i) => `
            <tr>
              <td><b>${esc(u.n)}</b></td>
              <td>${esc(u.u)}</td>
              <td><span class="bd ${u.role === 'adm' ? '' : u.role === 'dono' ? 'info' : 'ok'}">${ROLES[u.role]}</span></td>
              <td><span class="mut">🔒 Protegida</span></td>
              <td><button class="s" onclick="editUser(${i})">✎</button> <button class="s x" onclick="deleteUser(${i})">🗑</button></td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="tw">
        <table>
          <thead><tr><th>Permissão</th><th>Dono</th><th>Funcionário</th><th>ADM</th></tr></thead>
          <tbody>
          ${Object.keys(PERM_LABELS).map(a => `
            <tr>
              <td>${PERM_LABELS[a]}</td>
              ${rolesEdit.map(r => `<td><input type="checkbox" style="width:auto" ${db.perms[r][a] ? 'checked' : ''} onchange="db.perms['${r}']['${a}']=this.checked?1:0;saveDB();toast('Permissão atualizada')"></td>`).join('')}
              <td>✔ sempre</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>`;
    return;
  }

  if (adminTab === 'pages') {
    box.innerHTML = `
    <div class="card">
      <h3>🧭 Páginas: ícones (emoji ou imagem) e títulos</h3>
      <p class="mut" style="margin-bottom:10px">Digite um emoji ou clique em 📷 para usar uma imagem personalizada.</p>
      <h3 style="font-size:15px;margin-bottom:6px">Páginas internas</h3>
      ${Object.keys(PD).map(i => {
        const p = getPageMeta('adm', i);
        const isImg = isImageSrc(p.icon);
        return `<div class="tb" style="margin-bottom:8px">
          <div class="img-thumb" style="width:38px;height:38px;font-size:20px">${renderIconHtml(p.icon)}</div>
          <button class="s" title="Usar imagem como ícone" onclick="uploadPageIcon('adm','${i}')">📷</button>
          <input style="width:65px" value="${isImg ? '' : esc(p.icon)}" placeholder="Emoji" onchange="setPageMeta('adm','${i}','icon',this.value)">
          <input style="width:165px" value="${esc(p.title)}" onchange="setPageMeta('adm','${i}','title',this.value)">
          <input style="flex:1;min-width:160px" value="${esc(p.sub)}" onchange="setPageMeta('adm','${i}','sub',this.value)">
        </div>`;
      }).join('')}
      <h3 style="font-size:15px;margin:14px 0 6px">Páginas públicas</h3>
      ${Object.keys(PB).map(i => {
        const p = getPageMeta('pub', i);
        const isImg = isImageSrc(p.icon);
        return `<div class="tb" style="margin-bottom:8px">
          <div class="img-thumb" style="width:38px;height:38px;font-size:20px">${renderIconHtml(p.icon)}</div>
          <button class="s" title="Usar imagem como ícone" onclick="uploadPageIcon('pub','${i}')">📷</button>
          <input style="width:65px" value="${isImg ? '' : esc(p.icon)}" placeholder="Emoji" onchange="setPageMeta('pub','${i}','icon',this.value)">
          <input style="width:165px" value="${esc(p.title)}" onchange="setPageMeta('pub','${i}','title',this.value)">
          <input style="flex:1;min-width:160px" value="${esc(p.sub)}" onchange="setPageMeta('pub','${i}','sub',this.value)">
        </div>`;
      }).join('')}
    </div>`;
    return;
  }

  // Backup & Sistema
  const st = getStorageStats();
  const dbEngineLabel = SolutecAPI.serverInfo?.db === 'postgres' ? 'PostgreSQL' : 'SQLite (WAL)';
  const upModeLabel = SolutecAPI.serverInfo?.upload_storage === 'db' ? 'Banco de dados (persistente em nuvem)' : 'Pasta de uploads em disco';
  box.innerHTML = `
  <div class="card">
    <h3>💾 Backup, exportação e status do sistema</h3>
    <p class="mut">Modo atual: <b>${SolutecAPI.online ? `Servidor FastAPI + ${dbEngineLabel} · Uploads: ${upModeLabel}` : 'Offline (localStorage do navegador)'}</b></p>
    <div class="mut">Tamanho estimado dos dados: <b>${st.kb} KB</b> ${SolutecAPI.online ? `(salvo em ${dbEngineLabel})` : `de ~${st.maxKb} KB (${st.pct}%)`}</div>
    <div class="bar-wrap"><div class="bar-fill" style="width:${st.pct}%;background:${st.pct > 80 ? 'var(--red)' : st.pct > 55 ? 'var(--warn)' : 'var(--ok)'}"></div></div>
    <div class="tb" style="margin:14px 0 6px">
      <button class="p" onclick="exportBackupJSON()">⬇️ Baixar Backup (.json)</button>
      <button class="g" onclick="importBackupJSON()">⬆️ Restaurar Backup (.json)</button>
      <button class="g" onclick="exportClientsCSV()">📄 Clientes (.csv)</button>
      <button class="g" onclick="exportNotasCSV()">🧾 Notas (.csv)</button>
      <button class="g x" onclick="confirmResetSystem()">⚠️ Restaurar padrão</button>
    </div>
  </div>`;
}

function updateSiteField(k, v) {
  db.site[k] = v;
  saveDB();
  toast('Configuração salva!');
  if (['name', 'tag', 'addr', 'mapUrl', 'mapEmbed'].includes(k)) renderApp();
}

function saveAdminTextLists() {
  const sv = ($('#adm-serv')?.value || '').split('\n').map(x => x.trim()).filter(Boolean);
  const ms = ($('#adm-msgs')?.value || '').split('\n').map(x => x.trim()).filter(Boolean);
  db.serv = sv;
  db.site.msgs = ms;
  saveAndRender();
  toast('Serviços e recomendações salvos!');
}

function confirmResetSystem() {
  confirmAsk('Apagar todos os registros e restaurar os dados iniciais?', async () => {
    if (SolutecAPI.online) {
      const st = await SolutecAPI.resetState();
      if (st) normalizeDB(st, false);
    } else {
      db = defaultDB();
      saveDB();
    }
    toast('Sistema restaurado para o padrão.');
    logout();
  });
}

// ==================== AÇÕES: MÍDIA & ÍCONES (ADMIN) ====================
function uploadSiteMedia(key, maxDim) {
  pickImage(maxDim, 0.78, dataUrl => {
    db.media[key] = dataUrl;
    toast('Imagem atualizada!');
    saveAndRender();
  });
}
function resetSiteMedia(key) {
  db.media[key] = '';
  toast('Restaurado para o padrão.');
  saveAndRender();
}
function uploadServIcon(idx) {
  pickImage(180, 0.8, dataUrl => {
    db.media.servIcons[idx] = dataUrl;
    toast('Ícone do serviço atualizado!');
    saveAndRender();
  });
}
function resetServIcon(idx) {
  delete db.media.servIcons[idx];
  toast('Voltou para o ícone padrão.');
  saveAndRender();
}
function uploadPageIcon(scope, id) {
  pickImage(96, 0.85, dataUrl => {
    setPageMeta(scope, id, 'icon', dataUrl);
  });
}

// ==================== AÇÕES: AGENDA ====================
function ensureDatalists() {
  let dlc = $('#dlc');
  if (!dlc) { dlc = document.createElement('datalist'); dlc.id = 'dlc'; document.body.appendChild(dlc); }
  dlc.innerHTML = db.cl.map(c => `<option value="${esc(c.n)}">`).join('');

  let dls = $('#dls');
  if (!dls) { dls = document.createElement('datalist'); dls.id = 'dls'; document.body.appendChild(dls); }
  dls.innerHTML = db.serv.map(s => `<option value="${esc(s.split('|')[0])}">`).join('');
}

function hasAgendaConflict(d, t, ignoreId = null) {
  return db.ag.some(a => a.id !== ignoreId && a.d === d && String(a.t).slice(0, 5) === String(t).slice(0, 5));
}

function editAgenda(id, presetClient = null) {
  ensureDatalists();
  const a = id
    ? db.ag.find(x => x.id === id)
    : {
        c: presetClient ? presetClient.n : '',
        v: presetClient ? [presetClient.v, presetClient.p].filter(Boolean).join(' · ') : '',
        sv: '', d: today(), t: '09:00', val: '', obs: '', s: 0
      };

  const fields = [
    ['c',   'Cliente', 'text', 'list="dlc" placeholder="Nome do cliente"'],
    ['v',   'Veículo / Placa', 'text', 'placeholder="Ex.: Onix 2022 · ABC-1D23"'],
    ['sv',  'Serviço', 'text', 'list="dls" placeholder="Escolha ou digite o serviço"'],
    ['d',   'Data', 'date'],
    ['t',   'Hora', 'time'],
    ['val', 'Valor estimado (R$)', 'number', 'step="0.01" min="0" placeholder="Opcional"'],
    ['obs', 'Observações da OS (opcional)', 'area']
  ];

  const m = modal(id ? 'Editar agendamento' : 'Novo agendamento', fields, a, o => {
    if (!o.c.trim() || !o.d) { toast('Informe pelo menos o cliente e a data.', 'err'); return false; }
    if (o.t && hasAgendaConflict(o.d, o.t, id || null)) {
      toast('Atenção: já existe outro serviço marcado neste mesmo dia e horário.', 'warn');
    }
    o.val = o.val ? (+o.val || 0) : '';
    o.obs = (o.obs || '').trim();
    Object.assign(a, o);
    const cl = findOrCreateClient(a.c, '', a.v);
    a.c = cl.n;
    a.ci = cl.id;
    if (!id) {
      a.id = uid();
      a.s = 0;
      a.sid = nextCode('s', 'SRV');
      a.aid = nextCode('a', 'AGD');
      db.ag.push(a);
    }
    toast(id ? 'Agendamento atualizado!' : 'Agendamento criado!');
    saveAndRender();
  });

  const cInp = m.querySelector('[data-k="c"]');
  const vInp = m.querySelector('[data-k="v"]');
  if (cInp && vInp) {
    cInp.addEventListener('change', () => {
      const found = db.cl.find(x => x.n.toLowerCase() === cInp.value.trim().toLowerCase());
      if (found && !vInp.value.trim()) {
        vInp.value = [found.v, found.p].filter(Boolean).join(' · ');
      }
    });
  }
}

function rescheduleAgenda(id) {
  const a = db.ag.find(x => x.id === id);
  modal('Reagendar serviço', [['d', 'Nova data', 'date'], ['t', 'Novo horário', 'time']], a, o => {
    if (!o.d || !o.t) { toast('Informe data e horário.', 'err'); return false; }
    if (hasAgendaConflict(o.d, o.t, id)) {
      toast('Aviso: já existe serviço neste horário.', 'warn');
    }
    a.d = o.d; a.t = o.t;
    toast('Reagendado para ' + fd(a.d) + ' às ' + a.t);
    saveAndRender();
  });
}

function moveAgenda(id, dir) {
  const a = db.ag.find(x => x.id === id);
  if (!a) return;
  a.s = Math.max(0, Math.min(2, a.s + dir));
  toast('Status alterado para: ' + STATUS[a.s]);
  saveAndRender();
}

function deleteAgenda(id) {
  confirmAsk('Excluir este agendamento?', () => {
    db.ag = db.ag.filter(x => x.id !== id);
    toast('Agendamento excluído.');
    saveAndRender();
  });
}

function openNotaFromAgenda(agId) {
  const a = db.ag.find(x => x.id === agId);
  if (!a) return;
  np.src = 'ag';
  np.a = a.id;
  np.c = a.ci || '';
  np.v = a.val || '';
  np.desc = '0';
  np.items = [];
  np.obs = a.obs || '';
  np.e = '';
  go('nota');
}

// ==================== AÇÕES: CLIENTES ====================
function drawClients() {
  const q = ($('#q')?.value || '').toLowerCase().trim();
  const rows = db.cl.filter(c => Object.values(c).join(' ').toLowerCase().includes(q)).map(c => {
    const count = db.ag.filter(a => a.ci === c.id).length;
    const notasCount = db.notas.filter(n => n.ci === c.id).length;
    return `
    <tr>
      <td>${c.cid}</td>
      <td><b>${esc(c.n)}</b>${c.doc ? `<div class="mut" style="font-size:11.5px">${esc(c.doc)}</div>` : ''}</td>
      <td>${esc(c.t || '—')}</td>
      <td>${esc(c.v || '—')}</td>
      <td>${esc(c.p || '—')}</td>
      <td><button class="s" onclick="viewClientHistory('${c.id}')">📋 ${count} OS · ${notasCount} NF</button></td>
      <td>
        ${c.t ? `<a class="s" target="_blank" rel="noopener noreferrer" href="${waLink(c.t, 'Olá ' + c.n + ', aqui é da ' + db.site.name + '.')}" title="WhatsApp">💬</a>` : ''}
        ${btn('add', '📅', `scheduleForClient('${c.id}')`)}
        ${btn('edit', '✎', `editClient('${c.id}')`)}
        ${btn('del', '🗑', `deleteClient('${c.id}')`, 's x')}
      </td>
    </tr>`;
  }).join('');
  $('#tb').innerHTML = rows || '<tr><td colspan="7" class="mut">Nenhum cliente encontrado.</td></tr>';
}

function editClient(id) {
  const c = id ? db.cl.find(x => x.id === id) : {};
  const m = modal(id ? 'Editar cliente' : 'Novo cliente', [
    ['n',   'Nome completo *', 'text'],
    ['t',   'Telefone / WhatsApp', 'tel', 'placeholder="(61) 99999-9999"'],
    ['doc', 'CPF / CNPJ (opcional)', 'text', 'placeholder="000.000.000-00"'],
    ['v',   'Veículo (Modelo/Ano)', 'text', 'placeholder="Ex.: Corolla 2021"'],
    ['p',   'Placa', 'text', 'placeholder="ABC-1D23"'],
    ['obs', 'Observações (opcional)', 'area']
  ], c, o => {
    if (!o.n.trim()) { toast('Informe o nome do cliente.', 'err'); return false; }
    Object.assign(c, {
      n: o.n.trim(),
      t: formatPhoneStr(o.t),
      doc: (o.doc || '').trim(),
      v: o.v.trim(),
      p: formatPlateStr(o.p),
      obs: (o.obs || '').trim()
    });
    if (!id) {
      c.id = uid();
      c.cid = nextCode('c', 'CLI');
      db.cl.push(c);
    }
    db.ag.forEach(a => { if (a.ci === c.id) a.c = c.n; });
    toast(id ? 'Cliente atualizado!' : 'Cliente cadastrado!');
    saveAndRender();
  });

  const pInp = m.querySelector('[data-k="p"]');
  if (pInp) pInp.addEventListener('input', () => { pInp.value = formatPlateStr(pInp.value); });
}

function scheduleForClient(id) {
  const c = getClient(id);
  if (c.id) editAgenda(null, c);
}

function deleteClient(id) {
  confirmAsk('Excluir este cliente? O histórico de serviços e notas será mantido.', () => {
    db.cl = db.cl.filter(x => x.id !== id);
    toast('Cliente excluído.');
    saveAndRender();
  });
}

function viewClientHistory(id) {
  const c = getClient(id);
  const hist = db.ag.filter(a => a.ci === id).sort((a, b) => (b.d + b.t).localeCompare(a.d + a.t));
  const notas = db.notas.filter(n => n.ci === id).sort((a, b) => b.num - a.num);
  const totalSpent = notas.reduce((s, o) => s + (+o.val || 0), 0);

  const body = `
    <div style="margin-bottom:12px;padding:10px;border-radius:8px;background:var(--bg);border:1px solid var(--line)">
      <div><b>Veículo:</b> ${esc(c.v || '—')} ${c.p ? '· ' + esc(c.p) : ''}</div>
      <div><b>Telefone:</b> ${esc(c.t || '—')} ${c.doc ? '· <b>Doc:</b> ' + esc(c.doc) : ''}</div>
      ${c.obs ? `<div class="mut" style="margin-top:4px">📝 ${esc(c.obs)}</div>` : ''}
      <div style="margin-top:6px"><b>Total faturado:</b> <span class="bd ok">${money(totalSpent)}</span></div>
    </div>
    <h4 style="margin:10px 0 6px;font-family:Oswald,sans-serif">Serviços (${hist.length})</h4>
    ${hist.length
      ? hist.map(a => `<p style="border-bottom:1px solid var(--line);padding-bottom:6px"><b>${a.sid}</b> · ${a.aid}<br>${fd(a.d)} às ${esc(a.t)} · ${esc(a.sv)} · <span class="bd ${a.s === 2 ? 'ok' : a.s === 1 ? 'info' : 'warn'}">${STATUS[a.s]}</span></p>`).join('')
      : '<p class="mut">Nenhum serviço agendado.</p>'}
    <h4 style="margin:14px 0 6px;font-family:Oswald,sans-serif">Notas emitidas (${notas.length})</h4>
    ${notas.length
      ? notas.map(o => `<p style="border-bottom:1px solid var(--line);padding-bottom:6px"><b>${nf(o.num)}</b> · ${fd(o.d)} · ${esc(o.sv)} · <b>${money(o.val)}</b> (${esc(o.pag || '—')})</p>`).join('')
      : '<p class="mut">Nenhuma nota emitida para este cliente.</p>'}`;
  infoModal(`${c.cid} · ${c.n}`, body, true);
}

// ==================== AÇÕES: ESTOQUE ====================
function editItem(id) {
  const i = id ? db.it.find(x => x.id === id) : { q: 0, m: 2, v: 0, cat: 'Geral', img: '' };
  modal(id ? 'Editar item' : 'Novo item no estoque', [
    ['n',   'Nome do produto', 'text'],
    ['cat', 'Categoria', 'text'],
    ['q',   'Quantidade atual', 'number', 'min="0"'],
    ['m',   'Estoque mínimo (alerta)', 'number', 'min="0"'],
    ['v',   'Preço unitário (R$)', 'number', 'step="0.01" min="0"']
  ], i, o => {
    if (!o.n.trim()) { toast('Informe o nome do produto.', 'err'); return false; }
    ['q', 'm', 'v'].forEach(k => o[k] = Math.max(0, +o[k] || 0));
    Object.assign(i, o);
    if (!id) { i.id = uid(); db.it.push(i); }
    toast(id ? 'Produto atualizado!' : 'Produto adicionado!');
    saveAndRender();
  });
}

function moveStock(id, sign) {
  const i = db.it.find(x => x.id === id);
  if (!i) return;
  modal(sign > 0 ? `Entrada: ${i.n}` : `Saída: ${i.n}`, [
    ['n',   'Quantidade', 'number', 'min="1"'],
    ['obs', 'Motivo / Observação (opcional)', 'text', 'placeholder="Ex.: Compra fornecedor / Uso em OS"']
  ], { n: 1, obs: '' }, o => {
    const qty = Math.max(1, +o.n || 1);
    if (sign < 0 && qty > i.q) {
      toast(`Quantidade maior que o estoque disponível (${i.q}).`, 'err');
      return false;
    }
    i.q += sign * qty;
    db.movs.push({
      id: uid(), d: today(), h: new Date().toTimeString().slice(0, 5),
      item: i.n, tipo: sign > 0 ? 'Entrada' : 'Saída', qty,
      obs: o.obs.trim(), user: me.n
    });
    if (db.movs.length > 300) db.movs = db.movs.slice(-300);
    toast(sign > 0 ? `+${qty} un. adicionadas` : `-${qty} un. retiradas`);
    saveAndRender();
  });
}

function showStockHistory() {
  const html = db.movs.length
    ? `<div class="tw"><table><thead><tr><th>Data</th><th>Item</th><th>Tipo</th><th>Qtd</th><th>Usuário</th><th>Obs</th></tr></thead><tbody>` +
      db.movs.slice().reverse().map(m => `<tr><td>${fd(m.d)} ${esc(m.h)}</td><td>${esc(m.item)}</td><td><span class="bd ${m.tipo === 'Entrada' ? 'ok' : 'warn'}">${m.tipo}</span></td><td><b>${m.qty}</b></td><td>${esc(m.user)}</td><td>${esc(m.obs || '—')}</td></tr>`).join('') +
      `</tbody></table></div>`
    : '<p class="mut">Nenhuma movimentação registrada ainda.</p>';
  infoModal('Histórico de movimentações', html, true);
}

function deleteItem(id) {
  confirmAsk('Excluir este produto do estoque?', () => {
    db.it = db.it.filter(x => x.id !== id);
    toast('Produto excluído.');
    saveAndRender();
  });
}

function removeItemPhoto(id) {
  const item = db.it.find(x => x.id === id);
  if (!item) return;
  item.img = '';
  toast('Foto removida.');
  saveAndRender();
}

function uploadItemPhoto(id) {
  pickImage(360, 0.72, dataUrl => {
    const item = db.it.find(x => x.id === id);
    if (!item) return;
    item.img = dataUrl;
    toast('Foto do produto salva!');
    saveAndRender();
  });
}

// ==================== AÇÕES: SOLICITAÇÕES ====================
function scheduleFromSol(id) {
  const x = db.sol.find(y => y.id === id);
  if (!x) return;
  if (x.k === 'Visita' && x.d && x.h) {
    if (isSlotBusy(x.d, x.h)) {
      toast('Este horário já está ocupado! Escolha outro ao agendar.', 'warn');
    } else {
      const c = findOrCreateClient(x.n, x.t, x.v);
      db.ag.push({
        id: uid(), c: c.n, ci: c.id, v: x.v, sv: x.sv, d: x.d, t: x.h,
        s: 0, sid: nextCode('s', 'SRV'), aid: nextCode('a', 'AGD')
      });
      x.s = 1;
      toast('Visita agendada com sucesso!');
      saveAndRender();
      return;
    }
  }
  const c = findOrCreateClient(x.n, x.t, x.v);
  modal('Converter solicitação em agendamento', [
    ['d',   'Data', 'date'],
    ['t',   'Horário', 'time'],
    ['sv',  'Serviço', 'text'],
    ['val', 'Valor estimado (R$)', 'number', 'step="0.01" min="0"']
  ], { d: x.d || today(), t: x.h || '09:00', sv: x.sv, val: '' }, o => {
    if (!o.d || !o.t) { toast('Informe data e horário.', 'err'); return false; }
    db.ag.push({
      id: uid(), c: c.n, ci: c.id, v: x.v, sv: o.sv, d: o.d, t: o.t,
      val: o.val ? (+o.val || 0) : '',
      obs: x.x || '',
      s: 0, sid: nextCode('s', 'SRV'), aid: nextCode('a', 'AGD')
    });
    x.s = 1;
    toast('Solicitação convertida em agendamento!');
    saveAndRender();
  });
}

function markSolDone(id) {
  const x = db.sol.find(y => y.id === id);
  if (x) { x.s = 1; toast('Marcada como atendida.'); saveAndRender(); }
}

function deleteSol(id) {
  confirmAsk('Excluir esta solicitação?', () => {
    db.sol = db.sol.filter(x => x.id !== id);
    toast('Solicitação excluída.');
    saveAndRender();
  });
}

// ==================== AÇÕES: GALERIA ====================
function addGalleryPhoto() {
  pickImage(720, 0.72, src => {
    modal('Título da foto', [['t', 'Título', 'text']], { t: '' }, o => {
      db.gal.push({ id: uid(), k: 'img', src, t: o.t.trim() || 'Serviço SOLUTEC' });
      toast('Foto adicionada à galeria!');
      saveAndRender();
    });
  });
}

function addGalleryLink(isIg = false) {
  modal(
    isIg ? 'Incorporar Post ou Reel do Instagram' : 'Link de vídeo ou publicação',
    [
      ['t', 'Título', 'text', isIg ? 'placeholder="Ex.: Polimento técnico Civic"' : ''],
      ['u', isIg ? 'Link do post/reel (https://www.instagram.com/p/… ou /reel/…)' : 'Endereço (https://…)', 'url']
    ],
    {},
    o => {
      if (!safeUrl(o.u)) { toast('Use um link que comece com https://', 'err'); return false; }
      db.gal.push({ id: uid(), k: 'lnk', t: o.t.trim() || (isIg ? 'Post Instagram' : 'Publicação'), u: o.u.trim() });
      toast('Publicação adicionada!');
      saveAndRender();
    }
  );
}

function editGalleryTitle(id) {
  const x = db.gal.find(y => y.id === id);
  modal('Editar título', [['t', 'Título', 'text']], x, o => {
    x.t = o.t.trim() || x.t;
    saveAndRender();
  });
}

function deleteGalleryItem(id) {
  confirmAsk('Excluir item da galeria?', () => {
    db.gal = db.gal.filter(x => x.id !== id);
    toast('Item removido da galeria.');
    saveAndRender();
  });
}

// ==================== AÇÕES: NOTA FISCAL / RECIBO ====================
function updateNotaCfg(k, v) { db.nota[k] = v; saveDB(); renderNotaPreview(); }

function selectNotaAgenda(agId) {
  np.a = agId;
  np.e = '';
  const a = db.ag.find(x => x.id === agId);
  if (a && a.val && !np.v) np.v = a.val;
  VIEWS.nota();
}

function clearNotaDraft() {
  np = { src: 'ag', a: '', c: '', sv: '', v: '', desc: '0', pag: 'Pix', obs: '', e: '', items: [], deductStock: true };
  VIEWS.nota();
}

function renderNotaItemsEditor() {
  const el = $('#nota-items-editor');
  if (!el) return;
  if (!np.items.length) {
    el.innerHTML = '<div class="mut" style="font-size:12.5px">Nenhum item extra adicionado (apenas o serviço principal).</div>';
    return;
  }
  el.innerHTML = np.items.map((it, idx) => `
    <div class="nota-item-row">
      <input value="${esc(it.desc)}" placeholder="Descrição" oninput="np.items[${idx}].desc=this.value;np.e='';renderNotaPreview()">
      <input type="number" min="1" value="${it.qty}" title="Qtd" oninput="np.items[${idx}].qty=Math.max(1,+this.value||1);np.e='';renderNotaPreview()">
      <input type="number" step="0.01" min="0" value="${it.unit}" title="Valor unit." oninput="np.items[${idx}].unit=Math.max(0,+this.value||0);np.e='';renderNotaPreview()">
      <button type="button" class="s x" onclick="removeNotaItem(${idx})">✕</button>
    </div>`).join('');
}

function addNotaCustomItem() {
  np.items.push({ desc: '', qty: 1, unit: 0, stockId: '' });
  np.e = '';
  VIEWS.nota();
}

function addNotaStockItem() {
  if (!db.it.length) { toast('Nenhum produto cadastrado no estoque.', 'warn'); return; }
  const opts = db.it.map(i => [i.id, `${i.n} (${i.q} un. · ${money(i.v)})`]);
  modal('Adicionar produto do estoque à nota', [
    ['id',  'Produto', 'select', opts],
    ['qty', 'Quantidade', 'number', 'min="1"']
  ], { id: db.it[0].id, qty: 1 }, o => {
    const prod = db.it.find(x => x.id === o.id);
    if (!prod) return false;
    const qty = Math.max(1, +o.qty || 1);
    np.items.push({ desc: prod.n, qty, unit: +prod.v || 0, stockId: prod.id });
    np.e = '';
    VIEWS.nota();
  });
}

function removeNotaItem(idx) {
  np.items.splice(idx, 1);
  np.e = '';
  VIEWS.nota();
}

function getNotaDraft() {
  const a = db.ag.find(x => x.id === np.a);
  const c = a ? getClient(a.ci) : getClient(np.c);
  const svVal = Math.max(0, +np.v || 0);
  const extras = (np.items || []).map(it => ({
    desc: (it.desc || '').trim(),
    qty: Math.max(1, +it.qty || 1),
    unit: Math.max(0, +it.unit || 0),
    stockId: it.stockId || ''
  })).filter(it => it.desc);
  const extrasTotal = extras.reduce((s, it) => s + (it.qty * it.unit), 0);
  const bruto = svVal + extrasTotal;
  const desc  = Math.max(0, +np.desc || 0);
  const total = Math.max(0, bruto - desc);
  return {
    a, c,
    sv: a ? a.sv : (np.sv || ''),
    svVal,
    items: extras,
    veh: a ? a.v : [c.v, c.p].filter(Boolean).join(' · '),
    bruto, desc, total
  };
}

function buildNotaMarkup(d, isPreview) {
  const n = db.nota;
  const rows = [];
  if (d.sv) {
    const mainVal = d.svVal != null ? d.svVal : (d.items && d.items.length ? Math.max(0, d.bruto - d.items.reduce((s, i) => s + i.qty * i.unit, 0)) : d.bruto);
    rows.push({ desc: d.sv, qty: 1, unit: mainVal });
  }
  (d.items || []).forEach(it => rows.push(it));

  return `
  <div class="nota">
    <div class="nota-head">
      <img src="${esc(getLogoSrc())}" alt="">
      <div style="text-align:center">
        <h2>${esc(n.head)}</h2>
        <p>${esc(n.sub)}</p>
        ${db.site.doc ? `<p style="font-size:12px">CNPJ/CPF: <b>${esc(db.site.doc)}</b></p>` : ''}
      </div>
    </div>
    ${n.ph ? `<p style="text-align:center;font-size:12.5px"><b>${esc(db.site.phone)}</b>${db.site.addr ? ' · ' + esc(db.site.addr) : ''}</p>` : ''}
    <hr>
    <div class="nt-row">
      <p><b>RECIBO / OS Nº ${nf(d.num)}</b> ${isPreview ? '<small>(prévia)</small>' : ''}</p>
      <p><b>Data:</b> ${fd(d.d)}</p>
    </div>
    <p><b>Cliente:</b> ${esc(d.n || '—')} (${clientCode(d.ci)})${d.doc ? ' · Doc: ' + esc(d.doc) : ''}${d.phone ? ' · ' + esc(d.phone) : ''}</p>
    <p><b>Veículo:</b> ${esc(d.veh || '—')}</p>
    <p style="font-size:11.5px;color:#555">ID Serviço: ${esc(d.sid)} · ID Cliente: ${clientCode(d.ci)} · ID Agend.: ${esc(d.aid || '—')}</p>
    <table class="nota-items">
      <thead><tr><th>Descrição</th><th class="num">Qtd</th><th class="num">Unit.</th><th class="num">Total</th></tr></thead>
      <tbody>
        ${rows.length ? rows.map(r => `
          <tr>
            <td>${esc(r.desc)}</td>
            <td class="num">${r.qty}</td>
            <td class="num">${money(r.unit)}</td>
            <td class="num"><b>${money(r.qty * r.unit)}</b></td>
          </tr>`).join('') : '<tr><td colspan="4" style="color:#666">Nenhum serviço informado</td></tr>'}
      </tbody>
    </table>
    ${d.desc > 0 ? `<div class="nt-row"><p>Subtotal:</p><p>${money(d.bruto)}</p></div><div class="nt-row"><p>Desconto:</p><p>- ${money(d.desc)}</p></div>` : ''}
    <div class="nt-row" style="margin-top:6px"><p><b>Forma de pagamento:</b> ${esc(d.pag || '—')}</p><p style="font-size:20px"><b>Total: ${money(d.val)}</b></p></div>
    ${d.pag === 'Pix' && db.site.pixKey ? `<div class="nota-pix">💠 <b>Chave Pix:</b> ${esc(db.site.pixKey)}</div>` : ''}
    ${d.obs ? `<p style="margin-top:8px"><b>Obs.:</b> ${esc(d.obs)}</p>` : ''}
    <hr>
    <p style="font-size:11.5px">${esc(n.terms)}</p>
    <div class="nota-sign">
      <div>Assinatura do Cliente</div>
      <div>${esc(db.site.name)}</div>
    </div>
    <p style="text-align:center;margin-top:12px"><b>${esc(n.foot)}</b></p>
  </div>`;
}

function renderNotaPreview() {
  const el = $('#pv');
  if (!el) return;
  const emitted = db.notas.find(x => x.id === np.e);
  const dr = getNotaDraft();
  const d = emitted || {
    num: db.nota.next, d: today(), n: dr.c.n, doc: dr.c.doc || '', phone: dr.c.t, veh: dr.veh,
    sv: dr.sv, svVal: dr.svVal, items: dr.items,
    sid: dr.a ? dr.a.sid : '(gerado ao emitir)', aid: dr.a ? dr.a.aid : '',
    bruto: dr.bruto, desc: dr.desc, val: dr.total, pag: np.pag, obs: np.obs, ci: dr.c.id
  };
  el.innerHTML = buildNotaMarkup(d, !emitted);
}

function printNotaRecord(rec) {
  const pr = $('#print-root');
  if (!pr) { print(); return; }
  pr.innerHTML = buildNotaMarkup(rec, false);
  setTimeout(() => {
    window.print();
  }, 120);
}

function emitNota() {
  const dr = getNotaDraft();
  if (!dr.c.id) { toast('Selecione um cliente ou agendamento.', 'err'); return; }
  if (!dr.sv.trim() && !dr.items.length) { toast('Informe a descrição do serviço ou adicione um item.', 'err'); return; }
  while (db.notas.some(x => x.num === db.nota.next)) db.nota.next++;
  const num = db.nota.next++;
  const o = {
    id: uid(), num, d: today(),
    ci: dr.c.id, n: dr.c.n, doc: dr.c.doc || '', phone: dr.c.t || '', veh: dr.veh || '',
    sv: dr.sv.trim() || dr.items[0].desc,
    svVal: dr.svVal,
    items: dr.items,
    sid: dr.a ? dr.a.sid : nextCode('s', 'SRV'),
    aid: dr.a ? dr.a.aid : '',
    bruto: dr.bruto, desc: dr.desc, val: dr.total, pag: np.pag, obs: np.obs.trim()
  };

  // Optional automatic stock deduction
  if (np.deductStock && dr.items.length) {
    dr.items.forEach(it => {
      if (!it.stockId) return;
      const prod = db.it.find(p => p.id === it.stockId);
      if (prod && prod.q >= it.qty) {
        prod.q -= it.qty;
        db.movs.push({
          id: uid(), d: today(), h: new Date().toTimeString().slice(0, 5),
          item: prod.n, tipo: 'Saída', qty: it.qty,
          obs: `Baixa automática · ${nf(num)}`, user: me.n
        });
      }
    });
  }

  db.notas.push(o);
  np.e = o.id;
  saveDB();
  VIEWS.nota();
  toast('Nota ' + nf(o.num) + ' emitida!');
  printNotaRecord(o);
}

function reprintNota(id) {
  const rec = db.notas.find(x => x.id === id);
  if (!rec) return;
  np.e = id;
  renderNotaPreview();
  printNotaRecord(rec);
}

function deleteNota(id) {
  confirmAsk('Excluir esta nota emitida?', () => {
    db.notas = db.notas.filter(x => x.id !== id);
    if (np.e === id) np.e = '';
    toast('Nota excluída.');
    saveAndRender();
  });
}

function setNextNota(v) {
  const x = Math.max(1, +v | 0);
  if (!isAdm()) return;
  if (db.notas.some(o => o.num === x)) { toast('Já existe uma nota com esse número.', 'err'); VIEWS.nota(); return; }
  db.nota.next = x; saveDB(); renderNotaPreview();
}

function editNotaNum(id) {
  if (!isAdm()) return;
  const o = db.notas.find(x => x.id === id);
  modal('Editar número da nota', [['num', 'Número', 'number', 'min="1"']], { num: o.num }, v => {
    const x = Math.max(1, +v.num | 0);
    if (db.notas.some(y => y.num === x && y.id !== id)) { toast('Já existe uma nota com esse número.', 'err'); return false; }
    o.num = x; toast('Número alterado.'); saveAndRender();
  });
}

// ==================== AÇÕES: ADMIN & BACKUP ====================
function setPageMeta(scope, id, k, v) {
  const key = scope === 'pub' ? 'pub_' + id : id;
  (db.pages[key] = db.pages[key] || {})[k] = v;
  saveAndRender();
  toast('Página atualizada!');
}

function openChangePasswordModal() {
  modal('Alterar minha senha', [
    ['cur', 'Senha atual *', 'password'],
    ['n1',  'Nova senha (mín. 4 caracteres) *', 'password'],
    ['n2',  'Confirme a nova senha *', 'password']
  ], {}, o => {
    if (!o.cur || !o.n1) { toast('Preencha a senha atual e a nova senha.', 'err'); return false; }
    if (o.n1.length < 4) { toast('A nova senha deve ter pelo menos 4 caracteres.', 'err'); return false; }
    if (o.n1 !== o.n2) { toast('A confirmação da senha não confere.', 'err'); return false; }
    SolutecAPI.changePassword(o.cur, o.n1).then(res => {
      if (res.ok) toast('Senha alterada com sucesso!');
      else toast(res.error || 'Não foi possível alterar a senha.', 'err');
    });
  });
}

function editUser(idx) {
  const isNew = idx == null;
  const u = isNew ? { role: 'func', n: '', u: '', p: '' } : db.users[idx];
  const oldUsername = u.u;
  modal(isNew ? 'Novo usuário' : 'Editar usuário', [
    ['n', 'Nome', 'text'],
    ['u', 'Usuário (login)', 'text'],
    ['p', isNew ? 'Senha *' : 'Nova senha (deixe vazio para manter)', 'password'],
    ['role', 'Perfil', 'select', [['adm', 'ADM'], ['dono', 'Dono'], ['func', 'Funcionário']]]
  ], { n: u.n, u: u.u, p: '', role: u.role }, o => {
    if (!o.n.trim() || !o.u.trim()) { toast('Preencha nome e usuário.', 'err'); return false; }
    if (isNew && !o.p) { toast('Defina uma senha para o novo usuário.', 'err'); return false; }
    if (db.users.some((x, j) => x.u === o.u.trim() && j !== idx)) { toast('Esse nome de usuário já existe.', 'err'); return false; }
    const renamedSelf = SolutecAPI.online && me.u === oldUsername && o.u.trim() !== oldUsername;
    u.n = o.n.trim();
    u.u = o.u.trim();
    u.role = o.role;
    u.oldU = oldUsername;
    if (o.p) {
      u.newPassword = o.p;
      if (!SolutecAPI.online) u.p = o.p;
    }
    if (isNew) db.users.push(u);
    if (me.u === oldUsername) { me.u = u.u; me.n = u.n; me.role = u.role; }
    const savePromise = SolutecAPI.online ? SolutecAPI.saveState(db) : Promise.resolve(true);
    // Clean transient password/rename fields from memory after snapshot
    delete u.newPassword;
    delete u.oldU;
    if (!SolutecAPI.online) saveDB();
    if (renamedSelf) {
      savePromise.then(() => {
        toast('Login alterado. Entre novamente com o novo usuário.', 'warn');
        logout();
      });
    } else {
      toast('Usuário salvo!');
      renderApp();
    }
  });
}

function deleteUser(idx) {
  const u = db.users[idx];
  if (u.u === me.u || (db.users.filter(x => x.role === 'adm').length < 2 && u.role === 'adm')) {
    toast('Não é possível excluir você mesmo nem o último ADM.', 'err');
    return;
  }
  confirmAsk('Excluir o usuário ' + u.u + '?', () => {
    db.users.splice(idx, 1);
    toast('Usuário excluído.');
    saveAndRender();
  });
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function exportBackupJSON() {
  if (SolutecAPI.online) {
    const raw = await SolutecAPI.downloadBackup();
    if (raw) {
      downloadFile(`solutec_backup_${today()}.json`, raw, 'application/json');
      toast('Backup completo baixado!');
      return;
    }
  }
  downloadFile(`solutec_backup_${today()}.json`, JSON.stringify(db, null, 2), 'application/json');
  toast('Backup baixado com sucesso!');
}

function importBackupJSON() {
  const f = document.createElement('input');
  f.type = 'file'; f.accept = 'application/json,.json';
  f.onchange = () => {
    if (!f.files[0]) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const parsed = JSON.parse(r.result);
        if (!parsed.users || !parsed.site) throw new Error('Formato inválido');
        confirmAsk('Substituir todos os dados atuais por este arquivo de backup?', async () => {
          if (SolutecAPI.online) {
            const res = await SolutecAPI.restoreBackup(parsed);
            if (!res.ok) {
              toast(res.error || 'Erro ao restaurar backup no servidor.', 'err');
              return;
            }
            normalizeDB(res.state, false);
          } else {
            normalizeDB(parsed, true);
          }
          toast('Backup restaurado com sucesso!');
          renderApp();
        });
      } catch (e) {
        toast('Arquivo de backup inválido.', 'err');
      }
    };
    r.readAsText(f.files[0]);
  };
  f.click();
}

const escCsv = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';

function exportClientsCSV() {
  const lines = [['ID', 'Nome', 'CPF/CNPJ', 'Telefone', 'Veículo', 'Placa', 'Obs'].map(escCsv).join(';')];
  db.cl.forEach(c => lines.push([c.cid, c.n, c.doc || '', c.t, c.v, c.p, c.obs || ''].map(escCsv).join(';')));
  downloadFile(`solutec_clientes_${today()}.csv`, '\uFEFF' + lines.join('\n'), 'text/csv;charset=utf-8');
  toast('Lista de clientes exportada!');
}

function exportStockCSV() {
  const lines = [['Produto', 'Categoria', 'Quantidade', 'Mínimo', 'Valor Unit.'].map(escCsv).join(';')];
  db.it.forEach(i => lines.push([i.n, i.cat, i.q, i.m, i.v].map(escCsv).join(';')));
  downloadFile(`solutec_estoque_${today()}.csv`, '\uFEFF' + lines.join('\n'), 'text/csv;charset=utf-8');
  toast('Estoque exportado!');
}

function exportNotasCSV() {
  const lines = [['Nº', 'Data', 'Cliente', 'Veículo', 'Serviço', 'Pagamento', 'Bruto', 'Desconto', 'Total'].map(escCsv).join(';')];
  db.notas.forEach(o => lines.push([nf(o.num), fd(o.d), o.n, o.veh || '', o.sv, o.pag || '', o.bruto, o.desc, o.val].map(escCsv).join(';')));
  downloadFile(`solutec_notas_${today()}.csv`, '\uFEFF' + lines.join('\n'), 'text/csv;charset=utf-8');
  toast('Notas exportadas!');
}

// ==================== INSTAGRAM GRAPH API (OPCIONAL) ====================
async function loadInstagramApiFeed() {
  const box = $('#ig-api-feed');
  if (!box || !db.site.igToken) return;
  if (igApiCache) { renderIgApiCards(box, igApiCache); return; }
  box.innerHTML = '<p class="mut">Carregando publicações do Instagram…</p>';
  try {
    const url = `https://graph.instagram.com/me/media?fields=id,caption,media_type,media_url,permalink,thumbnail_url&limit=9&access_token=${encodeURIComponent(db.site.igToken)}`;
    const resp = await fetch(url);
    const data = await resp.json();
    if (!resp.ok || !data.data) throw new Error(data.error?.message || 'Erro na API');
    igApiCache = data.data;
    renderIgApiCards(box, igApiCache);
  } catch (err) {
    box.innerHTML = `<p class="mut">Não foi possível carregar via Graph API (${esc(err.message)}). Exibindo incorporação padrão abaixo.</p>`;
  }
}

function renderIgApiCards(box, items) {
  if (!items.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="grid">${items.map(it => {
    const thumb = it.media_type === 'VIDEO' ? (it.thumbnail_url || it.media_url) : it.media_url;
    return `
    <div class="card">
      <div class="ph" style="height:200px"><img src="${esc(thumb)}" alt="Instagram"></div>
      <p class="mut" style="margin:4px 0 8px">${esc((it.caption || '').slice(0, 90))}${(it.caption || '').length > 90 ? '…' : ''}</p>
      <a class="s" target="_blank" rel="noopener noreferrer" href="${esc(it.permalink)}">Ver no Instagram ↗</a>
    </div>`;
  }).join('')}</div>`;
}

// ==================== SITE PÚBLICO ====================
const getSlots = () => {
  const s = db.site, r = [];
  const start = +String(s.open || '08:00').slice(0, 2);
  const end   = +String(s.close || '18:00').slice(0, 2);
  for (let h = start; h < end; h++) r.push(String(h).padStart(2, '0') + ':00');
  return r;
};

const getOpenDays = () => {
  const r = [], now = new Date();
  for (let i = 0; r.length < 12 && i < 30; i++) {
    const x = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    if (x.getDay() !== 0) r.push(iso(x));
  }
  return r;
};

const isSlotBusy = (d, t) => {
  const hh = t.slice(0, 2);
  const fromAg = (db.ag || []).some(a => a.d === d && String(a.t).slice(0, 2) === hh);
  const fromPub = (db.busySlots || []).some(a => a.d === d && String(a.t).slice(0, 2) === hh);
  return fromAg || fromPub;
};
const isSlotPast = (d, t) => d === today() && +t.slice(0, 2) <= new Date().getHours();

const servOptions = (sel = '') => db.serv.map(x => {
  const name = x.split('|')[0];
  return `<option value="${esc(name)}" ${name === sel ? 'selected' : ''}>${esc(name)}</option>`;
}).join('');

const socialBtns = () =>
  `<a class="bt2" target="_blank" rel="noopener noreferrer" href="${waShop('Olá! Vim pelo site da ' + db.site.name + '.')}">💬 WhatsApp</a> ` +
  SOCIALS.filter(x => safeUrl(db.site[x[0]])).map(x => `<a class="bt2" target="_blank" rel="noopener noreferrer" href="${esc(safeUrl(db.site[x[0]]))}">${x[1]}</a>`).join(' ');

function selectServiceQuote(idx) {
  const raw = db.serv[idx] || '';
  preServ = raw.split('|')[0] || '';
  location.hash = 'orcamento';
}

function renderPublic(id) {
  const p = getPageMeta('pub', id);
  const s = db.site;
  const shopSt = getShopOpenStatus();
  updateWatermark();
  renderWaWidget(true);
  toggleDrawer(false);

  $('#app').innerHTML = `
  <div id="mob-bar">
    <button type="button" class="mob-menu-btn" onclick="toggleDrawer()" aria-label="Menu">☰</button>
    <img src="${esc(getLogoSrc())}" alt="${esc(s.name)}">
    <b>${esc(s.name)}</b>
    <button type="button" class="s" onclick="toggleTheme()" title="Tema">🌓</button>
  </div>
  <div id="drawer-backdrop" onclick="toggleDrawer(false)"></div>
  <aside class="pub">
    <div class="brand">
      <img src="${esc(getLogoSrc())}" alt="${esc(s.name)}">
      <b class="chrome">${esc(s.name)}</b>
      <small>${esc(s.tag)}</small>
    </div>
    <nav>
      ${Object.keys(PB).map(i => {
        const q = getPageMeta('pub', i);
        return `<a class="nv ${i === id ? 'on' : ''}" style="--ac:${q.ac}" href="#${i}" onclick="toggleDrawer(false)"><span>${renderIconHtml(q.icon)}</span><em>${esc(q.title)}</em></a>`;
      }).join('')}
    </nav>
    <div class="me">
      <div class="me-btns">
        <button type="button" onclick="toggleTheme()">🌓 Alternar tema</button>
        <button type="button" onclick="location.hash='funcionarios'">🔒 Área interna</button>
      </div>
    </div>
  </aside>
  <main style="--ac:${p.ac}">
    <header>
      <div class="head-left">
        <span class="ic">${renderIconHtml(p.icon)}</span>
        <div><h1>${esc(p.title)}</h1><p>${esc(p.sub)}</p></div>
      </div>
      <div class="head-right">
        <span class="status-pill ${shopSt.open ? 'open' : 'closed'}">${shopSt.label}</span>
      </div>
    </header>
    <section id="ct"></section>
    <footer class="pf">
      <div>
        <b class="chrome" style="font-size:24px">${esc(s.name)}</b>
        <div>${esc(s.tag)}</div>
        <div style="color:#aab1bc">${esc(s.slogan)}</div>
      </div>
      <div>
        📍 ${esc(s.addr || 'Endereço em breve')}<br>
        📞 <a href="tel:${digits(s.phone)}">${esc(s.phone)}</a><br>
        🕒 Seg. a sáb., ${esc(s.open)} às ${esc(s.close)}
      </div>
      <div>${socialBtns()}</div>
      <div><a href="#funcionarios">🔒 Área dos funcionários</a></div>
    </footer>
  </main>`;

  PUB_VIEWS[id]();
  scrollTo(0, 0);
}

const PUB_VIEWS = {
  inicio() {
    const s = db.site;
    const heroMedia = db.media.hero
      ? `<img class="hero-img" src="${esc(db.media.hero)}" alt="${esc(s.name)}">`
      : `<video src="${DEFAULT_VID}" autoplay muted loop playsinline></video>`;

    $('#ct').innerHTML = `
    <div class="hero">
      <div style="flex:1;min-width:240px">
        <h2 class="chrome" style="font-size:36px">${esc(s.slogan.split('·')[0])}</h2>
        <p>${esc(s.about)}</p>
        <div class="hero-badges">
          <span class="hero-badge">🛡️ Garantia no serviço</span>
          <span class="hero-badge">⚡ Atendimento ágil</span>
          <span class="hero-badge">✨ Acabamento técnico</span>
        </div>
        <div class="tb" style="margin-bottom:0">
          <a class="p" href="#orcamento">💬 Solicitar orçamento</a>
          <a class="g" style="background:rgba(255,255,255,.12);color:#fff;border-color:rgba(255,255,255,.25)" href="#visita">🗓️ Marcar visita</a>
          <a class="g" style="background:rgba(255,255,255,.12);color:#fff;border-color:rgba(255,255,255,.25)" href="#contato">📍 Como chegar</a>
        </div>
      </div>
      ${heroMedia}
    </div>
    <h2 style="margin:24px 0 12px;font-size:24px">Nossos serviços</h2>
    <div class="grid">
      ${db.serv.map((x, i) => {
        const [t, d] = x.split('|');
        const customIcon = db.media.servIcons[i];
        return `
        <div class="card hoverable" style="display:flex;flex-direction:column">
          <div class="sv-ic">${customIcon ? `<img src="${esc(customIcon)}" alt="${esc(t)}">` : SERV_ICONS[i % SERV_ICONS.length]}</div>
          <h3>${esc(t)}</h3>
          <p class="mut" style="flex:1">${esc(d || '')}</p>
          <button class="s" style="margin-top:10px" onclick="selectServiceQuote(${i})">Pedir orçamento →</button>
        </div>`;
      }).join('')}
    </div>
    <div class="two">
      <div class="card">
        <h3>Cuidados que recomendamos</h3>
        ${s.msgs.map(m => `<p>🔧 ${esc(m)}</p>`).join('')}
      </div>
      <div class="card">
        <h3>Onde estamos</h3>
        <p class="mut" style="margin-bottom:10px">📍 ${esc(s.addr)}</p>
        <div class="map-box" style="height:220px">
          <iframe loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="${esc(getMapEmbedSrc())}"></iframe>
        </div>
        <div class="tb" style="margin:10px 0 0">
          ${getMapOpenUrl() ? `<a class="p" target="_blank" rel="noopener noreferrer" href="${esc(getMapOpenUrl())}">🗺️ Abrir no Google Maps</a>` : ''}
          <a class="g" target="_blank" rel="noopener noreferrer" href="${esc(getMapDirectionsUrl())}">🚗 Traçar rota</a>
        </div>
      </div>
    </div>`;
  },

  orcamento() {
    pendingQuoteFiles = [];
    $('#ct').innerHTML = `
    <div class="card" style="max-width:650px">
      <h3>Peça seu orçamento</h3>
      <label>Seu nome *<input id="qn" placeholder="Como podemos te chamar?"></label>
      <label>Telefone / WhatsApp *<input id="qt" type="tel" placeholder="(61) 99999-9999" oninput="maskPhoneInput(this)"></label>
      <label>Veículo<input id="qv" placeholder="Modelo e ano (ex.: Civic 2020)"></label>
      <label>Serviço<select id="qs">${servOptions(preServ)}</select></label>
      <label>O que precisa ser feito?<textarea id="qd" rows="3" placeholder="Descreva o detalhe, trinca ou serviço desejado..."></textarea></label>
      <label>Fotos do veículo/serviço (opcional · até 4 fotos)<input id="qf" type="file" accept="image/jpeg,image/png,image/webp" multiple onchange="previewQuotePhotos(this)"></label>
      <div id="qf-prev" class="photo-previews"></div>
      <button id="q-btn" class="p" onclick="sendOrcamento()">💬 Pedir orçamento</button>
      <div id="rs"></div>
    </div>`;
    preServ = '';
  },

  visita() {
    const ds = getOpenDays();
    if (!VP.d || !ds.includes(VP.d)) VP.d = ds[0];
    $('#ct').innerHTML = `
    <div class="card" style="max-width:650px">
      <h3>Agende sua visita</h3>
      <label>Seu nome *<input id="vn" placeholder="Seu nome completo"></label>
      <label>Telefone / WhatsApp *<input id="vt" type="tel" placeholder="(61) 99999-9999" oninput="maskPhoneInput(this)"></label>
      <label>Veículo<input id="vv" placeholder="Modelo e ano"></label>
      <label>Serviço<select id="vs">${servOptions()}</select></label>
      <label>Dia
        <select id="vd" onchange="VP.d=this.value;VP.t='';fillVisitaSlots()">
          ${ds.map(d => `<option value="${d}" ${d === VP.d ? 'selected' : ''}>${wd(d)}</option>`).join('')}
        </select>
      </label>
      <label>Horário livre *
        <div id="vslots" class="sl" style="margin-top:6px"></div>
        <input type="hidden" id="vh" value="${esc(VP.t || '')}">
      </label>
      <button id="v-btn" class="p" onclick="sendVisita()">🗓️ Confirmar pedido de visita</button>
      <div id="rs"></div>
    </div>`;
    fillVisitaSlots();
  },

  agenda() {
    const ds = getOpenDays();
    AD = ds.includes(AD) ? AD : ds[0];
    $('#ct').innerHTML = `
    <div class="tb">
      ${ds.map(d => `<button class="s ${d === AD ? 'on' : ''}" onclick="AD='${d}';PUB_VIEWS.agenda()">${wd(d)}</button>`).join('')}
    </div>
    <div class="card">
      <h3>${wd(AD)}</h3>
      <div class="sl">
        ${getSlots().map(t => {
          const b = isSlotBusy(AD, t), p = isSlotPast(AD, t);
          return `<button ${b || p ? 'disabled' : ''} onclick="VP={d:'${AD}',t:'${t}'};location.hash='visita'"><b>${t}</b><br><small>${b ? 'Ocupado' : p ? 'Encerrado' : 'Livre'}</small></button>`;
        }).join('')}
      </div>
      <p class="mut" style="margin-top:12px">Toque em um horário livre para marcar sua visita.</p>
    </div>`;
  },

  galeria() {
    const igProfile = getInstagramProfileEmbedUrl();
    const igHandle = getInstagramHandle();
    const items = db.gal.map(x => {
      if (x.k === 'img') {
        return `<div class="card hoverable"><div class="ph zoomable" style="height:200px" onclick="openLightbox('${esc(x.src)}','${esc(x.t)}')"><img src="${esc(x.src)}" alt="${esc(x.t)}"></div><b>${esc(x.t)}</b></div>`;
      }
      const igPost = getInstagramPostEmbedUrl(x.u);
      if (igPost) {
        return `<div class="card ig-card"><iframe src="${esc(igPost)}" loading="lazy" allowtransparency="true"></iframe><div style="margin-top:6px;display:flex;justify-content:space-between;align-items:center"><b>${esc(x.t)}</b><a class="s" target="_blank" rel="noopener noreferrer" href="${esc(safeUrl(x.u))}">Instagram ↗</a></div></div>`;
      }
      return `<div class="card"><div class="ph" style="height:110px">▶️</div><b>${esc(x.t)}</b><p style="margin-top:8px">${safeUrl(x.u) ? `<a class="g" target="_blank" rel="noopener noreferrer" href="${esc(safeUrl(x.u))}">Ver publicação ↗</a>` : ''}</p></div>`;
    }).join('');

    $('#ct').innerHTML = `
    <div class="tb">${socialBtns()}</div>
    <div id="ig-api-feed"></div>
    ${db.site.igEmbed && igProfile ? `
    <div class="card">
      <div class="tb" style="justify-content:space-between;margin-bottom:10px">
        <h3>📷 Instagram Oficial${igHandle ? ' · @' + esc(igHandle) : ''}</h3>
        <a class="p" target="_blank" rel="noopener noreferrer" href="${esc(safeUrl(db.site.ig))}">Seguir no Instagram ↗</a>
      </div>
      <div class="ig-wrap">
        <iframe src="${esc(igProfile)}" loading="lazy" allowtransparency="true"></iframe>
      </div>
    </div>` : ''}
    <div class="grid">
      <div class="card"><video src="${DEFAULT_VID}" controls muted loop playsinline style="width:100%;border-radius:8px"></video><b>Vídeo da ${esc(db.site.name)}</b></div>
      ${items}
    </div>`;

    if (db.site.igToken) loadInstagramApiFeed();
  },

  contato() {
    const s = db.site;
    const m = getMapOpenUrl();
    const dir = getMapDirectionsUrl();
    $('#ct').innerHTML = `
    <div class="two">
      <div class="card">
        <h3>Onde estamos</h3>
        <p>📍 <b>${esc(s.addr || 'Endereço em breve.')}</b></p>
        <p>🕒 Segunda a sábado, das ${esc(s.open)} às ${esc(s.close)}</p>
        <div class="tb" style="margin:12px 0">
          ${m ? `<a class="p" target="_blank" rel="noopener noreferrer" href="${esc(m)}">🗺️ Abrir no Google Maps</a>` : ''}
          ${dir ? `<a class="g" target="_blank" rel="noopener noreferrer" href="${esc(dir)}">🚗 Traçar rota agora</a>` : ''}
        </div>
        <h3 style="margin-top:16px">Fale com a gente</h3>
        <p>📞 <a href="tel:${digits(s.phone)}" style="color:var(--ac);font-weight:700">${esc(s.phone)}</a></p>
        <div class="tb" style="margin-top:10px">
          ${socialBtns()}
          ${db.site.waChatOn ? `<button class="p" style="background:#25d366;border-color:#25d366" onclick="toggleWaChat(true)">💬 Abrir Chat</button>` : ''}
        </div>
      </div>
      <div class="card">
        <h3>Mapa interativo</h3>
        <div class="map-box">
          <iframe loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="${esc(getMapEmbedSrc())}"></iframe>
        </div>
      </div>
    </div>`;
  }
};

function previewQuotePhotos(inp) {
  const prev = $('#qf-prev');
  pendingQuoteFiles = [...(inp.files || [])].slice(0, 4);
  if (!prev) return;
  prev.innerHTML = '';
  pendingQuoteFiles.forEach(file => {
    const url = URL.createObjectURL(file);
    const d = document.createElement('div');
    d.className = 'photo-thumb';
    d.innerHTML = `<img src="${url}" alt="">`;
    d.onclick = () => openLightbox(url, file.name);
    prev.appendChild(d);
  });
}

function fillVisitaSlots() {
  const d = $('#vd').value;
  const list = getSlots().filter(t => !isSlotBusy(d, t) && !isSlotPast(d, t));
  if (!list.includes(VP.t)) VP.t = list[0] || '';
  $('#vh').value = VP.t;
  $('#vslots').innerHTML = list.length
    ? list.map(t => `<button type="button" class="${t === VP.t ? 'sel' : ''}" onclick="VP.t='${t}';fillVisitaSlots()">${t}</button>`).join('')
    : '<span class="mut">Sem horários livres neste dia. Escolha outra data.</span>';
}

function showPublicDone(msg, files) {
  SH = { f: files, m: msg };
  $('#rs').innerHTML = `
  <div class="card" style="margin:14px 0 0;border-top-color:var(--ok)">
    <b>✅ Pedido registrado com sucesso!</b>
    <p>Para agilizar o atendimento da ${esc(db.site.name)}, envie também a mensagem pelo WhatsApp:</p>
    <div class="tb" style="margin:8px 0 0">
      <a class="p" target="_blank" rel="noopener noreferrer" href="${waShop(msg)}">💬 Enviar pelo WhatsApp</a>
      ${files.length && navigator.canShare && navigator.canShare({ files }) ? `<button class="g" onclick="shareFiles()">📎 Enviar com as fotos</button>` : ''}
    </div>
  </div>`;
}

const shareFiles = () => navigator.share({ files: SH.f, text: SH.m }).catch(() => {});

async function sendOrcamento() {
  const g = i => ($('#' + i)?.value || '').trim();
  const n = g('qn'), t = g('qt');
  if (!n || digits(t).length < 8) { toast('Informe seu nome e um telefone válido.', 'err'); return; }

  const btnEl = $('#q-btn');
  if (btnEl) { btnEl.disabled = true; btnEl.textContent = 'Enviando…'; }

  const files = pendingQuoteFiles.slice(0, 4);
  const uploadedUrls = [];
  let failedUploads = 0;
  for (const file of files) {
    if (SolutecAPI.online) {
      const readyFile = await prepareImageForUpload(file, 1600, 0.82);
      const url = await SolutecAPI.uploadImage(readyFile, true);
      if (url) uploadedUrls.push(url);
      else failedUploads++;
    } else {
      try { uploadedUrls.push(await compressImageToDataUrl(file, 600, 0.7)); } catch (e) { failedUploads++; }
    }
  }
  if (failedUploads > 0) {
    toast(`${failedUploads} foto(s) não pôde(ram) ser enviada(s) (${SolutecAPI.lastUploadError || 'use JPG, PNG ou WebP até 5 MB'}).`, 'warn');
  }

  const payload = {
    k: 'Orçamento',
    n,
    t,
    v: g('qv'),
    sv: g('qs'),
    x: g('qd'),
    f: files.length,
    imgs: uploadedUrls
  };

  if (SolutecAPI.online) {
    const res = await SolutecAPI.submitPublicSolicitacao(payload);
    if (!res.ok) {
      if (btnEl) { btnEl.disabled = false; btnEl.textContent = '💬 Pedir orçamento'; }
      toast(res.error || 'Erro ao registrar orçamento.', 'err');
      return;
    }
  } else {
    db.sol.push({ id: uid(), ...payload, s: 0 });
    saveDB();
  }

  if (btnEl) { btnEl.disabled = false; btnEl.textContent = '💬 Pedir orçamento'; }
  const msg = `Olá! Sou ${n}. Quero um orçamento de ${g('qs')}. Veículo: ${g('qv') || '—'}. ${g('qd')} ${files.length ? '(' + files.length + ' foto(s) anexadas no sistema) ' : ''}Tel: ${t}`;
  showPublicDone(msg, files);
  ['qn', 'qt', 'qv', 'qd'].forEach(i => { const el = $('#' + i); if (el) el.value = ''; });
  if ($('#qf')) $('#qf').value = '';
  if ($('#qf-prev')) $('#qf-prev').innerHTML = '';
  pendingQuoteFiles = [];
  toast('Orçamento registrado com sucesso!');
}

async function sendVisita() {
  const g = i => ($('#' + i)?.value || '').trim();
  const n = g('vn'), t = g('vt'), d = g('vd'), h = g('vh');
  if (!n || digits(t).length < 8 || !h) { toast('Informe nome, telefone válido e escolha um horário livre.', 'err'); return; }

  const btnEl = $('#v-btn');
  if (btnEl) { btnEl.disabled = true; btnEl.textContent = 'Enviando…'; }

  const payload = { k: 'Visita', n, t, v: g('vv'), sv: g('vs'), d, h, x: '', f: 0, imgs: [] };

  if (SolutecAPI.online) {
    const res = await SolutecAPI.submitPublicSolicitacao(payload);
    if (!res.ok) {
      if (btnEl) { btnEl.disabled = false; btnEl.textContent = '🗓️ Confirmar pedido de visita'; }
      toast(res.error || 'Erro ao registrar visita.', 'err');
      return;
    }
  } else {
    db.sol.push({ id: uid(), ...payload, s: 0 });
    saveDB();
  }

  if (btnEl) { btnEl.disabled = false; btnEl.textContent = '🗓️ Confirmar pedido de visita'; }
  const msg = `Olá! Sou ${n}. Quero marcar uma visita para ${g('vs')} em ${fd(d)} às ${h}. Veículo: ${g('vv') || '—'}. Tel: ${t}`;
  showPublicDone(msg, []);
  ['vn', 'vt', 'vv'].forEach(i => { const el = $('#' + i); if (el) el.value = ''; });
  toast('Pedido de visita registrado!');
}

// ==================== INICIALIZAÇÃO & ROTEAMENTO ====================
function route() {
  const h = location.hash.slice(1) || 'inicio';
  if (h === 'funcionarios') {
    me ? renderApp() : showLogin();
  } else {
    renderPublic(PB[h] ? h : 'inicio');
  }
}

async function bootApp() {
  initTheme();
  const online = await SolutecAPI.checkOnline();
  if (online) {
    const user = await SolutecAPI.fetchMe();
    if (user) {
      const privData = await SolutecAPI.fetchPrivateState();
      if (privData) {
        normalizeDB(privData, false);
        me = user;
      }
    }
    if (!me) {
      const pubData = await SolutecAPI.fetchPublicState();
      normalizeDB(defaultDB(), false);
      if (pubData) applyPublicState(pubData);
    }
  } else {
    loadLocalDB();
    try {
      const savedUser = sessionStorage.getItem('sm');
      me = db.users.find(u => u.u === savedUser) || null;
    } catch (e) { me = null; }
  }
  addEventListener('hashchange', route);
  route();
}

bootApp();
