/* 3D-скіни (skinview3d), бібліотека скінів, аватар */

/* Скін-заглушка, намальований у canvas: працює без інтернету й без файлів Mojang */
function makePlaceholderSkin() {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const box = (x, y, w, h, d, front, side, top) => {
        g.fillStyle = top;   g.fillRect(x + d, y, w, d); g.fillRect(x + d + w, y, w, d);
        g.fillStyle = side;  g.fillRect(x, y + d, d, h); g.fillRect(x + d + w, y + d, d, h); g.fillRect(x + 2 * d + w, y + d, w, h);
        g.fillStyle = front; g.fillRect(x + d, y + d, w, h);
    };
    const skin = '#c99772', skinD = '#b58360', hair = '#3b2a1e', shirt = '#17a58a', shirtD = '#128470', pants = '#3b4a86', pantsD = '#2f3b6b';
    box(0, 0, 8, 8, 8, skin, skinD, hair);
    g.fillStyle = hair; g.fillRect(8, 8, 8, 2);                       // чубчик
    g.fillStyle = '#fff'; g.fillRect(9, 12, 2, 1); g.fillRect(13, 12, 2, 1);
    g.fillStyle = '#2b5fd9'; g.fillRect(10, 12, 1, 1); g.fillRect(13, 12, 1, 1);
    g.fillStyle = '#8a5a44'; g.fillRect(11, 15, 2, 1);
    box(16, 16, 8, 12, 4, shirt, shirtD, shirtD);
    box(40, 16, 4, 12, 4, shirt, shirtD, shirtD); g.fillStyle = skin; g.fillRect(44, 26, 4, 2);
    box(32, 48, 4, 12, 4, shirt, shirtD, shirtD); g.fillStyle = skin; g.fillRect(36, 58, 4, 2);
    box(0, 16, 4, 12, 4, pants, pantsD, pantsD);
    box(16, 48, 4, 12, 4, pants, pantsD, pantsD);
    return c.toDataURL('image/png');
}
const PLACEHOLDER = makePlaceholderSkin();

function loadImg(src) {
    return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}

/* Голова (з капелюхом) -> canvas аватара */
async function drawHead(canvas, src) {
    try {
        const img = await loadImg(src || PLACEHOLDER);
        const k = img.width / 64, g = canvas.getContext('2d');
        g.imageSmoothingEnabled = false;
        g.clearRect(0, 0, canvas.width, canvas.height);
        g.drawImage(img, 8 * k, 8 * k, 8 * k, 8 * k, 0, 0, canvas.width, canvas.height);
        g.drawImage(img, 40 * k, 8 * k, 8 * k, 8 * k, 0, 0, canvas.width, canvas.height);
    } catch (e) { /* ігноруємо */ }
}

/* Мініатюра «вид спереду» для карток скінів */
async function drawFront(canvas, src) {
    try {
        const img = await loadImg(src);
        const k = img.width / 64, legacy = img.height === img.width / 2;
        canvas.width = 16; canvas.height = 32;
        const g = canvas.getContext('2d');
        g.imageSmoothingEnabled = false;
        const part = (sx, sy, w, h, dx, dy, mirror) => {
            if (!mirror) { g.drawImage(img, sx * k, sy * k, w * k, h * k, dx, dy, w, h); return; }
            g.save(); g.translate(dx + w, dy); g.scale(-1, 1);
            g.drawImage(img, sx * k, sy * k, w * k, h * k, 0, 0, w, h); g.restore();
        };
        part(8, 8, 8, 8, 4, 0);   part(4, 20, 4, 12, 4, 20);   part(20, 20, 8, 12, 4, 8);
        part(44, 20, 4, 12, 0, 8);
        legacy ? part(4, 20, 4, 12, 8, 20, true) : part(20, 52, 4, 12, 8, 20);
        legacy ? part(44, 20, 4, 12, 12, 8, true) : part(36, 52, 4, 12, 12, 8);
        if (!legacy) {
            part(20, 36, 8, 12, 4, 8); part(44, 36, 4, 12, 0, 8); part(52, 52, 4, 12, 12, 8);
            part(4, 36, 4, 12, 4, 20); part(4, 52, 4, 12, 8, 20);
        }
        part(40, 8, 8, 8, 4, 0);
    } catch (e) { /* ігноруємо */ }
}

/* ---- 3D-сцена ---- */
const ANIMS = {
    look: null,                                   // як в інвентарі Minecraft: голова/тіло за курсором
    idle: () => new skinview3d.IdleAnimation(),
    walk: () => { const a = new skinview3d.WalkingAnimation(); a.speed = 0.8; return a; },
    run: () => new skinview3d.RunningAnimation(),
    fly: () => new skinview3d.FlyingAnimation(),
    crouch: () => new skinview3d.CrouchAnimation(),
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/* кінцівки: де в локальних координатах починається/закінчується (для вибору мишею) */
const LIMB_SPAN = { rightArm: [2, -10], leftArm: [2, -10], rightLeg: [0, -12], leftLeg: [0, -12] };
const DETACH_DIST = 9;      // на скільки одиниць треба відтягнути кінцівку, щоб вона «відірвалась»

class Stage {
    constructor(canvas, opts = {}) {
        this.canvas = canvas;
        this.wrap = canvas.parentElement;
        this.ok = false;
        this.mode = opts.mode || 'look';
        this.mouse = null; this.hx = 0; this.hy = 0; this.drag = null; this.last = performance.now();
        try {
            this.viewer = new skinview3d.SkinViewer({
                canvas, width: 200, height: 260, skin: PLACEHOLDER, enableControls: true, fov: 38, zoom: opts.zoom || 0.82,
            });
            const v = this.viewer;
            v.controls.enableZoom = false;
            v.controls.enablePan = false;
            v.autoRotate = !!opts.rotate;
            v.autoRotateSpeed = 1.1;
            v.renderPaused = true;
            this.ok = true;
        } catch (e) {
            appendLog(`[3D] WebGL недоступний: ${e.message}`, 'warn');
            this.wrap.insertAdjacentHTML('beforeend',
                '<div class="empty" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center">3D недоступне на цьому пристрої</div>');
            return;
        }
        const v = this.viewer, sk = v.playerObject.skin;
        this.V = v.camera.position.constructor;
        this.cam0 = v.camera.position.clone();
        this.limbs = Object.keys(LIMB_SPAN).map(k => ({
            k, o: sk[k], home: sk[k].position.clone(), off: new this.V(), vel: new this.V(), detached: false,
        }));
        this.setAnim(this.mode);

        new ResizeObserver(() => this.fit()).observe(this.wrap);
        window.addEventListener('pointermove', e => { this.mouse = { x: e.clientX, y: e.clientY }; this.drag ? this.dragMove(e) : this.hover(e); });
        this.wrap.addEventListener('pointerdown', e => this.down(e), true);   // capture: раніше за OrbitControls
        window.addEventListener('pointerup', () => this.up());
        this.wrap.addEventListener('dblclick', () => { v.camera.position.copy(this.cam0); v.controls.update(); });
        requestAnimationFrame(t => this.tick(t));
    }
    fit() {
        if (!this.ok) return;
        if (this.wrap.clientWidth > 0 && this.wrap.clientHeight > 0) this.viewer.setSize(this.wrap.clientWidth, this.wrap.clientHeight);
    }
    active(on) {
        if (!this.ok) return;
        this.viewer.renderPaused = !on;
        if (on) this.fit();
    }
    async setSkin(src, model = 'auto', cape = null, showCape = false) {
        if (!this.ok) return;
        const m = model === 'slim' ? 'slim' : model === 'default' ? 'default' : 'auto-detect';
        try {
            await this.viewer.loadSkin(src || PLACEHOLDER, { model: m });
            if (cape && showCape) await this.viewer.loadCape(cape); else this.viewer.loadCape(null);
        } catch (e) { appendLog(`[3D] Не вдалося завантажити скін: ${e.message || e}`, 'warn'); }
    }
    setAnim(name) {
        if (!this.ok) return;
        this.mode = name in ANIMS ? name : 'look';
        const v = this.viewer, make = ANIMS[this.mode];
        v.animation = make ? make() : null;
        v.playerObject.resetJoints?.();
        v.playerObject.rotation.y = 0;
        this.hx = this.hy = 0;
    }
    rotate(on) { if (this.ok) this.viewer.autoRotate = on; }

    /* --- покадрова логіка: погляд за курсором + пружини кінцівок --- */
    tick(t) {
        requestAnimationFrame(tt => this.tick(tt));
        if (!this.ok || this.viewer.renderPaused) { this.last = t; return; }
        const dt = Math.min(0.05, (t - this.last) / 1000); this.last = t;
        const v = this.viewer, sk = v.playerObject.skin;

        if (this.mode === 'look') {
            let tx = 0, ty = 0;
            if (this.mouse) {
                const r = this.canvas.getBoundingClientRect();
                tx = clamp((this.mouse.x - (r.left + r.width / 2)) / 320, -1, 1);
                ty = clamp((this.mouse.y - (r.top + r.height * 0.24)) / 320, -1, 1);
            }
            const k = 1 - Math.exp(-dt * 9);
            this.hx += (tx - this.hx) * k;
            this.hy += (ty - this.hy) * k;
            sk.head.rotation.y = this.hx * 0.85;
            sk.head.rotation.x = this.hy * 0.55;
            v.playerObject.rotation.y = this.hx * 0.28;
        }
        for (const L of this.limbs) {
            if (!this.drag || this.drag.L !== L) {              // пружина: кінцівка повертається й «приєднується»
                for (const c of ['x', 'y', 'z']) {
                    L.vel[c] += (-130 * L.off[c] - 11 * L.vel[c]) * dt;
                    L.off[c] += L.vel[c] * dt;
                }
                if (L.off.length() < 0.02 && L.vel.length() < 0.05) { L.off.set(0, 0, 0); L.vel.set(0, 0, 0); }
            }
            L.o.position.set(L.home.x + L.off.x, L.home.y + L.off.y, L.home.z + L.off.z);
            if (this.mode === 'look') L.o.rotation.z += ((L.detached ? Math.sin(t / 90) * 0.35 : 0) - L.o.rotation.z) * 0.25;
        }
    }

    /* --- вибір кінцівки під курсором (у екранних координатах) --- */
    _ndc(e) {
        const r = this.canvas.getBoundingClientRect();
        return { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1, r };
    }
    pick(e) {
        const v = this.viewer, { r } = this._ndc(e);
        v.scene.updateMatrixWorld(true);
        let best = null, bestD = Infinity;
        for (const L of this.limbs) {
            const [y0, y1] = LIMB_SPAN[L.k];
            const pts = [y0, y1].map(y => {
                const p = L.o.localToWorld(new this.V(0, y, 0)).project(v.camera);
                return { x: (p.x * 0.5 + 0.5) * r.width + r.left, y: (-p.y * 0.5 + 0.5) * r.height + r.top };
            });
            const [a, b] = pts, abx = b.x - a.x, aby = b.y - a.y, len2 = abx * abx + aby * aby || 1;
            const tt = clamp(((e.clientX - a.x) * abx + (e.clientY - a.y) * aby) / len2, 0, 1);
            const d = Math.hypot(e.clientX - (a.x + abx * tt), e.clientY - (a.y + aby * tt));
            const radius = (Math.sqrt(len2) / Math.abs(y0 - y1)) * 3.2;
            if (d < radius && d < bestD) { best = L; bestD = d; }
        }
        return best;
    }
    hover(e) {
        if (!this.ok || !this.wrap.contains(e.target)) return;
        this.canvas.style.cursor = this.pick(e) ? 'grab' : '';
    }
    down(e) {
        if (!this.ok || e.button !== 0) return;
        const L = this.pick(e);
        if (!L) return;                                        // не кінцівка — крутиться камера (OrbitControls)
        e.stopPropagation();
        const v = this.viewer, n = this._ndc(e);
        v.scene.updateMatrixWorld(true);
        const p0 = L.o.localToWorld(new this.V(0, 0, 0));
        const z = p0.clone().project(v.camera).z;
        const pw = new this.V(n.x, n.y, z).unproject(v.camera);
        L.vel.set(0, 0, 0);
        this.drag = { L, z, grab: p0.sub(pw) };
        this.canvas.style.cursor = 'grabbing';
    }
    dragMove(e) {
        const { L, z, grab } = this.drag, v = this.viewer, n = this._ndc(e);
        const w = new this.V(n.x, n.y, z).unproject(v.camera).add(grab);
        const loc = L.o.parent.worldToLocal(w).sub(L.home);
        if (!L.detached && loc.length() > DETACH_DIST) {       // відірвалась!
            L.detached = true;
            this.wrap.classList.remove('detach-flash'); void this.wrap.offsetWidth; this.wrap.classList.add('detach-flash');
        }
        const f = L.detached ? 1 : 0.65;                       // поки з'єднана — тягнеться «пружно»
        L.off.set(loc.x * f, loc.y * f, loc.z * f);
    }
    up() {
        if (!this.drag) return;
        this.drag.L.detached = false;                          // відпустили — пружина поверне на місце
        this.drag = null;
        this.canvas.style.cursor = '';
    }
}

let homeStage = null, skinStage = null;

/* ---- скіни: стан та інтерфейс ---- */
const selectedSkin = () => S.skins.find(s => s.id === S.settings.selectedSkin) || null;

async function applySelectedSkin() {
    const sk = selectedSkin();
    drawHead($('#avatar-canvas'), sk?.data);
    $('#home-name').textContent = S.settings.username || 'Player';
    $('#home-skin-name').textContent = sk ? `Скін: ${sk.name}` : 'Скін не вибрано';
    if (homeStage) homeStage.setSkin(sk?.data, sk?.model || 'auto');
    showInSkinStage(S.skinPreview || sk);
}

function showInSkinStage(entry) {
    if (!skinStage) return;
    const capeOn = $('#skin-cape').checked;
    skinStage.setSkin(entry?.data, entry?.model || 'auto', entry?.cape, capeOn);
    $('#skin-model').value = entry?.model || 'auto';
    $('#skin-model').disabled = !entry || !!S.skinPreview;
    $('#skin-cape').disabled = !(entry && entry.cape);
}

async function refreshSkins() {
    S.skins = await api('skins_list');
    renderSkinGrid();
    await applySelectedSkin();
}

function renderSkinGrid() {
    const grid = $('#skin-grid');
    if (!S.skins.length) {
        grid.innerHTML = '<div class="empty" style="grid-column:1/-1"><div class="big">🧍</div>Поки немає скінів.<br>Введи нік гравця або завантаж PNG.</div>';
        return;
    }
    grid.innerHTML = S.skins.map(s => `
        <div class="skin-card ${s.id === S.settings.selectedSkin ? 'active' : ''}" data-id="${s.id}">
            <button class="x" data-del="${s.id}" title="Видалити">✕</button>
            <canvas width="16" height="32"></canvas>
            <span class="nm" title="${esc(s.name)}">${esc(s.name)}</span>
        </div>`).join('');
    $$('.skin-card', grid).forEach(el => {
        const s = S.skins.find(x => x.id === el.dataset.id);
        drawFront($('canvas', el), s.data);
    });
}

async function selectSkin(id) {
    S.skinPreview = null;
    S.settings.selectedSkin = id;
    await api('set_setting', 'selectedSkin', id);
    renderSkinGrid();
    applySelectedSkin();
}

async function importSkinFile(file) {
    if (!file) return;
    if (!/png$/i.test(file.type) && !/\.png$/i.test(file.name)) { toast('Потрібен файл PNG', 'error'); return; }
    const uri = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
    const sk = await guard(() => api('skin_import_data', file.name, uri), 'Скін');
    if (sk) { S.skinPreview = null; await refreshSkins(); await selectSkin(sk.id); toast(`Скін «${sk.name}» додано`); }
}

function initSkinsView() {
    homeStage = new Stage($('#home-skin'), { mode: 'look', zoom: 0.8 });
    skinStage = new Stage($('#skin-canvas'), { mode: S.settings.skinMode || 'look', zoom: 0.85 });
    const anim = S.settings.skinMode || 'look';
    $$('#skin-anim .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.anim === anim));

    $('#skin-anim').onclick = e => {
        const b = e.target.closest('.seg-btn'); if (!b) return;
        $$('#skin-anim .seg-btn').forEach(x => x.classList.toggle('active', x === b));
        skinStage.setAnim(b.dataset.anim);
        api('set_setting', 'skinMode', b.dataset.anim).catch(() => {});
    };
    $('#skin-rotate').onchange = e => skinStage.rotate(e.target.checked);
    $('#skin-cape').onchange = () => showInSkinStage(S.skinPreview || selectedSkin());
    $('#skin-model').onchange = async e => {
        const sk = selectedSkin(); if (!sk || S.skinPreview) return;
        await api('skin_set_model', sk.id, e.target.value);
        sk.model = e.target.value;
        applySelectedSkin();
    };

    $('#skin-grid').onclick = async e => {
        const del = e.target.closest('[data-del]');
        if (del) {
            e.stopPropagation();
            if (await confirmBox('Видалити скін?', 'Файл скіна буде видалено з бібліотеки.', 'Видалити', true)) {
                await api('skin_delete', del.dataset.del);
                if (S.settings.selectedSkin === del.dataset.del) S.settings.selectedSkin = null;
                await refreshSkins();
            }
            return;
        }
        const card = e.target.closest('.skin-card');
        if (card) selectSkin(card.dataset.id);
    };

    $('#skin-lookup').onclick = () => guard(async () => {
        const nick = $('#skin-nick').value.trim();
        if (!nick) return toast('Введи нік гравця', 'error');
        const r = await api('skin_lookup', nick, $('#skin-source').value);
        S.skinPreview = { name: r.name, data: r.data, model: r.model, cape: r.cape };
        showInSkinStage(S.skinPreview);
        toast(`Перегляд: ${r.name}. Натисни «Зберегти», щоб додати в бібліотеку`);
    }, 'Mojang');

    $('#skin-import-nick').onclick = () => guard(async () => {
        const nick = $('#skin-nick').value.trim();
        if (!nick) return toast('Введи нік гравця', 'error');
        const sk = await api('skin_import_name', nick, $('#skin-source').value);
        S.skinPreview = null;
        await refreshSkins();
        await selectSkin(sk.id);
        toast(`Скін ${sk.name} збережено`);
    }, 'Mojang');
    $('#skin-nick').addEventListener('keydown', e => { if (e.key === 'Enter') $('#skin-lookup').click(); });

    $('#skin-upload').onclick = () => $('#skin-file').click();
    $('#skin-file').onchange = e => { importSkinFile(e.target.files[0]); e.target.value = ''; };

    const drop = $('#skin-drop');
    ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('dragover'); }));
    ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('dragover'); }));
    drop.addEventListener('drop', e => importSkinFile(e.dataTransfer.files[0]));
}
