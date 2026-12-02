/* Власна статистика: час гри, сесії, по екземплярах, останні 14 днів. Усе локально. */
async function renderStats() {
    const box = $('#stats-body');
    const d = await guard(() => api('stats'));
    if (!d || !box) return;
    const cards = [
        ['⏱', 'Усього зіграно', fmtPlaytime(d.total)], ['📅', 'Цього тижня', fmtPlaytime(d.week)],
        ['☀️', 'Сьогодні', fmtPlaytime(d.today)], ['🎯', 'Сесій', fmtNum(d.sessions)],
        ['🏆', 'Найдовша сесія', fmtPlaytime(d.longest)], ['📊', 'Середня сесія', fmtPlaytime(d.average)],
    ];
    const maxDay = Math.max(1, ...d.days.map(x => x.seconds));
    const maxInst = Math.max(1, ...d.instances.map(x => x.playtime));
    box.innerHTML = `
        <div class="stat-cards">${cards.map(([ic, l, v]) => `<div class="stat-card"><div class="ic">${ic}</div><div class="v">${esc(v)}</div><div class="l">${l}</div></div>`).join('')}</div>
        <div class="card"><h4>Останні 14 днів</h4>
            <div class="bars">${d.days.map(x => `<div class="bar-col" title="${esc(x.label)} — ${esc(fmtPlaytime(x.seconds))}">
                <div class="bar-v">${x.seconds ? esc(fmtPlaytime(x.seconds)) : ''}</div>
                <div class="bar-fill ${x.seconds ? '' : 'zero'}" style="height:${Math.max(3, x.seconds / maxDay * 100)}%"></div>
                <div class="bar-l">${esc(x.label)}</div></div>`).join('')}</div></div>
        <div class="card"><h4>По екземплярах</h4>
            ${d.instances.length ? d.instances.map(r => `<div class="hbar-row" data-open="${r.id}">
                <div class="hb-ico">${iconHtml(r)}</div>
                <div class="hb-main"><div class="hb-top"><b>${esc(r.name)}</b><span>${esc(fmtPlaytime(r.playtime))} · ${r.sessions} сес.</span></div>
                <div class="hb-track"><i style="width:${r.playtime / maxInst * 100}%"></i></div>
                <div class="muted small">${esc(r.version)} · ${esc(LOADER_NAMES[r.loader] || r.loader)} · ${r.last ? 'востаннє ' + esc(fmtAgo(r.last)) : 'ще не запускався'}</div></div></div>`).join('')
                : '<div class="empty">Екземплярів ще немає</div>'}</div>
        <p class="muted small" style="margin-top:12px">Статистика зберігається лише на цьому комп'ютері. Сесії рахуються, поки лаунчер відкритий (не при режимі «Закрити лаунчер після запуску»).</p>`;
    $('#stats-export').onclick = async () => {
        const p = await guard(() => api('stats_export'));
        if (p) toast('Статистику збережено: ' + p);
    };
    $('#stats-import').onclick = async () => {
        const r = await guard(() => api('stats_import'));
        if (!r) return;
        toast(`Імпортовано: ${r.sessions} сесій для ${r.instances} екземплярів` + (r.skipped ? `, пропущено ${r.skipped} (екземпляра немає тут)` : ''), 'ok', 7000);
        renderStats();
    };
    box.onclick = e => { const r = e.target.closest('[data-open]'); if (r) openInstance(r.dataset.open); };
}
