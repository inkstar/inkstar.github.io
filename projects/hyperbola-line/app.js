(() => {
  'use strict';
  const $ = id => document.getElementById(id), M = window.HyperbolaMath, PI = Math.PI;
  const state = { a: 2, b: 1.5, p: { x: 0, y: 1.35 }, theta: 0, extent: 6.8, playing: false };
  const cases = {
    between: { title: '两支之间（不在渐近线上）', rule: 'S < 1，S ≠ 0', counts: [0, 1, 2], one: '两条切线；两条平行于渐近线的直线', hint: '三种交点数都能出现', p: [0, .9], angle: 0, description: '位于两支之间，且不在渐近线上。可能出现 0、1、2 个交点。' },
    branch: { title: '两支开口内部', rule: 'S > 1', counts: [1, 2], one: '仅两条平行于渐近线的直线', hint: '没有切线，也没有零交点的直线', p: [1.6, 0], angle: 60, description: '位于某一支的开口内部。每条过 P 的直线至少有一个交点，但没有切线。' },
    curve: { title: '双曲线上', rule: 'S = 1', counts: [1, 2], one: '该点处的切线；两条平行于渐近线的直线', hint: '定点 P 本身始终是交点', p: [1, 0], angle: 90, description: 'P 本身就在双曲线上，所以不可能出现 0 个交点。' },
    asymptote: { title: '渐近线上（不含中心）', rule: 'S = 0，P ≠ O', counts: [0, 1, 2], one: '一条切线；平行于另一条渐近线的直线', hint: '沿所在渐近线时没有交点', p: [1, 1], angle: Math.atan2(1.5, 2) * 180 / PI, description: 'P 在一条渐近线上。沿这条渐近线时没有交点；还有一条真正的切线。' },
    center: { title: '中心 O', rule: 'x₀ = y₀ = 0', counts: [0, 2], one: '不存在', hint: '由中心对称性，交点成对出现', p: [0, 0], angle: 0, description: 'P 与双曲线中心重合。交点只能是 0 个或 2 个，不会只有 1 个。' }
  };
  const kinds = {
    secant: ['相交于两点', '两个不同的实根', '联立后是二次方程，且 Δ > 0。两个不同的实根，对应两个不同的交点。'],
    tangent: ['相切 · 一个交点', '一个交点：相切', '联立后仍是二次方程，Δ = 0。两个根重合，只算一个交点；此时直线才是切线。'],
    parallel: ['平行渐近线 · 一点', '一个交点：方程降次', '直线平行于渐近线，但不与它重合。A = 0、B ≠ 0，方程降为一次，所以有一个交点；这条直线不是切线。'],
    asymptote: ['与渐近线重合', '没有交点：直线就是渐近线', '直线与一条渐近线完全重合。A = B = 0、C = −1，联立得到 −1 = 0，因此没有交点。'],
    disjoint: ['没有交点', '没有实根', '联立后是二次方程，且 Δ < 0。方程没有实根，直线与双曲线没有交点。']
  };
  function fmt(x, digits = 3) { if (Math.abs(x) < 1e-9) return '0'; if (Math.abs(x) >= 1e5 || (Math.abs(x) < .001 && x !== 0)) return x.toExponential(3); return Number(x.toFixed(digits)).toString().replace('-', '−'); }
  function signed(x) { return x < 0 ? `+ ${fmt(-x)}` : `− ${fmt(x)}`; }
  function textLine(r) {
    if (Math.abs(r.dx) < 1e-10) return `l：x = ${fmt(state.p.x)}`;
    if (Math.abs(r.dy) < 1e-10) return `l：y = ${fmt(state.p.y)}`;
    return `l：${fmt(r.dy)} (x ${signed(state.p.x)}) ${r.dx < 0 ? '+' : '−'} ${fmt(Math.abs(r.dx))} (y ${signed(state.p.y)}) = 0`;
  }
  function svg(tag, attrs = {}, content) { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); if (content !== undefined) el.textContent = content; return el; }
  const W = 900, H = 650, CX = 450, CY = 325;
  let scale = 60, lastFrame = 0, currentResult, tableCategory, criticals, drag = null, lastAnnouncement = '';
  function xy(x, y) { return { x: CX + x * scale, y: CY - y * scale }; }
  function visible(p) { const q = xy(p.x, p.y); return q.x >= 38 && q.x <= 862 && q.y >= 30 && q.y <= 620; }
  function lineSegment(p, dx, dy) {
    const xmin = (28 - CX) / scale, xmax = (872 - CX) / scale, ymin = (CY - 630) / scale, ymax = (CY - 20) / scale;
    let low = -Infinity, high = Infinity;
    for (const [v, d, min, max] of [[p.x, dx, xmin, xmax], [p.y, dy, ymin, ymax]]) {
      if (Math.abs(d) < 1e-14) { if (v < min || v > max) return null; }
      else { const aa = (min - v) / d, bb = (max - v) / d; low = Math.max(low, Math.min(aa, bb)); high = Math.min(high, Math.max(aa, bb)); }
    }
    if (low > high) return null;
    return [xy(p.x + low * dx, p.y + low * dy), xy(p.x + high * dx, p.y + high * dy)];
  }
  function addLine(group, p, dx, dy, attrs) { const s = lineSegment(p, dx, dy); if (s) group.append(svg('line', { x1: s[0].x, y1: s[0].y, x2: s[1].x, y2: s[1].y, ...attrs })); }
  function renderBackground() {
    scale = 420 / state.extent;
    const grid = $('grid'); grid.replaceChildren();
    const step = Math.pow(10, Math.floor(Math.log10(state.extent / 5))) * (state.extent / 5 / Math.pow(10, Math.floor(Math.log10(state.extent / 5))) >= 5 ? 5 : state.extent / 5 / Math.pow(10, Math.floor(Math.log10(state.extent / 5))) >= 2 ? 2 : 1);
    for (let i = -Math.ceil(state.extent / step); i <= Math.ceil(state.extent / step); i++) {
      const v = i * step, q = xy(v, v);
      grid.append(svg('line', { x1: q.x, y1: 20, x2: q.x, y2: 630, stroke: i === 0 ? '#b8c0cf' : '#eef0f5', 'stroke-width': i === 0 ? 1.3 : 1 }));
      grid.append(svg('line', { x1: 28, y1: q.y, x2: 872, y2: q.y, stroke: i === 0 ? '#b8c0cf' : '#eef0f5', 'stroke-width': i === 0 ? 1.3 : 1 }));
      if (i !== 0) { grid.append(svg('text', { x: q.x, y: CY + 20, 'text-anchor': 'middle' }, fmt(v, 2))); if (q.y > 38 && q.y < 610) grid.append(svg('text', { x: CX - 10, y: q.y + 4, 'text-anchor': 'end' }, fmt(v, 2))); }
    }
    grid.append(svg('text', { x: CX - 15, y: CY + 20 }, 'O'), svg('text', { x: 855, y: CY - 10 }, 'x'), svg('text', { x: CX + 12, y: 39 }, 'y'));
    const asym = $('asymptotes'); asym.replaceChildren();
    if ($('showAsymptotes').checked) for (const sign of [1, -1]) addLine(asym, { x: 0, y: 0 }, state.a, sign * state.b, { stroke: '#aeb6c5', 'stroke-width': 1.6, 'stroke-dasharray': '7 7' });
    const curve = $('curve'); curve.replaceChildren();
    const maxY = state.extent * H / W + state.b, maxT = Math.asinh(maxY / state.b);
    for (const sign of [1, -1]) {
      const pts = [];
      for (let i = 0; i <= 600; i++) { const t = -maxT + 2 * maxT * i / 600; const q = xy(sign * state.a * Math.cosh(t), state.b * Math.sinh(t)); pts.push(`${i === 0 ? 'M' : 'L'}${q.x.toFixed(2)},${q.y.toFixed(2)}`); }
      curve.append(svg('path', { d: pts.join(' '), fill: 'none', stroke: '#178372', 'stroke-width': 3, 'stroke-linecap': 'round' }));
    }
  }
  function renderGeometry(r) {
    const line = $('line'); line.replaceChildren();
    addLine(line, state.p, r.dx, r.dy, { stroke: '#6260e7', 'stroke-width': 2.6 });
    const marks = $('intersections'); marks.replaceChildren();
    r.points.forEach((p, i) => {
      if (!visible(p)) return;
      const q = xy(p.x, p.y), overlapsP = Math.hypot(p.x - state.p.x, p.y - state.p.y) * scale < 18;
      marks.append(svg('circle', { cx: q.x, cy: q.y, r: overlapsP ? 10 : 6.5, fill: '#fff', stroke: '#178372', 'stroke-width': 2.5 }));
      const offset = r.points.length === 2 && Math.hypot((r.points[0].x - r.points[1].x) * scale, (r.points[0].y - r.points[1].y) * scale) < 100 && i === 1 ? 27 : -15;
      const label = `${String.fromCharCode(65 + i)}${$('showCoords').checked ? ` (${fmt(p.x, 2)}, ${fmt(p.y, 2)})` : ''}`;
      const right = q.x < 690;
      marks.append(svg('text', { x: q.x + (right ? 13 : -13), y: Math.max(40, Math.min(607, q.y + offset)), 'text-anchor': right ? 'start' : 'end', class: 'label', style: 'fill:#178372' }, label));
    });
    const point = $('point'); point.replaceChildren(); const q = xy(state.p.x, state.p.y);
    point.append(svg('circle', { cx: q.x, cy: q.y, r: 19, fill: '#e280301c', stroke: 'none', 'data-drag': 'point' }), svg('circle', { cx: q.x, cy: q.y, r: 6, fill: '#e28030', stroke: '#fff', 'stroke-width': 2, 'data-drag': 'point' }));
    point.append(svg('text', { x: Math.min(790, Math.max(40, q.x + 14)), y: Math.max(42, Math.min(610, q.y + 26)), class: 'label', style: 'fill:#b86620', 'pointer-events': 'none' }, `P (${fmt(state.p.x, 2)}, ${fmt(state.p.y, 2)})`));
    const hidden = r.points.filter(p => !visible(p)).length;
    $('offscreen').textContent = hidden ? `有 ${hidden} 个交点在视窗外，仍计入总数。点击“显示全部”查看。` : '拖动 P 改变位置，拖动画布旋转直线';
    $('offscreen').style.color = hidden ? '#b56525' : '';
  }
  function renderTable(key) {
    if (tableCategory === key) return;
    tableCategory = key;
    $('caseTable').innerHTML = Object.entries(cases).map(([k, c]) => `<tr class="${key === k ? 'current' : ''}"><td><button class="case-select" data-case="${k}"${key === k ? ' aria-current="true"' : ''}>${c.title}</button><small>${c.rule}</small></td><td>${c.counts.map(n => `<span class="number">${n}</span>`).join('')}</td><td>${c.one}</td><td>${c.hint}</td></tr>`).join('');
    document.querySelectorAll('#presets button').forEach(b => { const active = b.dataset.case === key; b.classList.toggle('active', active); b.setAttribute('aria-pressed', String(active)); });
    $('pointDescription').textContent = cases[key].description;
  }
  function sampleAngle(target) {
    const bounds = [0, PI, ...criticals.parallels, ...criticals.tangents].sort((a, b) => a - b);
    const candidates = [0, PI / 2, ...bounds.slice(1).map((x, i) => (x + bounds[i]) / 2)];
    return candidates.find(theta => M.solve(state.p, state.a, state.b, theta).count === target);
  }
  function rebuildSpecials() {
    criticals = M.critical(state.p, state.a, state.b);
    const div = $('specials'); div.replaceChildren();
    const add = (title, theta) => { const b = document.createElement('button'); b.textContent = title; b.type = 'button'; b.dataset.theta = theta; b.onclick = () => { stop(); setAngle(theta); }; div.append(b); };
    for (const n of [0, 2]) { const angle = sampleAngle(n); if (angle !== undefined) add(`${n} 个交点`, angle); }
    criticals.tangents.forEach((t, i) => add(criticals.tangents.length > 1 ? `切线 ${i + 1}` : '切线', t));
    criticals.parallels.forEach((t, i) => add(`渐近线方向 ${i + 1}`, t));
    if (!criticals.tangents.length) { const p = document.createElement('p'); p.className = 'micro'; p.textContent = '当前位置不存在过 P 的切线。'; div.append(p); }
  }
  function render() {
    currentResult = M.solve(state.p, state.a, state.b, state.theta);
    const r = currentResult, k = kinds[r.kind], key = M.category(state.p, state.a, state.b);
    renderTable(key); renderGeometry(r);
    $('count').textContent = r.count; $('kind').textContent = k[0]; $('findingTitle').textContent = k[1]; $('findingText').textContent = k[2];
    $('resultTitle').textContent = r.count === 2 ? '两个交点 · 两个不同的实根' : r.count === 1 ? k[1] : k[1];
    $('lineEquation').textContent = textLine(r);
    const deg = state.theta * 180 / PI; $('angle').value = deg; $('angleValue').textContent = `${fmt(deg, 2)}°`;
    document.querySelectorAll('#specials button').forEach(b => b.classList.toggle('selected', Math.abs(Math.sin(Number(b.dataset.theta) - state.theta)) < 1e-9));
    const announcement = `${r.kind}:${r.points.map(p => `${fmt(p.x)},${fmt(p.y)}`).join(';')}`;
    if (announcement !== lastAnnouncement) {
      // Keep the live region quiet while continuous motion runs; publish on pause.
      $('intersectionList').setAttribute('aria-live', state.playing || drag ? 'off' : 'polite');
      $('intersectionList').innerHTML = r.points.length ? r.points.map((p, i) => `<div class="intersection-item"><b>${String.fromCharCode(65 + i)}</b>(${fmt(p.x)}, ${fmt(p.y)})${visible(p) ? '' : '<small>此交点在视窗外</small>'}${r.kind === 'tangent' ? '<small>重根 · 只计一个交点</small>' : ''}</div>`).join('') : `<p class="no-points">${r.kind === 'asymptote' ? '渐近线与双曲线没有交点。' : '这条直线与双曲线没有实交点。'}</p>`;
      lastAnnouncement = announcement;
    }
    $('coefA').textContent = fmt(r.A, 6); $('coefB').textContent = fmt(r.B, 6); $('coefC').textContent = fmt(r.C, 6);
    $('algebraConclusion').textContent = r.kind === 'parallel' ? '当前：A = 0、B ≠ 0 → 方程降为一次 → 1 个交点（不相切）。' : r.kind === 'asymptote' ? '当前：A = B = 0、C = −1 → 无解 → 0 个交点。' : `当前：A ≠ 0，Δ ${r.kind === 'tangent' ? '= 0' : r.D > 0 ? '> 0' : '< 0'}（${fmt(r.D, 6)}）→ ${r.count} 个交点。`;
  }
  function setAngle(t) { state.theta = M.mod(t); render(); }
  function stop() { state.playing = false; $('play').innerHTML = '<span>▶</span> 自动旋转'; $('play').setAttribute('aria-pressed', 'false'); lastAnnouncement = ''; }
  function positionChanged() { rebuildSpecials(); render(); }
  function selectCase(key) {
    stop(); const c = cases[key]; state.p = { x: c.p[0] * state.a, y: c.p[1] * state.b };
    state.theta = key === 'asymptote' ? Math.atan2(state.b, state.a) : c.angle * PI / 180;
    state.extent = Math.max(6.8, state.a * 2.7, state.b * 2.7); syncPoint(); renderBackground(); positionChanged();
  }
  function syncPoint() { $('px').value = Number(state.p.x.toFixed(4)); $('py').value = Number(state.p.y.toFixed(4)); }
  document.addEventListener('click', e => { const b = e.target.closest('button[data-case]'); if (b) selectCase(b.dataset.case); });
  $('angle').oninput = e => { stop(); state.theta = Number(e.target.value) * PI / 180; render(); };
  for (const [id, axis] of [['px', 'x'], ['py', 'y']]) $(id).onchange = e => { const input = e.target, n = input.valueAsNumber; if (!input.checkValidity() || !Number.isFinite(n)) { syncPoint(); return; } stop(); state.p[axis] = n; state.extent = Math.max(state.extent, Math.abs(state.p.x) * 1.15, Math.abs(state.p.y) * 1.65); renderBackground(); positionChanged(); };
  for (const [id, key] of [['paramA', 'a'], ['paramB', 'b']]) $(id).onchange = e => {
    const n = e.target.valueAsNumber; if (!e.target.checkValidity() || !Number.isFinite(n)) { e.target.value = state[key]; return; }
    stop(); const old = state[key]; state[key] = n;
    // Preserve normalized point position, so a selected geometric case stays true.
    if (key === 'a') state.p.x *= n / old; else state.p.y *= n / old;
    state.extent = Math.max(6.8, state.a * 2.7, state.b * 2.7, Math.abs(state.p.x) * 1.15, Math.abs(state.p.y) * 1.65);
    $('aSquare').textContent = fmt(state.a * state.a); $('bSquare').textContent = fmt(state.b * state.b); syncPoint(); renderBackground(); positionChanged();
  };
  $('showAsymptotes').onchange = () => { renderBackground(); render(); }; $('showCoords').onchange = render;
  $('zoomOut').onclick = () => { state.extent = Math.min(1e12, state.extent * 1.4); renderBackground(); render(); };
  $('zoomIn').onclick = () => { state.extent = Math.max(.7, state.extent / 1.4); renderBackground(); render(); };
  $('fit').onclick = () => { stop(); state.extent = Math.max(3, state.a * 1.5, Math.abs(state.p.x) * 1.3, Math.abs(state.p.y) * 1.9, ...currentResult.points.map(p => Math.max(Math.abs(p.x) * 1.3, Math.abs(p.y) * 1.9))); renderBackground(); render(); };
  $('reset').onclick = () => { state.a = 2; state.b = 1.5; $('paramA').value = 2; $('paramB').value = 1.5; $('aSquare').textContent = '4'; $('bSquare').textContent = '2.25'; $('showAsymptotes').checked = true; $('showCoords').checked = true; selectCase('between'); };
  $('play').onclick = () => { if (state.playing) { stop(); render(); } else { state.playing = true; lastFrame = 0; $('play').innerHTML = '<span>Ⅱ</span> 暂停旋转'; $('play').setAttribute('aria-pressed', 'true'); requestAnimationFrame(tick); } };
  function tick(now) { if (!state.playing) return; if (lastFrame) { state.theta = M.mod(state.theta + Math.min(now - lastFrame, 80) / 1000 * Number($('speed').value) * PI / 180); render(); } lastFrame = now; requestAnimationFrame(tick); }
  document.addEventListener('visibilitychange', () => { if (document.hidden) { stop(); render(); } });
  function eventWorld(e) { const pt = $('plot').createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; const q = pt.matrixTransform($('plot').getScreenCTM().inverse()); return { x: (q.x - CX) / scale, y: (CY - q.y) / scale }; }
  $('plot').addEventListener('pointerdown', e => { if (e.button !== 0) return; stop(); const p = eventWorld(e); drag = { type: Math.hypot(p.x - state.p.x, p.y - state.p.y) * scale < 25 ? 'point' : 'angle' }; $('plot').setPointerCapture(e.pointerId); if (drag.type === 'angle') movePointer(e); });
  function movePointer(e) { if (!drag) return; const p = eventWorld(e); if (drag.type === 'point') { state.p = { x: Math.max(-12, Math.min(12, p.x)), y: Math.max(-12, Math.min(12, p.y)) }; syncPoint(); positionChanged(); } else if (Math.hypot(p.x - state.p.x, p.y - state.p.y) > .05) { state.theta = M.mod(Math.atan2(p.y - state.p.y, p.x - state.p.x)); render(); } }
  $('plot').addEventListener('pointermove', movePointer);
  const endDrag = () => { drag = null; lastAnnouncement = ''; render(); };
  $('plot').addEventListener('pointerup', endDrag); $('plot').addEventListener('pointercancel', endDrag); $('plot').addEventListener('lostpointercapture', () => { if (drag) endDrag(); });
  $('lesson').onclick = () => { const active = document.body.classList.toggle('lesson'); $('lesson').textContent = active ? '退出专注' : '专注演示'; $('lesson').setAttribute('aria-pressed', String(active)); };
  $('fullscreen').onclick = async () => { try { if (document.fullscreenElement) await document.exitFullscreen(); else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen(); else { document.body.classList.toggle('lesson'); $('lesson').textContent = document.body.classList.contains('lesson') ? '退出专注' : '专注演示'; } } catch { $('fullscreen').textContent = '请使用专注演示'; } };
  document.addEventListener('fullscreenchange', () => { $('fullscreen').textContent = document.fullscreenElement ? '退出全屏' : '全屏'; });
  renderBackground(); positionChanged();
})();
