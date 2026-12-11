// ==================== ESTADO & PERSISTÊNCIA ====================
let db = null;
let me = null;
let cur = 'painel';
let np = { src:'ag', a:'', c:'', sv:'', v:'', desc:'0', pag:'Pix', obs:'', e:'' };
let agendaFilter = { q:'', period:'all' };
let stockFilter  = { q:'', cat:'', low:false };
let solFilter    = 'pending';
let notaQuery    = '';
let AD = '';
let VP = {};
let preServ = '';
let SH = {};
let igApiCache = null;

function normalizeDB(raw) {
  const def = defaultDB();
  db = raw || def;
  for (const k in def) if (db[k] == null) db[k] = def[k];
  db.site = { ...def.site, ...db.site };
  // Garantir endereço, mapa e instagram atualizados caso ainda estejam vazios no navegador antigo
  if (!db.site.addr)   db.site.addr   = def.site.addr;
  if (!db.site.mapUrl) db.site.mapUrl = def.site.mapUrl;
  if (!db.site.ig)     db.site.ig     = def.site.ig;
  db.media = { ...def.media, ...(db.media || {}) };
  db.media.servIcons = db.media.servIcons || {};
  db.nota  = { ...def.nota,  ...db.nota };
  db.seq   = { ...def.seq,   ...(db.seq || {}) };
  db.movs  = db.movs  || [];
  db.notas = db.notas || [];
  db.nota.next = db.nota.next || 1;
  db.cl.forEach(c => { c.cid = c.cid || nextCode('c','CLI'); });
  db.ag.forEach(a => {
    a.sid = a.sid || nextCode('s','SRV');
    a.aid = a.aid || nextCode('a','AGD');
    if (!a.ci && a.c) a.ci = findOrCreateClient(a.c, '', a.v).id;
  });
  saveDB(true);
}

function loadDB() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch(e) { raw = null; }
  normalizeDB(raw);
}

function saveDB(silent = false) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch (e) {
    if (!silent && !SolutecAPI.online) toast('Armazenamento local cheio! Reduza imagens ou use o servidor backend.', 'err');
  }
  if (SolutecAPI.online) {
    SolutecAPI.saveState(db);
  }
}

function getStorageStats() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || '';
    const kb = Math.round((raw.length * 2) / 1024);
    const maxKb = 5120; // ~5MB típico de localStorage
    const pct = Math.min(100, Math.round((kb / maxKb) * 100));
    return { kb, maxKb, pct };
  } catch(e) {
    return { kb:0, maxKb:5120, pct:0 };
  }
}

// ==================== UTILITÁRIOS ====================
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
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

function isImageSrc(val) {
  const s = String(val || '');
  return s.startsWith('data:image/') || s.startsWith('assets/') || s.startsWith('/assets/') || /^https?:\/\//i.test(s);
}
function renderIconHtml(icon) {
  if (isImageSrc(icon)) {
    return `<img src="${esc(icon)}" alt="">`;
  }
  return esc(icon || '');
}

function findOrCreateClient(name, phone = '', veh = '', plate = '') {
  name = String(name || '').trim();
  let c = db.cl.find(x => x.n.trim().toLowerCase() === name.toLowerCase());
  if (!c) {
    c = { id: uid(), cid: nextCode('c','CLI'), n: name, t: phone, v: veh, p: plate };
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
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 220); }, 3200);
}

// Helper universal para upload + compressão de imagem via Canvas
function pickImage(maxDim, quality, cb) {
  const f = document.createElement('input');
  f.type = 'file';
  f.accept = 'image/*';
  f.onchange = async () => {
    const file = f.files[0];
    if (!file) return;
    if (SolutecAPI.online) {
      const uploadedUrl = await SolutecAPI.uploadImage(file);
      if (uploadedUrl) { cb(uploadedUrl); return; }
    }
    const r = new FileReader();
    r.onload = () => {
      const im = new Image();
      im.onload = () => {
        const s = Math.min(1, maxDim / Math.max(im.width, im.height));
        const c = document.createElement('canvas');
        c.width  = Math.max(1, Math.round(im.width * s));
        c.height = Math.max(1, Math.round(im.height * s));
        const ctx = c.getContext('2d');
        ctx.drawImage(im, 0, 0, c.width, c.height);
        const isPng = file.type === 'image/png';
        const dataUrl = isPng ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', quality);
        cb(dataUrl);
      };
      im.src = r.result;
    };
    r.readAsDataURL(file);
  };
  f.click();
}

// ==================== INSTAGRAM & MAPS EMBED HELPERS ====================
function getInstagramProfileEmbedUrl() {
  const raw = safeUrl(db.site.ig);
  if (!raw) return '';
  const m = raw.match(/instagram\.com\/([A-Za-z0-9._]+)/i);
  if (!m) return '';
  const user = m[1];
  if (['p','reel','tv','stories','explore'].includes(user.toLowerCase())) return '';
  return `https://www.instagram.com/${user}/embed`;
}

function getInstagramPostEmbedUrl(u) {
  const raw = safeUrl(u);
  if (!raw) return '';
  const m = raw.match(/instagram\.com\/(p|reel|tv)\/([A-Za-z0-9_-]+)/i);
  if (!m) return '';
  return `https://www.instagram.com/${m[1]}/${m[2]}/embed`;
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
  try { localStorage.setItem(THEME_KEY, next); } catch(e) {}
  toast(next === 'dark' ? 'Tema escuro ativado' : 'Tema claro ativado');
}

// ==================== MARCA D'ÁGUA ====================
function updateWatermark() {
  const wmImg = $('#wm');
  if (wmImg) wmImg.src = getWmSrc();
  const n = esc(db.site.name);
  const car = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="#7d8591" stroke-width="3"><path d="M4 78H24C26 60 56 60 58 78H150C152 60 182 60 184 78H204V62C204 54 194 50 180 48L154 28C148 22 142 20 134 20H86C78 20 72 22 66 28L44 46C26 48 10 52 4 60Z"/><path d="M60 46L84 26H134L150 46Z"/><circle cx="41" cy="78" r="13"/><circle cx="167" cy="78" r="13"/></g>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="380">${car(20,20,1.1)}${car(300,210,1.1)}<text x="270" y="80" font-family="Impact,Arial Black,sans-serif" font-size="44" fill="#d10f1a" opacity=".8">${n}</text><text x="20" y="190" font-family="Arial,sans-serif" font-size="15" font-weight="700" fill="#7d8591">POLIMENTOS • PARABRISAS • ESTÉTICA</text><text x="40" y="340" font-family="Impact,sans-serif" font-size="30" fill="#7d8591" opacity=".7">${n}</text><text x="310" y="330" font-family="Arial,sans-serif" font-size="13" fill="#7d8591">VIDROS AUTOMOTIVOS • BRILHO E PROTEÇÃO</text></svg>`;
  document.documentElement.style.setProperty('--wm', 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")');
}

// ==================== WIDGET CHAT WHATSAPP ====================
function renderWaWidget(show) {
  const root = $('#wa-widget-root');
  if (!root) return;
  if (!show || !db.site.waChatOn) {
    root.innerHTML = '';
    return;
  }
  const quickTopics = [
    'Orçamento de para-brisa',
    'Reparo de trinca',
    'Polimento técnico',
    'Localização e horários'
  ];
  root.innerHTML = `
  <div id="wa-chat" aria-label="Chat WhatsApp">
    <div class="wa-head">
      <img src="${getLogoSrc()}" alt="">
      <div>
        <b>Atendimento ${esc(db.site.name)}</b>
        <small>🟢 Online · Responde no WhatsApp</small>
      </div>
      <button type="button" onclick="toggleWaChat(false)" title="Fechar">✕</button>
    </div>
    <div class="wa-body">
      <div class="wa-bub">${esc(db.site.waChatMsg)}</div>
      <div class="wa-quick">
        ${quickTopics.map(tp => `<button type="button" onclick="setWaQuick('${esc(tp)}')">${esc(tp)}</button>`).join('')}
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

function setWaQuick(topic) {
  const inp = $('#wac-msg');
  if (!inp) return;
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
      return `<label>${esc(label)}<select data-k="${key}">${opt.map(o => {
        const ov = Array.isArray(o) ? o[0] : o;
        const ol = Array.isArray(o) ? o[1] : o;
        return `<option value="${esc(ov)}" ${ov == val ? 'selected' : ''}>${esc(ol)}</option>`;
      }).join('')}</select></label>`;
    }
    if (type === 'area') {
      return `<label>${esc(label)}<textarea data-k="${key}" rows="3">${esc(val)}</textarea></label>`;
    }
    return `<label>${esc(label)}<input data-k="${key}" type="${type}" value="${esc(val)}" ${opt || ''}></label>`;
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
  const first = m.querySelector('input,select,textarea');
  if (first) first.focus();
  return m;
}

const confirmAsk = (title, fn) => modal(title, [], {}, () => { fn(); });

function infoModal(title, html) {
  const m = document.createElement('div');
  m.className = 'mo';
  m.innerHTML = `<div class="md"><h3>${esc(title)}</h3>${html}<div class="bt"><button type="button" class="p">Fechar</button></div></div>`;
  m.querySelector('button').onclick = () => m.remove();
  m.onclick = e => { if (e.target === m) m.remove(); };
  m.onkeydown = e => { if (e.key === 'Escape') m.remove(); };
  document.body.appendChild(m);
}

// ==================== AUTENTICAÇÃO ====================
function showLogin() {
  renderWaWidget(false);
  updateWatermark();
  $('#app').innerHTML = `
  <div class="lg">
    <video src="${DEFAULT_VID}" autoplay muted loop playsinline></video>
    <div class="lc">
      <img src="${getLogoSrc()}" alt="${esc(db.site.name)}">
      <h2>Acesso ao sistema</h2>
      <label>Usuário<input id="lu" autocomplete="username"></label>
      <label>Senha<input id="lp" type="password" autocomplete="current-password"></label>
      <p id="le"></p>
      <button class="p" style="width:100%" onclick="doLogin()">Entrar</button>
      <small>Primeiro acesso: <b>adm / adm123</b>, <b>dono / dono123</b> ou <b>func / func123</b>. Troque as senhas em Administração.</small>
      <div style="margin-top:12px;display:flex;gap:8px;justify-content:space-between">
        <a class="g" href="#inicio">← Voltar ao site</a>
        <button class="g" onclick="toggleTheme()">🌓 Tema</button>
      </div>
    </div>
  </div>`;
  $('#lu').focus();
  $('#lp').onkeydown = e => e.key === 'Enter' && doLogin();
  $('#lu').onkeydown = e => e.key === 'Enter' && $('#lp').focus();
}

function doLogin() {
  const u = db.users.find(x => x.u === $('#lu').value.trim() && x.p === $('#lp').value);
  if (!u) {
    $('#le').textContent = 'Usuário ou senha incorretos. Confira e tente novamente.';
    return;
  }
  me = u;
  try { sessionStorage.setItem('sm', u.u); } catch(e) {}
  cur = 'painel';
  toast('Bem-vindo, ' + u.n + '!');
  renderApp();
}

function logout() {
  me = null;
  try { sessionStorage.removeItem('sm'); } catch(e) {}
  location.hash = 'inicio';
}

const go = page => { cur = page; renderApp(); };
const saveAndRender = () => { saveDB(); renderApp(); };
const btn = (act, label, fn, cls = 's') => can(act) ? `<button type="button" class="${cls}" onclick="${fn}">${label}</button>` : '';

// ==================== SHELL INTERNO ====================
function renderApp() {
  renderWaWidget(false);
  const ids = Object.keys(PD).filter(i => i !== 'admin' || isAdm());
  const p = getPageMeta('adm', cur);
  const pendSol = db.sol.filter(x => !x.s).length;
  updateWatermark();

  $('#app').innerHTML = `
  <aside>
    <div class="brand">
      <img src="${getLogoSrc()}" alt="${esc(db.site.name)}">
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
      <div class="me-btns">
        <button onclick="toggleTheme()">🌓 Tema</button>
        <button onclick="location.hash='inicio'">🌐 Ver site</button>
        <button onclick="logout()">🚪 Sair</button>
      </div>
    </div>
  </aside>
  <main style="--ac:${p.ac}">
    <header>
      <span class="ic">${renderIconHtml(p.icon)}</span>
      <div><h1>${esc(p.title)}</h1><p>${esc(p.sub)}</p></div>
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
  if (!el) return;
  const msgs = db.site.msgs || [];
  el.innerHTML = `<b>DICA</b>${esc(msgs[tickerIdx % msgs.length] || '')}`;
}
setInterval(() => { tickerIdx++; renderTicker(); }, 6000);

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
      .sort((a,b) => (a.d + a.t).localeCompare(b.d + b.t)).slice(0, 6);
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
      <div class="card" style="--ac:#2f8f6b"><div class="mut">Faturamento do mês</div><div class="kpi" style="font-size:28px">${money(fatMes)}</div><div class="mut">${ym.split('-').reverse().join('/')}</div></div>
      <div class="card" style="--ac:#c98a00"><div class="mut">Estoque baixo</div><div class="kpi">${lowItems.length}</div><div class="mut">itens no mínimo</div></div>
      <div class="card" style="--ac:#7a4fd1"><div class="mut">Clientes</div><div class="kpi">${db.cl.length}</div><div class="mut">cadastrados</div></div>
    </div>
    <div class="two">
      <div class="card">
        <h3>Próximos serviços</h3>
        ${nextAg.length ? nextAg.map(a => `
          <p style="display:flex;justify-content:space-between;gap:8px;align-items:center;border-bottom:1px solid var(--line);padding-bottom:6px">
            <span><b>${fd(a.d)} ${esc(a.t)}</b> · ${esc(a.c)} · ${esc(a.sv)}</span>
            <span class="bd ${a.s === 1 ? 'info' : 'warn'}">${STATUS[a.s]}</span>
          </p>`).join('') : '<p class="mut">Nenhum agendamento pendente. Abra a Agenda para marcar o primeiro.</p>'}
      </div>
      <div class="card">
        <h3>Solicitações pendentes do site</h3>
        ${recentSol.length ? recentSol.map(x => `
          <p style="display:flex;justify-content:space-between;gap:8px;align-items:center;border-bottom:1px solid var(--line);padding-bottom:6px">
            <span><span class="bd">${esc(x.k)}</span> <b>${esc(x.n)}</b> · ${esc(x.sv)}</span>
            <button class="s" onclick="go('sol')">Abrir</button>
          </p>`).join('') : '<p class="mut">Nenhuma solicitação pendente no momento.</p>'}
      </div>
    </div>
    <div class="card">
      <h3>Itens para repor</h3>
      ${lowItems.length
        ? lowItems.map(i => `<span class="bd" style="margin:3px">${esc(i.n)} · ${i.q} un. (mín. ${i.m})</span>`).join('')
        : '<span class="bd ok">Estoque em dia</span>'}
    </div>`;
  },

  agenda() {
    const td = today();
    const d7 = iso(new Date(Date.now() + 7 * 86400000));
    const ym = td.slice(0, 7);
    const q  = agendaFilter.q.toLowerCase();

    const filtered = db.ag.filter(a => {
      if (agendaFilter.period === 'today' && a.d !== td) return false;
      if (agendaFilter.period === 'week'  && (a.d < td || a.d > d7)) return false;
      if (agendaFilter.period === 'month' && !(a.d || '').startsWith(ym)) return false;
      if (q) {
        const hay = `${a.c} ${a.v} ${a.sv} ${a.sid} ${a.aid}`.toLowerCase();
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
      <div class="it" style="--ac:${['#e0a100','#3f7cac','#2f8f6b'][a.s]}">
        <div style="display:flex;justify-content:space-between;gap:6px">
          <b>${esc(a.c)}</b>
          ${a.val ? `<span class="bd ok">${money(a.val)}</span>` : ''}
        </div>
        <div class="mut">${fd(a.d)} às ${esc(a.t)} · ${esc(a.v || 'Veículo não informado')}</div>
        <div style="margin:4px 0">${esc(a.sv)}</div>
        <div class="mut" style="font-size:12px">${a.sid} · ${clientCode(a.ci)} · ${a.aid}</div>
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

    $('#ct').innerHTML = `
    <div class="tb">
      ${btn('add', '＋ Novo agendamento', 'editAgenda()', 'p')}
      <input style="max-width:260px" placeholder="Buscar cliente, placa ou serviço" value="${esc(agendaFilter.q)}" oninput="agendaFilter.q=this.value;VIEWS.agenda()">
      <select style="max-width:180px" onchange="agendaFilter.period=this.value;VIEWS.agenda()">
        <option value="all" ${agendaFilter.period==='all'?'selected':''}>Todos os períodos</option>
        <option value="today" ${agendaFilter.period==='today'?'selected':''}>Somente hoje</option>
        <option value="week" ${agendaFilter.period==='week'?'selected':''}>Próximos 7 dias</option>
        <option value="month" ${agendaFilter.period==='month'?'selected':''}>Este mês</option>
      </select>
    </div>
    <div class="cols">
      ${STATUS.map((s, i) => {
        const list = filtered.filter(a => a.s === i).sort((a,b) => (a.d + a.t).localeCompare(b.d + b.t));
        return `<div class="col c${i+1}"><h3>${s} (${list.length})</h3><div class="b">${list.map(cardHtml).join('') || '<span class="mut">Vazio</span>'}</div></div>`;
      }).join('')}
    </div>`;
  },

  clientes() {
    $('#ct').innerHTML = `
    <div class="tb">
      ${btn('add', '＋ Novo cliente', 'editClient()', 'p')}
      <input id="q" placeholder="Buscar por nome, placa, veículo ou telefone" style="max-width:340px" oninput="drawClients()">
      <button class="g" onclick="exportClientsCSV()">⬇️ Exportar CSV</button>
    </div>
    <div class="tw">
      <table>
        <thead><tr><th>ID</th><th>Cliente</th><th>Telefone</th><th>Veículo</th><th>Placa</th><th>Serviços</th><th>Ações</th></tr></thead>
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

    const list = db.it.filter(i => {
      if (stockFilter.low && i.q > i.m) return false;
      if (stockFilter.cat && i.cat !== stockFilter.cat) return false;
      if (stockFilter.q && !(i.n + ' ' + i.cat).toLowerCase().includes(stockFilter.q.toLowerCase())) return false;
      return true;
    });

    $('#ct').innerHTML = `
    <div class="grid-kpi">
      <div class="card"><div class="mut">Produtos</div><div class="kpi">${db.it.length}</div><div class="mut">itens cadastrados</div></div>
      <div class="card" style="--ac:#3f7cac"><div class="mut">Unidades</div><div class="kpi">${totalUn}</div><div class="mut">em estoque</div></div>
      <div class="card" style="--ac:#2f8f6b"><div class="mut">Valor em estoque</div><div class="kpi" style="font-size:28px">${money(totalVal)}</div><div class="mut">custo/venda cadastrado</div></div>
      <div class="card" style="--ac:#d10f1a"><div class="mut">Em alerta</div><div class="kpi">${lowCount}</div><div class="mut">abaixo ou no mínimo</div></div>
    </div>
    <div class="tb">
      ${btn('add', '＋ Novo item', 'editItem()', 'p')}
      <input style="max-width:240px" placeholder="Buscar produto..." value="${esc(stockFilter.q)}" oninput="stockFilter.q=this.value;VIEWS.estoque()">
      <select style="max-width:170px" onchange="stockFilter.cat=this.value;VIEWS.estoque()">
        <option value="">Todas categorias</option>
        ${cats.map(c => `<option value="${esc(c)}" ${stockFilter.cat===c?'selected':''}>${esc(c)}</option>`).join('')}
      </select>
      <label class="chk" style="margin:0"><input type="checkbox" ${stockFilter.low?'checked':''} onchange="stockFilter.low=this.checked;VIEWS.estoque()"> Só estoque baixo</label>
      <button class="g" onclick="showStockHistory()">📜 Histórico (${db.movs.length})</button>
    </div>
    <div class="grid">
      ${list.map(i => `
      <div class="card">
        <div class="ph">${i.img ? `<img src="${i.img}" alt="${esc(i.n)}">` : '🧰'}</div>
        <b>${esc(i.n)}</b> ${i.q <= i.m ? '<span class="bd">Baixo</span>' : ''}
        <div class="mut">${esc(i.cat)} · ${money(i.v)}</div>
        <div class="kpi" style="font-size:30px">${i.q}<span class="mut"> un. (mín. ${i.m})</span></div>
        <div class="tb" style="margin:8px 0 0;gap:5px">
          ${btn('est', '＋ Entrada', `moveStock('${i.id}',1)`)}
          ${btn('est', '− Saída', `moveStock('${i.id}',-1)`)}
          ${btn('edit', '📷', `uploadItemPhoto('${i.id}')`)}
          ${i.img ? btn('edit', '✕ Foto', `removeItemPhoto('${i.id}')`) : ''}
          ${btn('edit', '✎', `editItem('${i.id}')`)}
          ${btn('del', '🗑', `deleteItem('${i.id}')`, 's x')}
        </div>
      </div>`).join('') || '<p class="mut">Nenhum item encontrado com esses filtros.</p>'}
    </div>`;
  },

  sol() {
    const list = db.sol.slice().reverse().filter(x => {
      if (solFilter === 'pending') return !x.s;
      if (solFilter === 'done') return !!x.s;
      return true;
    });

    $('#ct').innerHTML = `
    <div class="tb">
      <button class="s ${solFilter==='pending'?'on':''}" onclick="solFilter='pending';VIEWS.sol()">Pendentes (${db.sol.filter(x=>!x.s).length})</button>
      <button class="s ${solFilter==='done'?'on':''}" onclick="solFilter='done';VIEWS.sol()">Atendidas (${db.sol.filter(x=>x.s).length})</button>
      <button class="s ${solFilter==='all'?'on':''}" onclick="solFilter='all';VIEWS.sol()">Todas (${db.sol.length})</button>
    </div>
    <div class="tw">
      <table>
        <thead><tr><th>Tipo</th><th>Status</th><th>Cliente</th><th>Telefone</th><th>Veículo</th><th>Serviço</th><th>Detalhe</th><th>Ações</th></tr></thead>
        <tbody>
        ${list.map(x => `
        <tr>
          <td><span class="bd info">${esc(x.k)}</span></td>
          <td><span class="bd ${x.s ? 'ok' : 'warn'}">${x.s ? 'Atendida' : 'Pendente'}</span></td>
          <td><b>${esc(x.n)}</b></td>
          <td>${esc(x.t)}</td>
          <td>${esc(x.v || '—')}</td>
          <td>${esc(x.sv)}</td>
          <td>${x.k === 'Visita' ? fd(x.d) + ' ' + esc(x.h) : esc(x.x || '—') + (x.f ? ' · ' + x.f + ' foto(s)' : '')}</td>
          <td>
            <a class="s" target="_blank" rel="noopener noreferrer" href="${waLink(x.t, 'Olá ' + x.n + ', aqui é da ' + db.site.name + ' sobre sua solicitação de ' + x.sv + '.')}" title="WhatsApp">💬</a>
            ${!x.s ? btn('add', '📅 Agendar', `scheduleFromSol('${x.id}')`) : ''}
            ${!x.s ? btn('edit', '✔ Atendida', `markSolDone('${x.id}')`) : ''}
            ${btn('del', '🗑', `deleteSol('${x.id}')`, 's x')}
          </td>
        </tr>`).join('') || '<tr><td colspan="8" class="mut">Nenhuma solicitação nesta aba.</td></tr>'}
        </tbody>
      </table>
    </div>
    <p class="mut" style="margin-top:10px">Pedidos feitos no site aparecem aqui neste navegador e também chegam pelo WhatsApp.</p>`;
  },

  gal() {
    $('#ct').innerHTML = `
    <div class="tb">
      ${btn('add', '📷 Adicionar foto', 'addGalleryPhoto()', 'p')}
      ${btn('add', '📷 Adicionar post/reel do Instagram', 'addGalleryLink(true)', 'g')}
      ${btn('add', '▶️ Adicionar outro link de vídeo', 'addGalleryLink(false)', 'g')}
    </div>
    <div class="grid">
      ${db.gal.map(x => {
        const isIg = !!getInstagramPostEmbedUrl(x.u);
        return `
        <div class="card">
          <div class="ph">${x.k === 'img' ? `<img src="${esc(x.src)}" alt="${esc(x.t)}">` : isIg ? '📸' : '▶️'}</div>
          <b>${esc(x.t)}</b> ${isIg ? '<span class="bd info">Instagram Embed</span>' : ''}
          ${x.k === 'lnk' && safeUrl(x.u) ? `<div class="mut"><a target="_blank" rel="noopener noreferrer" href="${esc(safeUrl(x.u))}">Abrir link ↗</a></div>` : ''}
          <div class="tb" style="margin:8px 0 0">
            ${btn('edit', '✎ Título', `editGalleryTitle('${x.id}')`)}
            ${btn('del', '🗑', `deleteGalleryItem('${x.id}')`, 's x')}
          </div>
        </div>`;
      }).join('') || '<p class="mut">Nenhuma publicação na galeria. Adicione fotos ou links de posts/reels do Instagram para aparecerem incorporados no site.</p>'}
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
      : `<label>Cliente do cadastro<select onchange="np.c=this.value;np.a='';np.e='';VIEWS.nota()"><option value="">Selecione…</option>${db.cl.map(c => `<option value="${c.id}" ${np.c===c.id?'selected':''}>${c.cid} · ${esc(c.n)}</option>`).join('')}</select></label>
         <label>Serviço registrado do cliente<select onchange="selectNotaAgenda(this.value)"><option value="">Serviço avulso</option>${db.ag.filter(a=>a.ci===np.c).map(agOpt).join('')}</select></label>
         ${np.a ? '' : `<label>Descrição do serviço avulso<input value="${esc(np.sv)}" oninput="np.sv=this.value;np.e='';renderNotaPreview()"></label>`}`;

    const totalEmitido = db.notas.reduce((s, o) => s + (+o.val || 0), 0);
    const notasList = db.notas.slice().reverse().filter(o => {
      if (!notaQuery) return true;
      return `${nf(o.num)} ${o.n} ${o.sv} ${o.sid} ${o.pag || ''}`.toLowerCase().includes(notaQuery.toLowerCase());
    });

    $('#ct').innerHTML = `
    <div class="two">
      <div>
        <div class="card">
          <h3>Emitir nota / recibo</h3>
          <label>Número da próxima nota<input type="number" min="1" value="${n.next}" ${isAdm() ? 'onchange="setNextNota(this.value)"' : 'disabled'}></label>
          <label>Origem do cliente
            <select onchange="np.src=this.value;np.a='';np.c='';np.e='';VIEWS.nota()">
              <option value="ag" ${src==='ag'?'selected':''}>Pelo agendamento</option>
              <option value="cl" ${src==='cl'?'selected':''}>Pelo cadastro de clientes</option>
            </select>
          </label>
          ${picker}
          <div class="two" style="gap:10px">
            <label>Valor bruto (R$)<input type="number" step="0.01" min="0" value="${esc(np.v)}" oninput="np.v=this.value;np.e='';renderNotaPreview()"></label>
            <label>Desconto (R$)<input type="number" step="0.01" min="0" value="${esc(np.desc)}" oninput="np.desc=this.value;np.e='';renderNotaPreview()"></label>
          </div>
          <label>Forma de pagamento
            <select onchange="np.pag=this.value;np.e='';renderNotaPreview()">
              ${PAY_METHODS.map(pm => `<option ${np.pag===pm?'selected':''}>${pm}</option>`).join('')}
            </select>
          </label>
          <label>Observações (opcional)<input value="${esc(np.obs)}" placeholder="Ex.: Garantia 90 dias, peça original..." oninput="np.obs=this.value;np.e='';renderNotaPreview()"></label>
          <button class="p" onclick="emitNota()">🖨 Emitir e imprimir</button>
        </div>
        ${ed ? `
        <div class="card">
          <h3>Modelo da nota</h3>
          ${field('head','Título')}
          ${field('sub','Subtítulo', true)}
          ${field('terms','Termos e garantia', true)}
          ${field('foot','Rodapé')}
          <label class="chk"><input type="checkbox" ${n.ph?'checked':''} onchange="updateNotaCfg('ph',this.checked?1:0)"> Mostrar telefone da oficina</label>
        </div>` : '<div class="card"><p class="mut">Seu perfil permite emitir e imprimir. Peça ao Dono ou ADM para alterar o modelo.</p></div>'}
      </div>
      <div id="pv"></div>
    </div>
    <div class="card">
      <div class="tb" style="justify-content:space-between;margin-bottom:10px">
        <h3>Notas emitidas (${db.notas.length} · Total: ${money(totalEmitido)})</h3>
        <input style="max-width:260px" placeholder="Buscar nº, cliente ou serviço" value="${esc(notaQuery)}" oninput="notaQuery=this.value;VIEWS.nota()">
      </div>
      <div class="tw">
        <table>
          <thead><tr><th>Nº</th><th>Data</th><th>Cliente</th><th>Serviço</th><th>Pagto</th><th>Valor</th><th>Ações</th></tr></thead>
          <tbody>
          ${notasList.map(o => {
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
          }).join('') || '<tr><td colspan="7" class="mut">Nenhuma nota emitida.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>`;
    renderNotaPreview();
  },

  admin() {
    const rolesEdit = ['dono', 'func'];
    const st = getStorageStats();
    const siteInp = (k, l, ph = '') => `<label>${l}<input value="${esc(db.site[k])}" placeholder="${esc(ph)}" onchange="db.site['${k}']=this.value;saveAndRender();toast('Salvo')"></label>`;

    $('#ct').innerHTML = `
    <div class="card">
      <h3>🖼️ Imagens e Ícones do Site (Logo, Destaque, Serviços e Produtos)</h3>
      <p class="mut" style="margin-bottom:12px">Altere diretamente as imagens exibidas no site público, login e painel. As fotos são redimensionadas automaticamente para economizar espaço.</p>

      <div class="img-row">
        <div class="img-thumb"><img src="${getLogoSrc()}" alt="Logo"></div>
        <div style="flex:1;min-width:180px"><b>Logo principal</b><div class="mut">Menu lateral, tela de login e chat WhatsApp</div></div>
        <button class="p" onclick="uploadSiteMedia('logo', 520)">📷 Trocar logo</button>
        ${db.media.logo ? `<button class="g" onclick="resetSiteMedia('logo')">↺ Padrão</button>` : ''}
      </div>

      <div class="img-row">
        <div class="img-thumb"><img src="${getWmSrc()}" alt="Marca d'água"></div>
        <div style="flex:1;min-width:180px"><b>Imagem de marca d'água (fundo)</b><div class="mut">Se vazia, usa automaticamente a Logo principal</div></div>
        <button class="g" onclick="uploadSiteMedia('wm', 640)">📷 Trocar fundo</button>
        ${db.media.wm ? `<button class="g" onclick="resetSiteMedia('wm')">↺ Usar logo</button>` : ''}
      </div>

      <div class="img-row">
        <div class="img-thumb">${db.media.hero ? `<img src="${db.media.hero}" alt="Destaque">` : '🎬'}</div>
        <div style="flex:1;min-width:180px"><b>Mídia de destaque da página Início (Hero)</b><div class="mut">${db.media.hero ? 'Usando imagem personalizada' : 'Usando vídeo padrão embutido'}</div></div>
        <button class="g" onclick="uploadSiteMedia('hero', 720)">📷 Enviar foto</button>
        ${db.media.hero ? `<button class="g" onclick="resetSiteMedia('hero')">↺ Voltar ao vídeo</button>` : ''}
      </div>

      <h3 style="margin:14px 0 8px;font-size:16px">Ícones / Imagens dos Serviços</h3>
      <div class="grid">
        ${db.serv.map((s, idx) => {
          const title = s.split('|')[0];
          const custom = db.media.servIcons[idx];
          return `
          <div class="img-row" style="margin:0;flex-direction:column;align-items:flex-start">
            <div style="display:flex;align-items:center;gap:10px;width:100%">
              <div class="img-thumb">${custom ? `<img src="${custom}" alt="">` : SERV_ICONS[idx % SERV_ICONS.length]}</div>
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
            <div class="img-thumb">${i.img ? `<img src="${i.img}" alt="">` : '🧰'}</div>
            <div style="min-width:0"><b style="font-size:14px">${esc(i.n)}</b><div class="mut">${esc(i.cat)}</div></div>
          </div>
          <div class="tb" style="margin:0;gap:6px">
            <button class="s" onclick="uploadItemPhoto('${i.id}')">📷 Trocar foto</button>
            ${i.img ? `<button class="s x" onclick="removeItemPhoto('${i.id}')">✕ Remover</button>` : ''}
          </div>
        </div>`).join('')}
      </div>
    </div>

    <div class="card">
      <h3>🔌 APIs e Integrações (Instagram, Chat WhatsApp e Google Maps)</h3>
      <div class="two">
        <div>
          <h3 style="font-size:16px;margin-bottom:8px">📷 Instagram Interno</h3>
          ${siteInp('ig','Link do perfil Instagram','https://www.instagram.com/solutec.polimentos_e_parabrisa/')}
          <label class="chk" style="margin-bottom:12px">
            <input type="checkbox" ${db.site.igEmbed?'checked':''} onchange="db.site.igEmbed=this.checked?1:0;saveDB();toast('Configuração salva')">
            Exibir feed do Instagram incorporado no site (Galeria)
          </label>
          <label>Token Instagram Graph API (opcional · carrega fotos reais via API)
            <input type="password" value="${esc(db.site.igToken)}" placeholder="Cole o Access Token da Meta (se possuir)" onchange="db.site.igToken=this.value.trim();igApiCache=null;saveDB();toast('Token salvo')">
          </label>
          <p class="mut" style="margin-top:-4px;margin-bottom:14px">Sem token, o site usa automaticamente o embed nativo do Instagram + posts/reels adicionados na Galeria.</p>

          <h3 style="font-size:16px;margin-bottom:8px">💬 Chat Flutuante WhatsApp</h3>
          <label class="chk" style="margin-bottom:10px">
            <input type="checkbox" ${db.site.waChatOn?'checked':''} onchange="db.site.waChatOn=this.checked?1:0;saveDB();toast('Chat atualizado')">
            Ativar botão/chat flutuante do WhatsApp no site público
          </label>
          <label>Mensagem de boas-vindas do chat
            <textarea rows="2" onchange="db.site.waChatMsg=this.value;saveDB();toast('Mensagem salva')">${esc(db.site.waChatMsg)}</textarea>
          </label>
        </div>

        <div>
          <h3 style="font-size:16px;margin-bottom:8px">📍 Mapa e Localização</h3>
          ${siteInp('addr','Endereço completo (usado no mapa embutido)','Quadra ac, 401 - módulo 4 casa 02 lote 38...')}
          ${siteInp('mapUrl','Link direto do Google Maps','https://maps.app.goo.gl/RGHyjQrHPcxrTMjh6')}
          ${siteInp('mapEmbed','URL de Embed personalizada (opcional)','Se vazio, gera o mapa automático pelo endereço')}
          <div class="map-box" style="height:210px;margin-top:8px">
            <iframe loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="${esc(getMapEmbedSrc())}"></iframe>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <h3>🌐 Parâmetros gerais do site público</h3>
      <div class="two">
        <div>
          ${siteInp('name','Nome da empresa')}
          ${siteInp('tag','Subtítulo da marca')}
          ${siteInp('phone','Telefone / WhatsApp')}
          ${siteInp('slogan','Slogan')}
          <div class="two" style="gap:10px">
            ${siteInp('open','Abertura (hh:mm)')}
            ${siteInp('close','Fechamento (hh:mm)')}
          </div>
        </div>
        <div>
          ${siteInp('fb','Facebook (https://…)')}
          ${siteInp('tt','TikTok (https://…)')}
          ${siteInp('yt','YouTube (https://…)')}
          <label>Apresentação da empresa<textarea rows="4" onchange="db.site.about=this.value;saveAndRender();toast('Salvo')">${esc(db.site.about)}</textarea></label>
        </div>
      </div>
      <div class="two" style="margin-top:8px">
        <label>Serviços (um por linha: Título | descrição)<textarea rows="6" onchange="db.serv=this.value.split('\\n').filter(Boolean);saveAndRender();toast('Serviços salvos')">${esc(db.serv.join('\n'))}</textarea></label>
        <label>Recomendações aos clientes (uma por linha)<textarea rows="6" onchange="db.site.msgs=this.value.split('\\n').filter(Boolean);saveAndRender();toast('Dicas salvas')">${esc(db.site.msgs.join('\n'))}</textarea></label>
      </div>
    </div>

    <div class="card">
      <h3>👥 Usuários e Permissões</h3>
      <div class="tb"><button class="p" onclick="editUser()">＋ Novo usuário</button></div>
      <div class="tw" style="margin-bottom:16px">
        <table>
          <thead><tr><th>Nome</th><th>Usuário</th><th>Perfil</th><th>Ações</th></tr></thead>
          <tbody>
          ${db.users.map((u, i) => `
            <tr>
              <td><b>${esc(u.n)}</b></td><td>${esc(u.u)}</td><td>${ROLES[u.role]}</td>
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
              ${rolesEdit.map(r => `<td><input type="checkbox" style="width:auto" ${db.perms[r][a] ? 'checked' : ''} onchange="db.perms.${r}.${a}=this.checked?1:0;saveDB();toast('Permissão atualizada')"></td>`).join('')}
              <td>✔ sempre</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3>🧭 Páginas: ícones (emoji ou imagem) e títulos</h3>
      <p class="mut" style="margin-bottom:10px">Você pode digitar um emoji no primeiro campo ou clicar em 📷 para usar uma imagem como ícone da página.</p>
      <h3 style="font-size:15px;margin-bottom:6px">Páginas internas</h3>
      ${Object.keys(PD).map(i => {
        const p = getPageMeta('adm', i);
        const isImg = isImageSrc(p.icon);
        return `<div class="tb" style="margin-bottom:8px">
          <div class="img-thumb" style="width:38px;height:38px;font-size:20px">${renderIconHtml(p.icon)}</div>
          <button class="s" title="Usar imagem como ícone" onclick="uploadPageIcon('adm','${i}')">📷</button>
          <input style="width:65px" value="${isImg ? '' : esc(p.icon)}" placeholder="Emoji" onchange="setPageMeta('adm','${i}','icon',this.value)">
          <input style="width:160px" value="${esc(p.title)}" onchange="setPageMeta('adm','${i}','title',this.value)">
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
          <input style="width:160px" value="${esc(p.title)}" onchange="setPageMeta('pub','${i}','title',this.value)">
          <input style="flex:1;min-width:160px" value="${esc(p.sub)}" onchange="setPageMeta('pub','${i}','sub',this.value)">
        </div>`;
      }).join('')}
    </div>

    <div class="card">
      <h3>💾 Backup e armazenamento</h3>
      <div class="mut">Uso aproximado do navegador: <b>${st.kb} KB</b> de ~${st.maxKb} KB (${st.pct}%)</div>
      <div class="bar-wrap"><div class="bar-fill" style="width:${st.pct}%;background:${st.pct>80?'var(--red)':st.pct>55?'var(--warn)':'var(--ok)'}"></div></div>
      <div class="tb" style="margin:12px 0 6px">
        <button class="p" onclick="exportBackupJSON()">⬇️ Baixar Backup (.json)</button>
        <button class="g" onclick="importBackupJSON()">⬆️ Restaurar Backup (.json)</button>
        <button class="g" onclick="exportClientsCSV()">📄 Exportar Clientes (.csv)</button>
        <button class="g x" onclick="confirmAsk('Apagar tudo e voltar aos dados iniciais?',async()=>{const st=await SolutecAPI.resetState();db=st||defaultDB();saveDB();logout()})">⚠️ Restaurar padrão</button>
      </div>
    </div>`;
  }
};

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

function editAgenda(id, presetClient = null) {
  ensureDatalists();
  const a = id
    ? db.ag.find(x => x.id === id)
    : {
        c: presetClient ? presetClient.n : '',
        v: presetClient ? [presetClient.v, presetClient.p].filter(Boolean).join(' · ') : '',
        sv: '', d: today(), t: '09:00', val: '', s: 0
      };

  const fields = [
    ['c',   'Cliente', 'text', 'list="dlc" placeholder="Nome do cliente"'],
    ['v',   'Veículo / Placa', 'text', 'placeholder="Ex.: Onix 2022 · ABC-1D23"'],
    ['sv',  'Serviço', 'text', 'list="dls" placeholder="Escolha ou digite o serviço"'],
    ['d',   'Data', 'date'],
    ['t',   'Hora', 'time'],
    ['val', 'Valor estimado (R$)', 'number', 'step="0.01" min="0" placeholder="Opcional"']
  ];

  const m = modal(id ? 'Editar agendamento' : 'Novo agendamento', fields, a, o => {
    if (!o.c.trim() || !o.d) { toast('Informe pelo menos o cliente e a data.', 'err'); return false; }
    o.val = o.val ? (+o.val || 0) : '';
    Object.assign(a, o);
    const cl = findOrCreateClient(a.c, '', a.v);
    a.c = cl.n;
    a.ci = cl.id;
    if (!id) {
      a.id = uid();
      a.s = 0;
      a.sid = nextCode('s','SRV');
      a.aid = nextCode('a','AGD');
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
  modal('Reagendar serviço', [['d','Nova data','date'],['t','Novo horário','time']], a, o => {
    if (!o.d || !o.t) { toast('Informe data e horário.', 'err'); return false; }
    a.d = o.d; a.t = o.t;
    toast('Reagendado para ' + fd(a.d) + ' às ' + a.t);
    saveAndRender();
  });
}

function moveAgenda(id, dir) {
  const a = db.ag.find(x => x.id === id);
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
  np.e = '';
  go('nota');
}

// ==================== AÇÕES: CLIENTES ====================
function drawClients() {
  const q = ($('#q')?.value || '').toLowerCase();
  const rows = db.cl.filter(c => Object.values(c).join(' ').toLowerCase().includes(q)).map(c => {
    const count = db.ag.filter(a => a.ci === c.id).length;
    return `
    <tr>
      <td>${c.cid}</td>
      <td><b>${esc(c.n)}</b></td>
      <td>${esc(c.t || '—')}</td>
      <td>${esc(c.v || '—')}</td>
      <td>${esc(c.p || '—')}</td>
      <td><button class="s" onclick="viewClientHistory('${c.id}')">📋 ${count}</button></td>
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
  modal(id ? 'Editar cliente' : 'Novo cliente', [
    ['n','Nome completo','text'],
    ['t','Telefone / WhatsApp','tel','placeholder="(61) 99999-9999"'],
    ['v','Veículo (Modelo/Ano)','text'],
    ['p','Placa','text','placeholder="ABC-1D23"']
  ], c, o => {
    if (!o.n.trim()) { toast('Informe o nome do cliente.', 'err'); return false; }
    Object.assign(c, { n: o.n.trim(), t: o.t.trim(), v: o.v.trim(), p: o.p.trim().toUpperCase() });
    if (!id) {
      c.id = uid();
      c.cid = nextCode('c','CLI');
      db.cl.push(c);
    }
    db.ag.forEach(a => { if (a.ci === c.id) a.c = c.n; });
    toast(id ? 'Cliente atualizado!' : 'Cliente cadastrado!');
    saveAndRender();
  });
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
  const hist = db.ag.filter(a => a.ci === id).sort((a,b) => (b.d+b.t).localeCompare(a.d+a.t));
  const body = hist.length
    ? hist.map(a => `<p style="border-bottom:1px solid var(--line);padding-bottom:6px"><b>${a.sid}</b> · ${a.aid}<br>${fd(a.d)} às ${esc(a.t)} · ${esc(a.sv)} · <span class="bd ${a.s===2?'ok':a.s===1?'info':'warn'}">${STATUS[a.s]}</span></p>`).join('')
    : '<p class="mut">Nenhum serviço registrado para este cliente.</p>';
  infoModal(`${c.cid} · ${c.n}`, body);
}

// ==================== AÇÕES: ESTOQUE ====================
function editItem(id) {
  const i = id ? db.it.find(x => x.id === id) : { q:0, m:2, v:0, cat:'Geral', img:'' };
  modal(id ? 'Editar item' : 'Novo item no estoque', [
    ['n','Nome do produto','text'],
    ['cat','Categoria','text'],
    ['q','Quantidade atual','number','min="0"'],
    ['m','Estoque mínimo (alerta)','number','min="0"'],
    ['v','Preço unitário (R$)','number','step="0.01" min="0"']
  ], i, o => {
    if (!o.n.trim()) { toast('Informe o nome do produto.', 'err'); return false; }
    ['q','m','v'].forEach(k => o[k] = Math.max(0, +o[k] || 0));
    Object.assign(i, o);
    if (!id) { i.id = uid(); db.it.push(i); }
    toast(id ? 'Produto atualizado!' : 'Produto adicionado!');
    saveAndRender();
  });
}

function moveStock(id, sign) {
  const i = db.it.find(x => x.id === id);
  modal(sign > 0 ? `Entrada: ${i.n}` : `Saída: ${i.n}`, [
    ['n','Quantidade','number','min="1"'],
    ['obs','Motivo / Observação (opcional)','text','placeholder="Ex.: Compra fornecedor / Uso em OS"']
  ], { n:1, obs:'' }, o => {
    const qty = Math.max(1, +o.n || 1);
    if (sign < 0 && qty > i.q) {
      toast(`Quantidade maior que o estoque disponível (${i.q}).`, 'err');
      return false;
    }
    i.q += sign * qty;
    db.movs.push({
      id: uid(), d: today(), h: new Date().toTimeString().slice(0,5),
      item: i.n, tipo: sign > 0 ? 'Entrada' : 'Saída', qty,
      obs: o.obs.trim(), user: me.n
    });
    if (db.movs.length > 200) db.movs = db.movs.slice(-200);
    toast(sign > 0 ? `+${qty} un. adicionadas` : `-${qty} un. retiradas`);
    saveAndRender();
  });
}

function showStockHistory() {
  const html = db.movs.length
    ? `<div class="tw"><table><thead><tr><th>Data</th><th>Item</th><th>Tipo</th><th>Qtd</th><th>Usuário</th><th>Obs</th></tr></thead><tbody>` +
      db.movs.slice().reverse().map(m => `<tr><td>${fd(m.d)} ${esc(m.h)}</td><td>${esc(m.item)}</td><td><span class="bd ${m.tipo==='Entrada'?'ok':'warn'}">${m.tipo}</span></td><td><b>${m.qty}</b></td><td>${esc(m.user)}</td><td>${esc(m.obs||'—')}</td></tr>`).join('') +
      `</tbody></table></div>`
    : '<p class="mut">Nenhuma movimentação registrada ainda.</p>';
  infoModal('Histórico de movimentações', html);
}

function deleteItem(id) {
  confirmAsk('Excluir este produto do estoque?', () => {
    db.it = db.it.filter(x => x.id !== id);
    toast('Produto excluído.');
    saveAndRender();
  });
}

function removeItemPhoto(id) {
  db.it.find(x => x.id === id).img = '';
  toast('Foto removida.');
  saveAndRender();
}

function uploadItemPhoto(id) {
  pickImage(360, 0.72, dataUrl => {
    db.it.find(x => x.id === id).img = dataUrl;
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
        s: 0, sid: nextCode('s','SRV'), aid: nextCode('a','AGD')
      });
      x.s = 1;
      toast('Visita agendada com sucesso!');
      saveAndRender();
      return;
    }
  }
  const c = findOrCreateClient(x.n, x.t, x.v);
  modal('Converter solicitação em agendamento', [
    ['d','Data','date'],
    ['t','Horário','time'],
    ['sv','Serviço','text'],
    ['val','Valor estimado (R$)','number','step="0.01" min="0"']
  ], { d: x.d || today(), t: x.h || '09:00', sv: x.sv, val: '' }, o => {
    if (!o.d || !o.t) { toast('Informe data e horário.', 'err'); return false; }
    db.ag.push({
      id: uid(), c: c.n, ci: c.id, v: x.v, sv: o.sv, d: o.d, t: o.t,
      val: o.val ? (+o.val || 0) : '',
      s: 0, sid: nextCode('s','SRV'), aid: nextCode('a','AGD')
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
    modal('Título da foto', [['t','Título','text']], { t:'' }, o => {
      db.gal.push({ id: uid(), k:'img', src, t: o.t.trim() || 'Serviço SOLUTEC' });
      toast('Foto adicionada à galeria!');
      saveAndRender();
    });
  });
}

function addGalleryLink(isIg = false) {
  modal(
    isIg ? 'Incorporar Post ou Reel do Instagram' : 'Link de vídeo ou publicação',
    [
      ['t','Título','text', isIg ? 'placeholder="Ex.: Polimento técnico Civic"' : ''],
      ['u', isIg ? 'Link do post/reel (https://www.instagram.com/p/… ou /reel/…)' : 'Endereço (https://…)', 'url']
    ],
    {},
    o => {
      if (!safeUrl(o.u)) { toast('Use um link que comece com https://', 'err'); return false; }
      db.gal.push({ id: uid(), k:'lnk', t: o.t.trim() || (isIg ? 'Post Instagram' : 'Publicação'), u: o.u.trim() });
      toast('Publicação adicionada!');
      saveAndRender();
    }
  );
}

function editGalleryTitle(id) {
  const x = db.gal.find(y => y.id === id);
  modal('Editar título', [['t','Título','text']], x, o => {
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

// ==================== AÇÕES: NOTA FISCAL ====================
function updateNotaCfg(k, v) { db.nota[k] = v; saveDB(); renderNotaPreview(); }

function selectNotaAgenda(agId) {
  np.a = agId;
  np.e = '';
  const a = db.ag.find(x => x.id === agId);
  if (a && a.val && !np.v) np.v = a.val;
  VIEWS.nota();
}

function getNotaDraft() {
  const a = db.ag.find(x => x.id === np.a);
  const c = a ? getClient(a.ci) : getClient(np.c);
  const bruto = Math.max(0, +np.v || 0);
  const desc  = Math.max(0, +np.desc || 0);
  const total = Math.max(0, bruto - desc);
  return {
    a, c,
    sv: a ? a.sv : (np.sv || ''),
    veh: a ? a.v : [c.v, c.p].filter(Boolean).join(' · '),
    bruto, desc, total
  };
}

function renderNotaPreview() {
  const n = db.nota;
  const el = $('#pv');
  if (!el) return;
  const emitted = db.notas.find(x => x.id === np.e);
  const dr = getNotaDraft();
  const d = emitted || {
    num: n.next, d: today(), n: dr.c.n, phone: dr.c.t, veh: dr.veh,
    sv: dr.sv, sid: dr.a ? dr.a.sid : '(gerado ao emitir)', aid: dr.a ? dr.a.aid : '',
    bruto: dr.bruto, desc: dr.desc, val: dr.total, pag: np.pag, obs: np.obs, ci: dr.c.id
  };

  el.innerHTML = `
  <div class="nota">
    <h2>${esc(n.head)}</h2>
    <p style="text-align:center">${esc(n.sub)}</p>
    ${n.ph ? `<p style="text-align:center"><b>${esc(db.site.phone)}</b>${db.site.addr ? ' · ' + esc(db.site.addr) : ''}</p>` : ''}
    <hr>
    <div class="nt-row">
      <p><b>NOTA Nº ${nf(d.num)}</b> ${emitted ? '' : '<small>(prévia)</small>'}</p>
      <p><b>Data:</b> ${fd(d.d)}</p>
    </div>
    <p><b>Cliente:</b> ${esc(d.n || '—')} (${clientCode(d.ci)})${d.phone ? ' · ' + esc(d.phone) : ''}</p>
    <p><b>Veículo:</b> ${esc(d.veh || '—')}</p>
    <p><b>Serviço:</b> ${esc(d.sv || '—')}</p>
    <p style="font-size:12px;color:#555">ID Serviço: ${esc(d.sid)} · ID Cliente: ${clientCode(d.ci)} · ID Agend.: ${esc(d.aid || '—')}</p>
    <hr>
    ${d.desc > 0 ? `<div class="nt-row"><p>Subtotal:</p><p>${money(d.bruto)}</p></div><div class="nt-row"><p>Desconto:</p><p>- ${money(d.desc)}</p></div>` : ''}
    <div class="nt-row"><p><b>Forma de pagamento:</b> ${esc(d.pag || '—')}</p><p style="font-size:19px"><b>Total: ${money(d.val)}</b></p></div>
    ${d.obs ? `<p style="margin-top:6px"><b>Obs.:</b> ${esc(d.obs)}</p>` : ''}
    <hr>
    <p style="font-size:12px">${esc(n.terms)}</p>
    <p style="text-align:center;margin-top:10px"><b>${esc(n.foot)}</b></p>
  </div>`;
}

function emitNota() {
  const dr = getNotaDraft();
  if (!dr.c.id) { toast('Selecione um cliente ou agendamento.', 'err'); return; }
  if (!dr.sv.trim()) { toast('Informe a descrição do serviço.', 'err'); return; }
  while (db.notas.some(x => x.num === db.nota.next)) db.nota.next++;
  const o = {
    id: uid(), num: db.nota.next++, d: today(),
    ci: dr.c.id, n: dr.c.n, phone: dr.c.t || '', veh: dr.veh || '',
    sv: dr.sv.trim(), sid: dr.a ? dr.a.sid : nextCode('s','SRV'), aid: dr.a ? dr.a.aid : '',
    bruto: dr.bruto, desc: dr.desc, val: dr.total, pag: np.pag, obs: np.obs.trim()
  };
  db.notas.push(o);
  np.e = o.id;
  saveDB();
  VIEWS.nota();
  toast('Nota ' + nf(o.num) + ' emitida!');
  setTimeout(() => print(), 150);
}

function reprintNota(id) { np.e = id; renderNotaPreview(); setTimeout(() => print(), 100); }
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
  modal('Editar número da nota', [['num','Número','number','min="1"']], { num: o.num }, v => {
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

function editUser(idx) {
  const u = idx == null ? { role:'func', n:'', u:'', p:'' } : db.users[idx];
  modal(idx == null ? 'Novo usuário' : 'Editar usuário', [
    ['n','Nome','text'],
    ['u','Usuário (login)','text'],
    ['p', idx == null ? 'Senha' : 'Nova senha (deixe vazio para manter)','password'],
    ['role','Perfil','select',[['adm','ADM'],['dono','Dono'],['func','Funcionário']]]
  ], { n:u.n, u:u.u, p:'', role:u.role }, o => {
    if (!o.n.trim() || !o.u.trim()) { toast('Preencha nome e usuário.', 'err'); return false; }
    if (idx == null && !o.p) { toast('Defina uma senha para o novo usuário.', 'err'); return false; }
    if (db.users.some((x, j) => x.u === o.u.trim() && j !== idx)) { toast('Esse nome de usuário já existe.', 'err'); return false; }
    u.n = o.n.trim(); u.u = o.u.trim(); u.role = o.role;
    if (o.p) u.p = o.p;
    if (idx == null) db.users.push(u);
    if (me.u === u.u) me = u;
    toast('Usuário salvo!');
    saveAndRender();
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

function exportBackupJSON() {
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
        db = parsed;
        saveDB();
        loadDB();
        toast('Backup restaurado com sucesso!');
        renderApp();
      } catch (e) {
        toast('Arquivo de backup inválido.', 'err');
      }
    };
    r.readAsText(f.files[0]);
  };
  f.click();
}

function exportClientsCSV() {
  const escCsv = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const lines = [['ID','Nome','Telefone','Veículo','Placa'].map(escCsv).join(';')];
  db.cl.forEach(c => lines.push([c.cid, c.n, c.t, c.v, c.p].map(escCsv).join(';')));
  downloadFile(`solutec_clientes_${today()}.csv`, '\uFEFF' + lines.join('\n'), 'text/csv;charset=utf-8');
  toast('Lista de clientes exportada!');
}

// ==================== INSTAGRAM GRAPH API (OPCIONAL) ====================
async function loadInstagramApiFeed() {
  const box = $('#ig-api-feed');
  if (!box || !db.site.igToken) return;
  if (igApiCache) {
    renderIgApiCards(box, igApiCache);
    return;
  }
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
  const start = +String(s.open || '08:00').slice(0,2);
  const end   = +String(s.close || '18:00').slice(0,2);
  for (let h = start; h < end; h++) r.push(String(h).padStart(2,'0') + ':00');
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

const isSlotBusy = (d, t) => db.ag.some(a => a.d === d && String(a.t).slice(0,2) === t.slice(0,2));
const isSlotPast = (d, t) => d === today() && +t.slice(0,2) <= new Date().getHours();
const servOptions = (sel = '') => db.serv.map(x => {
  const name = x.split('|')[0];
  return `<option value="${esc(name)}" ${name === sel ? 'selected' : ''}>${esc(name)}</option>`;
}).join('');

const socialBtns = () =>
  `<a class="bt2" target="_blank" rel="noopener noreferrer" href="${waShop('Olá! Vim pelo site da ' + db.site.name + '.')}">💬 WhatsApp</a> ` +
  SOCIALS.filter(x => safeUrl(db.site[x[0]])).map(x => `<a class="bt2" target="_blank" rel="noopener noreferrer" href="${esc(safeUrl(db.site[x[0]]))}">${x[1]}</a>`).join(' ');

function renderPublic(id) {
  const p = getPageMeta('pub', id);
  const s = db.site;
  updateWatermark();
  renderWaWidget(true);

  $('#app').innerHTML = `
  <aside class="pub">
    <div class="brand">
      <img src="${getLogoSrc()}" alt="${esc(s.name)}">
      <b class="chrome">${esc(s.name)}</b>
      <small>${esc(s.tag)}</small>
    </div>
    <nav>
      ${Object.keys(PB).map(i => {
        const q = getPageMeta('pub', i);
        return `<a class="nv ${i === id ? 'on' : ''}" style="--ac:${q.ac}" href="#${i}"><span>${renderIconHtml(q.icon)}</span><em>${esc(q.title)}</em></a>`;
      }).join('')}
    </nav>
    <div class="me">
      <div class="me-btns">
        <button onclick="toggleTheme()">🌓 Tema</button>
        <button onclick="location.hash='funcionarios'">🔒 Área interna</button>
      </div>
    </div>
  </aside>
  <main style="--ac:${p.ac}">
    <header>
      <span class="ic">${renderIconHtml(p.icon)}</span>
      <div><h1>${esc(p.title)}</h1><p>${esc(p.sub)}</p></div>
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
      ? `<img class="hero-img" src="${db.media.hero}" alt="${esc(s.name)}">`
      : `<video src="${DEFAULT_VID}" autoplay muted loop playsinline></video>`;

    $('#ct').innerHTML = `
    <div class="hero">
      <div style="flex:1;min-width:240px">
        <h2 class="chrome" style="font-size:36px">${esc(s.slogan.split('·')[0])}</h2>
        <p>${esc(s.about)}</p>
        <div class="tb">
          <a class="p" href="#orcamento">💬 Solicitar orçamento</a>
          <a class="g" href="#visita">🗓️ Marcar visita</a>
          <a class="g" href="#contato">📍 Como chegar</a>
        </div>
      </div>
      ${heroMedia}
    </div>
    <h2 style="margin:22px 0 12px;font-size:24px">Nossos serviços</h2>
    <div class="grid">
      ${db.serv.map((x, i) => {
        const [t, d] = x.split('|');
        const customIcon = db.media.servIcons[i];
        return `
        <div class="card" style="display:flex;flex-direction:column">
          <div class="sv-ic">${customIcon ? `<img src="${customIcon}" alt="${esc(t)}">` : SERV_ICONS[i % SERV_ICONS.length]}</div>
          <h3>${esc(t)}</h3>
          <p class="mut" style="flex:1">${esc(d || '')}</p>
          <button class="s" style="margin-top:8px" onclick="preServ='${esc(t)}';location.hash='orcamento'">Pedir orçamento →</button>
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
    $('#ct').innerHTML = `
    <div class="card" style="max-width:640px">
      <h3>Peça seu orçamento</h3>
      <label>Seu nome *<input id="qn" placeholder="Como podemos te chamar?"></label>
      <label>Telefone / WhatsApp *<input id="qt" type="tel" placeholder="(61) 99999-9999"></label>
      <label>Veículo<input id="qv" placeholder="Modelo e ano (ex.: Civic 2020)"></label>
      <label>Serviço<select id="qs">${servOptions(preServ)}</select></label>
      <label>O que precisa ser feito?<textarea id="qd" rows="3" placeholder="Descreva o detalhe, trinca ou serviço desejado..."></textarea></label>
      <label>Fotos do veículo/serviço (opcional)<input id="qf" type="file" accept="image/*" multiple></label>
      <button class="p" onclick="sendOrcamento()">💬 Pedir orçamento</button>
      <div id="rs"></div>
    </div>`;
    preServ = '';
  },

  visita() {
    const ds = getOpenDays();
    if (!VP.d || !ds.includes(VP.d)) VP.d = ds[0];
    $('#ct').innerHTML = `
    <div class="card" style="max-width:640px">
      <h3>Agende sua visita</h3>
      <label>Seu nome *<input id="vn" placeholder="Seu nome completo"></label>
      <label>Telefone / WhatsApp *<input id="vt" type="tel" placeholder="(61) 99999-9999"></label>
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
      <button class="p" onclick="sendVisita()">🗓️ Confirmar pedido de visita</button>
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
    const items = db.gal.map(x => {
      if (x.k === 'img') {
        return `<div class="card"><div class="ph" style="height:200px"><img src="${esc(x.src)}" alt="${esc(x.t)}"></div><b>${esc(x.t)}</b></div>`;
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
        <h3>📷 Instagram Oficial · @solutec.polimentos_e_parabrisa</h3>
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
    <p>Para agilizar o atendimento da ${esc(db.site.name)}, envie a mensagem pelo WhatsApp:</p>
    <div class="tb" style="margin:8px 0 0">
      <a class="p" target="_blank" rel="noopener noreferrer" href="${waShop(msg)}">💬 Enviar pelo WhatsApp</a>
      ${files.length && navigator.canShare && navigator.canShare({ files }) ? `<button class="g" onclick="shareFiles()">📎 Enviar com as fotos</button>` : ''}
    </div>
    ${files.length ? '<p class="mut" style="margin-top:6px">Se as fotos não seguirem automaticamente, anexe-as na conversa do WhatsApp.</p>' : ''}
  </div>`;
}

const shareFiles = () => navigator.share({ files: SH.f, text: SH.m }).catch(() => {});

function sendOrcamento() {
  const g = i => $('#' + i).value.trim();
  const n = g('qn'), t = g('qt');
  if (!n || !t) { toast('Informe seu nome e telefone.', 'err'); return; }
  const files = [...$('#qf').files];
  db.sol.push({ id: uid(), k:'Orçamento', n, t, v: g('qv'), sv: g('qs'), x: g('qd'), f: files.length, s: 0 });
  saveDB();
  const msg = `Olá! Sou ${n}. Quero um orçamento de ${g('qs')}. Veículo: ${g('qv') || '—'}. ${g('qd')} ${files.length ? '(vou enviar ' + files.length + ' foto(s)) ' : ''}Tel: ${t}`;
  showPublicDone(msg, files);
  ['qn','qt','qv','qd'].forEach(i => $('#' + i).value = '');
  $('#qf').value = '';
  toast('Orçamento registrado!');
}

function sendVisita() {
  const g = i => $('#' + i).value.trim();
  const n = g('vn'), t = g('vt'), d = g('vd'), h = g('vh');
  if (!n || !t || !h) { toast('Informe nome, telefone e escolha um horário livre.', 'err'); return; }
  db.sol.push({ id: uid(), k:'Visita', n, t, v: g('vv'), sv: g('vs'), d, h, s: 0 });
  saveDB();
  const msg = `Olá! Sou ${n}. Quero marcar uma visita para ${g('vs')} em ${fd(d)} às ${h}. Veículo: ${g('vv') || '—'}. Tel: ${t}`;
  showPublicDone(msg, []);
  ['vn','vt','vv'].forEach(i => $('#' + i).value = '');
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
  const remoteData = await SolutecAPI.init();
  if (remoteData) {
    normalizeDB(remoteData);
  } else {
    loadDB();
  }
  try {
    const savedUser = sessionStorage.getItem('sm');
    me = db.users.find(u => u.u === savedUser) || null;
  } catch (e) { me = null; }
  addEventListener('hashchange', route);
  route();
}

bootApp();
