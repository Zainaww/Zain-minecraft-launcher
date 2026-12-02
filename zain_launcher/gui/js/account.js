/* Акаунт: офлайн-нік, Ely.by (authlib-injector) або офіційний Microsoft-акаунт Minecraft */
const ACC_LABEL = { offline: 'Офлайн акаунт', ely: 'Ely.by акаунт', microsoft: 'Microsoft акаунт' };
let _msPoll = null;

async function refreshAccount() {
    const st = await api('ely_status').catch(() => ({ type: 'offline', ely: null, ms: null }));
    S.account = st;
    const real = st.type === 'ely' ? st.ely : st.type === 'microsoft' ? st.ms : null;
    const un = $('#username');
    un.readOnly = !!real;
    un.value = real ? real.username : (S.settings.username || 'Player');
    $('#home-name').textContent = un.value;
    $('#account-type').innerHTML = `<i class="dot-online"></i> ${ACC_LABEL[st.type] || ACC_LABEL.offline}`;
}

function openAccountModal() {
    const st = S.account || { type: 'offline', ely: null, ms: null };
    const tabs = [['offline', 'Офлайн'], ['microsoft', 'Microsoft'], ['ely', 'Ely.by']];
    openModal({
        title: 'Акаунт',
        body: `<div class="seg" id="acc-seg">${tabs.map(([k, l]) => `<button class="seg-btn ${st.type === k ? 'active' : ''}" data-t="${k}">${l}</button>`).join('')}</div>
            <div id="acc-offline" class="acc-pane" ${st.type === 'offline' ? '' : 'hidden'}>
                <p class="muted small">Офлайн-режим: будь-який нік, без перевірки. Скін видно лише локально, на ліцензійні сервери зайти не вийде.</p></div>
            <div id="acc-microsoft" class="acc-pane" ${st.type === 'microsoft' ? '' : 'hidden'}>${msPane(st)}</div>
            <div id="acc-ely" class="acc-pane" ${st.type === 'ely' ? '' : 'hidden'}>${elyPane(st)}</div>`,
        onMount: (el, close) => {
            const seg = $('#acc-seg', el);
            const stopPoll = () => { clearTimeout(_msPoll); _msPoll = null; };
            new MutationObserver(() => { if (!document.body.contains(el)) stopPoll(); }).observe(document.body, { childList: true, subtree: true });
            seg.onclick = async e => {
                const b = e.target.closest('.seg-btn'); if (!b) return;
                const t = b.dataset.t;
                $$('.seg-btn', seg).forEach(x => x.classList.toggle('active', x === b));
                for (const [k] of tabs) $('#acc-' + k, el).hidden = k !== t;
                const has = t === 'offline' || (t === 'ely' && S.account.ely) || (t === 'microsoft' && S.account.ms);
                if (has) { await guard(() => api('account_set_type', t)); await refreshAccount(); }
            };
            wireMs(el, close, stopPoll);
            wireEly(el, close);
        },
    });
}

/* ---------- Microsoft ---------- */
function msPane(st) {
    if (st.ms) return `<div class="item"><div class="ico">🟢</div><div class="info"><div class="t">${esc(st.ms.username)}</div>
        <div class="d">Офіційний акаунт Minecraft (Microsoft)</div></div><div class="acts"><button class="btn small danger" id="ms-out">Вийти</button></div></div>
        <p class="muted small" style="margin-top:10px">Сесія оновлюється автоматично перед кожним запуском. Скін, плащ і ліцензійні сервери працюють як в офіційному лаунчері.</p>`;
    return `<div id="ms-setup">
        <div class="field"><label>Application (client) ID Azure-застосунку</label>
            <input type="text" id="ms-cid" value="${esc(st.msClientId || '')}" placeholder="00000000-0000-0000-0000-000000000000" spellcheck="false" autocomplete="off"></div>
        <button class="btn primary" id="ms-start" style="margin-top:12px">Увійти через Microsoft</button>
        <details class="ms-help"><summary>Де взяти client ID?</summary>
            <ol class="small">
                <li>Відкрий <a href="#" data-ext="${esc(REGISTER_URL_JS)}">Azure → App registrations</a> і натисни <b>New registration</b> (безкоштовно).</li>
                <li>Тип акаунтів: <b>Personal Microsoft accounts only</b>. Redirect URI можна не вказувати.</li>
                <li>У розділі <b>Authentication</b> увімкни <b>Allow public client flows → Yes</b>.</li>
                <li>Скопіюй <b>Application (client) ID</b> сюди.</li>
                <li>Mojang вимагає схвалити застосунок для доступу до Minecraft API: форма <a href="#" data-ext="${esc(APPROVAL_URL_JS)}">aka.ms/AppRegInfo</a>. Поки не схвалять, вхід може закінчуватись помилкою.</li>
            </ol></details></div>
        <div id="ms-wait" hidden>
            <p class="muted small">Відкрий сторінку нижче й введи код:</p>
            <div class="ms-code" id="ms-code">—</div>
            <div class="row gap" style="justify-content:center;margin-top:12px">
                <button class="btn primary" id="ms-open">Відкрити сторінку входу</button><button class="btn" id="ms-copy">Копіювати код</button></div>
            <p class="muted small" id="ms-status" style="text-align:center;margin-top:10px">Очікую підтвердження…</p></div>`;
}
const REGISTER_URL_JS = 'https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade';
const APPROVAL_URL_JS = 'https://aka.ms/AppRegInfo';

function openExternal(url) { api('open_url', url).catch(() => window.open(url, '_blank')); }

function wireMs(el, close, stopPoll) {
    $$('[data-ext]', el).forEach(a => a.onclick = e => { e.preventDefault(); openExternal(a.dataset.ext); });
    $('#ms-out', el)?.addEventListener('click', async () => { await guard(() => api('ms_logout')); await refreshAccount(); close(); toast('Вийшов з Microsoft'); });
    $('#ms-start', el)?.addEventListener('click', async () => {
        const btn = $('#ms-start', el); btn.disabled = true;
        try {
            const d = await api('ms_login_start', $('#ms-cid', el).value);
            $('#ms-setup', el).hidden = true; $('#ms-wait', el).hidden = false;
            $('#ms-code', el).textContent = d.user_code;
            $('#ms-open', el).onclick = () => openExternal(d.url);
            $('#ms-copy', el).onclick = () => { navigator.clipboard?.writeText(d.user_code); toast('Код скопійовано'); };
            openExternal(d.url);
            const tick = async () => {
                if (!document.body.contains(el)) return;
                try {
                    const r = await api('ms_login_poll');
                    if (r.state === 'done') { await refreshAccount(); close(); toast(`Ви увійшли як ${r.status.ms.username}`); return; }
                    _msPoll = setTimeout(tick, Math.max(2, d.interval) * 1000);
                } catch (e) {
                    $('#ms-wait', el).hidden = true; $('#ms-setup', el).hidden = false; btn.disabled = false;
                    toast(e.message, 'error', 8000);
                }
            };
            _msPoll = setTimeout(tick, Math.max(2, d.interval) * 1000);
        } catch (e) { btn.disabled = false; toast(e.message, 'error', 8000); }
    });
}

/* ---------- Ely.by ---------- */
function elyPane(st) {
    if (st.ely) return `<div class="item"><div class="ico">🟢</div><div class="info"><div class="t">${esc(st.ely.username)}</div>
        <div class="d">Увійшов через Ely.by</div></div><div class="acts"><button class="btn small danger" id="ely-out">Вийти</button></div></div>
        <p class="muted small" style="margin-top:10px">Під час запуску лаунчер сам підключить authlib-injector, тож Ely.by-скін і нік працюватимуть на серверах із Ely.by-авторизацією.</p>`;
    return `<div class="field"><label>Нік або e-mail</label><input type="text" id="ely-user" spellcheck="false" autocomplete="off"></div>
        <div class="field" style="margin-top:10px"><label>Пароль</label><input type="password" id="ely-pass" autocomplete="off"></div>
        <div class="field" id="ely-totp-box" style="margin-top:10px" hidden><label>Код двофакторної автентифікації</label><input type="text" id="ely-totp" inputmode="numeric" maxlength="8" autocomplete="off"></div>
        <div class="row gap" style="margin-top:14px"><button class="btn primary" id="ely-in">Увійти</button>
        <button class="btn" id="ely-reg">Створити акаунт</button></div>
        <p class="muted small" style="margin-top:10px">Пароль іде напряму на authserver.ely.by і не зберігається — лаунчер тримає лише токен доступу.</p>`;
}

function wireEly(el, close) {
    $('#ely-reg', el)?.addEventListener('click', () => openExternal('https://account.ely.by/register'));
    $('#ely-out', el)?.addEventListener('click', async () => { await guard(() => api('ely_logout')); await refreshAccount(); close(); toast('Вийшов з Ely.by'); });
    const doLogin = async () => {
        const btn = $('#ely-in', el); btn.disabled = true; btn.textContent = 'Вхід…';
        try {
            await api('ely_login', $('#ely-user', el).value, $('#ely-pass', el).value, $('#ely-totp', el).value);
            await refreshAccount(); close(); toast('Ви увійшли в Ely.by');
        } catch (e) {
            if (e.message.startsWith('2FA')) { $('#ely-totp-box', el).hidden = false; $('#ely-totp', el).focus(); }
            toast(e.message.replace(/^2FA:\s*/, ''), 'error', 6000);
        } finally { btn.disabled = false; btn.textContent = 'Увійти'; }
    };
    $('#ely-in', el)?.addEventListener('click', doLogin);
    el.addEventListener('keydown', e => { if (e.key === 'Enter' && $('#ely-in', el)) doLogin(); });
}
