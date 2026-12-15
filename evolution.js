// ARES GYM — tela de Evolução (filtros, metas, constância, distribuição muscular, força, corpo e histórico)
import { $, esc, num, fmt, pad, keyOf, todayKey, parseKey, mondayOf, normalize, dayLabel, lineChart, X, exFor, exName, sameEx } from './util.js';

let C = null; // contexto injetado pelo app.js
export const init = ctx => { C = ctx };

const subj = () => C.subj();
const S = () => C.subj().state;

/* ---------- estado da tela ---------- */
let range = '7', heatSel = '', histAll = false, measOpen = false;
const RANGES = [['7', '7 dias'], ['30', '30 dias'], ['90', '3 meses'], ['all', 'Tudo']];
const RANGE_DAYS = { 7: 7, 30: 30, 90: 90 };
const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const shortDate = d => pad(d.getDate()) + ' ' + MESES[d.getMonth()];
const addDays = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x };
const durTxt = sec => { const m = Math.round(sec / 60); if (!m) return '—'; return m >= 60 ? Math.floor(m / 60) + 'h ' + pad(m % 60) + 'm' : m + 'm' };

/* ---------- períodos ---------- */
// início/fim (em chaves AAAA-MM-DD) do período atual e do período anterior de mesmo tamanho
function windows() {
  const today = new Date(), end = keyOf(today);
  if (range === 'all') return { start: '', end, pStart: null, pEnd: null };
  const n = RANGE_DAYS[range], start = keyOf(addDays(today, -(n - 1)));
  return { start, end, pStart: keyOf(addDays(today, -(2 * n - 1))), pEnd: keyOf(addDays(today, -n)) };
}
const inWin = (s, a, b) => s.day >= a && s.day <= b;
function totals(list) {
  return list.reduce((t, s) => { t.n++; t.vol += s.volume || 0; t.dur += s.duration || 0; t.prs += s.prs ? s.prs.length : 0; return t }, { n: 0, vol: 0, dur: 0, prs: 0 });
}
const weeklyGoal = () => Math.min(7, (subj().plan.days || []).length);
function goalFor() {
  const w = weeklyGoal(); if (!w || range === 'all') return 0;
  return Math.max(1, Math.round(w * RANGE_DAYS[range] / 7));
}
const RANGE_TXT = { 7: 'nos últimos 7 dias', 30: 'nos últimos 30 dias', 90: 'nos últimos 3 meses', all: 'no total' };

/* ---------- grupos musculares ---------- */
const DB_GROUP = { chest: 'Peito', lats: 'Costas', 'middle back': 'Costas', 'lower back': 'Costas', traps: 'Ombros', shoulders: 'Ombros', neck: 'Ombros', biceps: 'Braços', triceps: 'Braços', forearms: 'Braços', quadriceps: 'Pernas', hamstrings: 'Pernas', glutes: 'Pernas', calves: 'Pernas', abductors: 'Pernas', adductors: 'Pernas', abdominals: 'Core' };
const KEYS = [
  ['Ombros', /invertid|remada alta|face pull|crucifixo inverso/],
  ['Braços', /rosca|biceps|triceps|martelo|scott|testa|frances|antebraco|pushdown|paralela|mergulho/],
  ['Core', /abdominal|abdomen|prancha|crunch|infra|obliquo|core|roda abdominal/],
  ['Pernas', /agachamento|leg press|\bleg\b|extensora|flexora|abdutora|adutora|panturrilha|gluteo|afundo|avanco|passada|stiff|hack|pelvica|hip thrust|sumo|bulgaro|coxa|cadeira|quadriceps|posterior/],
  ['Peito', /supino|crucifixo|peck|voador|crossover|cross over|flexao|peitoral|peito/],
  ['Costas', /puxada|remada|barra fixa|pulldown|pullover|serrote|costas|dorsal|lombar|terra|pull up|pullup/],
  ['Ombros', /desenvolvimento|elevacao lateral|elevacao frontal|ombro|arnold|encolhimento|trapezio|lateral/]
];
const PLAN_EX = {};
function planLib(eid) {
  if (!(eid in PLAN_EX)) { PLAN_EX[eid] = ''; (subj().plan.days || []).forEach(d => (d.exercises || []).forEach(e => { if (e.id === eid) PLAN_EX[eid] = e.lib || '' })) }
  return PLAN_EX[eid];
}
function groupOf(entry) {
  const lib = entry.lib || planLib(entry.eid);
  if (lib && lib !== 'none' && X.MAP && X.MAP[lib]) { const m = (X.MAP[lib].primaryMuscles || [])[0]; if (m && DB_GROUP[m]) return DB_GROUP[m] }
  const n = normalize(entry.exercise);
  for (const [g, re] of KEYS) if (re.test(n)) return g;
  if (X.state === 'ok') { const e = exFor({ name: entry.exercise, lib }); const m = e && (e.primaryMuscles || [])[0]; if (m && DB_GROUP[m]) return DB_GROUP[m] }
  return 'Outros';
}
const GROUP_LABEL = { Pernas: 'Pernas (Quadríceps / Glúteo)', Braços: 'Braços (Bíceps / Tríceps)' };
function muscleSets(list) {
  const m = {};
  list.forEach(s => (s.entries || []).forEach(e => {
    if (e.type === 'cardio' || e.type === 'interval') return;
    const n = e.setsData && e.setsData.length ? e.setsData.length : (e.done ? parseInt(e.sets) || 0 : 0);
    if (n > 0) { const g = groupOf(e); m[g] = (m[g] || 0) + n }
  }));
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
}

/* ---------- cartões principais ---------- */
function renderStats(list, prevList, w) {
  const t = totals(list), p = prevList ? totals(prevList) : null, goal = goalFor();
  const pct = goal ? Math.min(100, Math.round(t.n / goal * 100)) : 0;
  const delta = p && p.vol > 0 ? Math.round((t.vol - p.vol) / p.vol * 100) : null;
  const badge = delta === null ? '' : `<span class="delta ${delta < 0 ? 'down' : ''}">${delta >= 0 ? '+' : '−'}${Math.abs(delta)}%</span>`;
  const streak = C.weekStreak();
  $('progStats').innerHTML = `
  <div class="kpi"><div class="kpi-top"><span class="label">TREINOS</span>${goal ? `<span class="chipx">${pct}% meta</span>` : ''}</div>
    <div class="kpi-val">${t.n}${goal ? `<small> / ${goal}</small>` : ''}</div>
    ${goal ? `<div class="progress ac"><div style="width:${pct}%"></div></div>` : ''}
    <div class="kpi-sub">${t.dur ? durTxt(t.dur) + ' acumulados' : (goal ? 'Meta de ' + weeklyGoal() + ' treinos por semana' : 'treinos ' + RANGE_TXT[range])}</div></div>
  <div class="kpi"><div class="kpi-top"><span class="label">SEQUÊNCIA</span><span class="kico">🔥</span></div>
    <div class="kpi-val">${streak}${streak ? '<small class="acc"> ativas</small>' : ''}</div>
    <div class="kpi-sub" style="margin-top:14px">semanas seguidas</div></div>
  <div class="kpi"><div class="kpi-top"><span class="label">VOLUME TOTAL</span></div>
    <div class="kpi-val">${fmt(t.vol / 1000, 1)}t ${badge}</div>
    <div class="kpi-sub" style="margin-top:14px">${fmt(t.vol, 0)} kg ${range === '7' ? 'nesta semana' : RANGE_TXT[range]}</div></div>
  <div class="kpi"><div class="kpi-top"><span class="label">RECORDES</span><span class="kico">🏆</span></div>
    <div class="kpi-val">${t.prs}${t.prs ? '<small class="gold"> PRs</small>' : ''}</div>
    <button class="kpi-link" data-act="prList" style="margin-top:14px">Ver conquistas →</button></div>`;
}

/* ---------- constância (12 semanas) ---------- */
function dayMap() {
  const m = {};
  subj().sessions.forEach(s => { const x = m[s.day] || (m[s.day] = { vol: 0, list: [], acts: 0 }); x.vol += s.volume || 0; x.list.push(s) });
  (subj().acts || []).forEach(a => { if (a.day) { const x = m[a.day] || (m[a.day] = { vol: 0, list: [], acts: 0 }); x.acts++ } });
  return m;
}
function renderHeat() {
  const dm = dayMap(), mon = addDays(mondayOf(new Date()), -77), now = new Date(), tk = todayKey();
  const maxVol = Math.max(1, ...Object.values(dm).map(x => x.vol));
  let cells = '', months = [], last = -1;
  for (let w = 0; w < 12; w++) {
    const wk = addDays(mon, w * 7);
    if (wk.getMonth() !== last) { months.push([w, MESES[wk.getMonth()]]); last = wk.getMonth() }
  }
  if (months.length > 1 && months[1][0] - months[0][0] < 2) months.shift();
  for (let w = 0; w < 12; w++) for (let d = 0; d < 7; d++) {
    const dt = addDays(mon, w * 7 + d), k = keyOf(dt), x = dm[k], fut = dt > now;
    let l = 0; if (x) { const r = x.vol / maxVol; l = x.vol === 0 ? 1 : r < .34 ? 1 : r < .67 ? 2 : 3 }
    cells += `<button class="hc l${l}${fut ? ' fut' : ''}${k === tk ? ' today' : ''}${k === heatSel ? ' sel' : ''}" ${fut ? 'disabled' : `data-act="heatDay" data-k="${esc(k)}"`} aria-label="${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}${x ? ', treinou' : ''}"></button>`;
  }
  const wd = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'], todayIdx = (now.getDay() + 6) % 7;
  let info = '<div class="heat-info muted">Toque em um dia para ver o treino</div>';
  if (heatSel) {
    const x = dm[heatSel], dt = parseKey(heatSel), head = DIAS[dt.getDay()] + ', ' + pad(dt.getDate()) + '/' + pad(dt.getMonth() + 1);
    if (x && x.list.length) info = `<div class="heat-info on">${x.list.map(s => `<div class="row"><div><strong>${esc(s.name)}</strong><small>${head}${s.duration ? ' · ' + Math.round(s.duration / 60) + ' min' : ''}${s.volume ? ' · ' + fmt(s.volume, 0) + ' kg' : ''}</small></div><button class="btn small ghost" data-act="viewSession" data-id="${esc(s.id)}">Ver</button></div>`).join('')}</div>`;
    else if (x && x.acts) info = `<div class="heat-info on"><strong>Cardio registrado</strong><small>${head}</small></div>`;
    else info = `<div class="heat-info muted">${head} · sem treino</div>`;
  }
  $('heatCard').innerHTML = `<div class="row top"><div><h3 class="section-title">Constância · 12 semanas</h3><p class="muted sm">Toque em um dia para ver o treino</p></div>
    <div class="legend"><span>Menos</span><i class="hc l0"></i><i class="hc l1"></i><i class="hc l2"></i><i class="hc l3"></i><span>Mais</span></div></div>
    <div class="heatwrap"><div class="heat-months">${months.map(([w, n]) => `<span style="grid-column:${w + 1}">${n}</span>`).join('')}</div>
    <div class="heat-body"><div class="heat-days">${wd.map((l, i) => `<span class="${i === todayIdx ? 'now' : ''}">${l}</span>`).join('')}</div><div class="heat">${cells}</div></div></div>${info}`;
}

/* ---------- distribuição muscular ---------- */
function renderMuscles(list) {
  const rows = muscleSets(list), total = rows.reduce((s, r) => s + r[1], 0), max = rows.length ? rows[0][1] : 1;
  $('muscleCard').innerHTML = `<div class="row top"><div><h3 class="section-title">Distribuição Muscular</h3><p class="muted sm">Séries válidas realizadas no período</p></div>${total ? `<span class="chipx big">${total} séries</span>` : ''}</div>` +
    (rows.length ? `<div class="mbars">${rows.map(([g, n]) => `<div class="mrow"><div class="mhead"><span>${esc(GROUP_LABEL[g] || g)}</span><b>${n} série${n === 1 ? '' : 's'}</b></div><div class="mtrack"><div style="width:${Math.max(4, n / max * 100)}%"></div></div></div>`).join('')}</div>` : '<div class="empty">Conclua treinos neste período para ver quais músculos você mais trabalhou.</div>');
}

/* ---------- força ---------- */
function exerciseSeries(name) {
  const pts = [];
  subj().sessions.forEach(s => {
    const en = s.entries.find(e => sameEx(e, name, e.lib)); if (!en) return;
    const sd = en.setsData && en.setsData.length ? en.setsData : [{ kg: num(en.load), reps: num(en.reps) }];
    const l = Math.max(...sd.map(x => num(x.kg)));
    if (l > 0) pts.push({ v: l, l: dayLabel(s.day), rm: sd.reduce((m, x) => Math.max(m, C.est1RM(num(x.kg), num(x.reps))), 0) });
  });
  return pts;
}
export function renderExChart() {
  const n = $('exSel').value, box = $('exChart'), info = $('exInfo');
  if (!n) { box.innerHTML = '<div class="empty">Conclua treinos com carga registrada para ver a evolução.</div>'; info.innerHTML = ''; return }
  const pts = exerciseSeries(n).slice(-12);
  box.innerHTML = lineChart(pts, 'carga de ' + n, { id: 'gex', empty: 'Registre mais 1 treino deste exercício para traçar sua linha de evolução.', suffix: ' kg' });
  const best = Math.max(...pts.map(p => p.v)), rm = Math.max(...pts.map(p => p.rm));
  info.innerHTML = `<div><span>Maior carga:</span> <b>${fmt(best)} kg</b></div><div><span>1RM est.:</span> <b class="acc">${fmt(rm, 0)} kg</b></div><div><b>${pts.length}</b> <span>registro${pts.length === 1 ? '' : 's'}</span></div>`;
}
function renderStrength() {
  const count = {};
  subj().sessions.forEach(s => s.entries.forEach(e => {
    if (!(num(e.load) > 0 || (e.setsData && e.setsData.some(x => num(x.kg) > 0)))) return;
    const lib = e.lib && X.MAP[e.lib] ? X.MAP[e.lib] : null;
    const label = lib ? exName(lib) : e.exercise;
    count[label] = (count[label] || 0) + 1;
  }));
  const names = Object.keys(count).sort((a, b) => count[b] - count[a] || a.localeCompare(b)), cur = $('exSel').value;
  $('exSel').innerHTML = names.length ? names.map(n => `<option ${n === cur ? 'selected' : ''}>${esc(n)}</option>`).join('') : '<option value="">Nenhum exercício registrado</option>';
  renderExChart();
}

/* ---------- corpo e medidas ---------- */
const MEAS = [['waist', 'Cintura', 'cm'], ['arm', 'Braço', 'cm'], ['thigh', 'Coxa', 'cm'], ['fat', '% Gordura', '%']];
const measures = () => S().measures || (S().measures = []);
function renderBody() {
  const self = subj().self, w = S().weights.slice(-12), all = S().weights;
  $('weightChart').innerHTML = w.length ? lineChart(w.map(x => ({ v: Number(x.weight), l: dayLabel(x.date) })), 'peso corporal', { id: 'gw', empty: 'Registre mais 1 pesagem para traçar sua linha de evolução.', suffix: ' kg' }) : '';
  $('weightEmpty').classList.toggle('hidden', w.length > 0);
  if (all.length > 1) { const d = Number(all[all.length - 1].weight) - Number(all[0].weight); $('weightDelta').innerHTML = `Variação desde ${dayLabel(all[0].date)}: <b class="${d <= 0 ? 'acc' : ''}">${d > 0 ? '+' : d < 0 ? '−' : ''}${fmt(Math.abs(d))} kg</b>`; $('weightDelta').classList.remove('hidden') } else $('weightDelta').classList.add('hidden');
  $('bwRow').classList.toggle('hidden', !self); $('undoWeightBtn').classList.toggle('hidden', !self || !all.length);
  // medidas
  const ms = measures(), last = ms[ms.length - 1], prev = ms[ms.length - 2];
  const rows = last ? MEAS.filter(([k]) => last[k]).map(([k, l, u]) => { const d = prev && prev[k] ? last[k] - prev[k] : null; return `<div class="mcell"><span>${l}</span><b>${fmt(last[k])} ${u}</b>${d !== null && d !== 0 ? `<em class="${(k === 'waist' || k === 'fat') === (d < 0) ? 'up' : 'dn'}">${d > 0 ? '+' : '−'}${fmt(Math.abs(d))}</em>` : ''}</div>` }).join('') : '';
  $('measBody').innerHTML = (self ? `<div class="mgrid">${MEAS.map(([k, l, u]) => `<div class="field"><label>${l.toUpperCase()} (${u.toUpperCase()})</label><input id="m_${k}" type="number" inputmode="decimal" min="0" step=".1" placeholder="${esc(last && last[k] ? fmt(last[k]) : '—')}"></div>`).join('')}</div><button class="btn secondary block" data-act="saveMeasures">Salvar medidas</button>` : '') +
    (rows ? `<div class="mlast"><div class="eyebrow">ÚLTIMO REGISTRO · ${dayLabel(last.date)}</div><div class="mcells">${rows}</div>${self ? '<button class="linkundo" data-act="undoMeasure">Desfazer último</button>' : ''}</div>` : (self ? '' : '<div class="empty">Nenhuma medida registrada.</div>'));
  $('measAcc').classList.toggle('open', measOpen);
}

/* ---------- histórico e anotações ---------- */
function renderHistory() {
  const all = subj().sessions.slice().reverse(), shown = all.slice(0, histAll ? 30 : 3);
  $('historyCount').textContent = all.length === 0 ? '' : (histAll ? all.length + ' sessões' : (all.length <= 3 ? all.length + ' sess' + (all.length === 1 ? 'ão recente' : 'ões recentes') : 'últimas 3 de ' + all.length));
  $('historyList').innerHTML = shown.map(s => {
    const prs = s.prs ? s.prs.length : 0, min = s.duration ? Math.round(s.duration / 60) : 0;
    return `<div class="hrow"><div class="hinfo"><div class="htitle"><strong>${esc(s.name)}</strong>${prs ? `<span class="prbadge">🏆 ${prs}PR</span>` : ''}</div><small>${new Date(s.date).toLocaleDateString('pt-BR')}${min ? ' · ' + min + ' min' : ''}${s.volume ? ' · ' + fmt(s.volume, 0) + ' kg' : ''}</small></div><button class="btn small ghost" data-act="workoutShare" data-id="${esc(s.id)}">Imagem</button><button class="btn small ghost" data-act="viewSession" data-id="${esc(s.id)}">Ver</button></div>`;
  }).join('') || '<div class="empty">Os treinos concluídos aparecerão aqui.</div>';
  $('histMore').classList.toggle('hidden', all.length <= 3);
  $('histMore').textContent = histAll ? 'Mostrar menos' : 'Ver todos (' + all.length + ')';
  const notes = []; all.slice(0, 30).forEach(s => { if (s.note) notes.push({ d: s.date, t: s.name, x: s.note }); (s.entries || []).forEach(e => { if (e.note) notes.push({ d: s.date, t: e.exercise, x: e.note }) }) });
  $('notesList').innerHTML = notes.slice(0, 10).map(n => `<div class="meal-row"><div><strong>${esc(n.t)}</strong><small>${new Date(n.d).toLocaleDateString('pt-BR')} · ${esc(n.x)}</small></div></div>`).join('') || '<div class="empty">As anotações feitas nos treinos aparecem aqui.</div>';
}

/* ---------- tela inteira ---------- */
export function renderProgress() {
  const self = subj().self; $('pEyebrow').textContent = self ? 'Dados reais, evolução real' : 'Acompanhamento do aluno';
  const w = windows(), ss = subj().sessions;
  const list = ss.filter(s => inWin(s, w.start, w.end)), prev = w.pStart ? ss.filter(s => inWin(s, w.pStart, w.pEnd)) : null;
  $('rangeBar').innerHTML = RANGES.map(([k, l]) => `<button class="${k === range ? 'on' : ''}" data-act="progRange" data-r="${esc(k)}">${l}</button>`).join('');
  const first = ss.length ? parseKey(ss[0].day) : new Date();
  $('pDates').textContent = range === 'all' ? shortDate(first) + ' – ' + shortDate(new Date()) : shortDate(parseKey(w.start)) + ' – ' + shortDate(new Date());
  renderStats(list, prev, w); renderHeat(); renderMuscles(list); renderStrength(); renderBody(); renderHistory(); if (C.onRender) C.onRender();
}

/* ---------- ações ---------- */
export const ACT = {
  progRange: d => { range = d.r; renderProgress() },
  heatDay: d => { heatSel = heatSel === d.k ? '' : d.k; renderHeat() },
  histMore: () => { histAll = !histAll; renderHistory() },
  measToggle: () => { measOpen = !measOpen; $('measAcc').classList.toggle('open', measOpen) },
  prList: () => {
    const w = windows(), rows = [];
    subj().sessions.filter(s => inWin(s, w.start, w.end)).slice().reverse().forEach(s => (s.prs || []).forEach(p => rows.push({ ...p, date: s.date })));
    C.openSheet(`<h2>🏆 Conquistas</h2><p class="muted" style="font-size:12.5px">Recordes de carga ${RANGE_TXT[range]}.</p>${rows.length ? rows.slice(0, 40).map(p => `<div class="pr"><b>${esc(p.exercise)}</b><br><span class="muted">${fmt(p.prev)} kg → </span><b style="color:var(--gold)">${fmt(p.load)} kg</b><span class="muted"> · ${new Date(p.date).toLocaleDateString('pt-BR')}</span></div>`).join('') : '<div class="empty">Nenhum recorde neste período. Bata uma carga maior que a anterior e ele aparece aqui.</div>'}<button class="btn ghost block" data-act="closeSheet">Fechar</button>`);
  },
  saveMeasures: () => {
    const rec = {}; let any = false;
    MEAS.forEach(([k, , u]) => { const v = num($('m_' + k).value); if (v > 0 && v <= (u === '%' ? 70 : 300)) { rec[k] = v; any = true } });
    if (!any) { alert('Digite ao menos uma medida válida.'); return }
    const ms = measures(), t = todayKey(), cur = ms.find(m => m.date === t);
    if (cur) Object.assign(cur, rec); else ms.push({ date: t, ...rec });
    ms.sort((a, b) => a.date.localeCompare(b.date)); C.saveStateNow(); renderBody(); C.toast('Medidas salvas!');
  },
  undoMeasure: () => { measures().pop(); C.saveStateNow(); renderBody() }
};
