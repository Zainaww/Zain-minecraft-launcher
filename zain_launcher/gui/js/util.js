/* Утиліти: виклик Python API, події, тости, модальні вікна */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---- міст до Python ---- */
const pyReady = new Promise(resolve => {
    if (window.pywebview && window.pywebview.api) resolve();
    else window.addEventListener('pywebviewready', () => resolve(), { once: true });
});

async function api(name, ...args) {
    await pyReady;
    const r = await window.pywebview.api[name](...args);
    if (r && typeof r === 'object' && 'ok' in r) {
        if (!r.ok) throw new Error(r.error || 'Невідома помилка');
        return r.data;
    }
    return r;
}

/* ---- події з Python (window.__emit) ---- */
const handlers = {};
function on(name, fn) { (handlers[name] ||= []).push(fn); }
window.__emit = (name, payload) => (handlers[name] || []).forEach(fn => {
    try { fn(payload); } catch (e) { console.error(e); }
});

/* ---- debounce ---- */
function debounce(fn, ms = 400) {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/* ---- форматування ---- */
function fmtNum(n) {
    n = Number(n || 0);
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.0', '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace('.0', '') + 'K';
    return String(n);
}
function fmtPlaytime(sec) {
    sec = Number(sec || 0);
    if (sec < 60) return sec ? '< 1 хв' : '—';
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
    return h ? `${h} год ${m} хв` : `${m} хв`;
}
function fmtAgo(ts) {
    if (!ts) return 'ще не запускався';
    const d = Math.floor(Date.now() / 1000 - ts);
    if (d < 90) return 'щойно';
    if (d < 3600) return `${Math.floor(d / 60)} хв тому`;
    if (d < 86400) return `${Math.floor(d / 3600)} год тому`;
    if (d < 86400 * 30) return `${Math.floor(d / 86400)} дн. тому`;
    return new Date(ts * 1000).toLocaleDateString('uk-UA');
}
const LOADER_NAMES = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };

/* ---- тости ---- */
function toast(text, kind = 'info', ms = 3800) {
    const el = document.createElement('div');
    el.className = 'toast' + (kind === 'error' ? ' error' : '');
    el.textContent = text;
    $('#toasts').appendChild(el);
    setTimeout(() => { el.style.transition = '.3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, ms);
}
async function guard(fn, errPrefix = '') {
    try { return await fn(); }
    catch (e) { toast((errPrefix ? errPrefix + ': ' : '') + e.message, 'error', 6000); appendLog(`[ERROR] ${e.message}`, 'error'); return undefined; }
}

/* ---- модальні вікна ---- */
function openModal({ title, body, foot = '', wide = false, onMount }) {
    const root = $('#modal-root');
    const ov = document.createElement('div');
    ov.className = 'overlay';
    ov.innerHTML = `<div class="modal ${wide ? 'wide' : ''}">
        <div class="modal-head"><h4>${esc(title)}</h4><button class="btn small" data-close>✕</button></div>
        <div class="modal-body">${body}</div>
        ${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div>`;
    const close = () => ov.remove();
    ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
    ov.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
    root.appendChild(ov);
    if (onMount) onMount(ov, close);
    return { el: ov, close };
}

function confirmBox(title, text, okLabel = 'Так', danger = false) {
    return new Promise(res => {
        const m = openModal({
            title, body: `<p>${esc(text)}</p>`,
            foot: `<button class="btn" data-close>Скасувати</button><button class="btn ${danger ? 'danger' : 'primary'}" id="cf-ok">${esc(okLabel)}</button>`,
            onMount: (el, close) => {
                $('#cf-ok', el).onclick = () => { close(); res(true); };
                el.addEventListener('click', e => { if (e.target.closest('[data-close]') || e.target === el) res(false); });
            }
        });
        return m;
    });
}

/* ---- консоль ---- */
function appendLog(text, level = 'info') {
    const out = $('#log-output');
    if (!out) return;
    const line = document.createElement('div');
    line.className = `log-line log-${level}`;
    line.textContent = `[${new Date().toLocaleTimeString('uk-UA')}] ${text}`;
    out.appendChild(line);
    while (out.childElementCount > 1500) out.firstChild.remove();
    out.scrollTop = out.scrollHeight;
}
on('log', p => appendLog(p.text, p.level));
on('game_log', p => p.lines.forEach(l => {
    const lvl = /\b(ERROR|FATAL|Exception)\b/.test(l) ? 'error' : /\bWARN\b/.test(l) ? 'warn' : 'game';
    appendLog(l, lvl);
}));
function toggleLogs(force) {
    $('#log-drawer').classList.toggle('open', force);
}
window.addEventListener('error', ev => appendLog(`[JS] ${ev.message} (${ev.filename?.split('/').pop()}:${ev.lineno})`, 'error'));
window.addEventListener('unhandledrejection', ev => appendLog(`[JS] ${ev.reason?.message || ev.reason}`, 'error'));

/* ---- глобальний стан ---- */
const S = {
    settings: {}, instances: [], running: new Set(), app: {},
    busy: {},            // id -> {state, status, value, max}
    view: 'library', openId: null, skins: [], skinPreview: null,
};
const curInst = () => S.instances.find(i => i.id === S.settings.lastInstance) || S.instances[0] || null;
const instById = id => S.instances.find(i => i.id === id) || null;
