/* Шпалери (картинки, GIF, відео) + колір інтерфейсу під шпалери */
const WP = { list: [] };
const wpCur = () => WP.list.find(w => w.id === S.settings.wallpaperId) || null;
const wpUrl = w => `/wallpaper/${encodeURIComponent(w.file)}`;

/* ---- колір ---- */
function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function rgbToHex(r, g, b) { return '#' + [r, g, b].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join(''); }
const mix = (c, to, t) => c.map((v, i) => v + (to[i] - v) * t);

function applyAccent(hex) {
    const st = document.documentElement.style;
    if (!hex) { ['--accent-rgb', '--accent2-rgb', '--light-rgb', '--card-rgb', '--hover-rgb'].forEach(k => st.removeProperty(k)); return; }
    const c = hexToRgb(hex), j = a => a.map(Math.round).join(', ');
    st.setProperty('--accent-rgb', j(c));
    st.setProperty('--accent2-rgb', j(mix(c, [0, 0, 0], 0.32)));
    st.setProperty('--light-rgb', j(mix(c, [255, 255, 255], 0.38)));
    st.setProperty('--card-rgb', j(mix([10, 12, 14], c, 0.1)));
    st.setProperty('--hover-rgb', j(mix([14, 16, 18], c, 0.2)));
}

/* середній «насичений» колір кадру */
function extractColor(w) {
    return new Promise(resolve => {
        const fallback = '#10b981', url = wpUrl(w);
        const done = el => {
            try {
                const c = document.createElement('canvas'); c.width = c.height = 32;
                const g = c.getContext('2d'); g.drawImage(el, 0, 0, 32, 32);
                const d = g.getImageData(0, 0, 32, 32).data;
                let r = 0, gg = 0, b = 0, n = 0, R = 0, G = 0, B = 0, N = 0;
                for (let i = 0; i < d.length; i += 4) {
                    const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
                    R += d[i]; G += d[i + 1]; B += d[i + 2]; N++;
                    if (mx > 90 && (mx - mn) / mx > 0.3) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++; }
                }
                const col = n > 20 ? [r / n, gg / n, b / n] : [R / N, G / N, B / N];
                const mxc = Math.max(...col);
                resolve(mxc < 60 ? fallback : rgbToHex(...col.map(v => v * Math.min(1.25, 230 / mxc))));
            } catch (e) { resolve(fallback); }
        };
        if (w.kind === 'video') {
            const v = document.createElement('video');
            v.muted = true; v.preload = 'auto'; v.src = url;
            v.onloadeddata = () => { v.currentTime = Math.min(0.5, (v.duration || 1) / 2); };
            v.onseeked = () => done(v);
            v.onerror = () => resolve(fallback);
            setTimeout(() => resolve(fallback), 5000);
        } else {
            const i = new Image(); i.onload = () => done(i); i.onerror = () => resolve(fallback); i.src = url;
        }
    });
}

/* ---- застосування ---- */
function applyWallpaper() {
    const layer = $('#wallpaper'), w = wpCur(), root = document.documentElement;
    layer.innerHTML = '';
    root.classList.toggle('has-wp', !!w);
    if (!w) { applyAccent(''); return; }
    const el = w.kind === 'video' ? document.createElement('video') : document.createElement('img');
    el.src = wpUrl(w);
    if (w.kind === 'video') Object.assign(el, { autoplay: true, muted: true, loop: true, playsInline: true });
    el.style.filter = `blur(${S.settings.wallpaperBlur || 0}px)`;
    layer.appendChild(el);
    layer.style.setProperty('--wp-dim', (S.settings.wallpaperDim ?? 55) / 100);
    if (w.kind === 'video') el.play?.().catch(() => {});
    applyAccent(w.color);
}

function renderWpGrid() {
    const cur = wpCur();
    $('#wp-grid').innerHTML =
        `<div class="wp-tile ${cur ? '' : 'active'}" data-id="">Без шпалер</div>` +
        WP.list.map(w => `<div class="wp-tile ${cur?.id === w.id ? 'active' : ''}" data-id="${w.id}" title="${esc(w.name)}">
            ${w.kind === 'video' ? `<video src="${wpUrl(w)}#t=0.5" muted preload="metadata"></video>` : `<img src="${wpUrl(w)}" loading="lazy">`}
            ${w.animated ? '<span class="tag">анімовані</span>' : ''}<button class="x" data-del="${w.id}">✕</button></div>`).join('');
    $('#wp-controls').style.display = cur ? '' : 'none';
    if (cur) {
        $('#wp-color').value = cur.color || '#10b981';
        $('#wp-dim').value = S.settings.wallpaperDim ?? 55; $('#wp-dim-v').textContent = `${$('#wp-dim').value}%`;
        $('#wp-blur').value = S.settings.wallpaperBlur || 0; $('#wp-blur-v').textContent = `${$('#wp-blur').value}px`;
    }
}

async function pickWallpaper(id) {
    S.settings.wallpaperId = id || null;
    await api('set_setting', 'wallpaperId', id || null);
    const w = wpCur();
    if (w && !w.color) { w.color = await extractColor(w); api('wallpaper_set_color', w.id, w.color).catch(() => {}); }
    applyWallpaper(); renderWpGrid();
}

/* після додавання анімованих шпалер користувач обирає колір інтерфейсу */
function askAnimatedColor(w) {
    return new Promise(async resolve => {
        const auto = await extractColor(w);
        openModal({
            title: 'Колір інтерфейсу для анімованих шпалер',
            body: `<p class="muted">Шпалери рухаються, тому колір не можна підібрати надійно. Обери колір кнопок, рамок і підсвітки.</p>
                <div class="row gap" style="margin-top:14px"><input type="color" id="am-color" class="color-in" value="${auto}">
                <button class="btn small" id="am-auto">🎯 Взяти з кадру</button>
                <div id="am-prev" style="flex:1;height:34px;border-radius:9px;background:linear-gradient(90deg, ${auto}, transparent)"></div></div>`,
            foot: `<button class="btn primary" id="am-ok">Застосувати</button>`,
            onMount: (el, close) => {
                const inp = $('#am-color', el), prev = $('#am-prev', el);
                inp.oninput = () => { prev.style.background = `linear-gradient(90deg, ${inp.value}, transparent)`; applyAccent(inp.value); };
                $('#am-auto', el).onclick = () => { inp.value = auto; inp.oninput(); };
                $('#am-ok', el).onclick = () => { close(); resolve(inp.value); };
                el.addEventListener('mousedown', e => { if (e.target === el) { close(); resolve(inp.value); } });
                $('[data-close]', el).onclick = () => { close(); resolve(inp.value); };
            },
        });
    });
}

/* додає вже збережені шпалери в список, робить їх активними й підбирає колір */
async function adoptWallpaper(w) {
    WP.list.push(w);
    S.settings.wallpaperId = w.id;
    await api('set_setting', 'wallpaperId', w.id);
    applyWallpaper(); renderWpGrid();
    w.color = w.animated ? await askAnimatedColor(w) : await extractColor(w);
    await api('wallpaper_set_color', w.id, w.color);
    applyWallpaper(); renderWpGrid();
}

async function initWallpaper() {
    WP.list = await api('wallpaper_list').catch(() => []);
    applyWallpaper(); renderWpGrid();

    $('#wp-grid').onclick = async e => {
        const del = e.target.closest('[data-del]');
        if (del) {
            e.stopPropagation();
            if (await confirmBox('Видалити шпалери?', 'Файл буде видалено з лаунчера.', 'Видалити', true)) {
                await guard(() => api('wallpaper_delete', del.dataset.del));
                WP.list = WP.list.filter(w => w.id !== del.dataset.del);
                if (S.settings.wallpaperId === del.dataset.del) S.settings.wallpaperId = null;
                applyWallpaper(); renderWpGrid();
            }
            return;
        }
        const t = e.target.closest('.wp-tile'); if (t) pickWallpaper(t.dataset.id);
    };

    $('#wp-add').onclick = () => guard(async () => {
        const w = await api('wallpaper_add');
        if (!w) return;
        await adoptWallpaper(w);                                    // для анімованих колір обирає користувач
    }, 'Шпалери');

    $('#wp-color').oninput = e => { const w = wpCur(); if (w) { w.color = e.target.value; applyAccent(w.color); } };
    $('#wp-color').onchange = e => { const w = wpCur(); if (w) api('wallpaper_set_color', w.id, e.target.value); };
    $('#wp-auto').onclick = async () => {
        const w = wpCur(); if (!w) return;
        w.color = await extractColor(w); $('#wp-color').value = w.color; applyAccent(w.color); api('wallpaper_set_color', w.id, w.color);
    };
    $('#wp-dim').oninput = e => { $('#wp-dim-v').textContent = `${e.target.value}%`; $('#wallpaper').style.setProperty('--wp-dim', e.target.value / 100); };
    $('#wp-dim').onchange = e => { S.settings.wallpaperDim = +e.target.value; api('set_setting', 'wallpaperDim', +e.target.value); };
    $('#wp-blur').oninput = e => { $('#wp-blur-v').textContent = `${e.target.value}px`; const m = $('#wallpaper').firstElementChild; if (m) m.style.filter = `blur(${e.target.value}px)`; };
    $('#wp-blur').onchange = e => { S.settings.wallpaperBlur = +e.target.value; api('set_setting', 'wallpaperBlur', +e.target.value); };
}
