/* Теми оформлення + святкові ефекти */
const THEMES = [
    { id: 'emerald',   name: 'Emerald',   preview: 'linear-gradient(135deg,#10b981,#059669)', fx: null },
    { id: 'halloween', name: 'Halloween', preview: 'linear-gradient(135deg,#f97316,#8b5cf6)', fx: ['🎃', '🦇', '👻'] },
    { id: 'newyear',   name: 'Новий рік', preview: 'linear-gradient(135deg,#ef4444,#16a34a)', fx: ['❄️', '❄', '✨'] },
    { id: 'ocean',     name: 'Ocean',     preview: 'linear-gradient(135deg,#0ea5e9,#0284c7)', fx: null },
    { id: 'purple',    name: 'Purple',    preview: 'linear-gradient(135deg,#a855f7,#7e22ce)', fx: null },
    { id: 'rose',      name: 'Rose',      preview: 'linear-gradient(135deg,#f43f5e,#be123c)', fx: null },
    { id: 'sunset',    name: 'Sunset ✦',  preview: 'linear-gradient(135deg,#fb923c,#ec4899,#4a1428)', fx: null },
    { id: 'aurora',    name: 'Aurora ✦',  preview: 'linear-gradient(135deg,#34d399,#6366f1,#1a0f3a)', fx: null },
];
let fxTimer = null;

function stopFx() {
    clearInterval(fxTimer);
    fxTimer = null;
    const layer = $('#fx-layer');
    if (layer) layer.innerHTML = '';
}

function startFx(emojis) {
    stopFx();
    const layer = $('#fx-layer');
    if (!emojis || !layer) return;
    fxTimer = setInterval(() => {
        if (document.hidden) return;
        const s = document.createElement('span');
        s.className = 'fx-item';
        s.textContent = emojis[Math.floor(Math.random() * emojis.length)];
        s.style.left = Math.random() * 100 + 'vw';
        s.style.fontSize = (12 + Math.random() * 16) + 'px';
        const dur = 6 + Math.random() * 6;
        s.style.animationDuration = dur + 's';
        layer.appendChild(s);
        setTimeout(() => s.remove(), dur * 1000);
    }, 650);
}

function applyTheme(id, save = true) {
    const theme = THEMES.find(t => t.id === id) || THEMES[0];
    document.documentElement.setAttribute('data-theme', theme.id);
    $$('.theme-card').forEach(c => c.classList.toggle('active', c.dataset.id === theme.id));
    startFx(theme.fx);
    if (save) api('set_setting', 'theme', theme.id).catch(() => {});
}

function buildThemeGrid() {
    const grid = $('#theme-grid');
    grid.innerHTML = THEMES.map(t => `
        <div class="theme-card" data-id="${t.id}">
            <div class="theme-swatch" style="background:${t.preview}"></div><span>${esc(t.name)}</span>
        </div>`).join('');
    grid.onclick = e => {
        const c = e.target.closest('.theme-card');
        if (c) applyTheme(c.dataset.id);
    };
}
