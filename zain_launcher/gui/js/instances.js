/* Бібліотека екземплярів, сторінка екземпляра, запуск гри, панель запуску */
const ICONS = ['🧊', '⚔️', '🏰', '🌲', '🚀', '🔮', '🐉', '⛏️', '🧪', '🎮', '🌍', '🔥'];
const LOADERS = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];
let installedCache = {};

const iconHtml = i => i.iconUrl ? `<img src="${esc(i.iconUrl)}" alt="">` : esc(i.icon || '🧊');

async function reloadState() {
    const st = await api('get_state');
    S.settings = st.settings; S.instances = st.instances; S.app = st.app;
    S.running = new Set(st.running);
}

/* ---------- Бібліотека ---------- */
function renderLibrary() {
    const html = S.instances.map(i => {
        const run = S.running.has(i.id), busy = S.busy[i.id];
        const stat = run ? '<span class="live-dot"></span>Гра запущена' : busy ? 'Завантаження…' : esc(fmtAgo(i.lastPlayed));
        return `<div class="inst-card ${i.id === S.settings.lastInstance ? 'selected' : ''} ${run ? 'running' : ''}" data-id="${i.id}">
            <button class="inst-play" data-play="${i.id}" title="${run ? 'Зупинити' : 'Грати'}">${run ? '■' : '▶'}</button>
            <div class="inst-icon">${iconHtml(i)}</div>
            <div class="inst-name" title="${esc(i.name)}">${esc(i.name)}</div>
            <div class="inst-meta"><span class="badge">${esc(i.version || '?')}</span><span class="badge accent">${LOADER_NAMES[i.loader] || i.loader}</span></div>
            <div class="inst-stats">${stat} · ${fmtPlaytime(i.playtime)}</div>
        </div>`;
    }).join('');
    $('#instance-grid').innerHTML = html ||
        `<div class="empty" style="grid-column:1/-1"><div class="big">🎮</div>Ще немає екземплярів.<br>Натисни «＋ Створити» вгорі.</div>`;
}

function initLibrary() {
    $('#instance-grid').onclick = async e => {
        const play = e.target.closest('[data-play]');
        const card = e.target.closest('.inst-card[data-id]');
        if (!card) return;
        if (play) {
            e.stopPropagation();
            await selectInstance(card.dataset.id);
            return launchSelected();
        }
        await selectInstance(card.dataset.id);
        openInstance(card.dataset.id);
    };
    $('#btn-new-instance').onclick = openCreateModal;
}

async function selectInstance(id) {
    if (S.settings.lastInstance !== id) {
        S.settings.lastInstance = id;
        api('set_setting', 'lastInstance', id).catch(() => {});
    }
    renderLibrary();
    updateDock();
}

/* ---------- Створення ---------- */
function openCreateModal() {
    const form = { name: `Екземпляр ${S.instances.length + 1}`, icon: ICONS[0], loader: 'vanilla', version: '', loaderBuild: 'latest', snapshots: false };
    const m = openModal({
        title: 'Новий екземпляр',
        body: `
        <div class="fields">
            <div class="field full"><label>Назва</label><input type="text" id="c-name" value="${esc(form.name)}" maxlength="40"></div>
            <div class="field full"><label>Іконка</label>
                <div class="emoji-pick" id="c-icons">${ICONS.map((e, i) => `<button class="${i ? '' : 'active'}" data-e="${e}">${e}</button>`).join('')}</div></div>
            <div class="field full"><label>Мод-лоадер</label>
                <div class="loaders" id="c-loaders">${LOADERS.map(l => `<button data-l="${l}" class="${l === 'vanilla' ? 'active' : ''}">${LOADER_NAMES[l]}</button>`).join('')}</div></div>
            <div class="field"><label>Версія Minecraft</label><select id="c-version"><option>Завантаження…</option></select>
                <label class="check small"><input type="checkbox" id="c-snap"> показувати снапшоти</label></div>
            <div class="field" id="c-build-wrap" style="display:none"><label>Версія лоадера</label><select id="c-build"></select></div>
        </div>
        <label class="check" style="margin-top:14px"><input type="checkbox" id="c-prepare" checked> Одразу завантажити файли гри</label>
        <div class="import-box"><div><b>Вже є збірка?</b><div class="muted small">Імпортуй .mrpack (Modrinth) — версія й лоадер підберуться самі</div></div>
            <button class="btn" id="c-import">📦 Імпорт .mrpack…</button></div>`,
        foot: `<button class="btn" data-close>Скасувати</button><button class="btn primary" id="c-ok">Створити</button>`,
        onMount: (el, close) => {
            const fillVersions = async () => {
                const sel = $('#c-version', el);
                sel.innerHTML = '<option>Завантаження…</option>';
                const vs = await guard(() => api('get_versions', form.loader, form.snapshots)) || [];
                sel.innerHTML = vs.map(v => `<option>${esc(v)}</option>`).join('');
                if (vs.includes(form.version)) sel.value = form.version;
                form.version = sel.value;
                fillBuilds();
            };
            const fillBuilds = async () => {
                $('#c-build-wrap', el).style.display = form.loader === 'vanilla' ? 'none' : '';
                if (form.loader === 'vanilla') return;
                const bs = await guard(() => api('get_loader_builds', form.version, form.loader)) || ['latest'];
                $('#c-build', el).innerHTML = bs.map(b => `<option value="${esc(b)}">${b === 'latest' ? 'Остання (рекомендовано)' : esc(b)}</option>`).join('');
                form.loaderBuild = 'latest';
            };
            $('#c-icons', el).onclick = e => { const b = e.target.closest('button'); if (!b) return; form.icon = b.dataset.e; $$('#c-icons button', el).forEach(x => x.classList.toggle('active', x === b)); };
            $('#c-loaders', el).onclick = e => { const b = e.target.closest('button'); if (!b) return; form.loader = b.dataset.l; $$('#c-loaders button', el).forEach(x => x.classList.toggle('active', x === b)); fillVersions(); };
            $('#c-version', el).onchange = e => { form.version = e.target.value; fillBuilds(); };
            $('#c-build', el).onchange = e => { form.loaderBuild = e.target.value; };
            $('#c-snap', el).onchange = e => { form.snapshots = e.target.checked; fillVersions(); };
            fillVersions();
            $('#c-import', el).onclick = () => guard(async () => {
                const inst = await api('import_mrpack');          // діалог вибору файлу; null — скасовано
                if (!inst) return;
                close(); await reloadState(); await selectInstance(inst.id); renderAll(); toast(`Збірку «${inst.name}» встановлено`);
            }, 'Імпорт збірки');
            $('#c-ok', el).onclick = () => guard(async () => {
                const name = $('#c-name', el).value.trim() || form.name;
                const inst = await api('create_instance', { name, icon: form.icon, loader: form.loader, version: form.version, loaderBuild: form.loaderBuild });
                if ($('#c-prepare', el).checked) { api('prepare_game', inst.id).catch(e => toast(e.message, 'error')); }
                close();
                await reloadState(); await selectInstance(inst.id); renderAll(); openInstance(inst.id);
            }, 'Створення');
        }
    });
    return m;
}

/* ---------- Панель запуску ---------- */
/* назва екземпляра й версія — під скіном (бібліотека) та під 3D-моделлю (скіни) */
function updateInstInfo(i) {
    $('#home-inst-icon').innerHTML = i ? iconHtml(i) : '🧊';
    $('#home-inst-name').textContent = i ? i.name : 'Немає екземплярів';
    $('#home-inst-ver').textContent = i ? `${i.version || '?'} · ${LOADER_NAMES[i.loader]}` : '';
    $('#skin-inst').textContent = i ? `${i.name} · ${i.version || '?'} · ${LOADER_NAMES[i.loader]}` : '—';
}

async function updateDock() {
    const i = curInst();
    const btn = $('#launch-btn'), st = $('#status');
    const busyId = Object.keys(S.busy)[0];
    if (!i) {
        updateInstInfo(null);
        btn.disabled = true; btn.textContent = 'ЗАПУСТИТИ'; btn.classList.remove('stop');
        st.className = 'status-badge status-off'; st.innerHTML = '<span class="status-dot"></span> Не вибрано';
        return;
    }
    updateInstInfo(i);

    const running = S.running.has(i.id), busy = !!S.busy[i.id];
    btn.classList.toggle('stop', running);
    btn.textContent = running ? 'ЗУПИНИТИ' : busy ? 'ЗАВАНТАЖЕННЯ…' : 'ЗАПУСТИТИ';
    btn.disabled = busy;

    const prog = $('#dock-progress');
    prog.classList.toggle('on', !!busyId);
    if (busyId) {
        const b = S.busy[busyId];
        const name = instById(busyId)?.name || '';
        $('#dock-status').textContent = `${name}: ${b.status || 'Підготовка…'}`;
        const bar = $('.bar', prog);
        const det = b.max > 0;
        bar.classList.toggle('indeterminate', !det);
        $('#dock-bar').style.width = det ? Math.min(100, (b.value / b.max) * 100) + '%' : '35%';
    }

    if (running) setStatus('Гра запущена', 'ok');
    else if (busy) setStatus('Завантаження…', 'busy');
    else {
        const key = `${i.version}|${i.loader}|${i.loaderBuild}`;
        if (!(key in installedCache)) installedCache[key] = await api('check_installed', i.version, i.loader, i.loaderBuild).catch(() => false);
        if (curInst()?.id === i.id) setStatus(installedCache[key] ? 'Готовий до запуску' : 'Потрібне завантаження', installedCache[key] ? 'ok' : 'off');
    }
}
function setStatus(text, kind) {
    const st = $('#status');
    st.className = `status-badge status-${kind}`;
    st.innerHTML = `<span class="status-dot"></span> ${esc(text)}`;
}

async function launchSelected(server = '') {
    if (typeof server !== 'string') server = '';          // onclick передає Event, а не адресу
    const i = curInst();
    if (!i) return;
    if (S.running.has(i.id)) { await guard(() => api('stop_game', i.id)); return; }
    if (S.busy[i.id]) return;
    S.settings.username = $('#username').value.trim() || 'Player';
    S.busy[i.id] = { status: 'Підготовка…', value: 0, max: 0 };
    updateDock(); renderLibrary();
    toggleLogs(true);
    appendLog(`[UI] Запуск: ${i.name} (${i.version}, ${i.loader}, ${i.ram}G)`, 'info');
    try { await api('launch_game', i.id, S.settings.username, server || ''); }
    catch (e) { delete S.busy[i.id]; toast(e.message, 'error', 6000); appendLog(`[ERROR] ${e.message}`, 'error'); updateDock(); renderLibrary(); }
}

on('progress', p => {
    const id = Object.keys(S.busy)[0];
    if (!id) return;
    Object.assign(S.busy[id], { status: p.status, value: p.value, max: p.max });
    updateDock();
});

on('game_state', async p => {
    const { id, state } = p;
    const name = instById(id)?.name || 'Гра';
    if (state === 'installing') S.busy[id] = S.busy[id] || { status: 'Підготовка…', value: 0, max: 0 };
    if (state === 'running') { delete S.busy[id]; S.running.add(id); }
    if (state === 'stopped') {
        delete S.busy[id]; S.running.delete(id);
        installedCache = {};
        if (p.code) {
            toast(`${name}: гра завершилась з помилкою (код ${p.code})${p.crash ? '. Є звіт: ' + p.crash : ''}`, 'error', 9000);
            toggleLogs(true);
        } else if (p.code === 0 && !instById(id)?.lastPlayed) { /* підготовка без запуску */ }
    }
    if (state === 'error') { delete S.busy[id]; S.running.delete(id); toast(`${name}: ${p.message}`, 'error', 9000); toggleLogs(true); }
    await reloadState().catch(() => {});
    renderAll();
    if (S.openId === id && S.view === 'instance') renderInstanceHead();
});
on('instances_changed', async () => { await reloadState().catch(() => {}); renderAll(); });

/* ---------- Сторінка екземпляра ---------- */
const TABS = [['settings', 'Налаштування'], ['mods', 'Моди'], ['resourcepacks', 'Ресурспаки'], ['shaderpacks', 'Шейдери'],
              ['worlds', 'Світи'], ['servers', 'Сервери'], ['screenshots', 'Скріншоти'], ['log', 'Лог']];
let instTab = 'settings';

function openInstance(id, tab) {
    S.openId = id;
    if (tab) instTab = tab;
    switchView('instance');
    const v = $('#view-instance');
    v.innerHTML = `<button class="back" id="inst-back">← Бібліотека</button><div id="inst-head"></div>
        <div class="tabs" id="inst-tabs">${TABS.map(([k, n]) => `<button class="tab ${k === instTab ? 'active' : ''}" data-tab="${k}">${n}</button>`).join('')}</div>
        <div id="inst-body"></div>`;
    $('#inst-back').onclick = () => switchView('library');
    $('#inst-tabs').onclick = e => { const t = e.target.closest('.tab'); if (!t) return; instTab = t.dataset.tab; $$('#inst-tabs .tab').forEach(x => x.classList.toggle('active', x === t)); renderInstanceTab(); };
    renderInstanceHead();
    renderInstanceTab();
}

function renderInstanceHead() {
    const i = instById(S.openId);
    const box = $('#inst-head');
    if (!i || !box) return;
    const run = S.running.has(i.id);
    box.innerHTML = `<div class="inst-head">
        <div class="inst-icon">${iconHtml(i)}</div>
        <div class="titles">
            <input type="text" class="name-input" id="f-name" value="${esc(i.name)}" maxlength="40">
            <div class="inst-meta" style="margin-top:4px"><span class="badge">${esc(i.version || '?')}</span>
                <span class="badge accent">${LOADER_NAMES[i.loader]}</span>
                <span class="badge">⏱ ${fmtPlaytime(i.playtime)}</span>
                ${i.source ? '<span class="badge">📦 збірка</span>' : ''}</div>
        </div>
        <div class="row gap">
            <button class="btn primary" id="h-play">${run ? '■ Зупинити' : '▶ Грати'}</button>
            <button class="btn icon" id="h-folder" title="Відкрити папку">📁</button>
            <button class="btn icon" id="h-dup" title="Дублювати">⧉</button>
            <button class="btn icon danger" id="h-del" title="Видалити">🗑</button>
        </div></div>`;
    $('.inst-icon', box).onclick = () => pickIcon(i);
    $('.inst-icon', box).title = 'Змінити іконку';
    $('#f-name').oninput = debounce(e => saveInst({ name: e.target.value.trim() || 'Без назви' }, false), 500);
    $('#h-play').onclick = async () => { await selectInstance(i.id); launchSelected(); };
    $('#h-folder').onclick = () => guard(() => api('open_instance_folder', i.id));
    $('#h-dup').onclick = () => guard(async () => {
        const n = await api('duplicate_instance', i.id);
        await reloadState(); renderAll(); toast(`Створено «${n.name}»`);
    });
    $('#h-del').onclick = async () => {
        const wipe = await confirmBox('Видалити екземпляр?', `«${i.name}» буде видалено зі списку. Файли гри (світи, моди) теж, якщо вони лежать у папці лаунчера.`, 'Видалити', true);
        if (!wipe) return;
        await guard(async () => {
            await api('delete_instance', i.id, true);
            await reloadState(); S.openId = null; renderAll(); switchView('library'); toast('Екземпляр видалено');
        });
    };
}

async function saveInst(patch, refreshTab = true) {
    const id = S.openId;
    const upd = await guard(() => api('update_instance', id, patch));
    if (!upd) return;
    const idx = S.instances.findIndex(x => x.id === id);
    if (idx >= 0) S.instances[idx] = upd;
    installedCache = {};
    renderLibrary(); updateDock();
    if (refreshTab) renderInstanceHead();
}

function renderInstanceTab() {
    const i = instById(S.openId);
    const body = $('#inst-body');
    if (!i || !body) return;
    ({ settings: tabSettings, mods: tabMods, resourcepacks: tabPacks, shaderpacks: tabPacks,
       worlds: tabWorlds, servers: tabServers, screenshots: tabShots, log: tabLog })[instTab](i, body);
}

/* --- Налаштування --- */
async function tabSettings(i, body) {
    const maxRam = Math.max(2, Math.min(S.app.ramTotal || 16, 64));
    body.innerHTML = `<div class="card"><div class="fields">
        <div class="field full"><label>Мод-лоадер</label>
            <div class="loaders" id="f-loaders">${LOADERS.map(l => `<button data-l="${l}" class="${l === i.loader ? 'active' : ''}">${LOADER_NAMES[l]}</button>`).join('')}</div></div>
        <div class="field"><label>Версія Minecraft</label><select id="f-version"><option>${esc(i.version || 'Завантаження…')}</option></select>
            <label class="check small"><input type="checkbox" id="f-snap"> снапшоти</label></div>
        <div class="field" id="f-build-wrap" style="${i.loader === 'vanilla' ? 'display:none' : ''}"><label>Версія лоадера</label><select id="f-build"><option value="${esc(i.loaderBuild)}">${esc(i.loaderBuild)}</option></select></div>
        <div class="field full"><label>Пам'ять (RAM)</label>
            <div class="range-row" style="margin-top:0"><input type="range" id="f-ram" min="1" max="${maxRam}" step="1" value="${Math.min(i.ram, maxRam)}"><span class="badge accent" id="f-ram-val">${i.ram} GB</span></div>
            <span class="muted small">У системі доступно ≈ ${S.app.ramTotal || '?'} GB. Для великих збірок рекомендовано 6–8 GB.</span></div>
        <div class="field"><label>Розмір вікна гри</label>
            <div class="row gap"><input type="number" id="f-w" min="0" placeholder="Ширина" value="${i.width || ''}" style="width:100px"><span>×</span>
            <input type="number" id="f-h" min="0" placeholder="Висота" value="${i.height || ''}" style="width:100px"></div></div>
        <div class="field"><label>&nbsp;</label><label class="check"><input type="checkbox" id="f-fs" ${i.fullscreen ? 'checked' : ''}> Повноекранний режим</label></div>
        <div class="field"><label>Автовхід на сервер</label><input type="text" id="f-server" placeholder="play.example.com:25565" value="${esc(i.server)}" spellcheck="false"></div>
        <div class="field"><label>Власна Java (необов'язково)</label>
            <div class="path-row"><input type="text" id="f-java" placeholder="за замовчуванням — вбудована" value="${esc(i.javaPath)}" spellcheck="false"><button class="btn icon" id="f-java-b">📁</button></div></div>
        <div class="field full"><label>JVM-аргументи цього екземпляра</label><input type="text" id="f-jvm" value="${esc(i.jvmArgs)}" placeholder="-XX:+UseZGC" spellcheck="false"></div>
        <div class="field full"><label>Папка гри</label>
            <div class="path-row"><input type="text" id="f-dir" value="${esc(i.gameDir)}" spellcheck="false"><button class="btn icon" id="f-dir-b" title="Обрати папку">📁</button>
            <button class="btn icon" id="f-dir-o" title="Відкрити">🔗</button></div></div>
        <div class="field full"><label>Нотатки</label><textarea id="f-notes" placeholder="Опис збірки, список змін…">${esc(i.notes)}</textarea></div>
    </div></div>`;

    const fill = async () => {
        const snap = $('#f-snap').checked;
        const vs = await guard(() => api('get_versions', i.loader, snap)) || [];
        const list = vs.includes(i.version) || !i.version ? vs : [i.version, ...vs];
        $('#f-version').innerHTML = list.map(v => `<option>${esc(v)}</option>`).join('');
        if (!i.version && list.length) { i.version = list[0]; saveInst({ version: i.version }); }
        $('#f-version').value = i.version;
        await fillBuilds();
    };
    const fillBuilds = async () => {
        $('#f-build-wrap').style.display = i.loader === 'vanilla' ? 'none' : '';
        if (i.loader === 'vanilla') return;
        const bs = await guard(() => api('get_loader_builds', i.version, i.loader)) || ['latest'];
        if (!bs.includes(i.loaderBuild)) bs.splice(1, 0, i.loaderBuild);
        $('#f-build').innerHTML = bs.map(b => `<option value="${esc(b)}">${b === 'latest' ? 'Остання (рекомендовано)' : esc(b)}</option>`).join('');
        $('#f-build').value = i.loaderBuild;
    };
    fill();

    $('#f-loaders').onclick = async e => {
        const b = e.target.closest('button'); if (!b) return;
        i.loader = b.dataset.l; i.loaderBuild = 'latest';
        $$('#f-loaders button').forEach(x => x.classList.toggle('active', x === b));
        await saveInst({ loader: i.loader, loaderBuild: 'latest' });
        fill();
    };
    $('#f-version').onchange = e => { i.version = e.target.value; i.loaderBuild = 'latest'; saveInst({ version: i.version, loaderBuild: 'latest' }); fillBuilds(); };
    $('#f-snap').onchange = fill;
    $('#f-build').onchange = e => { i.loaderBuild = e.target.value; saveInst({ loaderBuild: i.loaderBuild }, false); };
    $('#f-ram').oninput = e => { $('#f-ram-val').textContent = `${e.target.value} GB`; };
    $('#f-ram').onchange = e => saveInst({ ram: +e.target.value }, false);
    const bind = (id, key, conv = v => v) => { $(id).oninput = debounce(e => saveInst({ [key]: conv(e.target.value) }, false), 500); };
    bind('#f-w', 'width', v => +v || 0); bind('#f-h', 'height', v => +v || 0);
    bind('#f-server', 'server', v => v.trim()); bind('#f-java', 'javaPath', v => v.trim());
    bind('#f-jvm', 'jvmArgs'); bind('#f-notes', 'notes');
    $('#f-fs').onchange = e => saveInst({ fullscreen: e.target.checked }, false);
    $('#f-dir').onchange = e => saveInst({ gameDir: e.target.value.trim(), manualDir: true }, false);
    $('#f-dir-b').onclick = () => guard(async () => { const p = await api('browse_folder'); if (p) { $('#f-dir').value = p; saveInst({ gameDir: p, manualDir: true }, false); } });
    $('#f-dir-o').onclick = () => guard(() => api('open_instance_folder', i.id));
    $('#f-java-b').onclick = () => guard(async () => { const p = await api('browse_java'); if (p) { $('#f-java').value = p; saveInst({ javaPath: p }, false); } });
}

/* --- Моди --- */
let modUpdates = {};
async function tabMods(i, body) {
    body.innerHTML = `<div class="toolbar">
        <button class="btn primary" id="m-find">🧭 Знайти на Modrinth</button>
        <button class="btn" id="m-upd">⟳ Перевірити оновлення</button>
        <span class="grow"></span>
        <button class="btn" id="m-open">📁 Папка mods</button></div>
        ${i.loader === 'vanilla' ? '<div class="hint">Це Vanilla-екземпляр: щоб ставити моди, обери Fabric, Quilt, Forge або NeoForge у «Налаштуваннях».</div>' : ''}
        <div id="m-banner"></div><div id="m-list" class="list"><div class="skeleton"></div></div>`;
    $('#m-find').onclick = () => goModrinth(i.id, 'mod');
    $('#m-open').onclick = () => guard(() => api('open_instance_folder', i.id, 'mods'));
    $('#m-upd').onclick = () => checkModUpdates(i);
    await loadMods(i);
}
async function loadMods(i) {
    const list = $('#m-list'); if (!list) return;
    const mods = await guard(() => api('list_mods', i.id)) || [];
    if (!mods.length) { list.innerHTML = '<div class="empty"><div class="big">🧩</div>Тут ще немає модів</div>'; return; }
    list.innerHTML = mods.map(m => `<div class="item ${m.enabled ? '' : 'off'}" data-file="${esc(m.file)}">
        ${m.icon ? `<img class="ico" src="${m.icon}">` : '<div class="ico">🧩</div>'}
        <div class="info"><div class="t">${esc(m.title)} ${m.version ? `<span class="muted small">${esc(m.version)}</span>` : ''}
            ${modUpdates[m.file] ? `<span class="badge accent">↑ ${esc(modUpdates[m.file].new)}</span>` : ''}</div>
            <div class="d">${esc(m.description || m.file)} · ${esc(m.size)}</div></div>
        <div class="acts">
            ${modUpdates[m.file] ? `<button class="btn small primary" data-upd="${esc(m.file)}">Оновити</button>` : ''}
            <label class="switch" title="Увімкнути/вимкнути"><input type="checkbox" data-tog="${esc(m.file)}" ${m.enabled ? 'checked' : ''}><span></span></label>
            <button class="btn small danger" data-del="${esc(m.file)}" title="Видалити">🗑</button></div></div>`).join('');
    list.onclick = async e => {
        const t = e.target.closest('[data-tog]'), d = e.target.closest('[data-del]'), u = e.target.closest('[data-upd]');
        if (t) { e.preventDefault(); await guard(() => api('toggle_mod', i.id, t.dataset.tog)); delete modUpdates[t.dataset.tog]; loadMods(i); }
        if (d && await confirmBox('Видалити мод?', d.dataset.del, 'Видалити', true)) { await guard(() => api('delete_content', i.id, 'mods', d.dataset.del)); loadMods(i); }
        if (u) applyModUpdate(i, u.dataset.upd, u);
    };
}
async function checkModUpdates(i) {
    const b = $('#m-upd'); b.disabled = true; b.textContent = 'Перевірка…';
    const ups = await guard(() => api('mr_check_updates', i.id), 'Оновлення');
    b.disabled = false; b.textContent = '⟳ Перевірити оновлення';
    if (!ups) return;
    modUpdates = Object.fromEntries(ups.map(u => [u.file, u]));
    $('#m-banner').innerHTML = ups.length
        ? `<div class="card" style="margin-bottom:12px;display:flex;align-items:center;gap:12px"><span>Доступно оновлень: <b>${ups.length}</b></span><span class="grow"></span><button class="btn primary" id="m-upd-all">Оновити все</button></div>`
        : '<div class="card" style="margin-bottom:12px">✓ Усі моди з Modrinth актуальні</div>';
    if (ups.length) $('#m-upd-all').onclick = async () => { for (const u of ups) await applyModUpdate(i, u.file); toast('Оновлено'); };
    loadMods(i);
}
async function applyModUpdate(i, file, btn) {
    const u = modUpdates[file]; if (!u) return;
    if (btn) { btn.disabled = true; btn.textContent = '…'; }
    const ok = await guard(() => api('mr_update', i.id, file, u.version_id), 'Оновлення');
    if (ok) { delete modUpdates[file]; if (btn) loadMods(i); }
}

/* --- Ресурспаки / Шейдери --- */
async function tabPacks(i, body) {
    const kind = instTab, isShader = kind === 'shaderpacks';
    body.innerHTML = `<div class="toolbar"><button class="btn primary" id="p-find">🧭 Знайти на Modrinth</button><span class="grow"></span>
        <button class="btn" id="p-open">📁 Відкрити папку</button></div>
        ${isShader ? '<div class="hint">Для шейдерів потрібен Iris (Fabric/Quilt/NeoForge) або OptiFine. Iris можна поставити з Modrinth у вкладці «Моди».</div>' : ''}
        <div id="p-list" class="list"><div class="skeleton"></div></div>`;
    $('#p-find').onclick = () => goModrinth(i.id, isShader ? 'shader' : 'resourcepack');
    $('#p-open').onclick = () => guard(() => api('open_instance_folder', i.id, kind));
    const load = async () => {
        const items = await guard(() => api('list_packs', i.id, kind)) || [];
        const list = $('#p-list'); if (!list) return;
        list.innerHTML = items.length ? items.map(p => `<div class="item">
            ${p.icon ? `<img class="ico" src="${p.icon}">` : `<div class="ico">${isShader ? '✨' : '🎨'}</div>`}
            <div class="info"><div class="t">${esc(p.title)}</div><div class="d">${esc(p.size)}</div></div>
            <div class="acts"><button class="btn small danger" data-del="${esc(p.file)}">🗑</button></div></div>`).join('')
            : `<div class="empty"><div class="big">${isShader ? '✨' : '🎨'}</div>Порожньо</div>`;
        list.onclick = async e => {
            const d = e.target.closest('[data-del]');
            if (d && await confirmBox('Видалити?', d.dataset.del, 'Видалити', true)) { await guard(() => api('delete_content', i.id, kind, d.dataset.del)); load(); }
        };
    };
    load();
}

/* --- Світи --- */
async function tabWorlds(i, body) {
    body.innerHTML = `<div class="toolbar"><span class="grow"></span><button class="btn" id="w-open">📁 Папка saves</button></div><div id="w-list" class="list"><div class="skeleton"></div></div>`;
    $('#w-open').onclick = () => guard(() => api('open_instance_folder', i.id, 'saves'));
    const ws = await guard(() => api('list_worlds', i.id)) || [];
    const list = $('#w-list'); if (!list) return;
    list.innerHTML = ws.length ? ws.map(w => `<div class="item">
        ${w.icon ? `<img class="ico" src="${w.icon}">` : '<div class="ico">🌍</div>'}
        <div class="info"><div class="t">${esc(w.name)}</div><div class="d">${esc(w.size)} · зіграно ${esc(fmtAgo(w.modified))}</div></div>
        <div class="acts"><button class="btn small" data-bk="${esc(w.name)}">💾 Резервна копія</button></div></div>`).join('')
        : '<div class="empty"><div class="big">🌍</div>Світів ще немає — створи перший у грі</div>';
    list.onclick = async e => {
        const b = e.target.closest('[data-bk]'); if (!b) return;
        b.disabled = true; b.textContent = 'Копіюю…';
        const n = await guard(() => api('backup_world', i.id, b.dataset.bk), 'Бекап');
        b.disabled = false; b.textContent = '💾 Резервна копія';
        if (n) toast(`Збережено: backups/${n}`);
    };
}

/* --- Скріншоти --- */
async function tabShots(i, body) {
    body.innerHTML = `<div class="toolbar"><span class="grow"></span><button class="btn" id="s-open">📁 Папка screenshots</button></div><div id="s-list"><div class="skeleton"></div></div>`;
    $('#s-open').onclick = () => guard(() => api('open_instance_folder', i.id, 'screenshots'));
    const shots = await guard(() => api('list_screenshots', i.id)) || [];
    const box = $('#s-list'); if (!box) return;
    box.innerHTML = shots.length ? `<div class="shots">${shots.map(s => `<div class="shot" data-n="${esc(s.name)}">
        <img loading="lazy" src="/shot/${i.id}/${encodeURIComponent(s.name)}"><div class="cap">${esc(s.name)}</div></div>`).join('')}</div>`
        : '<div class="empty"><div class="big">📸</div>Скріншотів ще немає (F2 у грі)</div>';
    box.onclick = e => {
        const s = e.target.closest('.shot'); if (!s) return;
        const url = `/shot/${i.id}/${encodeURIComponent(s.dataset.n)}`;
        const ov = document.createElement('div');
        ov.className = 'overlay';
        ov.innerHTML = `<img class="lightbox" src="${url}"><div style="position:absolute;bottom:22px;display:flex;gap:8px">
            <button class="btn" id="lb-wp">🖼 Зробити шпалерами</button><button class="btn danger" id="lb-del">🗑 Видалити</button><button class="btn" id="lb-x">Закрити</button></div>`;
        ov.onclick = ev => { if (ev.target === ov || ev.target.id === 'lb-x') ov.remove(); };
        $('#modal-root').appendChild(ov);
        $('#lb-wp', ov).onclick = () => guard(async () => {
            const w = await api('wallpaper_from_screenshot', i.id, s.dataset.n);
            ov.remove(); toast('Скріншот додано до шпалер'); await adoptWallpaper(w);
        }, 'Шпалери');
        $('#lb-del', ov).onclick = async () => { await guard(() => api('delete_screenshot', i.id, s.dataset.n)); ov.remove(); tabShots(i, body); };
    };
}

/* --- Лог --- */
async function tabLog(i, body) {
    body.innerHTML = `<div class="toolbar"><button class="btn" id="l-ref">⟳ Оновити</button><button class="btn" id="l-crash">📁 crash-reports</button><span class="grow"></span>
        <span class="muted small">Лог останнього запуску (zain_game.log)</span></div><div class="logbox" id="l-box">Завантаження…</div>`;
    const load = async () => { const t = await guard(() => api('read_log', i.id)); const b = $('#l-box'); if (b) { b.textContent = t || 'Логу ще немає — запусти гру.'; b.scrollTop = b.scrollHeight; } };
    $('#l-ref').onclick = load;
    $('#l-crash').onclick = () => guard(() => api('open_instance_folder', i.id, 'crash-reports'));
    load();
}

/* --- Іконка екземпляра: емодзі або власна картинка --- */
const ICON_EMOJI = ['🧊','⛏️','🗡️','🏹','🛡️','🌲','🌍','🔥','❄️','⚡','💎','🧪','🏰','🚀','🐉','🎃','🐺','🌋','🧱','🍎','👑','🤖','🌈','🎮'];
function pickIcon(i) {
    openModal({
        title: 'Іконка екземпляра',
        body: `<div class="emoji-grid">${ICON_EMOJI.map(e => `<button class="emoji-btn ${!i.iconUrl && i.icon === e ? 'active' : ''}" data-e="${e}">${e}</button>`).join('')}</div>
            <div class="row gap" style="margin-top:14px"><button class="btn primary" id="ic-file">🖼 Завантажити картинку…</button>
            ${i.iconUrl ? '<button class="btn" id="ic-reset">Скинути на емодзі</button>' : ''}</div>
            <input type="file" id="ic-input" accept="image/png,image/jpeg,image/webp" hidden>
            <p class="muted small" style="margin-top:10px">PNG, JPG або WEBP до 2 МБ. Краще квадратна.</p>`,
        onMount: (el, close) => {
            const done = async fn => { close(); if (await guard(fn, 'Іконка') !== undefined) { await reloadState(); renderAll(); if (S.openId === i.id) renderInstanceHead(); } };
            el.addEventListener('click', e => {
                const b = e.target.closest('.emoji-btn'); if (!b) return;
                done(async () => { if (i.iconUrl) await api('instance_set_icon', i.id, ''); await api('update_instance', i.id, { icon: b.dataset.e }); return true; });
            });
            $('#ic-file', el).onclick = () => $('#ic-input', el).click();
            $('#ic-input', el).onchange = e => {
                const f = e.target.files[0]; if (!f) return;
                if (f.size > 2 * 1024 * 1024) return toast('Файл завеликий (макс. 2 МБ)', 'error');
                const r = new FileReader();
                r.onload = () => done(async () => { await api('instance_set_icon', i.id, r.result); return true; });
                r.readAsDataURL(f);
            };
            $('#ic-reset', el)?.addEventListener('click', () => done(async () => { await api('instance_set_icon', i.id, ''); return true; }));
        },
    });
}

/* --- Сервери: пінг, MOTD, гравці, «Грати» --- */
async function tabServers(i, body) {
    body.innerHTML = `<div class="card"><div class="row gap srv-add">
        <input type="text" id="sv-name" placeholder="Назва (необов'язково)" maxlength="30" spellcheck="false">
        <input type="text" id="sv-addr" placeholder="адреса, напр. play.example.net:25565" spellcheck="false" style="flex:2">
        <button class="btn primary" id="sv-add">＋ Додати</button></div>
        <p class="muted small" style="margin-top:8px">Кнопка «Грати» запускає екземпляр і одразу заходить на сервер. SRV-записи DNS не підтримуються — вказуй пряму адресу.</p></div>
        <div class="toolbar" style="margin-top:14px"><span class="grow"></span><button class="btn" id="sv-ref">⟳ Оновити пінг</button></div>
        <div id="sv-list" class="list"></div>`;
    const list = () => instById(i.id)?.servers || [];
    const save = async arr => { const u = await guard(() => api('update_instance', i.id, { servers: arr })); if (u) { const k = S.instances.findIndex(x => x.id === i.id); if (k >= 0) S.instances[k] = u; } return !!u; };
    const draw = () => {
        const arr = list();
        $('#sv-list').innerHTML = arr.length ? arr.map((s, n) => `<div class="item srv" data-n="${n}">
            <div class="ico srv-ico">🖧</div>
            <div class="info"><div class="t">${esc(s.name || s.address)} <span class="srv-state muted small">перевірка…</span></div>
            <div class="d srv-motd">${esc(s.address)}</div></div>
            <div class="acts"><button class="btn small primary" data-play="${n}">▶ Грати</button><button class="btn small danger" data-del="${n}">✕</button></div></div>`).join('')
            : '<div class="empty"><div class="big">🖧</div>Серверів ще немає — додай адресу вище</div>';
        arr.forEach((s, n) => ping(n, s));
    };
    const ping = async (n, s) => {
        const row = $(`#sv-list .srv[data-n="${n}"]`); if (!row) return;
        const st = $('.srv-state', row), motd = $('.srv-motd', row), ico = $('.srv-ico', row);
        st.textContent = 'перевірка…'; st.className = 'srv-state muted small';
        try {
            const r = await api('servers_ping', s.address);
            if (!$('#sv-list')?.contains(row)) return;
            if (r.online) {
                st.className = 'srv-state ok small';
                st.textContent = `● ${r.players}/${r.max} гравців${r.latency != null ? ` · ${r.latency} мс` : ''}${r.version ? ` · ${r.version}` : ''}`;
                motd.textContent = r.motd || s.address;
                if (r.icon) ico.innerHTML = `<img src="${r.icon}" alt="">`;
            } else { st.className = 'srv-state bad small'; st.textContent = '● офлайн'; motd.textContent = s.address; }
        } catch (e) { st.className = 'srv-state bad small'; st.textContent = `● ${e.message}`; }
    };
    const add = async () => {
        const addr = $('#sv-addr').value.trim(); if (!addr) return;
        const arr = list().concat({ name: $('#sv-name').value.trim(), address: addr });
        if (await save(arr)) { $('#sv-addr').value = ''; $('#sv-name').value = ''; draw(); }
    };
    $('#sv-add').onclick = add;
    $('#sv-addr').onkeydown = e => { if (e.key === 'Enter') add(); };
    $('#sv-ref').onclick = draw;
    $('#sv-list').onclick = async e => {
        const p = e.target.closest('[data-play]'), d = e.target.closest('[data-del]');
        if (p) { const s = list()[+p.dataset.play]; if (s) { await selectInstance(i.id); launchSelected(s.address); } }
        if (d && await save(list().filter((_, n) => n !== +d.dataset.del))) draw();
    };
    draw();
}
