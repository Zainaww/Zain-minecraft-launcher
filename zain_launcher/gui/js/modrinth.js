/* Каталог Modrinth: пошук, картка проєкту, встановлення */
const M = { type: 'mod', offset: 0, total: 0, loading: false, installed: {}, target: null };
const MR_CATS = {
    mod: ['optimization', 'adventure', 'technology', 'magic', 'decoration', 'library', 'utility', 'worldgen', 'equipment', 'mobs', 'storage'],
    modpack: ['adventure', 'technology', 'magic', 'optimization', 'multiplayer', 'quests', 'lightweight', 'kitchen-sink'],
    resourcepack: ['16x', '32x', '64x', 'realistic', 'cartoon', 'fantasy', 'vanilla-like', 'utility'],
    shader: ['realistic', 'fantasy', 'cartoon', 'semi-realistic', 'vanilla-like', 'potato', 'low', 'medium', 'high'],
};
const TYPE_ICON = { mod: '🧩', modpack: '📦', resourcepack: '🎨', shader: '✨' };
let mrCategory = '';

const mrTarget = () => instById(M.target) || curInst();

function fillTargets() {
    const sel = $('#mr-target');
    const cur = M.target && instById(M.target) ? M.target : (curInst()?.id || '');
    sel.innerHTML = S.instances.map(i => `<option value="${i.id}">${esc(i.name)} · ${esc(i.version)} · ${LOADER_NAMES[i.loader]}</option>`).join('')
        || '<option value="">— немає екземплярів —</option>';
    sel.value = cur; M.target = cur || null;
}

function renderCats() {
    $('#mr-cats').innerHTML = ['', ...MR_CATS[M.type]].map(c =>
        `<span class="chip ${c === mrCategory ? 'active' : ''}" data-c="${c}">${c || 'Усі'}</span>`).join('');
}

function mrHint() {
    const t = mrTarget();
    let h = '';
    if (M.type === 'modpack') h = 'Збірка встановлюється як новий екземпляр — обирати «Встановлювати в» не потрібно.';
    else if (!t) h = 'Спочатку створи екземпляр у «Бібліотеці».';
    else if (M.type === 'mod' && t.loader === 'vanilla') h = 'Для модів обери екземпляр із Fabric, Quilt, Forge або NeoForge.';
    else if (M.type === 'shader') h = 'Шейдерам потрібен Iris або OptiFine.';
    $('#mr-hint').textContent = h;
}

async function mrSearch(reset = true) {
    if (M.loading) return;
    M.loading = true;
    if (reset) { M.offset = 0; $('#mr-results').innerHTML = '<div class="skeleton"></div>'.repeat(4); $('#mr-more').style.display = 'none'; }
    mrHint();
    const t = mrTarget();
    const params = {
        query: $('#mr-query').value.trim(), project_type: M.type, sort: $('#mr-sort').value, category: mrCategory,
        offset: M.offset, limit: 20,
        version: M.type === 'modpack' ? '' : (t?.version || ''), loader: M.type === 'modpack' || !t ? 'vanilla' : t.loader,
    };
    try {
        if (M.type === 'mod' && (!t || t.loader === 'vanilla')) { $('#mr-results').innerHTML = '<div class="empty"><div class="big">🧩</div>Обери екземпляр із мод-лоадером</div>'; return; }
        const [res, inst] = await Promise.all([
            api('mr_search', params),
            (reset && t && M.type !== 'modpack') ? api('mr_installed', t.id, M.type).catch(() => ({})) : Promise.resolve(null),
        ]);
        if (inst) M.installed = inst;
        M.total = res.total; M.offset += res.hits.length;
        const html = res.hits.map(mrItem).join('');
        const box = $('#mr-results');
        if (reset) box.innerHTML = html || '<div class="empty"><div class="big">🔍</div>Нічого не знайдено під цю версію та лоадер</div>';
        else box.insertAdjacentHTML('beforeend', html);
        $('#mr-more').style.display = M.offset < M.total ? '' : 'none';
    } catch (e) {
        $('#mr-results').innerHTML = `<div class="empty"><div class="big">⚠️</div>${esc(e.message)}</div>`;
    } finally { M.loading = false; }
}

function mrItem(h) {
    const done = M.installed[h.project_id];
    const btn = M.type === 'modpack'
        ? `<button class="btn small primary" data-inst="${h.project_id}">Створити екземпляр</button>`
        : done ? `<button class="btn small done" disabled>Встановлено ✓</button>`
        : `<button class="btn small primary" data-inst="${h.project_id}">Встановити</button>`;
    return `<div class="mr-item" data-id="${h.project_id}" data-title="${esc(h.title)}" data-icon="${esc(h.icon_url || '')}">
        ${h.icon_url ? `<img src="${esc(h.icon_url)}" loading="lazy">` : `<div class="ph">${TYPE_ICON[M.type]}</div>`}
        <div class="info"><div class="t">${esc(h.title)}<span>від ${esc(h.author || '?')}</span></div>
            <div class="d">${esc(h.description || '')}</div>
            <div class="tags">${(h.categories || []).map(c => `<span class="badge">${esc(c)}</span>`).join('')}</div></div>
        <div class="side"><span class="muted small">⬇ ${fmtNum(h.downloads)} · ♥ ${fmtNum(h.follows)}</span>${btn}</div></div>`;
}

async function mrInstall(pid, btn, title, icon, versionId) {
    const t = mrTarget();
    btn.disabled = true; const old = btn.textContent; btn.textContent = 'Завантаження…';
    try {
        if (M.type === 'modpack') {
            toggleLogs(true);
            const inst = await api('mr_install_modpack', pid, versionId || null, title || '', icon || '');
            await reloadState(); await selectInstance(inst.id); renderAll();
            toast(`Збірку «${inst.name}» встановлено`);
            btn.textContent = 'Готово ✓';
        } else {
            if (!t) throw new Error('Немає екземпляра');
            const names = await api('mr_install', t.id, pid, M.type, versionId || null);
            M.installed[pid] = names[0];
            btn.textContent = 'Встановлено ✓'; btn.classList.add('done');
            toast(`Встановлено: ${names.join(', ')}`);
        }
    } catch (e) {
        btn.disabled = false; btn.textContent = old;
        toast(e.message, 'error', 7000); appendLog(`[MODRINTH] ${e.message}`, 'error');
    }
}

async function openProject(pid, title, icon) {
    const t = mrTarget();
    const m = openModal({ title: title || 'Проєкт', wide: true, body: '<div class="skeleton"></div>' });
    try {
        const ver = M.type === 'modpack' ? '' : (t?.version || '');
        const ld = M.type === 'modpack' || !t ? 'vanilla' : t.loader;
        const [p, vs] = await Promise.all([api('mr_project', pid), api('mr_versions', pid, ver, ld, M.type).catch(() => [])]);
        $('.modal-body', m.el).innerHTML = `
            <div class="row gap" style="align-items:flex-start">
                ${p.icon_url ? `<img src="${esc(p.icon_url)}" style="width:72px;height:72px;border-radius:14px">` : ''}
                <div><div class="muted">${esc(p.description)}</div>
                <div class="tags" style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">
                    <span class="badge">⬇ ${fmtNum(p.downloads)}</span><span class="badge">♥ ${fmtNum(p.followers)}</span>
                    ${p.license ? `<span class="badge">${esc(p.license)}</span>` : ''}
                    ${p.loaders.map(l => `<span class="badge accent">${esc(l)}</span>`).join('')}</div></div></div>
            ${p.gallery.length ? `<div class="gallery">${p.gallery.map(g => `<img src="${esc(g.url)}" loading="lazy">`).join('')}</div>` : ''}
            <div class="links">${Object.entries(p.links).map(([k, u]) => `<button class="btn small" data-url="${esc(u)}">${esc(k)} ↗</button>`).join('')}</div>
            <h4 style="margin:12px 0 8px">Версії${ver ? ` для ${esc(ver)}` : ''}</h4>
            <div class="list">${vs.length ? vs.map(v => `<div class="item"><div class="info">
                <div class="t">${esc(v.name || v.number)} <span class="badge ${v.type === 'release' ? 'accent' : ''}">${esc(v.type)}</span></div>
                <div class="d">${esc(v.number)} · ${esc(v.game_versions.join(', '))} · ${esc(v.size)} · ⬇ ${fmtNum(v.downloads)}</div></div>
                <div class="acts"><button class="btn small primary" data-vid="${v.id}">${M.type === 'modpack' ? 'Створити' : 'Встановити'}</button></div></div>`).join('')
                : '<div class="empty">Немає версій під цей екземпляр</div>'}</div>`;
        m.el.onclick = e => {
            const u = e.target.closest('[data-url]'), v = e.target.closest('[data-vid]');
            if (u) api('open_url', u.dataset.url).catch(() => {});
            if (v) mrInstall(pid, v, title, icon, v.dataset.vid);
        };
    } catch (e) { $('.modal-body', m.el).innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

function setMrType(type) {
    M.type = type; mrCategory = '';
    $$('#mr-types .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.type === type));
    renderCats();
}

function goModrinth(iid, type) {
    M.target = iid; setMrType(type || M.type);
    switchView('modrinth');
    mrSearch(true);
}

function initModrinth() {
    renderCats();
    $('#mr-types').onclick = e => { const b = e.target.closest('.seg-btn'); if (b) { setMrType(b.dataset.type); mrSearch(true); } };
    $('#mr-cats').onclick = e => { const c = e.target.closest('.chip'); if (c) { mrCategory = c.dataset.c; renderCats(); mrSearch(true); } };
    $('#mr-go').onclick = () => mrSearch(true);
    $('#mr-sort').onchange = () => mrSearch(true);
    $('#mr-query').addEventListener('keydown', e => { if (e.key === 'Enter') mrSearch(true); });
    $('#mr-more').onclick = () => mrSearch(false);
    $('#mr-target').onchange = e => { M.target = e.target.value; mrSearch(true); };
    $('#mr-results').onclick = e => {
        const item = e.target.closest('.mr-item'); if (!item) return;
        const b = e.target.closest('[data-inst]');
        if (b) { e.stopPropagation(); mrInstall(b.dataset.inst, b, item.dataset.title, item.dataset.icon); return; }
        openProject(item.dataset.id, item.dataset.title, item.dataset.icon);
    };
}
