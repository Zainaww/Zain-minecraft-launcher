/* Навігація, налаштування, запуск застосунку */
let firstModrinthOpen = true;

function switchView(name) {
    S.view = name;
    $('.app').classList.toggle('show-dock', name === 'library' || name === 'instance');
    $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${name}`));
    const navName = name === 'instance' ? 'library' : name;
    $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === navName));
    if (name === 'stats') renderStats();
    homeStage?.active(name === 'library');
    skinStage?.active(name === 'skins');
    if (name === 'modrinth') {
        fillTargets();
        if (firstModrinthOpen) { firstModrinthOpen = false; mrSearch(true); } else mrHint();
    }
    if (name === 'library') renderLibrary();
    $('#content').scrollTop = 0;
}

function renderAll() {
    renderLibrary();
    updateDock();
    if (S.view === 'modrinth') fillTargets();
    $('#home-name').textContent = S.settings.username || 'Player';
}

function initSettings() {
    const s = S.settings, maxRam = Math.max(2, Math.min(S.app.ramTotal || 16, 64));
    buildThemeGrid(); applyTheme(s.theme || 'emerald', false);
    $('#set-after').value = s.afterLaunch || 'minimize';
    $('#set-after').onchange = e => api('set_setting', 'afterLaunch', e.target.value);
    const ram = $('#set-ram'); ram.max = maxRam; ram.value = Math.min(s.defaultRam || 4, maxRam);
    $('#set-ram-val').textContent = `${ram.value} GB`;
    ram.oninput = () => { $('#set-ram-val').textContent = `${ram.value} GB`; };
    ram.onchange = () => api('set_setting', 'defaultRam', +ram.value);
    $('#set-java').value = s.javaPath || '';
    $('#set-java').oninput = debounce(e => api('set_setting', 'javaPath', e.target.value.trim()), 500);
    $('#set-java-browse').onclick = () => guard(async () => { const p = await api('browse_java'); if (p) { $('#set-java').value = p; api('set_setting', 'javaPath', p); } });
    $('#set-java-detect').onclick = () => guard(async () => {
        const p = await api('detect_java');
        if (p) { $('#set-java').value = p; api('set_setting', 'javaPath', p); toast('Java знайдено'); } else toast('Java в системі не знайдено — лаунчер використає власну', 'error');
    });
    $('#set-jvm').value = s.jvmArgs || '';
    $('#set-jvm').oninput = debounce(e => api('set_setting', 'jvmArgs', e.target.value), 500);
    $('#set-backup').checked = s.autoBackup !== false;
    $('#set-backup').onchange = e => api('set_setting', 'autoBackup', e.target.checked);
    $('#set-backup-keep').value = String(s.backupKeep || 5);
    $('#set-backup-keep').onchange = e => api('set_setting', 'backupKeep', +e.target.value);
    $('#set-datadir').textContent = S.app.dataDir || '';
    $('#set-open-data').onclick = () => guard(() => api('open_folder', S.app.dataDir));
}

async function boot() {
    await pyReady;
    await reloadState();
    $('#app-version').textContent = `v${S.app.version}`;

    $$('.nav-btn').forEach(b => b.onclick = () => switchView(b.dataset.view));
    document.addEventListener('click', e => { const g = e.target.closest('[data-go]'); if (g) switchView(g.dataset.go); });

    const un = $('#username');
    un.value = S.settings.username || 'Player';
    un.oninput = debounce(() => {
        const v = un.value.trim() || 'Player';
        S.settings.username = v; $('#home-name').textContent = v;
        api('set_setting', 'username', v);
    }, 400);

    $('#account-card').onclick = e => { if (e.target.id !== 'username' || un.readOnly) openAccountModal(); };
    refreshAccount().catch(() => {});
    $('#launch-btn').onclick = launchSelected;
    $('#btn-logs').onclick = () => toggleLogs();
    $('#log-close').onclick = () => toggleLogs(false);
    $('#log-clear').onclick = () => { $('#log-output').innerHTML = ''; };
    $('#log-copy').onclick = () => {
        const text = $$('#log-output .log-line').map(l => l.textContent).join('\n');
        navigator.clipboard?.writeText(text).then(() => toast('Лог скопійовано')).catch(() => toast('Не вдалося скопіювати', 'error'));
    };

    initSettings();
    initWallpaper().catch(e => appendLog(`[WALLPAPER] ${e.message}`, 'warn'));
    initLibrary();
    initModrinth();
    try { initSkinsView(); } catch (e) { appendLog(`[3D] ${e.message}`, 'warn'); }
    appendLog('[SYSTEM] Консоль готова до роботи...', 'info');

    renderAll();
    switchView('library');
    refreshSkins().catch(e => appendLog(`[SKINS] ${e.message}`, 'warn'));
    if (!S.instances.length) openCreateModal();
}

boot().catch(e => { console.error(e); appendLog(`[BOOT] ${e.message}`, 'error'); });
