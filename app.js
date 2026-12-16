// ARES GYM — aplicativo (login, professor, aluno e administrador)
import { sb, CONFIGURED, CFG_ERR, getProfile, insertProfile, updateProfile, listUsers as dbListUsers, getRow, upsertRow, watchRow, listSessions, listActivities, insertRows, deleteRow, sessionToRow, newId, getMySubscription, listSubscriptions, upsertSubscription, deleteSubscription } from './data.js';
import { $, esc, num, fmt, pad, keyOf, todayKey, parseKey, mondayOf, normalize, ago, uid, mmss, clean, initial, ic, lineChart, dayLabel, mus, eqp, LV, CAT, FORCE, MUSCLE_CHIPS, X, loadDB, retryDB, searchDB, scoreEx, rank, toGroups, exName, exInstr, hasPT, exFor, demoHTML, sameEx, safeId } from './util.js';
import * as E from './extras.js';
import * as F from './features.js';
import * as EV from './evolution.js';
import * as F3 from './fase3.js';
import * as FD from './foods.js';

window.__ares = 1;
// cliente Supabase e configuração vivem em data.js / supabase-config.js
let currentUser = null;

/* ============ estado global ============ */
let me = null, subj = null, page = '', sel = null, usersCache = [], unsubs = [], adminExists = null, registering = false, authMsg = '';
let mySub = null, subsCache = [], billingReady = null; // mensalidade (Fase 2)
let inviteCode = new URLSearchParams(location.search).get('convite') || '', invite = null, soloOn = false;
const FAKE = '@aresgym.app';
const S = () => subj.state;

// Chaves que identificam "esta ficha concluída neste dia".
// A chave atual usa o id da ficha (duas fichas com o mesmo nome não se
// bloqueiam); a chave antiga, pelo nome, continua sendo lida por compatibilidade.
const dayDoneIdKey = day => todayKey() + ':id:' + (day && day.id || '');
const dayDoneNameKey = name => todayKey() + ':' + normalize(name || '');

// A ficha já foi concluída hoje? Aceita o objeto da ficha ou só o nome.
function isDayDone(day) {
  const done = S().doneDays || {};
  if (day && typeof day === 'object') return !!(done[dayDoneIdKey(day)] || done[dayDoneNameKey(day.name)]);
  return !!done[dayDoneNameKey(day)];
}

// Marca a conclusão e persiste no estado (vai para o Supabase
// via saveState/saveStateNow, que já existem no projeto)
function markDayDone(day) {
  if (!S().doneDays) S().doneDays = {};
  S().doneDays[dayDoneIdKey(day)] = Date.now();
  saveStateNow();
}

const WD = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const WD_LABEL = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
// Dia da semana vinculado à ficha: campo estruturado weekday (0=domingo …
// 6=sábado) no JSON da ficha, independente do nome (ex.: "Treino A" na
// segunda). weekday === null = sem dia fixo (respeitado mesmo se o nome
// começar com um dia). Fichas antigas sem o campo caem no prefixo do nome
// ("Terça · ..."), para continuarem funcionando sem edição.
const weekdayFromName = name => { const n = normalize(name || ''); const i = WD.findIndex(w => n.startsWith(w)); return i >= 0 ? i : null };
const dayWeekday = d => {
  if (!d) return null;
  if (Number.isInteger(d.weekday) && d.weekday >= 0 && d.weekday <= 6) return d.weekday;
  if (d.weekday === null) return null;
  return weekdayFromName(d.name);
};
// Rótulo da ficha com o dia vinculado: "Treino A · Segunda". Se o nome já
// começa com o dia ("Terça · Peito"), não duplica.
const planDayLabel = d => {
  if (!d) return '';
  const w = dayWeekday(d);
  return w != null && weekdayFromName(d.name) !== w ? d.name + ' · ' + WD_LABEL[w] : d.name;
};

// Treino extra avulso: ficha virtual só da sessão de hoje. O rascunho fica em
// drafts['extra:YYYY-MM-DD'] (exercícios em .extras) e nada é gravado em plans.
const EXTRA_PREFIX = 'extra:';
const extraSelToday = () => EXTRA_PREFIX + todayKey();
const isExtraSel = (id = sel) => typeof id === 'string' && id.startsWith(EXTRA_PREFIX);
const defaultExtraName = () => 'Treino extra · ' + WD_LABEL[new Date().getDay()];
// Remove rascunhos de treino extra de dias passados (não viram ficha fantasma).
function cleanOldExtraDrafts() {
  if (!subj || !subj.self) return false;
  let changed = false;
  Object.keys(S().drafts || {}).forEach(k => {
    if (isExtraSel(k) && k !== extraSelToday()) { delete S().drafts[k]; changed = true }
  });
  if (isExtraSel() && sel !== extraSelToday()) sel = null;
  if (changed) saveState();
  return changed;
}
/* Treino ativo: marcador local (por usuário) para reabrir direto na tela do
   treino quando o celular bloqueia/recarrega o app no meio da sessão.
   Guarda ficha, exercício atual, rolagem e descanso. Some ao concluir,
   descartar ou sair da conta; navegar para outra aba NÃO apaga. */
const activeWorkoutKey = uid => 'aresActiveWorkout:' + uid;
let guidedOn = false, guidedEid = null; // treino guiado: um exercício por vez
function readActiveWorkout() {
  if (!me) return null;
  try { const x = JSON.parse(localStorage.getItem(activeWorkoutKey(me.uid))); return x && x.sel ? x : null } catch { return null }
}
function clearActiveWorkout(uid) {
  guidedOn = false; guidedEid = null;
  try { localStorage.removeItem(activeWorkoutKey(uid || (me && me.uid))) } catch { }
}
function currentExerciseId() {
  try {
    const d = S().drafts[sel] || { sets: {} };
    const e = allEx().find(x => { const n = nSets(x), a = d.sets[x.id] || []; return !(n > 0 && a.length >= n && a.slice(0, n).every(r => r.done)) });
    return e ? e.id : null;
  } catch { return null }
}
function saveActiveWorkout(patch, force) {
  if (!me || !subj || !subj.self || !sel) return;
  const prev = readActiveWorkout() || {};
  if (!force && !prev.sel) return; // só atualiza marcador existente; criar é ao iniciar/continuar
  const same = prev.sel === sel && prev.day === todayKey();
  const next = {
    ...(same ? prev : {}), sel, day: todayKey(), updatedAt: Date.now(),
    eid: currentExerciseId() || (same ? prev.eid : null) || null,
    scrollY: page === 'workouts' ? Math.round(window.scrollY || 0) : (same ? prev.scrollY || 0 : 0),
    guidedOn, guidedEid,
    ...(patch || {})
  };
  try { localStorage.setItem(activeWorkoutKey(me.uid), JSON.stringify(next)) } catch { }
}
function saveRestState() {
  const m = readActiveWorkout(); if (!m) return;
  saveActiveWorkout({ rest: T.active ? { label: T.label, total: T.total, remaining: T.remaining, running: T.running, end: T.running ? T.end : 0 } : null });
}
// Ficha válida para restaurar? Existe no plano (ou é o extra de hoje com
// rascunho), não foi concluída hoje e o marcador é de hoje.
function validActiveSel(id, markerDay) {
  if (!id || markerDay !== todayKey()) return false;
  if (id === extraSelToday()) return !!S().drafts[id];
  const day = subj.plan.days.find(d => d.id === id);
  return !!day && !isDayDone(day);
}
// Sem marcador (treino começado antes desta atualização ou em outro
// aparelho): o rascunho iniciado hoje mais recente é o treino ativo.
function draftActiveSel() {
  let best = null, bestAt = 0;
  Object.entries(S().drafts || {}).forEach(([id, d]) => {
    if (!d || !d.startedAt || keyOf(new Date(d.startedAt)) !== todayKey()) return;
    if (!validActiveSel(id, todayKey())) return;
    if (d.startedAt > bestAt) { best = id; bestAt = d.startedAt }
  });
  return best;
}
// Decide a ficha a restaurar no boot/retorno; null = abrir no Início.
function restoreActiveWorkout() {
  if (!me || !subj || !subj.self || !selfRole(me.role)) return null;
  const m = readActiveWorkout();
  if (m && validActiveSel(m.sel, m.day)) { sel = m.sel; guidedOn = !!m.guidedOn; guidedEid = m.guidedEid || m.eid || null; return m }
  if (m) clearActiveWorkout();
  const id = draftActiveSel();
  if (!id) return null;
  sel = id; saveActiveWorkout(null, true);
  return readActiveWorkout();
}
// Há treino de musculação ativo agora? (marcador válido ou rascunho de hoje)
// Usado para não iniciar cardio por cima do treino — e vice-versa.
function hasActiveWorkout() {
  if (!me || !subj || !subj.self || !selfRole(me.role)) return false;
  const m = readActiveWorkout();
  if (m && validActiveSel(m.sel, m.day)) return true;
  return !!draftActiveSel();
}
// Depois de go('workouts'): volta à rolagem/exercício e retoma o descanso.
function applyActiveWorkout(m) {
  if (!m) return;
  if (m.rest && m.rest.total) {
    const rem = m.rest.running && m.rest.end ? Math.ceil((m.rest.end - Date.now()) / 1000) : m.rest.remaining;
    if (rem > 0) { T.label = m.rest.label || 'DESCANSO'; T.total = m.rest.total; T.remaining = Math.min(rem, m.rest.total); T.active = true; if (m.rest.running) runTimer(); else renderTimer() }
    else saveActiveWorkout({ rest: null }); // descanso acabou com a tela apagada: sem apito atrasado
  }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (guidedOn) window.scrollTo({ top: 0 });
    else if (m.scrollY > 0) window.scrollTo({ top: m.scrollY });
    else if (m.eid) { const el = document.querySelector('.exercise[data-eid="' + CSS.escape(String(m.eid)) + '"]'); if (el) el.scrollIntoView({ block: 'center' }) }
  }));
}
const ROLE = { aluno: 'Aluno', solo: 'Treino próprio', professor: 'Professor', admin: 'Administrador' };
const selfRole = r => r === 'aluno' || r === 'solo';
const TEMPLATE = {
  'Terça · Peito/ombro/tríceps': [['Supino deitado na máquina', '3', '8–12'], ['Supino inclinado com halteres', '3', '8–12'], ['Peck deck / crucifixo', '3', '10–15'], ['Elevação lateral', '3', '12–15'], ['Tríceps francês na polia', '2', '10–12'], ['Tríceps corda', '2', '10–15']],
  'Quarta · Pernas moderado': [['Cadeira extensora', '2', '12–15'], ['Leg press 45°', '2', '10–12'], ['Mesa flexora', '3', '10–15'], ['Cadeira abdutora', '2', '12–15'], ['Panturrilha em pé na máquina', '3', '12–15']],
  'Quinta · Costas/bíceps/ombro': [['Puxada alta aberta', '3', '8–12'], ['Remada baixa triângulo', '3', '8–12'], ['Puxada alta triângulo', '2', '10–12'], ['Remada cavalinho máquina', '2', '8–12'], ['Elevação lateral', '2', '12–15'], ['Peck deck invertido', '3', '12–15'], ['Rosca alternada', '3', '8–12'], ['Rosca martelo', '2', '10–12']],
  'Sábado · Opcional': [['Tríceps francês', '2', '10–12'], ['Tríceps corda', '2', '10–15'], ['Rosca direta barra W', '3', '8–12'], ['Rosca martelo', '2', '10–12'], ['Mesa flexora', '2', '10–15'], ['Panturrilha sentado', '3', '12–15']]
};
const templatePlan = () => ({ days: Object.entries(TEMPLATE).map(([name, l]) => ({ id: uid(), name, weekday: weekdayFromName(name), exercises: l.map(([n, s, r]) => ({ id: uid(), name: n, sets: s, reps: r, note: '', lib: '' })) })) });
const freshState = () => ({ v: 3, weights: [], foods: [], foodDate: todayKey(), proteinGoal: 130, proteinLog: {}, recentFoods: [], drafts: {}, settings: { autoRest: true, rest: 90 }, mealsDone: {}, doneDays: {}, measures: [], waterLog: {}, waterGoal: 2000, cardioGoalMin: 150 });

const errMsg = e => {
  const raw = String((e && (e.message || e.error_description || e.msg || e.error)) || '').trim();
  const m = raw.toLowerCase();
  if (m.includes('invalid login credentials') || m.includes('invalid credentials')) return 'Login ou senha incorretos.';
  if (m.includes('already registered') || m.includes('already exists') || m.includes('duplicate') || m.includes('já cadastrado') || m.includes('ja cadastrado') || m.includes('já está em uso') || m.includes('duplicad')) return 'E-mail ou usuário já cadastrado.';
  // mensagens em português vindas da Edge Function create-user já são
  // pensadas para o usuário: mostra como vieram, em vez do genérico
  if (/[áàâãéêíóôõúç]/i.test(raw) && raw.length <= 140) return raw;
  if (m.includes('password') && (m.includes('8') || m.includes('short') || m.includes('weak'))) return 'A senha precisa ter pelo menos 8 caracteres.';
  if (m.includes('email not confirmed')) return 'E-mail ainda não confirmado. Fale com o administrador.';
  if (m.includes('rate limit') || m.includes('too many')) return 'Muitas tentativas. Aguarde alguns minutos.';
  if (m.includes('failed to fetch') || m.includes('network')) return 'Sem conexão com a internet.';
  if (e && (e.code === '42501' || m.includes('row-level security') || m.includes('permission'))) return 'Sem permissão para essa ação.';
  return 'Algo deu errado. Tente novamente.';
};
const toEmail = s => { s = String(s || '').trim().toLowerCase(); return s.includes('@') ? s : s.replace(/\s+/g, '') + FAKE };
const loginOf = e => String(e || '').endsWith(FAKE) ? e.slice(0, -FAKE.length) : e;
// username que a Edge Function exige: parte antes do @ do e-mail
// (no login só com usuário, é o próprio usuário), só com caracteres válidos
const usernameOf = email => String(email || '').split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, '.').replace(/^\.+|\.+$/g, '') || 'usuario';
const validLogin = s => { s = String(s || '').trim().toLowerCase(); return s.includes('@') ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) : /^[a-z0-9._-]{3,}$/.test(s) };

/* ============ telas ============ */
function showScreen(n) { $('splash').classList.toggle('hidden', n !== 'splash'); $('landing').classList.toggle('hidden', n !== 'landing'); $('auth').classList.toggle('hidden', n !== 'auth'); $('shell').classList.toggle('hidden', n !== 'shell') }
function showLanding(msg = '', focus = false) {
  const notice = $('landingNotice');
  notice.textContent = msg || ''; notice.classList.toggle('hidden', !msg);
  $('landingSetup').classList.toggle('hidden', adminExists !== false);
  showScreen('landing'); window.scrollTo(0, 0);
  if (focus) $('landing-title').focus({ preventScroll: true });
}
function splash(m) { $('splashMsg').textContent = m || ''; showScreen('splash') }
function toast(msg) { const o = document.querySelector('.toast'); if (o) o.remove(); const el = document.createElement('div'); el.className = 'toast'; el.textContent = msg; document.body.appendChild(el); setTimeout(() => el.remove(), 2600) }
function openSheet(html) { $('sheetBody').innerHTML = '<div class="sheet-handle"></div><button type="button" class="sheet-close" data-act="closeSheet" aria-label="Fechar">×</button>' + html; $('sheet').classList.remove('hidden'); document.body.style.overflow = 'hidden'; $('sheetBody').scrollTop = 0 }
function closeSheet() { F.onSheetClose(); $('sheet').classList.add('hidden'); $('sheetBody').innerHTML = ''; document.body.style.overflow = ''; if (me) { if (subj && page === 'home') renderHome(); else if (!subj && page === 'students') paintStudents() } }
function setTheme(t) { document.documentElement.dataset.theme = t; try { localStorage.setItem('aresTheme', t) } catch { } const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t === 'light' ? '#f5f5f3' : '#09090b' }

/* ============ login ============ */
function renderAuth(mode = 'login', msg = '', ok = '') {
  showScreen('auth'); const c = $('authCard'); let h = '<div class="logo"><img src="icon.svg" alt="" aria-hidden="true"></div>';
  if (!CONFIGURED) {
    h += `<div><h1>Falta configurar</h1></div><p class="sub">O site já está pronto, mas ainda não está ligado ao Supabase (o banco de dados com os logins).</p><div class="auth-ok">${CFG_ERR ? esc(CFG_ERR) : 'Siga o passo a passo do arquivo <b>SUPABASE.md</b> e cole a URL e a chave pública em <b>supabase-config.js</b>. Leva uns 10 minutos.'}</div>`;
  } else if (mode === 'login') {
    h += `<div><h1>Entrar</h1></div><p class="sub">Acesse seus treinos, dietas e evolução.</p>
    <form class="stack" data-form="login"><div class="field"><label>E-MAIL OU USUÁRIO</label><input id="aLogin" class="wide-input" autocomplete="username" autocapitalize="none" autocorrect="off" required></div>
    <div class="field"><label>SENHA</label><input id="aPass" class="wide-input" type="password" autocomplete="current-password" required></div>
    <div class="auth-err" id="aErr">${esc(msg)}</div>${ok ? `<div class="auth-ok">${esc(ok)}</div>` : ''}<button class="btn block" id="aBtn">Entrar</button></form>
    <button class="linkbtn" data-act="landing">← Conhecer o ARES GYM</button><button class="linkbtn" data-act="authMode" data-m="forgot">Esqueci minha senha</button>${adminExists === false ? '<button class="linkbtn" data-act="authMode" data-m="setup">Primeiro acesso? Criar administrador</button>' : ''}`;
  } else if (mode === 'forgot') {
    h += `<div><h1>Recuperar senha</h1></div><p class="sub">Enviaremos um link para o seu e-mail.</p><form class="stack" data-form="forgot"><div class="field"><label>E-MAIL</label><input id="aLogin" class="wide-input" type="email" autocomplete="email" required></div><div class="auth-err" id="aErr"></div><button class="btn block" id="aBtn">Enviar link</button></form>
    <span class="hint">Contas criadas só com “usuário” (sem e-mail) não têm recuperação: peça ao seu professor ou administrador.</span><button class="linkbtn" data-act="authMode" data-m="login">Voltar</button>`;
  } else if (mode === 'invite') {
    const inv = true;
    h += `<div><h1>Criar conta</h1></div><p class="sub">${inv ? 'Você foi convidado por <b>' + esc(invite.professorName || 'seu professor') + '</b>. Crie seu login para acessar treinos, dieta e evolução.' : 'Monte e acompanhe seus próprios treinos, dieta e cardio.'}</p>
    <form class="stack" data-form="${esc(mode)}"><div class="field"><label>NOME</label><input id="aName" class="wide-input" autocomplete="name" required></div><div class="field"><label>E-MAIL OU USUÁRIO</label><input id="aLogin" class="wide-input" autocomplete="username" autocapitalize="none" autocorrect="off" required><span class="hint">Com e-mail você consegue recuperar a senha depois.</span></div><div class="field"><label>SENHA (MÍNIMO 8)</label><input id="aPass" class="wide-input" type="password" autocomplete="new-password" minlength="8" required></div><div class="auth-err" id="aErr">${esc(msg)}</div><button class="btn block" id="aBtn">Criar conta</button></form><button class="linkbtn" data-act="authMode" data-m="login">Já tenho conta · entrar</button>`;
  } else if (mode === 'reset') {
    h += `<div><h1>Nova senha</h1></div><p class="sub">Escolha a nova senha da sua conta.</p><form class="stack" data-form="reset"><div class="field"><label>NOVA SENHA (MÍNIMO 8)</label><input id="aPass" class="wide-input" type="password" autocomplete="new-password" minlength="8" required></div><div class="auth-err" id="aErr">${esc(msg)}</div><button class="btn block" id="aBtn">Salvar nova senha</button></form>`;
  } else if (mode === 'setup') {
    h += `<div><h1>Criar administrador</h1></div><p class="sub">A primeira conta criada controla todo o sistema. Faça isso agora, antes de divulgar o site.</p>
    <form class="stack" data-form="setup"><div class="field"><label>NOME</label><input id="aName" class="wide-input" autocomplete="name" required></div><div class="field"><label>E-MAIL</label><input id="aLogin" class="wide-input" type="email" autocomplete="email" required></div><div class="field"><label>SENHA (MÍNIMO 8)</label><input id="aPass" class="wide-input" type="password" autocomplete="new-password" minlength="8" required></div><div class="auth-err" id="aErr"></div><button class="btn block" id="aBtn">Criar administrador</button></form><button class="linkbtn" data-act="authMode" data-m="login">Voltar</button>`;
  }
  c.innerHTML = h; const f = $('aLogin'); if (f && !('ontouchstart' in window)) f.focus();
}
const setAuthErr = m => { const e = $('aErr'); if (e) e.textContent = m || '' };
const FORM = {
  login: async () => { const b = $('aBtn'); b.disabled = true; setAuthErr(''); try { const { error } = await sb.auth.signInWithPassword({ email: toEmail($('aLogin').value), password: $('aPass').value }); if (error) throw error } catch (e) { setAuthErr(errMsg(e)); b.disabled = false } },
  forgot: async () => {
    const e = $('aLogin').value.trim().toLowerCase(), b = $('aBtn'); if (e.endsWith(FAKE)) { setAuthErr('Esta conta não tem e-mail. Peça ao seu professor ou administrador.'); return }
    b.disabled = true; try { await sb.auth.resetPasswordForEmail(e, { redirectTo: location.origin + location.pathname }); renderAuth('login', '', 'Se o e-mail estiver cadastrado, o link chegou na sua caixa de entrada.') } catch (er) { setAuthErr(errMsg(er)); b.disabled = false }
  },
  setup: async () => {
    const name = $('aName').value.trim(), email = $('aLogin').value.trim().toLowerCase(), pw = $('aPass').value, b = $('aBtn');
    if (!name) { setAuthErr('Digite seu nome.'); return } b.disabled = true; setAuthErr(''); registering = true;
    try {
      const { data, error } = await sb.auth.signUp({ email, password: pw }); if (error) throw error;
      if (!data.user || !data.session) throw new Error('email not confirmed');
      await insertProfile({ uid: data.user.id, name, email, role: 'admin', professorId: null });
      adminExists = true; registering = false; currentUser = data.user; await boot(data.user);
    } catch (e) { registering = false; setAuthErr(errMsg(e)); b.disabled = false; if (currentUser) { try { await sb.auth.signOut() } catch { } } }
  },
  signup: async role => {
    const name = $('aName').value.trim(), login = $('aLogin').value.trim(), pw = $('aPass').value, b = $('aBtn');
    if (!name) { setAuthErr('Digite seu nome.'); return } if (!validLogin(login)) { setAuthErr('Use um e-mail ou um usuário (letras, números, ponto; mínimo 3).'); return } if (pw.length < 8) { setAuthErr('A senha precisa ter pelo menos 8 caracteres.'); return }
    b.disabled = true; setAuthErr(''); registering = true;
    try {
      const email = toEmail(login);
      const { data, error } = await sb.auth.signUp({ email, password: pw }); if (error) throw error;
      if (!data.user || !data.session) throw new Error('email not confirmed');
      await insertProfile(role === 'aluno'
        ? { uid: data.user.id, name, email, role, professorId: invite.professorId, inviteCode }
        : { uid: data.user.id, name, email, role, professorId: null });
      registering = false; if (role === 'aluno') { inviteCode = ''; invite = null; try { history.replaceState(null, '', location.pathname) } catch { } }
      currentUser = data.user; await boot(data.user);
    } catch (e) { registering = false; b.disabled = false; if (currentUser) { authMsg = errMsg(e); try { await sb.auth.signOut() } catch { } } else setAuthErr(errMsg(e)) }
  },
  invite: () => FORM.signup('aluno'),
  reset: async () => {
    const pw = $('aPass').value, b = $('aBtn');
    if (pw.length < 8) { setAuthErr('A senha precisa ter pelo menos 8 caracteres.'); return }
    b.disabled = true;
    try { const { error } = await sb.auth.updateUser({ password: pw }); if (error) throw error; toast('Senha atualizada!'); if (currentUser) await boot(currentUser) }
    catch (e) { setAuthErr(errMsg(e)); b.disabled = false }
  },
  createUser: async f => {
    const role = f.dataset.role, name = $('cuName').value.trim(), login = $('cuLogin').value.trim(), pw = $('cuPass').value, b = $('cuBtn'), err = $('cuErr');
    if (!name) { err.textContent = 'Digite o nome.'; return } if (!validLogin(login)) { err.textContent = 'Use um e-mail ou um usuário (letras, números, ponto; mínimo 3).'; return } if (pw.length < 8) { err.textContent = 'A senha precisa ter pelo menos 8 caracteres.'; return }
    b.disabled = true; err.textContent = '';
    try {
      const email = toEmail(login);
      const prof = await createAuthUser({ name, email, username: usernameOf(email), password: pw, role });
      const id = prof.uid;
      if ((role === 'aluno' || role === 'solo') && $('cuTpl') && $('cuTpl').checked) await upsertRow('plans', { user_id: id, days: clean(templatePlan()).days });
      usersCache.push({ uid: id, ...prof });
      if (role === 'solo') studentFilter = 'solo';
      closeSheet(); go(page); toast(role === 'solo' ? 'Aluno solo criado!' : ROLE[role] + ' criado!');
      openSheet(`<h2>Conta criada</h2><p class="muted" style="font-size:13px;line-height:1.6">Passe estes dados para ${esc(name)}. Ele pode trocar a senha depois, em <b>Conta</b>.</p><div class="card stack"><div><div class="eyebrow">LOGIN</div><div style="font-size:17px;font-weight:750;margin-top:5px;word-break:break-all">${esc(loginOf(email))}</div></div><div><div class="eyebrow">SENHA PROVISÓRIA</div><div style="font-size:17px;font-weight:750;margin-top:5px;word-break:break-all">${esc(pw)}</div></div></div><button class="btn block" data-act="closeSheet">Pronto</button>`);
    } catch (e) { err.textContent = errMsg(e); b.disabled = false }
  }
};
// cria a conta pela Edge Function create-user (service_role só no servidor),
// para o professor/admin não ser desconectado
async function createAuthUser(body) {
  const { data, error } = await sb.functions.invoke('create-user', { body });
  if (error || (data && data.error)) {
    // a Edge Function responde { error: '...' } em português; o supabase-js
    // embrulha isso em error.context (Response) — extrai daí, com clone
    // porque o corpo pode já ter sido lido
    let msg = (data && data.error) || '';
    const ctx = error && error.context;
    if (!msg && ctx) {
      try { msg = (await ctx.clone().json()).error || '' } catch { }
      if (!msg) { try { msg = (JSON.parse(await ctx.clone().text()) || {}).error || '' } catch { } }
    }
    throw new Error(msg || (error && error.message) || 'Não foi possível criar a conta.');
  }
  if (!data || !data.profile) throw new Error('Não foi possível criar a conta.');
  return data.profile;
}
async function checkAdminExists() { if (adminExists !== null) return; try { const { data, error } = await sb.rpc('has_admin'); adminExists = error ? true : !!data } catch { adminExists = true } }
async function loadConfig() {
  // Acesso pago e liberado pelo administrador: não há cadastro solo aberto.
  // soloOn fica sempre false no front; se o admin estiver logado, garante
  // também solo_signup=false no banco (caso tenha sido ligado algum dia).
  soloOn = false;
  if (me && me.role === 'admin') { try { await sb.from('app_config').upsert({ id: 1, solo_signup: false }) } catch { } }
}
async function loadInvite() {
  if (!inviteCode || invite) return;
  try { const { data, error } = await sb.rpc('validate_invite', { p_code: inviteCode }); const d = !error && data && data[0]; invite = d ? { professorId: d.professor_id, professorName: d.professor_name, expiresAt: new Date(d.expires_at).getTime() } : null; if (!invite) authMsg = 'Este convite expirou ou foi cancelado. Peça um novo link ao seu professor.' }
  catch { invite = null; authMsg = 'Não foi possível verificar o convite.' }
  if (!invite) inviteCode = '';
}
async function authFail(msg) { authMsg = msg; try { await sb.auth.signOut() } catch { renderAuth('login', msg) } }

/* ============ entrada no sistema ============ */
async function boot(user) {
  splash('Carregando…');
  let prof; try { prof = await getProfile(user.id) } catch (e) { return authFail('Não foi possível carregar sua conta. Verifique a internet.') }
  if (!prof) return authFail('Esta conta não tem perfil no sistema. Fale com o administrador.');
  me = prof;
  if (me.active === false) return authFail('Sua conta está desativada. Fale com ' + (me.role === 'aluno' ? 'seu professor' : 'o administrador') + '.');
  await loadBilling();
  if (billingStatus(mySub).key === 'bloqueado') { showBillingBlocked(); return }
  try {
    if (me.role !== 'aluno') { try { await F.loadMine() } catch { } }
    if (me.role === 'admin') await loadConfig();
    if (selfRole(me.role)) { await openSubject(me.uid, me, true); const cardio = F.activeCardioSession(); const active = cardio ? null : restoreActiveWorkout(); if (!active) setSelDefault(); showScreen('shell'); go(cardio ? 'cardio' : active ? 'workouts' : 'home'); if (cardio) F.openLiveCardio(); else if (active) applyActiveWorkout(active); if (me.role === 'aluno') saveSummary() }
    else { await loadUsers(); showScreen('shell'); go(me.role === 'admin' ? 'professors' : 'students') }
  } catch (e) { console.error(e); authFail('Erro ao carregar seus dados: ' + errMsg(e)); return }
  loadDB(() => { rerender(); if (page === 'library') renderLibResults(); paintLibStatus() });
  document.documentElement.scrollTop = 0;
}
async function loadUsers() {
  usersCache = await dbListUsers(me);
}
function watch(table, id, apply) {
  return new Promise(res => {
    const un = watchRow(table, id, (row, first) => { apply(row); if (!first) rerender() }, res);
    unsubs.push(un);
  });
}
function stopSubject() { unsubs.forEach(u => { try { u() } catch { } }); unsubs = [] }
async function openSubject(id, profile, self) {
  stopSubject(); stopAllTimers();
  subj = { uid: id, profile, self, canEdit: !self || (me && me.role === 'solo'), acts: [], msgs: [], plan: { days: [] }, diet: { meals: [], goal: 0, guidance: '', macros: {} }, state: freshState(), sessions: [] };
  await Promise.all([
    watch('plans', id, row => { subj.plan = { days: ((row && row.days) || []).map(d => ({ ...d, exercises: d.exercises || [] })) } }),
    watch('diets', id, row => { subj.diet = { meals: [], goal: 0, guidance: '', macros: {}, ...(row ? { meals: row.meals || [], goal: Number(row.goal) || 0, guidance: row.guidance || '', macros: row.macros || {} } : {}) } }),
    (async () => {
      try {
        const row = await getRow('user_state', id), st = row && row.state;
        if (st) subj.state = self
          ? { ...freshState(), ...st, settings: { ...freshState().settings, ...(st.settings || {}) } }
          : { ...freshState(), ...st };
      } catch (e) { if (self) throw e }
    })(),
    (async () => { subj.sessions = await listSessions(id) })(),
    (async () => { try { subj.acts = await listActivities(id) } catch { subj.acts = [] } })()
  ]);
  if (self && me.role === 'aluno') { try { await F.loadMsgs() } catch { } }
  if (self && S().foodDate !== todayKey()) { S().foodDate = todayKey(); S().foods = [] }
  sel = null; cleanOldExtraDrafts(); setSelDefault();
}
function setSelDefault() {
  cleanOldExtraDrafts();
  if (subj.self && sel === extraSelToday()) return; // treino extra de hoje em andamento
  const d = subj.plan.days;
  if (!d.find(x => x.id === sel)) { const s = suggestedDay(); sel = s ? s.id : (d[0] ? d[0].id : null) }
}
async function openStudent(id) {
  const p = usersCache.find(u => u.uid === id); if (!p) return; splash('Abrindo aluno…');
  try { await openSubject(id, p, false); showScreen('shell'); go('workouts') } catch (e) { showScreen('shell'); toast(errMsg(e)); go(page || 'students') }
}
function closeStudent() { stopSubject(); subj = null; go(me.role === 'admin' ? 'students' : 'students') }
function rerender() { if (!subj) { if (page === 'students' && me) renderStudents(); return } if (page === 'cardio') F.renderCardio(); else if (page === 'workouts') renderWorkouts(); else if (page === 'diet') renderDiet(); else if (page === 'home') renderHome(); else if (page === 'sdetail') renderSDetail(); else if (page === 'progress') renderProgress() }

/* ============ navegação ============ */
function navItems() {
  if (subj && !subj.self) return [['workouts', 'dumbbell', 'Treinos'], ['diet', 'utensils', 'Dieta'], ['cardio', 'timer', 'Cardio'], ['progress', 'trend', 'Evolução'], ['sdetail', 'user', 'Aluno']];
  if (selfRole(me.role)) return [['home', 'home', 'Início'], ['workouts', 'dumbbell', 'Treinos'], ['cardio', 'timer', 'Cardio'], ['diet', 'utensils', 'Dieta'], ['progress', 'trend', 'Evolução'], ['library', 'grid', 'Biblioteca']];
  if (me.role === 'professor') return [['students', 'users', 'Alunos'], ['finance', 'trend', 'Financeiro'], ['library', 'grid', 'Biblioteca'], ['account', 'user', 'Conta']];
  return [['professors', 'shield', 'Professores'], ['students', 'users', 'Alunos'], ['finance', 'trend', 'Financeiro'], ['library', 'grid', 'Biblioteca'], ['account', 'user', 'Conta']];
}
function renderNav() { $('navInner').innerHTML = navItems().map(([p, i, l]) => `<button class="${p === page ? 'active' : ''}" data-act="go" data-p="${esc(p)}"><span class="ib">${ic(i, 20)}</span>${l}</button>`).join('') }
function renderHeader() {
  const h = $('hdr');
  if (subj && !subj.self) { h.innerHTML = `<button class="back" data-act="closeStudent">${ic('back', 18)}Voltar</button><div class="hdr-mid"><small>Aluno</small><strong>${esc(subj.profile.name)}</strong></div><span style="width:40px"></span>`; return }
  h.innerHTML = `<div class="brand"><div class="logo"><img src="icon.svg" alt="" aria-hidden="true"></div><div><h1>ARES GYM</h1><p>${ROLE[me.role]}</p></div></div><div class="head-right">${selfRole(me.role) ? `<button class="icon-btn" data-act="openTimer" aria-label="Cronômetro de descanso">${ic('timer', 19)}</button>` : ''}<button class="avatar" data-act="go" data-p="account" aria-label="Minha conta">${esc(initial(me.name))}</button></div>`;
}
const RENDER = { home: () => renderHome(), workouts: () => renderWorkouts(), diet: () => renderDiet(), progress: () => renderProgress(), library: () => enterLibrary(), cardio: () => F.renderCardio(), students: () => openStudentsPage(), professors: () => renderProfessors(), finance: () => openFinancePage(), sdetail: () => renderSDetail(), account: () => renderAccount() };
function go(p) {
  page = p; document.querySelectorAll('.page').forEach(e => e.classList.add('hidden')); $('page-' + p).classList.remove('hidden');
  renderNav(); renderHeader(); renderBillingBanner(); (RENDER[p] || (() => { }))(); window.scrollTo({ top: 0 });
}

/* ============ estatísticas ============ */
function sessionDays() { const m = {}; subj.sessions.forEach(s => { m[s.day] = (m[s.day] || 0) + 1 }); (subj.acts || []).forEach(a => { if (a.day) m[a.day] = (m[a.day] || 0) + 1 }); return m }
function weekStats() { const mon = keyOf(mondayOf(new Date())); let n = 0, vol = 0; subj.sessions.forEach(s => { if (s.day >= mon) { n++; vol += s.volume || 0 } }); return { n, vol } }
function weekStreak() { const w = new Set(subj.sessions.map(s => keyOf(mondayOf(parseKey(s.day))))); let c = mondayOf(new Date()), n = 0; if (!w.has(keyOf(c))) c.setDate(c.getDate() - 7); while (w.has(keyOf(c))) { n++; c.setDate(c.getDate() - 7) } return n }
function lastPerf(name, lib) { for (let i = subj.sessions.length - 1; i >= 0; i--) { const en = subj.sessions[i].entries.find(e => sameEx(e, name, lib) && (num(e.load) > 0 || (e.setsData && e.setsData.length))); if (en) return { en, date: subj.sessions[i].date } } return null }
function lastSet(name, s, lib) { const p = lastPerf(name, lib); if (!p || (p.en.type && p.en.type !== 'reps')) return null; const sd = p.en.setsData; if (sd && sd.length) { const r = sd[Math.min(s, sd.length - 1)]; return { kg: String(r.kg ?? ''), reps: String(r.reps ?? '') } } return { kg: String(p.en.load || ''), reps: String(p.en.reps || '') } }
function maxLoadBefore(name, lib) { let m = 0; subj.sessions.forEach(s => s.entries.forEach(e => { if (sameEx(e, name, lib)) { const l = e.setsData && e.setsData.length ? Math.max(0, ...e.setsData.map(x => num(x.kg))) : num(e.load); if (l > m) m = l } })); return m }
const est1RM = (kg, r) => r <= 1 ? kg : kg * (1 + r / 30);
function suggestedDay() {
  if (!subj) return null;
  const t = new Date().getDay();
  const cands = subj.plan.days.filter(d => dayWeekday(d) === t);
  if (!cands.length) return null;
  // Mais de uma ficha no mesmo dia: sugere a primeira ainda não concluída hoje.
  return cands.find(d => { try { return !isDayDone(d) } catch { return true } }) || cands[0];
}
const proteinGoal = () => (subj.diet && subj.diet.goal) || S().proteinGoal || 130;
function foodTotal() { if (S().foodDate !== todayKey()) { S().foodDate = todayKey(); S().foods = []; saveState() } return Math.round(S().foods.reduce((s, f) => s + Number(f.protein || 0), 0) * 10) / 10 }

/* ============ salvar ============ */
let saveT = null;
function saveState() { if (!subj || !subj.self) return; clearTimeout(saveT); saveT = setTimeout(saveStateNow, 1200) }
function saveStateNow() { clearTimeout(saveT); if (!subj || !subj.self) return; const st = S(), keys = Object.keys(st.mealsDone || {}).sort(); keys.slice(0, Math.max(0, keys.length - 14)).forEach(k => delete st.mealsDone[k]); const wk = Object.keys(st.waterLog || {}).sort(); wk.slice(0, Math.max(0, wk.length - 14)).forEach(k => delete st.waterLog[k]); upsertRow('user_state', { user_id: subj.uid, state: clean(st) }).catch(e => { console.warn(e); toast('Não foi possível salvar na nuvem agora.') }) }
function saveSummary() {
  if (!subj || !subj.self || !sb) return; const ss = subj.sessions, acts = subj.acts || [];
  const days = [...new Set([...ss.map(x => x.day), ...acts.map(a => a.day)].filter(Boolean))].sort().slice(-28);
  const pcts = ss.slice(-6).filter(x => x.plan > 0).map(x => ({ p: Math.min(100, Math.round(100 * (x.sets || 0) / x.plan)) }));
  upsertRow('summaries', { user_id: subj.uid, last_day: days[days.length - 1] || '', days, planned: Math.min(7, subj.plan.days.length), pcts, msg_at: S().lastMsgAt || 0, updated_at_ms: Date.now() }).catch(() => { });
}
const savePlan = () => upsertRow('plans', { user_id: subj.uid, days: clean(subj.plan).days }).catch(e => toast(errMsg(e)));
const saveDiet = async () => { const d = clean(subj.diet), base = { user_id: subj.uid, meals: d.meals || [], goal: d.goal || 0, guidance: d.guidance || '' };
  try { await upsertRow('diets', { ...base, macros: d.macros || {} }) }
  catch (e) { // coluna macros ainda não existe (photos.sql não rodado): salva sem ela
    if (e && (e.code === 'PGRST204' || e.code === '42703' || /macros/.test(String(e.message || '')))) { try { await upsertRow('diets', base); toast('Dieta salva. Rode o photos.sql para guardar as metas de macros.') } catch (e2) { toast(errMsg(e2)) } }
    else toast(errMsg(e));
  } };

/* ============ início (aluno) ============ */
function readLegacy() { try { if (localStorage.getItem('aresLegacyDone')) return null; const x = JSON.parse(localStorage.getItem('aresGymDataV1')); return x && ((x.sessions && x.sessions.length) || (x.weights && x.weights.length)) ? x : null } catch { return null } }
function renderHome() {
  const days = subj.plan.days, tk = todayKey(), h = new Date().getHours(), g = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite', sug = suggestedDay(), first = String(me.name).split(' ')[0];
  $('heroEyebrow').textContent = g + ', ' + first;
  const btn = $('heroBtn'); btn.classList.remove('hidden');
  cleanOldExtraDrafts();
  const extraDraft = S().drafts[extraSelToday()];
  if (!days.length) { if (me.role === 'solo') { $('heroTitle').textContent = 'Monte o seu treino.'; $('heroText').textContent = 'Crie os dias e exercícios, cole um treino que você já tem (WhatsApp, PDF, anotação) — ou monte um treino extra só para hoje.'; btn.textContent = 'Montar meu treino' } else { $('heroTitle').textContent = 'Aguardando seu treino.'; $('heroText').textContent = 'Seu professor ainda vai montar a sua ficha. Assim que ele publicar, ela aparece aqui. Enquanto isso, você pode montar um treino extra só para hoje.'; btn.textContent = '+ Treino extra de hoje'; btn.dataset.act = 'extraToday' } }
  else if (!sug) { $('heroTitle').textContent = 'Hoje não há sugestão no plano.'; $('heroText').textContent = 'Descanse, escolha qualquer treino do plano para fazer hoje ou monte um treino extra avulso.'; btn.textContent = 'Escolher treino do plano' }
  else if (isDayDone(sug)) { $('heroTitle').textContent = 'Sugestão de hoje concluída.'; $('heroText').textContent = 'Boa! Você já fez “' + planDayLabel(sug) + '” hoje. Pode descansar, escolher outro treino do plano ou montar um extra.'; btn.textContent = 'Ver treinos' }
  else { const prog = S().drafts[sug.id] && S().drafts[sug.id].startedAt; $('heroTitle').textContent = sug.name; $('heroText').textContent = 'Sugestão para hoje: ' + planDayLabel(sug) + ' · ' + sug.exercises.length + ' exercícios. O dia vinculado é só uma sugestão — você pode fazer qualquer treino do plano hoje.' + (prog ? ' Você já começou — continue de onde parou.' : ''); btn.textContent = prog ? 'Continuar treino' : 'Fazer este treino' }
  if (days.length || me.role === 'solo') btn.dataset.act = 'startToday';
  const lg = readLegacy();
  $('legacyBox').innerHTML = lg ? `<div class="card stack banner"><p><b>Encontramos dados antigos neste aparelho</b> (${(lg.sessions || []).length} treinos). Quer trazer o histórico para a sua conta?</p><div class="footer-actions"><button class="btn small" data-act="importLegacy">Importar histórico</button><button class="btn small ghost" data-act="skipLegacy">Agora não</button></div></div>` : '';
  const un = F.unreadForStudent();
  $('homeExtra').innerHTML = `<div class="card stack"><h3 class="section-title">Treinar hoje, do seu jeito</h3><p class="muted" style="font-size:13px;line-height:1.6">O dia vinculado à ficha é só uma sugestão. Faça qualquer treino do plano hoje — ou monte um extra avulso, que conta para a evolução sem mudar o plano.</p><div class="footer-actions">${days.length ? '<button class="btn small secondary" data-act="choosePlan">Escolher treino do plano</button>' : ''}<button class="btn small" data-act="extraToday">${extraDraft ? 'Continuar treino extra de hoje' : '+ Treino extra de hoje'}</button></div></div>`
    + (me.role === 'aluno' && me.professorId ? `<button class="urow" data-act="chatOpen"><div class="avatar">R</div><div class="uinfo"><strong>Recados do professor</strong><small>${un ? un + ' mensagem' + (un > 1 ? 's novas' : ' nova') : 'Toque para conversar'}</small></div>${un ? `<span class="badge">${un}</span>` : ic('chevron', 18)}</button>` : '');
  const mon = mondayOf(new Date()), days_ = sessionDays(), L = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];
  $('weekStrip').innerHTML = L.map((l, i) => { const d = new Date(mon); d.setDate(d.getDate() + i); const k = keyOf(d); return `<div class="wd ${days_[k] ? 'on' : ''} ${k === tk ? 'today' : ''}">${l}<i></i></div>` }).join('');
  const ws = weekStats(); $('weekCount').textContent = ws.n + ' treino' + (ws.n === 1 ? '' : 's');
  $('statWeek').textContent = ws.n; $('statTotal').textContent = subj.sessions.length + ' no total'; $('statStreak').textContent = weekStreak(); $('statVol').textContent = fmt(ws.vol, 0);
  $('statProtein').textContent = fmt(proteinTodayTotal()) + ' g'; $('proteinSub').textContent = 'meta: ' + proteinGoal() + ' g';
  const last = subj.sessions[subj.sessions.length - 1];
  $('lastCard').innerHTML = last ? `<div class="row"><h3 class="section-title">Último treino</h3><button class="btn small ghost" data-act="viewSession" data-id="${esc(last.id)}">Ver</button></div><div><strong style="font-size:14.5px">${esc(last.name)}</strong><div class="muted" style="font-size:12px;margin-top:5px">${ago(last.date)} · ${fmt(last.volume || 0, 0)} kg de volume${last.duration ? ' · ' + Math.round(last.duration / 60) + ' min' : ''}</div></div>${(last.prs && last.prs.length) ? `<div class="pr">${last.prs.length} recorde${last.prs.length > 1 ? 's' : ''} de carga nesse treino</div>` : ''}` : `<h3 class="section-title">Último treino</h3><div class="empty">Conclua seu primeiro treino para ver o resumo aqui.</div>`;
}

/* ============ treinos ============ */
const isExtraDay = () => !!(subj && subj.self && sel === extraSelToday());
const curDay = () => {
  if (isExtraDay()) {
    const d = S().drafts[sel] || {};
    return { id: sel, name: d.extraName || defaultExtraName(), exercises: [], extraDay: true };
  }
  return subj.plan.days.find(d => d.id === sel) || null;
};
const extrasOf = () => (S().drafts[sel] && S().drafts[sel].extras) || [];
const allEx = () => { const d = curDay(); return d ? [...d.exercises, ...(subj.self ? extrasOf() : [])] : [] };
const findEx = eid => allEx().find(e => e.id === eid);
const draftOf = () => S().drafts[sel] || (S().drafts[sel] = { startedAt: null, note: '', sets: {}, n: {}, notes: {}, ...(isExtraDay() ? { extras: [], extraName: defaultExtraName() } : {}) });
function nSets(e) { const t = E.typeOf(e); if (t === 'cardio' || t === 'interval') return 1; const d = S().drafts[sel]; return d && d.n && d.n[e.id] != null ? d.n[e.id] : (parseInt(e.sets) || 3) }
function setRow(eid, s) { const d = draftOf(), a = d.sets[eid] || (d.sets[eid] = []); while (a.length <= s) a.push(E.blankRow()); return a[s] }
const thumbHTML = ex => { if (ex.video) { const t = E.videoThumb(ex.video); return t ? `<span>▶<br>Vídeo</span><img src="${esc(t)}" alt="" loading="lazy" onerror="this.remove()">` : '<span>▶<br>Vídeo</span>' } const e = exFor(ex); return e ? demoHTML(e, 'sm') : '<span>Ver<br>demo</span>' };
const COLS = { reps: [['kg', 'CARGA (KG)', 'decimal'], ['reps', 'REPS', 'numeric']], time: [['secs', 'TEMPO (S)', 'numeric'], ['kg', 'CARGA (KG)', 'decimal']], cardio: [['min', 'MIN', 'decimal'], ['km', 'KM', 'decimal']], interval: [['rounds', 'RODADAS', 'numeric']] };
function ph(e, f, s) {
  const t = E.typeOf(e); if (t === 'reps') { const ls = lastSet(e.name, s, e.lib); return (ls && ls[f]) || '0' }
  if (t === 'time') return f === 'secs' ? (e.secs || '0') : '0'; if (t === 'cardio') return (f === 'min' ? e.min : e.km) || '0'; return e.rounds || '0';
}
function lastLine(e, self) {
  const lp = lastPerf(e.name, e.lib); if (!lp) return ''; const t = lp.en.type || 'reps', w = self ? 'Última vez' : 'Última carga do aluno';
  if (t === 'reps') return `${w}: ${lp.en.setsData && lp.en.setsData.length ? lp.en.setsData.map(x => fmt(num(x.kg)) + '×' + x.reps).join(' · ') : fmt(num(lp.en.load)) + ' kg × ' + (lp.en.reps || '—')} (${ago(lp.date)})`;
  return lp.en.setsData && lp.en.setsData.length ? `${self ? 'Última vez' : 'Último registro'}: ${lp.en.setsData.map(x => E.fmtRow(t, x)).join(' · ')} (${ago(lp.date)})` : '';
}

/* ---- treino guiado: um exercício por vez ----
   Reaproveita o mesmo rascunho (séries/carga), o mesmo descanso e o
   marcador de treino ativo: fechar/bloquear volta ao mesmo exercício. */
const exIsDone = (e, d) => { const n = nSets(e), a = (d && d.sets[e.id]) || []; return n > 0 && a.length >= n && a.slice(0, n).every(x => x.done) };
function guidedIndex(list, d) {
  const byId = list.findIndex(e => e.id === guidedEid);
  if (byId >= 0) return byId;
  const cur = list.findIndex(e => !exIsDone(e, d));
  return cur >= 0 ? cur : list.length - 1;
}
function renderGuided(day, list, d) {
  const box = $('guidedBox'); if (!box) return;
  const started = !!(d && d.startedAt && keyOf(new Date(d.startedAt)) === todayKey());
  if (!guidedOn) {
    box.innerHTML = `<button class="btn block guided-start" data-act="guidedStart">${started ? '▶ Continuar treino guiado' : '▶ Iniciar treino guiado'}<small>Um exercício por vez, sem rolar a lista</small></button>`;
    return;
  }
  let tot = 0, done = 0;
  list.forEach(e => { const n = nSets(e); tot += n; ((d && d.sets[e.id]) || []).forEach((r, s) => { if (s < n && r.done) done++ }) });
  const allDone = list.every(e => exIsDone(e, d));
  const i = guidedIndex(list, d), e = list[i];
  if (e) guidedEid = e.id;
  const dots = list.map((x, j) => `<button class="gdot ${exIsDone(x, d) ? 'done' : ''} ${j === i && !allDone ? 'now' : ''}" data-act="guidedGo" data-eid="${esc(safeId(x.id))}" aria-label="Exercício ${j + 1}: ${esc(x.name)}">${exIsDone(x, d) ? '✓' : j + 1}</button>`).join('');
  const head = `<div class="guided-top"><span>Exercício ${allDone ? list.length : i + 1} de ${list.length} · ${done}/${tot} séries</span><button class="btn small ghost" data-act="guidedOff">Ver lista</button></div><div class="progress guided-bar"><div style="width:${tot ? done / tot * 100 : 0}%"></div></div><div class="gdots">${dots}</div>`;
  if (allDone) {
    box.innerHTML = `<div class="guided exercise done">${head}<div class="guided-finish"><div class="guided-emoji" aria-hidden="true">🎉</div><h3>Treino completo!</h3><p class="muted">Todas as séries marcadas. Conclua para salvar no histórico e gerar a imagem.</p><button class="btn block guided-done-btn" data-act="finish">Concluir treino</button><button class="btn ghost block" data-act="guidedOff">Revisar na lista</button></div></div>`;
    return;
  }
  const t = E.typeOf(e), cols = COLS[t] || COLS.reps, rows = nSets(e), arr = (d && d.sets[e.id]) || [];
  const curSet = arr.findIndex((r, s) => s < rows && !r.done);
  const nextSet = curSet >= 0 ? curSet : Math.min(rows - 1, arr.length);
  let rh = '';
  for (let s = 0; s < rows; s++) {
    const r = arr[s] || {};
    rh += `<div class="setrow c${cols.length} ${r.done ? 'on' : ''} ${s === nextSet && !r.done ? 'next' : ''}"><span class="sn">${s + 1}</span>${cols.map(([f, l, m]) => `<input class="setin" inputmode="${m}" data-eid="${esc(safeId(e.id))}" data-s="${esc(s)}" data-f="${esc(f)}" value="${esc(r[f] || '')}" placeholder="${esc(ph(e, f, s))}" aria-label="${l} série ${s + 1}">`).join('')}<label class="chk"><input type="checkbox" class="setchk" data-eid="${esc(safeId(e.id))}" data-s="${esc(s)}" ${r.done ? 'checked' : ''} aria-label="Série ${s + 1} concluída"><span></span></label></div>`;
  }
  const lib = exFor(e), lastTxt = lastLine(e, true), nv = (d && d.notes && d.notes[e.id]) || '';
  const multi = t === 'reps' || t === 'time';
  const tools = (t === 'interval' ? `<button class="btn small" data-act="ivStart" data-eid="${esc(safeId(e.id))}">Iniciar intervalos</button>` : '') + (t === 'time' && num(e.secs) ? `<button class="btn small secondary" data-act="timeStart" data-s="${esc(e.secs)}">Cronômetro ${esc(e.secs)}s</button>` : '') + (multi ? `<button class="btn small ghost" data-act="addSet" data-eid="${esc(safeId(e.id))}">+ série</button>${rows > 1 ? `<button class="btn small ghost" data-act="rmSet" data-eid="${esc(safeId(e.id))}">− série</button>` : ''}` : '');
  box.innerHTML = `<div class="guided exercise current" data-eid="${esc(safeId(e.id))}">${head}
    <button class="guided-photo" data-act="demo" data-eid="${esc(safeId(e.id))}" aria-label="Ver demonstração de ${esc(e.name)}">${e.video ? thumbHTML(e) : lib ? demoHTML(lib) : '<span class="guided-nophoto">Ver demonstração</span>'}</button>
    <div class="guided-info"><span class="gtag now">AGORA</span>${e.extra ? '<span class="gtag">EXTRA</span>' : ''}${e.group ? `<span class="gtag">${esc(e.group)}</span>` : ''}<h3>${esc(e.name)}</h3><p class="exsum">${esc(E.exSummary(e))}</p>${e.note ? `<p class="obs">${esc(e.note)}</p>` : ''}${lastTxt ? `<p class="last">${esc(lastTxt)}</p>` : ''}</div>
    <div class="sets"><div class="sethead c${cols.length}"><span>#</span>${cols.map(c => `<span>${c[1]}</span>`).join('')}<span>OK</span></div>${rh}${tools ? `<div class="set-actions">${tools}</div>` : ''}</div>
    <button class="btn block guided-done-btn" data-act="guidedDone" data-eid="${esc(safeId(e.id))}" data-s="${esc(nextSet)}">✓ Concluir série ${nextSet + 1} de ${rows}</button>
    <div class="guided-nav"><button class="btn secondary" data-act="guidedPrev" ${i <= 0 ? 'disabled' : ''}>← Anterior</button><button class="btn secondary" data-act="guidedNext" ${i >= list.length - 1 ? 'disabled' : ''}>Pular →</button></div>
    <details class="note" ${nv ? 'open' : ''}><summary>Anotação deste exercício${nv ? ' ·' : ''}</summary><textarea class="wide-input" data-exnote="${esc(safeId(e.id))}" placeholder="Ex.: sentei o banco no 4, senti o ombro…">${esc(nv)}</textarea></details>
  </div>`;
}
function renderWorkouts() {
  const self = subj.self, edit = subj.canEdit, days = subj.plan.days; setSelDefault(); const day = curDay(), extra = isExtraDay();
  $('wTitle').textContent = self ? 'Meus treinos' : 'Treinos do aluno'; $('wEyebrow').textContent = self ? 'Planejamento' : 'Ficha do aluno';
  $('wSub').textContent = extra
    ? 'Treino extra avulso de hoje: monte na hora, registre as cargas e conclua. Conta para a evolução e não muda o seu plano.'
    : self ? (edit ? 'Monte a sua ficha e marque cada série ao terminar — o descanso começa sozinho. O dia vinculado é só uma sugestão: faça qualquer treino hoje.' : 'Marque cada série ao terminar — o descanso começa sozinho. O dia vinculado é só uma sugestão: faça qualquer treino hoje.') : 'Monte a ficha. O aluno vê as alterações na hora.';
  const extraDraft = self ? S().drafts[extraSelToday()] : null;
  $('workoutPills').innerHTML = days.map(d => `<button class="pill ${d.id === sel ? 'active' : ''}" data-act="selDay" data-id="${esc(safeId(d.id))}">${esc(planDayLabel(d))}</button>`).join('')
    + (self && extraDraft ? `<button class="pill ${extra ? 'active' : ''}" data-act="selDay" data-id="${esc(safeId(extraSelToday()))}">${esc(extraDraft.extraName || defaultExtraName())}</button>` : '')
    + (edit && !extra ? `<button class="pill" data-act="newDay">＋ Novo dia</button>` : '')
    + (self && !extraDraft ? `<button class="pill" data-act="extraToday">＋ Treino extra de hoje</button>` : '');
  $('workoutHeading').textContent = day ? planDayLabel(day) : 'Treino'; $('wTools').classList.toggle('hidden', !edit || extra);
  const addBtn = $('addExBtn');
  addBtn.classList.toggle('hidden', !day || (!edit && !extra));
  addBtn.dataset.act = extra ? 'extraAdd' : 'addExMenu';
  addBtn.textContent = extra ? '+ Exercício' : '+ Exercício';
  $('dayMenuBtn').classList.toggle('hidden', !day || (!edit && !extra));
  $('wp').classList.toggle('hidden', !self || !day); $('wFooter').classList.toggle('hidden', !self || !day);
  if ($('wExtraBtn')) $('wExtraBtn').textContent = extra ? '+ Exercício no treino extra' : '+ Exercício extra (só neste treino)';
  if (!day) { if ($('guidedBox')) $('guidedBox').innerHTML = ''; $('exerciseList').classList.remove('hidden'); $('exerciseList').innerHTML = `<div class="empty">${edit ? 'Nenhum dia de treino ainda. Toque em “＋ Novo dia”, use um modelo ou cole um treino pronto.' : 'Seu professor ainda não montou o seu treino. Você pode montar um treino extra só para hoje.'}</div>`; return }
  const d = S().drafts[sel] || { sets: {}, notes: {} };
  $('sessNote').value = d.note || '';
  const exList = allEx();
  const curIdx = self ? exList.findIndex(e => { const n = nSets(e), a = d.sets[e.id] || []; return !(n > 0 && a.length >= n && a.slice(0, n).every(x => x.done)) }) : -1;
  $('exerciseList').innerHTML = exList.map((e, i) => {
    const t = E.typeOf(e), lastTxt = lastLine(e, self);
    const head = `<div class="ex-head"><button class="thumb" data-act="demo" data-eid="${esc(safeId(e.id))}" aria-label="Ver demonstração">${thumbHTML(e)}</button><div class="ex-info"><h3>${i === curIdx ? '<span class="gtag now">AGORA</span>' : ''}${e.extra ? '<span class="gtag">EXTRA</span>' : ''}${e.group ? `<span class="gtag">${esc(e.group)}</span>` : ''}${i + 1}. ${esc(e.name)}</h3><p class="exsum">${esc(E.exSummary(e))}</p>${e.note ? `<p class="obs">${esc(e.note)}</p>` : ''}${lastTxt ? `<p class="last">${esc(lastTxt)}</p>` : ''}</div>${e.extra ? `${self ? `<button class="icon-btn" data-act="exMenu" data-eid="${esc(safeId(e.id))}" aria-label="Opções">${ic('more', 18)}</button>` : ''}<button class="icon-btn" data-act="rmExtra" data-eid="${esc(safeId(e.id))}" aria-label="Remover extra">×</button>` : edit ? `<button class="icon-btn" data-act="exMenu" data-eid="${esc(safeId(e.id))}" aria-label="Opções">${ic('more', 18)}</button>` : ''}</div>`;
    if (!self) return `<div class="exercise">${head}</div>`;
    const rows = nSets(e), arr = d.sets[e.id] || [], cols = COLS[t] || COLS.reps; let all = rows > 0, rh = '';
    let nextMarked = false;
    for (let s = 0; s < rows; s++) {
      const r = arr[s] || {}; if (!r.done) all = false;
      const isNext = i === curIdx && !r.done && !nextMarked; if (isNext) nextMarked = true;
      rh += `<div class="setrow c${cols.length} ${r.done ? 'on' : ''} ${isNext ? 'next' : ''}"><span class="sn">${s + 1}</span>${cols.map(([f, l, m]) => `<input class="setin" inputmode="${m}" data-eid="${esc(safeId(e.id))}" data-s="${esc(s)}" data-f="${esc(f)}" value="${esc(r[f] || '')}" placeholder="${esc(ph(e, f, s))}" aria-label="${l} série ${s + 1}">`).join('')}<label class="chk"><input type="checkbox" class="setchk" data-eid="${esc(safeId(e.id))}" data-s="${esc(s)}" ${r.done ? 'checked' : ''} aria-label="Série ${s + 1} concluída"><span></span></label></div>`;
    }
    const nv = (d.notes && d.notes[e.id]) || '', multi = t === 'reps' || t === 'time';
    const tools = (t === 'interval' ? `<button class="btn small" data-act="ivStart" data-eid="${esc(safeId(e.id))}">Iniciar intervalos</button>` : '') + (t === 'time' && num(e.secs) ? `<button class="btn small secondary" data-act="timeStart" data-s="${esc(e.secs)}">Cronômetro ${esc(e.secs)}s</button>` : '') + (multi ? `<button class="btn small ghost" data-act="addSet" data-eid="${esc(safeId(e.id))}">+ série</button>${rows > 1 ? `<button class="btn small ghost" data-act="rmSet" data-eid="${esc(safeId(e.id))}">− série</button>` : ''}` : '');
    return `<div class="exercise ${all ? 'done' : ''} ${i === curIdx ? 'current' : ''}" data-eid="${esc(safeId(e.id))}">${head}<div class="sets"><div class="sethead c${cols.length}"><span>#</span>${cols.map(c => `<span>${c[1]}</span>`).join('')}<span>OK</span></div>${rh}${tools ? `<div class="set-actions">${tools}</div>` : ''}</div><details class="note" ${nv ? 'open' : ''}><summary>Anotação deste exercício${nv ? ' ·' : ''}</summary><textarea class="wide-input" data-exnote="${esc(safeId(e.id))}" placeholder="Ex.: sentei o banco no 4, senti o ombro…">${esc(nv)}</textarea></details></div>`;
  }).join('') || `<div class="empty">${extra ? 'Nenhum exercício ainda. Toque em “+ Exercício” e escolha na biblioteca ou digite o nome.' : edit ? 'Nenhum exercício nesta ficha. Toque em “+ Exercício”.' : 'Esta ficha ainda não tem exercícios.'}</div>`;
  if (self && exList.length) { renderGuided(day, exList, d); $('exerciseList').classList.toggle('hidden', guidedOn) } else { if ($('guidedBox')) $('guidedBox').innerHTML = ''; $('exerciseList').classList.remove('hidden') }
  updateWP();
}
function updateWP() {
  if (page !== 'workouts' || !subj || !subj.self) return; const day = curDay(); if (!day) return;
  const d = S().drafts[sel]; let tot = 0, done = 0;
  allEx().forEach(e => { const n = nSets(e); tot += n; if (d && d.sets[e.id]) d.sets[e.id].forEach((r, s) => { if (s < n && r.done) done++ }) });
  $('wpText').textContent = done + '/' + tot + ' séries'; $('wpBar').style.width = (tot ? done / tot * 100 : 0) + '%';
  const st = d && d.startedAt && keyOf(new Date(d.startedAt)) === todayKey() ? d.startedAt : null; if (st) { const sec = Math.floor((Date.now() - st) / 1000); $('wpTime').textContent = Math.floor(sec / 60) + ':' + pad(sec % 60) } else $('wpTime').textContent = 'ainda não iniciado';
}
setInterval(updateWP, 1000);
function touch() { const d = draftOf(); if (!d.startedAt || keyOf(new Date(d.startedAt)) !== todayKey()) d.startedAt = Date.now(); saveActiveWorkout(null, true); wake() }
function finishWorkout() {
  const day = curDay();
  if (!day) return;

  // Bloqueio: esta ficha do plano já foi concluída hoje? (o extra avulso
  // pode ser montado de novo e pode coexistir com a ficha do plano)
  if (!day.extraDay && isDayDone(day)) {
    openSheet(`<h2>Treino já concluído hoje</h2><p class="muted" style="font-size:13.5px;line-height:1.6">Você já concluiu <b>${esc(day.name)}</b> hoje, então esta ficha só libera de novo amanhã. Quer treinar mais? Escolha outro treino do plano ou monte um treino extra de hoje.</p><div class="footer-actions"><button class="btn" data-act="extraToday">+ Treino extra de hoje</button><button class="btn ghost" data-act="closeSheet">Entendi</button></div>`);
    return;
  }

  const d = S().drafts[sel];
  const entries = [];
  let vol = 0, total = 0, planned = 0;
  const prs = [];

  allEx().forEach(e => {
    const t = E.typeOf(e);
    if (!e.extra && !day.extraDay) planned += nSets(e); // extra: plan=0, não pune a aderência
    const rows = ((d && d.sets[e.id]) || []).filter(r => r.done || E.rowHasData(r));
    const sd = rows.map(r => ({ kg: num(r.kg), reps: num(r.reps), secs: num(r.secs), km: num(r.km), min: num(r.min), rounds: num(r.rounds) }));
    let best = { kg: 0, reps: 0 };
    if (t === 'reps') {
      sd.forEach(x => { if (x.kg > best.kg || (x.kg === best.kg && x.reps > best.reps)) best = x });
      sd.forEach(x => { vol += x.kg * x.reps });
    }
    total += sd.length;
    if (best.kg > 0) {
      const prev = maxLoadBefore(e.name, e.lib);
      if (prev > 0 && best.kg > prev) prs.push({ exercise: e.name, load: best.kg, prev });
    }
    entries.push({
      eid: e.id, exercise: e.name, lib: e.lib || '', extra: !!e.extra, type: t,
      load: best.kg || '', reps: best.reps || '', sets: String(sd.length || e.sets || ''),
      done: sd.length > 0, setsData: sd, note: (d && d.notes && d.notes[e.id]) || ''
    });
  });

  if (!total) {
    openSheet(`<h2>Ainda não dá para concluir</h2><p class="muted" style="font-size:13.5px;line-height:1.6">Marque ao menos uma série (ou preencha os campos) antes de concluir.</p><button class="btn block" data-act="closeSheet">Ok</button>`);
    return;
  }

  // Confirmação via sheet (substitui o comportamento direto)
  openSheet(`<h2>Concluir treino?</h2><p class="muted" style="font-size:13.5px;line-height:1.6">Você realmente deseja concluir <b>${esc(day.name)}</b>?<br><br>${day.extraDay ? 'Ele fica salvo no histórico e na evolução, <b>sem alterar o seu plano</b>. Depois, se quiser, você pode montar outro extra.' : 'Depois de concluir, <b>esta ficha só libera de novo amanhã</b> — mas você ainda pode fazer outro treino do plano ou um extra hoje.'} Confirma?</p><div class="footer-actions"><button class="btn" id="cfOk">Sim, concluir</button><button class="btn ghost" data-act="closeSheet">Cancelar</button></div>`);

  document.getElementById('cfOk').onclick = () => {
    closeSheet();
    doFinish(day, d, entries, vol, total, planned, prs);
  };
}

// Lógica real de finalização (chamada só após confirmar)
function doFinish(day, d, entries, vol, total, planned, prs) {
  const dur = d && d.startedAt && keyOf(new Date(d.startedAt)) === todayKey() ? Math.round((Date.now() - d.startedAt) / 1000) : 0;
  const sess = {
    date: new Date().toISOString(), day: todayKey(), name: day.name,
    duration: dur, volume: Math.round(vol), sets: total, plan: planned, prs,
    entries, note: (d && d.note) || ''
  };
  sess.id = newId();
  insertRows('sessions', [sessionToRow(subj.uid, clean(sess))]).catch(e => toast('Não foi possível salvar na nuvem agora.'));

  subj.sessions.push(sess);
  delete S().drafts[sel];
  clearActiveWorkout();
  if (day.extraDay) { sel = null; setSelDefault() }

  // Impede nova conclusão da mesma ficha do plano no mesmo dia
  // (treino extra não bloqueia nada)
  if (!day.extraDay) markDayDone(day);

  saveStateNow(); saveSummary(); releaseWake(); dismissTimer(); renderWorkouts();
  // Prévia da imagem deste treino (gerada na hora, sem salvar imagem);
  // concluir/limpar o treino ativo já aconteceu acima, nada trava aqui.
  F3.openWorkoutShare(sess, true).catch(() => toast('Treino concluído e salvo no histórico.'))
}
function viewSession(id) {
  const s = subj.sessions.find(x => x.id === id); if (!s) return;
  openSheet(`<h2>${esc(s.name)}</h2><p class="muted" style="font-size:12px">${new Date(s.date).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })}${s.duration ? ' · ' + Math.round(s.duration / 60) + ' min' : ''} · ${fmt(s.volume || 0, 0)} kg de volume</p>${(s.prs || []).map(p => `<div class="pr">Recorde: ${esc(p.exercise)} — ${fmt(p.load)} kg</div>`).join('')}${s.note ? `<div class="card"><div class="eyebrow">ANOTAÇÃO DO TREINO</div><p style="font-size:13.5px;line-height:1.6;margin-top:8px;white-space:pre-wrap">${esc(s.note)}</p></div>` : ''}<div class="stack">${s.entries.map(e => `<div class="meal-row"><div><strong>${e.done ? '✓' : '•'} ${esc(e.exercise)}${e.extra ? ' · extra' : ''}</strong><small>${e.setsData && e.setsData.length ? e.setsData.map(x => E.fmtRow(e.type || 'reps', x)).join(' · ') : (fmt(num(e.load)) + ' kg × ' + (e.reps || '—') + ' (' + e.sets + ' séries)')}${e.note ? '<br>“' + esc(e.note) + '”' : ''}</small></div></div>`).join('')}</div><button class="btn secondary block" data-act="workoutShare" data-id="${esc(s.id)}">Gerar imagem deste treino</button>${subj.self ? `<button class="btn danger block" data-act="delSession" data-id="${esc(s.id)}">Excluir este treino</button>` : ''}<button class="btn ghost block" data-act="closeSheet">Fechar</button>`);
}

/* ---- edição da ficha (professor/admin) ---- */
function exMenu(eid) {
  const d = curDay(), e = findEx(eid); if (!e) return;
  if (e.extra) { // exercício avulso (extra na ficha ou treino extra): não mexe no plano
    openSheet(`<h2>${esc(e.name)}</h2><button class="menu-btn" data-act="demo" data-eid="${esc(safeId(eid))}">Ver demonstração</button><button class="menu-btn" data-act="editEx" data-eid="${esc(safeId(eid))}">Editar exercício (tipo, séries, vídeo, observação)</button><button class="menu-btn" data-act="rmExtra" data-eid="${esc(safeId(eid))}" style="color:var(--mut)">Remover deste treino</button>`);
    return;
  }
  const i = d.exercises.findIndex(x => x.id === eid), n = d.exercises.length;
  openSheet(`<h2>${esc(e.name)}</h2><button class="menu-btn" data-act="demo" data-eid="${esc(safeId(eid))}">Ver demonstração</button><button class="menu-btn" data-act="pickSwap" data-eid="${esc(safeId(eid))}">Trocar demonstração</button><button class="menu-btn" data-act="editEx" data-eid="${esc(safeId(eid))}">Editar exercício (tipo, séries, vídeo, observação)</button>${i > 0 ? `<button class="menu-btn" data-act="moveEx" data-eid="${esc(safeId(eid))}" data-d="-1">Mover para cima</button>` : ''}${i < n - 1 ? `<button class="menu-btn" data-act="moveEx" data-eid="${esc(safeId(eid))}" data-d="1">Mover para baixo</button>` : ''}<button class="menu-btn" data-act="delEx" data-eid="${esc(safeId(eid))}" style="color:var(--mut)">Remover da ficha</button>`);
}
function pickSheet(mode, eid) {
  pick = { mode, eid }; openSheet(`<h2>${mode === 'add' ? 'Adicionar da biblioteca' : mode === 'extra' ? 'Exercício extra' : 'Trocar demonstração'}</h2><p class="muted" style="font-size:12.5px">Busque em português ou inglês.</p><input id="pickQ" class="wide-input" type="search" value="${esc(mode === 'swap' ? findEx(eid).name : '')}" placeholder="Ex.: supino inclinado" autocomplete="off"><div id="pickRes" class="stack"></div>${mode === 'swap' ? `<button class="btn ghost block" data-act="unlink" data-eid="${esc(eid)}">Sem demonstração</button>` : ''}`); renderPick();
}
let pick = { mode: 'add', eid: null };
function addExtra(ex) { const d = draftOf(); (d.extras || (d.extras = [])).push({ ...ex, extra: true }); touch(); saveState(); closeSheet(); renderWorkouts(); toast('Exercício extra: vale só para este treino.') }
function addPicked(ex) { if (pick.mode === 'extra' || isExtraDay()) { addExtra(ex); return } curDay().exercises.push(ex); savePlan(); closeSheet(); renderWorkouts(); toast('Adicionado — ajuste séries e reps em ⋯') }
function renderPick() {
  const box = $('pickRes'); if (!box) return; const q = $('pickQ').value.trim(), mine = pick.mode !== 'swap' ? F.customMatches(q) : [];
  const mineHTML = mine.length ? `<div class="eyebrow">MEUS EXERCÍCIOS</div>` + mine.map(i => `<div class="pick-row"><div class="pth"><span>${i.video ? '▶' : '★'}</span></div><div><strong>${esc(i.name)}</strong><small>${esc(E.TYPES[i.type || 'reps'].split(' (')[0])}${i.video ? ' · com vídeo' : ''}</small></div><button class="btn small" data-act="usePickCustom" data-id="${esc(i.id)}">Adicionar</button></div>`).join('') + '<div class="eyebrow" style="margin-top:6px">BIBLIOTECA</div>' : '';
  if (X.state !== 'ok') { box.innerHTML = mineHTML + `<div class="empty">${X.state === 'error' ? 'Não foi possível carregar a biblioteca. Verifique a internet.' : 'Carregando biblioteca…'}</div>`; if (X.state !== 'loading') loadDB(renderPick); return }
  const r = (q ? searchDB(q, false) : X.DB).slice(0, 20);
  box.innerHTML = mineHTML + (r.map(e => `<div class="pick-row"><div class="pth">${demoHTML(e, 'sm')}</div><div><strong>${esc(exName(e))}</strong><small>${esc(e.primaryMuscles.map(mus).join(', '))} · ${esc(eqp(e.equipment))}</small></div><button class="btn small" data-act="usePick" data-id="${esc(e.id)}">${pick.mode !== 'swap' ? 'Adicionar' : 'Usar'}</button></div>`).join('') || '<div class="empty">Nenhum resultado. Tente outro termo.</div>');
}
// Formulário da ficha: nome livre (ex.: "Treino A") + dia da semana vinculado.
// wd: 'auto' (pelo nome), 'none' (sem dia fixo) ou 0-6. Sem wd = treino extra,
// que não tem vínculo (só renomeia).
function dayForm(title, val, act, wd) {
  const opts = wd === undefined ? '' : `<div class="field"><label>DIA DA SEMANA VINCULADO</label><select id="dWeekday" class="sel"><option value="auto" ${wd === 'auto' ? 'selected' : ''}>Automático pelo nome</option><option value="none" ${wd === 'none' ? 'selected' : ''}>Sem dia fixo</option>${[1, 2, 3, 4, 5, 6, 0].map(i => `<option value="${esc(i)}" ${wd === i ? 'selected' : ''}>${WD_LABEL[i]}</option>`).join('')}</select><p class="muted" style="font-size:12px;line-height:1.5;margin-top:7px">É esse dia que faz a ficha ser a sugestão do aluno (ex.: “Treino A” toda segunda). O nome pode ser qualquer um — e a sugestão nunca trava: dá para fazer qualquer treino em qualquer dia.</p></div>`;
  openSheet(`<h2>${title}</h2><div class="field"><label>NOME DO TREINO</label><input id="dName" class="wide-input" value="${esc(val)}" placeholder="Ex.: Treino A · Peito e tríceps"></div>${opts}<button class="btn block" data-act="${esc(act)}">Salvar</button>`);
  setTimeout(() => { const i = $('dName'); if (i) { i.focus(); i.select() } }, 60);
}
// Lê o seletor: 'auto' resolve pelo nome, 'none' vira null, número vira 0-6.
const readWeekday = name => { const el = $('dWeekday'); if (!el) return undefined; return el.value === 'auto' ? weekdayFromName(name) : el.value === 'none' ? null : +el.value };

/* ---- detalhe do exercício (biblioteca) ---- */
let trCache = {}; try { trCache = JSON.parse(localStorage.getItem('aresTr') || '{}') } catch { }
const favs = () => { try { return JSON.parse(localStorage.getItem('aresFavs') || '[]') } catch { return [] } };
const setFavs = a => { try { localStorage.setItem('aresFavs', JSON.stringify(a)) } catch { } };
async function autoTranslate(texts) {
  try {
    if (!('Translator' in self)) return null; const o = { sourceLanguage: 'en', targetLanguage: 'pt' };
    if ((await Translator.availability(o)) === 'unavailable') return null; const t = await Translator.create(o); const out = []; for (const s of texts) out.push(await t.translate(s)); return out;
  } catch { return null }
}
function instrHTML(e) {
  const pt = hasPT(e) ? exInstr(e) : trCache[e.id];
  if (pt) return `<h3>Como executar</h3><ol>${pt.map(t => `<li>${esc(t)}</li>`).join('')}</ol>`;
  if (!e.instructions.length) return '';
  return `<h3>Como executar</h3><ol>${e.instructions.map(t => `<li>${esc(t)}</li>`).join('')}</ol><button class="btn secondary block" data-act="translate" data-id="${esc(e.id)}">Traduzir para português</button><p class="notice">Este texto ainda está em inglês. O botão traduz neste aparelho.</p>`;
}
function detailSheet(id, eid) {
  const e = X.MAP[id]; if (!e) return; const fav = favs().includes(id);
  const tags = [LV[e.level], CAT[e.category], eqp(e.equipment), e.mechanic && (e.mechanic === 'compound' ? 'Composto' : 'Isolado'), e.force && FORCE[e.force]].filter(Boolean);
  openSheet(`${demoHTML(e)}<div class="row"><h2>${esc(exName(e))}</h2><button class="icon-btn" data-act="fav" data-id="${esc(id)}" aria-label="Favoritar">${fav ? '★' : '☆'}</button></div>${normalize(exName(e)) !== normalize(e.name) ? `<p class="muted" style="font-size:12px;margin-top:-6px">Nome original: ${esc(e.name)}</p>` : ''}<div class="tags">${tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div><div class="kv"><b>Principal:</b> ${esc(e.primaryMuscles.map(mus).join(', ') || '—')}<br><b>Secundários:</b> ${esc(e.secondaryMuscles.map(mus).join(', ') || '—')}</div>${eid && subj && subj.canEdit ? `<button class="btn secondary block" data-act="pickSwap" data-eid="${esc(eid)}">Trocar demonstração</button>` : ''}<div id="instrBox" class="stack">${instrHTML(e)}</div><button class="btn ghost block" data-act="closeSheet">Fechar</button>`);
}

/* ============ biblioteca ============ */
const lib = { q: '', muscle: '', equip: '', level: '', favs: false, shown: 24 }; let libBuilt = false;
function enterLibrary() { const m = me.role !== 'aluno'; $('libSeg').classList.toggle('hidden', !m); if (!m) { $('libDb').classList.remove('hidden'); $('myLib').classList.add('hidden') } else if (!$('myLib').classList.contains('hidden')) F.renderMyLib(); if (X.state === 'idle' || X.state === 'error') loadDB(() => { buildLibUI(); renderLibResults(); paintLibStatus() }); buildLibUI(); paintLibStatus(); renderLibResults() }
function buildLibUI() {
  if (libBuilt || !X.DB.length) return; libBuilt = true;
  $('libChips').innerHTML = MUSCLE_CHIPS.map(([v, l]) => `<button class="chip ${v === lib.muscle ? 'active' : ''}" data-act="libMuscle" data-v="${esc(v)}">${l}</button>`).join('');
  const eqs = [...new Set(X.DB.map(e => e.equipment || 'other'))].sort((a, b) => eqp(a).localeCompare(eqp(b)));
  $('libEquip').innerHTML = '<option value="">Todos equipamentos</option>' + eqs.map(v => `<option value="${esc(v)}">${esc(eqp(v))}</option>`).join('');
  $('libLevel').innerHTML = '<option value="">Todos níveis</option>' + Object.keys(LV).map(v => `<option value="${esc(v)}">${LV[v]}</option>`).join('');
}
function libFiltered() {
  let a = X.DB;
  if (lib.muscle) { const ms = lib.muscle.split('|'); a = a.filter(e => e.primaryMuscles.some(m => ms.includes(m))) }
  if (lib.equip) a = a.filter(e => (e.equipment || 'other') === lib.equip); if (lib.level) a = a.filter(e => e.level === lib.level);
  if (lib.favs) { const f = favs(); a = a.filter(e => f.includes(e.id)) }
  if (lib.q.trim()) { const g = toGroups(lib.q); if (g.length) a = a.map(e => ({ e, s: scoreEx(e, g) })).filter(x => x.s.nm + x.s.hm === g.length).sort((x, y) => rank(y.e, y.s) - rank(x.e, x.s)).map(x => x.e) }
  return a;
}
function paintLibStatus() { const s = $('libStatus'); if (!s) return; s.innerHTML = X.state === 'loading' ? '<div class="empty">Carregando biblioteca de exercícios…</div>' : X.state === 'error' ? '<div class="empty">Não foi possível carregar a biblioteca (precisa de internet na primeira vez).<br><br><button class="btn small" data-act="retryDB">Tentar novamente</button></div>' : '' }
function renderLibResults() {
  if (X.state !== 'ok') { $('libGrid').innerHTML = ''; $('libCount').textContent = ''; $('libMore').classList.add('hidden'); return }
  const a = libFiltered(), show = a.slice(0, lib.shown), f = favs();
  $('libCount').textContent = a.length + ' exercício' + (a.length === 1 ? '' : 's');
  $('libGrid').innerHTML = show.map(e => `<button class="lib-card" data-act="openEx" data-id="${esc(e.id)}">${demoHTML(e)}${f.includes(e.id) ? '<span class="star">★</span>' : ''}<div><strong>${esc(exName(e))}</strong><small>${esc(e.primaryMuscles.map(mus).join(', '))} · ${esc(eqp(e.equipment))}</small></div></button>`).join('') || '<div class="empty" style="grid-column:1/-1">Nenhum exercício encontrado com esses filtros.</div>';
  $('libMore').classList.toggle('hidden', a.length <= lib.shown); $('libFav').classList.toggle('active', lib.favs); $('libFav').textContent = (lib.favs ? '★' : '☆') + ' Favoritos';
}

/* ============ evolução ============ */
const renderProgress = () => EV.renderProgress();
async function importData(x) {
  const have = new Set(subj.sessions.map(s => s.date)), fresh = (x.sessions || []).filter(s => s && s.date && Array.isArray(s.entries) && !have.has(s.date));
  for (let i = 0; i < fresh.length; i += 400) { const rows = fresh.slice(i, i + 400).map(s => { const o = clean({ ...s, id: newId() }); subj.sessions.push(o); return sessionToRow(subj.uid, o) }); await insertRows('sessions', rows) }
  subj.sessions.sort((a, b) => a.date.localeCompare(b.date)); const ws = S().weights;
  (x.weights || []).forEach(w => { if (w && w.date && Number(w.weight) && !ws.some(q => q.date === w.date)) ws.push({ date: w.date, weight: Number(w.weight) }) }); ws.sort((a, b) => a.date.localeCompare(b.date));
  const ms = S().measures || (S().measures = []); (x.measures || []).forEach(m => { if (m && m.date && !ms.some(q => q.date === m.date)) ms.push(m) }); ms.sort((a, b) => a.date.localeCompare(b.date));
  saveStateNow(); return fresh.length;
}

/* ============ dieta ============ */
const mealsSorted = () => subj.diet.meals.slice().sort((a, b) => String(a.time || '99').localeCompare(String(b.time || '99')));
const MACROS = [['kcal', 'kcal', ''], ['protein', 'proteína', 'g'], ['carbs', 'carboidrato', 'g'], ['fat', 'gordura', 'g']];
const mealMacros = m => { const x = (m && m.macros) || {}; return { kcal: num(x.kcal), protein: num(x.protein), carbs: num(x.carbs), fat: num(x.fat) } };
const macrosTxt = x => MACROS.filter(([k]) => x[k] > 0).map(([k, l, u]) => fmt(x[k], 0) + (u ? ' ' + u : '') + ' ' + l).join(' · ');
const sumMacros = list => list.reduce((t, m) => { const x = mealMacros(m); MACROS.forEach(([k]) => { t[k] += x[k] }); return t }, { kcal: 0, protein: 0, carbs: 0, fat: 0 });
/* Regra de contagem (Fase 1 — Dieta de hoje):
   proteína/macros do dia = macros das refeições marcadas como feitas
   + proteína dos registros extras (foods de hoje / proteinLog de dias passados).
   Registro rápido e "registrar alimento" são extras: não duplicam a refeição marcada. */
const dietGoals = () => { const g = (subj.diet && subj.diet.macros) || {}; return { kcal: num(g.kcal), protein: proteinGoal(), carbs: num(g.carbs), fat: num(g.fat) } };
const doneIdsOn = k => ((S().mealsDone || {})[k] || []);
function macrosOn(k) {
  const done = doneIdsOn(k), t = sumMacros(subj.diet.meals.filter(m => done.includes(m.id)));
  t.protein += k === todayKey() ? foodTotal() : num((S().proteinLog || {})[k]);
  return t;
}
function proteinTodayTotal() { return Math.round(macrosOn(todayKey()).protein * 10) / 10 }
const waterToday = () => num((S().waterLog || {})[todayKey()]);
const waterGoalMl = () => num(S().waterGoal) || 2000;
const pctOf = (v, g) => g > 0 ? Math.round(v / g * 100) : 0;
function macroBar(label, v, goal, unit) {
  const pct = pctOf(v, goal), w = goal > 0 ? Math.min(100, pct) : (v > 0 ? 100 : 0);
  const state = !goal ? '' : pct > 105 ? 'acima da meta' : pct >= 90 ? 'na meta ✓' : 'faltam ' + fmt(goal - v, 0) + unit;
  return `<div class="dmacro"><div class="dmacro-top"><span>${label}</span><strong>${fmt(v, 0)}${unit}${goal ? ' <small>/ ' + fmt(goal, 0) + unit + ' · ' + pct + '%</small>' : ''}</strong></div><div class="dbar${pct > 105 ? ' over' : ''}"><i style="width:${w}%"></i></div>${state ? `<div class="dmacro-state">${state}</div>` : ''}</div>`;
}
function dietTodayHTML(self, edit) {
  const D = subj.diet, tk = todayKey(), done = doneIdsOn(tk), goals = dietGoals();
  const planned = sumMacros(D.meals), eaten = macrosOn(tk);
  const kcalGoal = goals.kcal || planned.kcal, kcalPct = pctOf(eaten.kcal, kcalGoal);
  const C = 2 * Math.PI * 52, off = C * (1 - Math.min(100, kcalPct) / 100);
  const ringLabel = goals.kcal ? 'de ' + fmt(goals.kcal, 0) + ' kcal' : planned.kcal ? 'de ' + fmt(planned.kcal, 0) + ' kcal planejadas' : 'sem meta de calorias';
  const ringSub = goals.kcal ? (eaten.kcal >= goals.kcal ? 'meta do dia batida ✓' : 'faltam ' + fmt(goals.kcal - eaten.kcal, 0) + ' kcal') : planned.kcal ? done.length + ' de ' + D.meals.length + ' refeições feitas' : (edit ? 'Defina uma meta em “Meta e orientações”.' : 'Peça ao professor para definir sua meta.');
  let h = `<div class="card diet-today"><div class="eyebrow">HOJE</div><div class="diet-ring-row">
    <div class="dring" role="img" aria-label="${fmt(eaten.kcal, 0)} de ${fmt(kcalGoal, 0)} calorias"><svg viewBox="0 0 120 120"><circle class="dring-bg" cx="60" cy="60" r="52"/><circle class="dring-fg" cx="60" cy="60" r="52" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"/></svg><div class="dring-center"><strong>${fmt(eaten.kcal, 0)}</strong><small>kcal</small></div></div>
    <div class="dring-side"><div class="dring-goal">${ringLabel}</div><div class="muted" style="font-size:13px;line-height:1.5">${ringSub}</div>
    ${planned.kcal && goals.kcal ? `<div class="muted" style="font-size:12px">Planejado nas refeições: ${fmt(planned.kcal, 0)} kcal</div>` : ''}</div></div>
    <div class="dmacros">${macroBar('Proteína', eaten.protein, goals.protein, 'g')}${macroBar('Carboidrato', eaten.carbs, goals.carbs, 'g')}${macroBar('Gordura', eaten.fat, goals.fat, 'g')}</div>
    <p class="diet-rule">Conta assim: refeições marcadas + registros extras de proteína. Sem duplicar.</p></div>`;
  // próxima refeição
  const sorted = mealsSorted(), pending = sorted.filter(m => !done.includes(m.id));
  if (sorted.length && !pending.length) h += `<div class="card diet-next done-all"><div class="eyebrow">REFEIÇÕES DE HOJE</div><h3>Todas feitas ✓</h3><p class="muted" style="font-size:13.5px;line-height:1.55">Dia fechado. Descansa e hidrata.</p></div>`;
  else if (pending.length) {
    const now = new Date(), hm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    const next = pending.find(m => String(m.time || '99') >= hm) || pending[0];
    const late = String(next.time || '') && String(next.time) < hm;
    h += `<div class="card diet-next"><div class="eyebrow">${late ? 'REFEIÇÃO PENDENTE' : 'PRÓXIMA REFEIÇÃO'}${next.time ? ' · ' + esc(next.time) : ''}</div><h3>${esc(next.name)}</h3>
      <ul>${(next.items || []).map(i => `<li>${esc(i)}</li>`).join('')}</ul>
      ${macrosTxt(mealMacros(next)) ? `<div class="note">${macrosTxt(mealMacros(next))}</div>` : ''}${next.note ? `<div class="note">${esc(next.note)}</div>` : ''}
      ${self ? `<button class="btn block diet-bigbtn" data-act="mealDone" data-id="${esc(safeId(next.id))}">Marcar como feita ✓</button>` : `<div class="muted" style="font-size:13px">Ainda não marcada pelo aluno.</div>`}</div>`;
  }
  // registro rápido (só o próprio aluno/solo)
  if (self) {
    const w = waterToday(), wg = waterGoalMl(), cups = Math.round(w / 250), goalCups = Math.max(1, Math.round(wg / 250));
    h += `<div class="card stack diet-quick"><h3 class="section-title">Registro rápido</h3>
      <div class="eyebrow">PROTEÍNA EXTRA (FORA DAS REFEIÇÕES)</div>
      <div class="quick-row"><button class="btn secondary" data-act="quickProtein" data-g="10">+10g</button><button class="btn secondary" data-act="quickProtein" data-g="20">+20g</button><button class="btn secondary" data-act="quickProtein" data-g="30">+30g</button><button class="btn ghost" data-act="undoProtein" ${S().foods.length ? '' : 'disabled'}>Desfazer</button></div>
      <div class="eyebrow" style="margin-top:6px">ÁGUA · ${fmt(w, 0)} ml de ${fmt(wg, 0)} ml</div>
      <div class="water-row"><button class="btn secondary water-btn" data-act="waterMinus" aria-label="Tirar um copo">−</button><div class="water-cups" aria-label="${cups} de ${goalCups} copos">${Array.from({ length: goalCups }, (_, i) => `<i class="${i < cups ? 'on' : ''}"></i>`).join('')}</div><button class="btn water-btn" data-act="waterPlus" aria-label="Adicionar um copo de 250 ml">+ copo</button></div>
      <button class="linkbtn" data-act="waterGoal">Ajustar meta de água</button></div>`;
  } else {
    h += `<div class="card stack"><h3 class="section-title">Registro do aluno hoje</h3><div class="muted" style="font-size:13.5px;line-height:1.7">Refeições marcadas: <b style="color:var(--text)">${done.length} de ${D.meals.length}</b> · Proteína: <b style="color:var(--text)">${fmt(eaten.protein, 0)} g</b> de ${fmt(goals.protein, 0)} g · Água: <b style="color:var(--text)">${fmt(waterToday(), 0)} ml</b> de ${fmt(waterGoalMl(), 0)} ml</div></div>`;
  }
  // adesão 7 dias
  const L = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'], days = [];
  for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); const k = keyOf(d); const md = doneIdsOn(k).filter(id => D.meals.some(m => m.id === id)).length; const pr = macrosOn(k).protein; days.push({ k, letter: L[d.getDay()], md, total: D.meals.length, pct: pctOf(pr, goals.protein), today: k === tk }) }
  h += `<div class="card stack diet-week"><div class="row"><h3 class="section-title">Últimos 7 dias</h3><span class="muted" style="font-size:12px">refeições · proteína</span></div>
    <div class="dweek">${days.map(d => `<div class="dweek-day${d.today ? ' today' : ''}"><span>${d.letter}</span><div class="dweek-bar"><i style="height:${Math.max(4, Math.min(100, d.pct))}%"></i></div><strong>${d.total ? d.md + '/' + d.total : '—'}</strong><small>${d.pct ? d.pct + '%' : ''}</small></div>`).join('')}</div>
    <p class="diet-rule">Barra = proteína do dia vs meta. Dias passados usam a dieta atual como referência.</p></div>`;
  return h;
}
function renderDiet() {
  const self = subj.self, edit = subj.canEdit, D = subj.diet, tk = todayKey(), done = doneIdsOn(tk);
  $('dTitle').textContent = self ? 'Minha dieta' : 'Dieta do aluno'; $('dEyebrow').textContent = self ? 'Combustível para treinar' : 'Plano alimentar';
  $('dSub').textContent = self ? (edit ? 'Veja o dia, marque as refeições e registre proteína e água.' : 'Marque as refeições feitas e acompanhe suas metas do dia.') : 'Resumo do dia do aluno e edição da dieta. Ele vê na hora.';
  let h = dietTodayHTML(self, edit);
  if (D.guidance) h += `<div class="card stack"><div class="eyebrow">${self && edit ? 'ORIENTAÇÕES' : 'ORIENTAÇÕES DO PROFESSOR'}</div><p style="font-size:13.5px;line-height:1.65;white-space:pre-wrap">${esc(D.guidance)}</p></div>`;
  h += `<div class="footer-actions">${edit ? `<button class="btn small secondary" data-act="addMeal">+ Refeição</button><button class="btn small ghost" data-act="dietGoal">Meta e orientações</button><button class="btn small ghost" data-act="tplOpen" data-k="diet">Modelos</button>` : ''}<button class="btn small ghost" data-act="shopOpen">🛒 Lista de compras</button></div>`;
  h += `<div class="eyebrow" style="margin-top:4px">REFEIÇÕES DO DIA</div>`;
  h += mealsSorted().map(m => `<div class="card mealcard ${done.includes(m.id) ? 'done' : ''}"><div class="top"><div><div class="mtime">${esc(m.time || '')}</div><h3>${esc(m.name)}</h3></div><div style="display:flex;gap:8px;align-items:center">${self ? `<button class="btn small meal-check ${done.includes(m.id) ? 'secondary' : ''}" data-act="mealDone" data-id="${esc(safeId(m.id))}" aria-label="${done.includes(m.id) ? 'Desmarcar' : 'Marcar feita'}: ${esc(m.name)}">${done.includes(m.id) ? 'Feita ✓' : 'Feita?'}</button>` : `<span class="badge${done.includes(m.id) ? '' : ' off'}">${done.includes(m.id) ? 'Feita ✓' : 'Pendente'}</span>`}${edit ? `<div class="minirow"><button data-act="editMeal" data-id="${esc(safeId(m.id))}" aria-label="Editar">✎</button><button data-act="delMeal" data-id="${esc(safeId(m.id))}" aria-label="Remover">×</button></div>` : ''}</div></div><ul>${(m.items || []).map((i, ix) => { const sw = swapToday(m.id, ix); return `<li>${sw ? `<span><strong>${esc(sw)}</strong> <small class="swap-note">(troca de hoje · no lugar de ${esc(i)})</small></span>` : esc(i)}</li>` }).join('')}</ul>${macrosTxt(mealMacros(m)) ? `<div class="note">${macrosTxt(mealMacros(m))}</div>` : ''}${m.note ? `<div class="note">${esc(m.note)}</div>` : ''}${(m.items || []).length ? `<button class="btn small ghost swap-btn" data-act="swapOpen" data-id="${esc(safeId(m.id))}">⇄ Trocar alimento</button>` : ''}</div>`).join('');
  if (!D.meals.length) h += `<div class="empty">${edit ? 'Nenhuma refeição cadastrada. Toque em “+ Refeição” ou use um modelo.' : 'Seu professor ainda não montou a sua dieta.'}</div>`;
  $('dietPlan').innerHTML = h; $('dietTracker').classList.toggle('hidden', !self); if (self) renderTracker();
}
/* ============ trocas equivalentes + lista de compras (Fase 3) ============ */
// Troca "só de hoje" do aluno com personal: fica no aparelho, não altera a
// dieta do professor. Professor/admin/solo podem salvar a troca na dieta.
const swapKey = () => 'aresSwapToday:' + subj.uid + ':' + todayKey();
const swapMap = () => { try { return JSON.parse(localStorage.getItem(swapKey())) || {} } catch { return {} } };
const swapToday = (mealId, ix) => swapMap()[mealId + ':' + ix] || '';
let swapCtx = null; // { mealId, ix (-1 = manual), foodId, grams }
function swapSheet(mealId) {
  const m = subj.diet.meals.find(x => x.id === mealId); if (!m) return;
  swapCtx = { mealId, ix: -1, foodId: '', grams: 0 };
  const edit = subj.canEdit;
  openSheet(`<h2>Trocar alimento</h2><p class="muted" style="font-size:13px;line-height:1.55">${esc(m.name)} — escolha um item e veja equivalentes com a quantidade calculada. ${edit ? 'Você pode <b>salvar a troca na dieta</b>.' : 'A troca vale <b>só para hoje, neste aparelho</b> — a dieta do professor não muda.'} Valores médios, estimativa.</p>
  <div class="stack">${(m.items || []).map((i, ix) => { const p = FD.parseItem(i); return `<button class="urow swap-item" data-act="swapPick" data-ix="${ix}"><div class="uinfo"><strong>${esc(i)}</strong><small>${p.food ? esc(p.food.name) + ' · ≈ ' + p.grams + ' g · ' + FD.macrosOf(p.food, p.grams).p + ' g proteína · ' + FD.macrosOf(p.food, p.grams).kcal + ' kcal' : 'Não reconhecido na base — use a busca manual abaixo'}</small></div><span>⇄</span></button>` }).join('')}</div>
  <div class="eyebrow" style="margin-top:8px">OU DIGITE UM ALIMENTO</div>
  <div class="two"><div class="field"><label>ALIMENTO</label><select id="swFood" class="sel">${FD.FOODS.map(f => `<option value="${f.id}">${esc(f.name)}</option>`).join('')}</select></div>
  <div class="field"><label>QUANTIDADE (G)</label><input id="swGrams" class="wide-input" type="number" inputmode="numeric" min="5" max="2000" step="5" placeholder="Ex.: 150"></div></div>
  <button class="btn secondary block" data-act="swapManual">Ver equivalentes</button>
  <div id="swapResults" class="stack"></div>
  <button class="btn ghost block" data-act="closeSheet">Fechar</button>`);
}
function swapResultsHTML(food, grams) {
  const eqs = FD.equivalents(food, grams), base = FD.macrosOf(food, grams), edit = subj.canEdit;
  if (!eqs.length) return '<div class="empty">Sem equivalentes para essa quantidade.</div>';
  return `<div class="eyebrow">NO LUGAR DE ${esc(food.name.toUpperCase())} · ${grams} G (${base.p} G PROTEÍNA · ${base.kcal} KCAL)</div>
  <p class="diet-rule">Equivalentes mantendo ${food.group === 'protein' ? 'a proteína' : 'as calorias'} — quantidade já calculada:</p>` +
    eqs.map((e, i) => `<div class="swap-eq"><div class="uinfo"><strong>${esc(e.food.name)}</strong><small>${FD.qtyText(e)} · ${e.macros.p} g proteína · ${e.macros.kcal} kcal</small></div><button class="btn small ${edit ? '' : 'secondary'}" data-act="swapApply" data-i="${i}">${edit ? (swapCtx.ix >= 0 ? 'Salvar na dieta' : 'Adicionar à refeição') : (swapCtx.ix >= 0 ? 'Usar hoje' : 'Entendi')}</button></div>`).join('');
}
let swapEqs = [];
function paintSwap(food, grams) { swapEqs = FD.equivalents(food, grams); const box = $('swapResults'); if (box) box.innerHTML = swapResultsHTML(food, grams) }
const shopKey = () => 'aresShop:' + subj.uid;
const shopChecked = () => { try { return new Set(JSON.parse(localStorage.getItem(shopKey())) || []) } catch { return new Set() } };
function shopSheet() {
  const items = FD.shoppingList(subj.diet.meals), checked = shopChecked();
  openSheet(`<h2>Lista de compras</h2><p class="muted" style="font-size:13px;line-height:1.55">Gerada das refeições da dieta (quantidades por dia, estimativa). Marque o que já pegou — fica salvo neste aparelho.</p>
  <div class="stack" id="shopList">${items.map(i => `<button class="shop-item ${checked.has(i.key) ? 'on' : ''}" data-act="shopToggle" data-k="${esc(i.key)}" aria-pressed="${checked.has(i.key)}"><span class="shop-check">${checked.has(i.key) ? '☑' : '☐'}</span><span class="uinfo"><strong>${esc(i.label)}</strong><small>${esc(i.detail)}</small></span></button>`).join('') || '<div class="empty">A dieta ainda não tem refeições.</div>'}</div>
  <div class="footer-actions"><button class="btn secondary" data-act="shopCopy">Copiar lista</button><button class="btn" data-act="shopShare">Compartilhar</button></div>
  <button class="btn ghost block" data-act="shopClear">Desmarcar tudo</button>
  <button class="btn ghost block" data-act="closeSheet">Fechar</button>`);
}
const shopTextNow = () => FD.shoppingText(FD.shoppingList(subj.diet.meals), shopChecked());
function copyText(t, ok) {
  (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast(ok)).catch(() => toast('Não consegui copiar neste aparelho.'));
}

/* ============ painel de adesão 7 dias (professor/admin) ============ */
function adherenceHTML() {
  const D = subj.diet, goals = dietGoals(), st = S(), tk = todayKey();
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i); const k = keyOf(d);
    const md = doneIdsOn(k).filter(id => D.meals.some(m => m.id === id)).length;
    const pr = macrosOn(k).protein, water = num((st.waterLog || {})[k]);
    const cardio = (subj.acts || []).filter(a => a.day === k).reduce((t, a) => t + (num(a.secs) ? num(a.secs) / 60 : num(a.min)), 0);
    const treinos = subj.sessions.filter(s => s.day === k).length;
    days.push({ k, md, pr, water, cardio, treinos, any: md > 0 || pr > 0 || water > 0 || cardio > 0 || treinos > 0 });
  }
  const sum = f => days.reduce((t, d) => t + f(d), 0);
  const mealsPossible = D.meals.length * 7, mealsDone = sum(d => d.md);
  const proteinDays = days.filter(d => goals.protein && d.pr >= goals.protein * 0.9).length;
  const waterAvg = Math.round(sum(d => d.water) / 7), cardioMin = Math.round(sum(d => d.cardio));
  const rx = (D.macros || {}).cardioRx, cardioGoal = (rx && num(rx.min)) || num(st.cardioGoalMin) || 150;
  const treinos = sum(d => d.treinos);
  let silent = 0; for (let i = days.length - 1; i >= 0 && !days[i].any; i--) silent++;
  const row = (label, val, sub) => `<div class="adh-row"><span>${label}</span><strong>${val}</strong><small>${sub}</small></div>`;
  return `<div class="card stack adh"><div class="row"><h3 class="section-title">Adesão · últimos 7 dias</h3>${silent >= 3 ? `<span class="badge warn">Sem registros há ${silent} dias</span>` : '<span class="badge">Registrando</span>'}</div>
  ${silent >= 3 ? `<p class="muted" style="font-size:13px;line-height:1.55">Nada registrado nos últimos ${silent} dias (refeição, proteína, água, cardio ou treino). Vale um recado para saber se está tudo bem.</p>` : ''}
  <div class="adh-grid">
  ${row('Refeições marcadas', mealsPossible ? mealsDone + '/' + mealsPossible : '—', mealsPossible ? Math.round(mealsDone / mealsPossible * 100) + '% da dieta' : 'sem dieta montada')}
  ${row('Proteína na meta', proteinDays + '/7 dias', 'meta ' + fmt(goals.protein, 0) + ' g/dia')}
  ${row('Água (média/dia)', fmt(waterAvg, 0) + ' ml', 'meta ' + fmt(waterGoalMl(), 0) + ' ml')}
  ${row('Cardio na semana', cardioMin + ' min', 'meta ' + cardioGoal + ' min' + (rx ? ' (prescrita)' : '') + ' · ' + Math.min(999, Math.round(cardioMin / cardioGoal * 100)) + '%')}
  ${row('Treinos feitos', treinos, 'nos últimos 7 dias')}
  </div>
  <div class="adh-days">${days.map(d => `<span class="${d.any ? 'on' : ''}${d.k === tk ? ' today' : ''}" title="${d.k}">${'DSTQQSS'[parseKey(d.k).getDay()]}</span>`).join('')}</div>
  <p class="diet-rule">Bolinha cheia = dia com algum registro. Dias passados usam a dieta atual como referência.</p></div>`;
}
function renderTracker() {
  const st = S();
  if ($('proteinGoal')) { $('proteinGoal').value = st.proteinGoal; $('goalRow').classList.toggle('hidden', !!subj.diet.goal) }
  $('foodList').innerHTML = st.foods.map((f, i) => `<div class="meal-row"><div><strong>${esc(f.name)}</strong><small>${fmt(Number(f.protein))} g de proteína extra</small></div><button class="btn small ghost" data-act="rmFood" data-i="${esc(i)}" aria-label="Remover">×</button></div>`).join('') || '<div class="empty">Nenhum registro extra hoje. Use +10g/+20g/+30g ou adicione um alimento.</div>';
  $('recentChips').innerHTML = st.recentFoods.slice(0, 8).map((f, i) => `<button class="chip" data-act="recent" data-i="${esc(i)}">${esc(f.name)} · ${fmt(f.protein)}g</button>`).join(''); $('recentChips').classList.toggle('hidden', !st.recentFoods.length);
}
function mealSheet(id) {
  const m = id ? subj.diet.meals.find(x => x.id === id) : null;
  openSheet(`<h2>${m ? 'Editar refeição' : 'Nova refeição'}</h2><div class="two"><div class="field"><label>HORÁRIO</label><input id="mTime" class="wide-input" type="time" value="${esc(m ? m.time : '08:00')}"></div><div class="field"><label>NOME</label><input id="mName" class="wide-input" value="${esc(m ? m.name : '')}" placeholder="Ex.: Café da manhã"></div></div><div class="field"><label>ALIMENTOS (UM POR LINHA)</label><textarea id="mItems" class="wide-input" style="min-height:130px" placeholder="2 ovos mexidos&#10;1 fatia de pão integral&#10;1 banana">${esc(m ? (m.items || []).join('\n') : '')}</textarea></div><div class="field"><label>OBSERVAÇÃO (OPCIONAL)</label><input id="mNote" class="wide-input" value="${esc(m ? m.note || '' : '')}" placeholder="Ex.: pode trocar o pão por tapioca"></div><div class="eyebrow" style="margin:4px 0 8px">MACROS DA REFEIÇÃO (OPCIONAL)</div><div class="macro-grid">${MACROS.map(([k, l, u]) => `<div class="field"><label>${l.toUpperCase()}${u ? ' (' + u.toUpperCase() + ')' : ''}</label><input id="mMac_${k}" class="wide-input" type="number" inputmode="decimal" min="0" step="1" value="${esc(m && mealMacros(m)[k] ? mealMacros(m)[k] : '')}" placeholder="0"></div>`).join('')}</div><button class="btn block" data-act="saveMeal" data-id="${esc(safeId(m ? m.id : ''))}">Salvar refeição</button>`);
}

/* ============ professor / admin ============ */
const badge = u => u.active === false ? '<span class="badge off">Desativado</span>' : '<span class="badge">Ativo</span>';
let studentQ = '', studentFilter = 'todos'; // admin: 'personal' | 'solo' | 'todos'
function renderStudents() {
  const adm = me.role === 'admin';
  const personal = usersCache.filter(u => u.role === 'aluno');
  const solos = adm ? usersCache.filter(u => u.role === 'solo') : [];
  const list = adm ? [...personal, ...solos] : personal;
  const act = list.filter(u => u.active !== false).length;
  const actP = personal.filter(u => u.active !== false).length;
  const actS = solos.filter(u => u.active !== false).length;
  const tab = (k, label, n) => `<button class="${studentFilter === k ? 'on' : ''}" data-act="studentFilter" data-f="${esc(k)}">${label} (${n})</button>`;
  $('studentsBody').innerHTML = `<div><div class="eyebrow">${adm ? 'Visão geral' : 'Seus alunos'}</div><h2 class="page-title">Alunos</h2><p class="muted" style="font-size:13px">${adm ? 'Alunos com personal e alunos solo (treino próprio), separados. O acesso é liberado por você: não há cadastro aberto.' : 'Crie contas ou convide por link, monte treinos e dietas e acompanhe a evolução.'}</p></div>
  <div id="dash" class="stack">${adm
    ? `<div class="stats stats3"><div class="stat"><div class="label">COM PERSONAL</div><div class="value">${personal.length}</div><div class="sub">${actP} ativo${actP === 1 ? '' : 's'} · ${personal.length - actP} desativado${personal.length - actP === 1 ? '' : 's'}</div></div><div class="stat"><div class="label">SOLO</div><div class="value">${solos.length}</div><div class="sub">${actS} ativo${actS === 1 ? '' : 's'} · ${solos.length - actS} desativado${solos.length - actS === 1 ? '' : 's'}</div></div><div class="stat"><div class="label">TOTAL</div><div class="value">${list.length}</div><div class="sub">${act} ativo${act === 1 ? '' : 's'}</div></div></div>`
    : `<div class="stats"><div class="stat"><div class="label">TOTAL</div><div class="value">${list.length}</div><div class="sub">alunos</div></div><div class="stat"><div class="label">ATIVOS</div><div class="value">${act}</div><div class="sub">${list.length - act} desativado${list.length - act === 1 ? '' : 's'}</div></div></div>`}</div>
  ${adm ? `<div class="seg seg3" role="tablist" aria-label="Tipo de aluno">${tab('personal', 'Com personal', personal.length)}${tab('solo', 'Solo / treino próprio', solos.length)}${tab('todos', 'Todos', list.length)}</div>
  <button class="btn" data-act="newUser" data-role="solo" style="white-space:nowrap">+ Novo aluno solo</button>` : ''}
  <div class="row" style="gap:8px"><input id="studentQ" class="wide-input" type="search" placeholder="Buscar aluno…" value="${esc(studentQ)}" autocomplete="off">${adm ? '' : `<button class="btn secondary" data-act="inviteOpen" style="white-space:nowrap">Convidar</button><button class="btn" data-act="newUser" data-role="aluno" style="white-space:nowrap">+ Novo</button>`}</div><div class="stack" id="studentList"></div>`;
  paintDash(); paintStudents();
}
const alunos = () => usersCache.filter(u => u.role === 'aluno');
function paintDash() { if (me.role === 'professor' && $('dash') && alunos().every(u => u.uid in F.sums)) $('dash').innerHTML = F.dashHTML(alunos()) }
function openStudentsPage() {
  renderStudents();
  loadUsers().then(async () => {
    if (page !== 'students' || subj) return; renderStudents();
    if (me.role === 'professor') { await F.loadSummaries(alunos()); if (page === 'students' && !subj) { paintDash(); paintStudents() } }
  }).catch(() => { });
}
function paintStudents() {
  if (!$('studentList')) return;
  const q = normalize(studentQ), adm = me.role === 'admin', prof = me.role === 'professor';
  const inFilter = u => !adm || studentFilter === 'todos' || (studentFilter === 'solo' ? u.role === 'solo' : u.role === 'aluno');
  const list = usersCache.filter(u => (u.role === 'aluno' || (adm && u.role === 'solo')) && inFilter(u) && (!q || normalize(u.name + ' ' + loginOf(u.email)).includes(q)));
  $('studentList').innerHTML = list.map(u => {
    const p = adm && u.role === 'aluno' ? usersCache.find(x => x.uid === u.professorId) : null, m = prof && u.uid in F.sums ? F.metaOf(u) : null;
    const kind = u.role === 'solo' ? ' <span class="badge plain">Treino próprio</span>' : '';
    const sub = m ? m.line : loginOf(u.email) + (u.role === 'solo' ? ' · Aluno solo, sem personal' : p ? ' · Prof. ' + p.name : adm ? ' · Sem professor vinculado' : '');
    return `<button class="urow" data-act="openStudent" data-id="${esc(safeId(u.uid))}"><div class="avatar">${esc(initial(u.name))}</div><div class="uinfo"><strong>${esc(u.name)}${m && m.newMsg ? ' <span class="dot" title="Recado novo"></span>' : ''}${kind}</strong><small>${esc(sub)}</small></div>${m && m.alert ? '<span class="badge warn">Parado</span>' : badge(u)}</button>`
  }).join('') || `<div class="empty">${q ? 'Nenhum aluno encontrado nessa busca.' : adm && studentFilter === 'solo' ? 'Nenhum aluno solo ainda. Toque em “+ Novo aluno solo” para criar a conta de quem treina por conta própria.' : adm && studentFilter === 'personal' ? 'Nenhum aluno com personal ainda.' : adm ? 'Ainda não há alunos cadastrados.' : 'Você ainda não tem alunos. Toque em “Convidar” para enviar um link ou em “+ Novo” para criar a conta.'}</div>`;
}
function renderProfessors() {
  const list = usersCache.filter(u => u.role === 'professor'), act = list.filter(u => u.active !== false).length, total = usersCache.filter(u => u.role === 'aluno').length;
  $('professorsBody').innerHTML = `<div><div class="eyebrow">Controle geral</div><h2 class="page-title">Professores</h2><p class="muted" style="font-size:13px">Ative ou desative o acesso de cada professor.</p></div>
  <div class="stats"><div class="stat"><div class="label">PROFESSORES</div><div class="value">${list.length}</div><div class="sub">${act} ativo${act === 1 ? '' : 's'}</div></div><div class="stat"><div class="label">ALUNOS COM PERSONAL</div><div class="value">${total}</div><div class="sub">vinculados a professores</div></div></div>
  <button class="btn" data-act="newUser" data-role="professor">+ Novo professor</button>
  <div class="stack">${list.map(u => { const n = usersCache.filter(s => s.professorId === u.uid).length; return `<button class="urow" data-act="profSheet" data-id="${esc(safeId(u.uid))}"><div class="avatar">${esc(initial(u.name))}</div><div class="uinfo"><strong>${esc(u.name)}</strong><small>${esc(loginOf(u.email))} · ${n} aluno${n === 1 ? '' : 's'}</small></div>${badge(u)}</button>` }).join('') || '<div class="empty">Nenhum professor ainda. Toque em “+ Novo professor”.</div>'}</div>`;
}
function newUserSheet(role) {
  const title = role === 'aluno' ? 'Novo aluno' : role === 'solo' ? 'Novo aluno solo' : 'Novo professor';
  const desc = role === 'solo' ? '<p class="muted" style="font-size:13px;line-height:1.6">Aluno solo treina por conta própria: ele monta o próprio treino e dieta, sem personal. A conta só é criada por você, depois do contato e da liberação do acesso.</p>' : '';
  openSheet(`<h2>${title}</h2>${desc}<form class="stack" data-form="createUser" data-role="${esc(role)}"><div class="field"><label>NOME</label><input id="cuName" class="wide-input" autocomplete="off" required></div><div class="field"><label>E-MAIL OU USUÁRIO</label><input id="cuLogin" class="wide-input" autocapitalize="none" autocorrect="off" autocomplete="off" required><span class="hint">Use e-mail se quiser que a pessoa possa recuperar a senha. Ou um usuário simples, como joao.silva.</span></div><div class="field"><label>SENHA PROVISÓRIA (MÍNIMO 8)</label><div class="row" style="gap:8px"><input id="cuPass" class="wide-input" type="password" autocomplete="new-password" minlength="8" required><button type="button" class="btn small ghost" data-act="cuPassToggle" aria-label="Mostrar ou ocultar senha">Mostrar</button><button type="button" class="btn small secondary" data-act="cuPassGen">Gerar</button></div><span class="hint">Use “Gerar” para uma senha forte e passe para a pessoa trocar depois em Conta.</span></div>${role === 'aluno' || role === 'solo' ? `<label class="switch"><span>Começar com treino modelo</span><input type="checkbox" id="cuTpl"></label>` : ''}<div class="auth-err" id="cuErr"></div><button class="btn block" id="cuBtn">Criar conta</button></form>`);
}
function profSheet(id) {
  const u = usersCache.find(x => x.uid === id); if (!u) return; const st = usersCache.filter(s => s.professorId === id);
  openSheet(`<div class="profile"><div class="avatar lg">${esc(initial(u.name))}</div><div><h2>${esc(u.name)}</h2><p>${esc(loginOf(u.email))}</p>${badge(u)}</div></div>
  <div class="field"><label>NOME</label><div class="row" style="gap:8px"><input id="rnName" class="wide-input" value="${esc(u.name)}"><button class="btn secondary small" data-act="renameUser" data-id="${esc(safeId(id))}">Salvar</button></div></div>
  <button class="btn ${u.active === false ? '' : 'secondary'} block" data-act="toggleUser" data-id="${esc(safeId(id))}">${u.active === false ? 'Reativar professor' : 'Desativar professor'}</button>
  ${String(u.email).endsWith(FAKE) ? '' : `<button class="btn ghost block" data-act="resetPw" data-id="${esc(safeId(id))}">Enviar link de nova senha</button>`}
  <h3>Alunos deste professor (${st.length})</h3><div class="stack">${st.map(s => `<button class="urow" data-act="openStudent" data-id="${esc(safeId(s.uid))}"><div class="avatar">${esc(initial(s.name))}</div><div class="uinfo"><strong>${esc(s.name)}</strong><small>${esc(loginOf(s.email))}</small></div>${badge(s)}</button>`).join('') || '<div class="empty">Sem alunos.</div>'}</div>
  <p class="notice">Desativar impede o login. Os dados são mantidos e você pode reativar quando quiser.</p>`);
}
function renderSDetail() {
  const u = subj.profile, ws = weekStats(), last = subj.sessions[subj.sessions.length - 1], tk = todayKey();
  $('sdetailBody').innerHTML = `<div class="card stack"><div class="profile"><div class="avatar lg">${esc(initial(u.name))}</div><div><h2>${esc(u.name)}</h2><p>${esc(loginOf(u.email))}</p>${badge(u)}</div></div></div>
  <div class="stats"><div class="stat"><div class="label">TREINOS</div><div class="value">${subj.sessions.length}</div><div class="sub">${ws.n} nesta semana</div></div><div class="stat"><div class="label">ÚLTIMO TREINO</div><div class="value" style="font-size:20px;margin-top:14px">${last ? ago(last.date) : '—'}</div><div class="sub">${last ? esc(last.name.split(' · ')[0]) : 'sem registros'}</div></div></div>
  ${adherenceHTML()}
  ${u.role === 'aluno' ? `<button class="urow" data-act="chatOpen"><div class="avatar">R</div><div class="uinfo"><strong>Recados</strong><small>Enviar mensagem para ${esc(String(u.name).split(' ')[0])}</small></div>${ic('chevron', 18)}</button>` : ''}
  <div class="card stack"><h3 class="section-title">Gerenciar aluno</h3><div class="field"><label>NOME</label><div class="row" style="gap:8px"><input id="rnName" class="wide-input" value="${esc(u.name)}"><button class="btn secondary small" data-act="renameUser" data-id="${esc(safeId(subj.uid))}">Salvar</button></div></div><button class="btn ${u.active === false ? '' : 'secondary'} block" data-act="toggleUser" data-id="${esc(safeId(subj.uid))}">${u.active === false ? 'Reativar aluno' : 'Desativar aluno'}</button><p class="notice">Desativado, o aluno não consegue entrar. Treinos e histórico são mantidos.</p></div>
  <div class="card stack"><h3 class="section-title">Treinos recentes</h3>${subj.sessions.slice().reverse().slice(0, 8).map(s => `<div class="meal-row"><div><strong>${esc(s.name)}</strong><small>${new Date(s.date).toLocaleDateString('pt-BR')}${s.volume ? ' · ' + fmt(s.volume, 0) + ' kg' : ''}${s.note ? ' · “' + esc(s.note.slice(0, 60)) + '”' : ''}</small></div><button class="btn small ghost" data-act="viewSession" data-id="${esc(s.id)}">Ver</button></div>`).join('') || '<div class="empty">O aluno ainda não registrou treinos.</div>'}</div>`;
}
async function setActive(id, val) {
  try { await updateProfile(id, { active: val }) } catch (e) { toast(errMsg(e)); return }
  const u = usersCache.find(x => x.uid === id); if (u) u.active = val; if (subj && subj.uid === id) subj.profile.active = val;
  toast(val ? 'Conta reativada.' : 'Conta desativada.'); closeSheet(); go(page);
}

/* ============ mensalidade (Fase 2) ============ */
// Professor paga ao admin, aluno com personal paga ao professor e aluno
// solo paga ao admin. Pagamento manual fora do app; aqui só controlamos
// valor, vencimento, alertas e bloqueio após a tolerância.
// Sem assinatura configurada (ou sem a tabela, antes de rodar
// supabase/billing.sql) ninguém é cobrado nem bloqueado.
const money = v => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const parseDateKey = k => { const [y, m, d] = String(k || '').split('-').map(Number); return y ? new Date(y, m - 1, d) : null };
const dateKeyOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const fmtDateKey = k => { const d = parseDateKey(k); return d ? d.toLocaleDateString('pt-BR') : '—' };
// próxima ocorrência do dia de vencimento (hoje conta), respeitando meses curtos
function nextDueFor(dueDay, from = new Date()) {
  const mk = (y, m) => new Date(y, m, Math.min(dueDay, new Date(y, m + 1, 0).getDate()));
  let d = mk(from.getFullYear(), from.getMonth());
  const today = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  if (d < today) d = mk(from.getFullYear(), from.getMonth() + 1);
  return dateKeyOf(d);
}
function billingStatus(sub) {
  if (!sub || sub.active === false) return { key: 'sem', label: 'Sem mensalidade', days: null };
  const due = parseDateKey(sub.nextDue); if (!due) return { key: 'sem', label: 'Sem mensalidade', days: null };
  const now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((due - today) / 86400000);
  if (days > 5) return { key: 'emdia', label: 'Em dia', days };
  if (days >= 0) return { key: 'breve', label: days === 0 ? 'Vence hoje' : 'Vence em ' + days + (days === 1 ? ' dia' : ' dias'), days };
  if (days >= -(sub.graceDays || 0)) return { key: 'atrasado', label: 'Atrasado há ' + (-days) + (-days === 1 ? ' dia' : ' dias'), days };
  return { key: 'bloqueado', label: 'Bloqueado por mensalidade', days };
}
const subBadge = sub => {
  const st = billingStatus(sub);
  if (st.key === 'sem') return '<span class="badge plain">Sem mensalidade</span>';
  if (st.key === 'emdia') return '<span class="badge">Em dia</span>';
  if (st.key === 'breve') return '<span class="badge warn">' + st.label + '</span>';
  return '<span class="badge danger">' + (st.key === 'bloqueado' ? 'Bloqueado' : st.label) + '</span>';
};
async function loadBilling() {
  mySub = null; subsCache = [];
  try {
    if (me.role !== 'admin') { const r = await getMySubscription(me.uid); mySub = r.sub; billingReady = r.ready }
    if (me.role === 'admin' || me.role === 'professor') { const r = await listSubscriptions(me.uid); subsCache = r.subs; billingReady = r.ready }
  } catch (e) { console.warn(e); billingReady = false }
}
const subOf = uid => subsCache.find(s => s.userId === uid) || null;
const payers = () => me.role === 'admin'
  ? usersCache.filter(u => u.role === 'professor' || u.role === 'solo')
  : usersCache.filter(u => u.role === 'aluno');
function renderBillingBanner() {
  const box = $('billingBanner'); if (!box) return;
  const st = billingStatus(mySub);
  if (me.role === 'admin' || (st.key !== 'breve' && st.key !== 'atrasado')) { box.innerHTML = ''; box.classList.add('hidden'); return }
  const who = me.role === 'aluno' ? 'seu professor' : 'o administrador do ARES GYM';
  box.innerHTML = `<div class="card banner billing-banner ${st.key}"><p><b>Mensalidade ${st.key === 'atrasado' ? 'atrasada' : 'vencendo'}:</b> ${money(mySub.amount)} com vencimento em ${fmtDateKey(mySub.nextDue)}.${st.key === 'atrasado' ? ' Regularize com ' + who + ' para não perder o acesso.' : ''}</p></div>`;
  box.classList.remove('hidden');
}
function showBillingBlocked() {
  showScreen('auth');
  const adminPayee = me.role !== 'aluno';
  $('authCard').innerHTML = `<div class="logo"><img src="icon.svg" alt="" aria-hidden="true"></div><div><h1>Acesso pausado</h1></div>
  <p class="sub">Sua mensalidade de <b>${money(mySub.amount)}</b> venceu em <b>${fmtDateKey(mySub.nextDue)}</b> e o prazo de tolerância acabou, então o acesso ao ARES GYM está pausado. Seus treinos e dados estão guardados — assim que o pagamento for confirmado, o acesso volta na hora.</p>
  ${adminPayee
    ? `<a class="btn block" href="https://wa.me/5519997104284?text=${encodeURIComponent('Olá! Quero regularizar minha mensalidade do ARES GYM.')}" target="_blank" rel="noopener noreferrer">Falar no WhatsApp</a>
       <a class="btn secondary block" href="https://www.instagram.com/treinecom.ares/" target="_blank" rel="noopener noreferrer">@treinecom.ares no Instagram</a>`
    : `<p class="sub">Fale com o seu professor para regularizar e liberar o acesso.</p>`}
  <button class="linkbtn" data-act="logout">Sair da conta</button>`;
}
function openFinancePage() {
  renderFinance();
  loadUsers().then(() => loadBilling()).then(() => { if (page === 'finance' && !subj) renderFinance() }).catch(() => { });
}
function renderFinance() {
  const list = payers().slice().sort((a, b) => {
    const rank = u => ({ bloqueado: 0, atrasado: 1, breve: 2, emdia: 3, sem: 4 })[billingStatus(subOf(u.uid)).key];
    return rank(a) - rank(b) || String(a.name).localeCompare(String(b.name));
  });
  const subs = list.map(u => subOf(u.uid)).filter(s => s && s.active !== false);
  const previsto = subs.reduce((t, s) => t + s.amount, 0);
  const atrasado = subs.filter(s => ['atrasado', 'bloqueado'].includes(billingStatus(s).key)).reduce((t, s) => t + s.amount, 0);
  const nAtraso = subs.filter(s => ['atrasado', 'bloqueado'].includes(billingStatus(s).key)).length;
  $('financeBody').innerHTML = `<div><div class="eyebrow">${me.role === 'admin' ? 'Professores e alunos solo pagam para você' : 'Seus alunos pagam para você'}</div><h2 class="page-title">Financeiro</h2><p class="muted" style="font-size:13px">Mensalidade com pagamento manual (Pix ou combinado). Marque como pago quando receber; quem passar da tolerância tem o acesso pausado automaticamente.</p></div>
  ${billingReady === false ? `<div class="card banner stack"><p><b>Falta ativar a mensalidade no Supabase.</b></p><p class="muted" style="font-size:13px;line-height:1.6">Rode o arquivo <b>supabase/billing.sql</b> no SQL Editor do Supabase (área PRIVATE, igual ao schema) e volte aqui. Enquanto isso, ninguém é cobrado nem bloqueado. O passo a passo está no SUPABASE.md.</p></div>` : ''}
  <div class="stats stats3"><div class="stat"><div class="label">PREVISTO / MÊS</div><div class="value" style="font-size:22px">${money(previsto)}</div><div class="sub">${subs.length} mensalidade${subs.length === 1 ? '' : 's'} ativa${subs.length === 1 ? '' : 's'}</div></div><div class="stat"><div class="label">EM ATRASO</div><div class="value" style="font-size:22px">${money(atrasado)}</div><div class="sub">${nAtraso} pessoa${nAtraso === 1 ? '' : 's'}</div></div><div class="stat"><div class="label">PAGANTES</div><div class="value">${list.length}</div><div class="sub">${list.length - subs.length} sem mensalidade</div></div></div>
  <div class="stack">${list.map(u => {
    const s = subOf(u.uid), st = billingStatus(s);
    const kind = u.role === 'professor' ? 'Professor' : u.role === 'solo' ? 'Aluno solo' : 'Aluno';
    const info = s && s.active !== false
      ? `${kind} · ${money(s.amount)}/mês · vence ${fmtDateKey(s.nextDue)}${s.lastPaidAt ? ' · último pagamento ' + new Date(s.lastPaidAt).toLocaleDateString('pt-BR') : ''}`
      : `${kind} · ${loginOf(u.email)}`;
    return `<div class="card stack fin-row ${st.key}"><div class="row"><div class="profile"><div class="avatar">${esc(initial(u.name))}</div><div><strong>${esc(u.name)}</strong><p>${esc(info)}</p></div></div>${subBadge(s)}</div>
    <div class="footer-actions">${s && s.active !== false ? `<button class="btn small" data-act="subPaid" data-id="${esc(safeId(u.uid))}">Marcar como pago</button><button class="btn small secondary" data-act="subCharge" data-id="${esc(safeId(u.uid))}">Copiar cobrança</button>` : ''}<button class="btn small ${s ? 'ghost' : ''}" data-act="subEdit" data-id="${esc(safeId(u.uid))}">${s ? 'Editar mensalidade' : 'Configurar mensalidade'}</button></div></div>`;
  }).join('') || '<div class="empty">Ninguém para cobrar ainda.</div>'}</div>`;
}
function subSheet(uid) {
  const u = usersCache.find(x => x.uid === uid); if (!u) return;
  const s = subOf(uid);
  openSheet(`<h2>Mensalidade · ${esc(u.name)}</h2>
  <p class="muted" style="font-size:13px;line-height:1.6">${u.role === 'professor' ? 'Professor paga para você (admin).' : u.role === 'solo' ? 'Aluno solo paga para você (admin).' : 'Aluno paga para você, professor dele.'} O pagamento é manual, fora do app.</p>
  <div class="two"><div class="field"><label>VALOR MENSAL (R$)</label><input id="subAmount" class="wide-input" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(s ? s.amount : '')}" placeholder="Ex.: 49.90"></div>
  <div class="field"><label>DIA DO VENCIMENTO</label><input id="subDueDay" class="wide-input" type="number" inputmode="numeric" min="1" max="31" value="${esc(s ? s.dueDay : 10)}"></div></div>
  <div class="two"><div class="field"><label>PRÓXIMO VENCIMENTO</label><input id="subNextDue" class="wide-input" type="date" value="${esc(s ? s.nextDue : nextDueFor(10))}"></div>
  <div class="field"><label>TOLERÂNCIA (DIAS)</label><input id="subGrace" class="wide-input" type="number" inputmode="numeric" min="0" max="60" value="${esc(s ? s.graceDays : 5)}"><span class="hint">Depois disso, o acesso pausa.</span></div></div>
  <div class="field"><label>OBSERVAÇÃO (OPCIONAL)</label><input id="subNotes" class="wide-input" value="${esc(s ? s.notes : '')}" placeholder="Ex.: Pix todo dia 10"></div>
  <label class="switch"><span>Mensalidade ativa</span><input type="checkbox" id="subActive" ${!s || s.active !== false ? 'checked' : ''}></label>
  <div class="auth-err" id="subErr"></div>
  <button class="btn block" data-act="subSave" data-id="${esc(safeId(uid))}">Salvar mensalidade</button>
  ${s ? `<button class="btn ghost block" data-act="subRemove" data-id="${esc(safeId(uid))}">Remover mensalidade</button>` : ''}`);
}
async function saveSubscription(uid) {
  const err = $('subErr'); err.textContent = '';
  const amount = num($('subAmount').value), dueDay = Math.round(num($('subDueDay').value));
  const grace = Math.round(num($('subGrace').value)), nextDue = $('subNextDue').value;
  if (!(amount > 0)) { err.textContent = 'Informe um valor mensal maior que zero.'; return }
  if (!(dueDay >= 1 && dueDay <= 31)) { err.textContent = 'O dia do vencimento precisa ser de 1 a 31.'; return }
  if (!(grace >= 0 && grace <= 60)) { err.textContent = 'A tolerância precisa ser de 0 a 60 dias.'; return }
  if (!parseDateKey(nextDue)) { err.textContent = 'Informe a data do próximo vencimento.'; return }
  const old = subOf(uid);
  try {
    const saved = await upsertSubscription({
      userId: uid, payeeId: me.uid, amount, dueDay, nextDue, graceDays: grace,
      active: $('subActive').checked, notes: $('subNotes').value.trim(),
      lastPaidAt: old ? old.lastPaidAt : null
    });
    subsCache = [...subsCache.filter(s => s.userId !== uid), saved]; billingReady = true;
    closeSheet(); renderFinance(); toast('Mensalidade salva!');
  } catch (e) { err.textContent = errMsg(e) }
}
async function markPaid(uid) {
  const u = usersCache.find(x => x.uid === uid), s = subOf(uid); if (!u || !s) return;
  if (!confirm(`Marcar a mensalidade de ${u.name} (${money(s.amount)}) como paga?`)) return;
  // avança um mês a partir do vencimento; se ainda ficar no passado
  // (atraso longo), regulariza para a próxima data do dia de vencimento
  const due = parseDateKey(s.nextDue);
  let next = new Date(due.getFullYear(), due.getMonth() + 1, Math.min(s.dueDay, new Date(due.getFullYear(), due.getMonth() + 2, 0).getDate()));
  const now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (next <= today) next = parseDateKey(nextDueFor(s.dueDay, new Date(today.getTime() + 86400000)));
  try {
    const saved = await upsertSubscription({ ...s, nextDue: dateKeyOf(next), lastPaidAt: Date.now() });
    subsCache = subsCache.map(x => x.userId === uid ? saved : x);
    renderFinance(); toast('Pagamento registrado! Próximo vencimento: ' + fmtDateKey(saved.nextDue));
  } catch (e) { toast(errMsg(e)) }
}
async function copyCharge(uid) {
  const u = usersCache.find(x => x.uid === uid), s = subOf(uid); if (!u || !s) return;
  const first = String(u.name).split(' ')[0];
  const msg = `Olá, ${first}! Passando para lembrar da mensalidade do ARES GYM: ${money(s.amount)}, com vencimento em ${fmtDateKey(s.nextDue)}. Qualquer dúvida, me chama por aqui. Obrigado!`;
  try { await navigator.clipboard.writeText(msg); toast('Mensagem de cobrança copiada! Cole no WhatsApp.') }
  catch { openSheet(`<h2>Mensagem de cobrança</h2><div class="field"><textarea class="wide-input" style="min-height:120px" readonly>${esc(msg)}</textarea></div><button class="btn block" data-act="closeSheet">Fechar</button>`) }
}

/* ============ conta ============ */
function renderAccount() {
  const dark = document.documentElement.dataset.theme !== 'light';
  $('accountBody').innerHTML = `<div><div class="eyebrow">Perfil</div><h2 class="page-title">Conta</h2></div>
  <div class="card"><div class="profile"><div class="avatar lg">${esc(initial(me.name))}</div><div><h2>${esc(me.name)}</h2><p>${esc(loginOf(me.email))}</p><span class="badge plain">${ROLE[me.role]}</span></div></div></div>
  <div class="card stack"><h3 class="section-title">Aparência</h3><div class="seg"><button class="${dark ? 'on' : ''}" data-act="theme" data-t="dark">Escuro</button><button class="${dark ? '' : 'on'}" data-act="theme" data-t="light">Claro</button></div></div>
  <div class="card stack"><h3 class="section-title">Alterar senha</h3><div class="field"><label>SENHA ATUAL</label><input id="pwCur" class="wide-input" type="password" autocomplete="current-password"></div><div class="field"><label>NOVA SENHA (MÍNIMO 8)</label><input id="pwNew" class="wide-input" type="password" autocomplete="new-password"></div><div class="auth-err" id="pwErr"></div><button class="btn secondary" data-act="changePw">Atualizar senha</button></div>
  ${selfRole(me.role) && subj && subj.self ? `<div class="card stack"><h3 class="section-title">Ajustes do treino</h3><label class="switch"><span>Iniciar descanso ao marcar uma série</span><input type="checkbox" id="setAuto" ${S().settings.autoRest ? 'checked' : ''}></label><div class="row"><span style="font-size:13.5px;font-weight:650">Descanso padrão</span><select id="setRest" class="sel" style="width:110px">${[30, 45, 60, 90, 120, 150, 180, 240].map(s => `<option value="${esc(s)}" ${s === S().settings.rest ? 'selected' : ''}>${Math.floor(s / 60)}:${pad(s % 60)}</option>`).join('')}</select></div></div>
  <div class="card stack"><h3 class="section-title">Backup dos dados</h3><p class="muted" style="font-size:12.5px;line-height:1.6">Seus dados ficam salvos na sua conta. Se quiser, exporte uma cópia ou importe um backup antigo do ARES GYM.</p><div class="footer-actions"><button class="btn secondary" data-act="export">Exportar backup</button><label class="btn ghost" style="display:inline-flex;align-items:center">Importar backup<input type="file" accept="application/json" style="display:none" id="importFile"></label></div></div>` : ''}
  ${mySub && mySub.active !== false ? `<div class="card stack"><h3 class="section-title">Minha mensalidade</h3><div class="row"><div><strong>${money(mySub.amount)}/mês</strong><p class="muted" style="font-size:12.5px;margin-top:4px">Próximo vencimento: ${fmtDateKey(mySub.nextDue)}${mySub.lastPaidAt ? ' · último pagamento ' + new Date(mySub.lastPaidAt).toLocaleDateString('pt-BR') : ''}</p></div>${subBadge(mySub)}</div><p class="notice">Pagamento manual, combinado com ${me.role === 'aluno' ? 'o seu professor' : 'o administrador do ARES GYM'}.</p></div>` : ''}
  <button class="btn ghost block" data-act="logout">Sair da conta</button>`;
}

/* ============ cronômetro de descanso ============ */
const T = { label: 'DESCANSO', total: 90, remaining: 90, running: false, end: 0, iv: null, active: false }; let AC = null;
function ac() { try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); if (AC.state === 'suspended') AC.resume() } catch { } }
document.addEventListener('click', ac, { once: true });
function beep() { try { ac();[0, .22, .44].forEach((t, i) => { const o = AC.createOscillator(), g = AC.createGain(); o.type = 'sine'; o.frequency.value = i === 2 ? 1175 : 880; const n = AC.currentTime + t; g.gain.setValueAtTime(.0001, n); g.gain.exponentialRampToValueAtTime(.35, n + .02); g.gain.exponentialRampToValueAtTime(.0001, n + .18); o.connect(g); g.connect(AC.destination); o.start(n); o.stop(n + .2) }) } catch { } }
function tone(f = 880, ms = 150) { try { ac(); const o = AC.createOscillator(), g = AC.createGain(), n = AC.currentTime; o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(.0001, n); g.gain.exponentialRampToValueAtTime(.35, n + .02); g.gain.exponentialRampToValueAtTime(.0001, n + ms / 1000); o.connect(g); g.connect(AC.destination); o.start(n); o.stop(n + ms / 1000 + .05); navigator.vibrate && navigator.vibrate(40) } catch { } }
function applyInterval(eid, rounds) { const r = setRow(eid, 0); r.rounds = String(rounds); r.done = true; touch(); saveState(); renderWorkouts() }
function startRest(sec, label) { T.label = label || 'DESCANSO'; T.total = sec; T.remaining = sec; T.active = true; runTimer() }
function runTimer() { clearInterval(T.iv); T.running = true; T.end = Date.now() + T.remaining * 1000; T.iv = setInterval(tick, 250); renderTimer(); saveRestState() }
function tick() { T.remaining = Math.max(0, Math.ceil((T.end - Date.now()) / 1000)); if (T.remaining <= 0) { clearInterval(T.iv); T.running = false; beep(); try { navigator.vibrate && navigator.vibrate([250, 100, 250]) } catch { } toast(T.label === 'DESCANSO' ? 'Descanso finalizado! Próxima série.' : 'Tempo!'); setTimeout(() => { if (!T.running && T.remaining <= 0) { T.active = false; renderTimer(); saveRestState() } }, 4000) } renderTimer() }
function toggleTimer() { if (T.running) { clearInterval(T.iv); T.running = false; renderTimer(); saveRestState() } else { if (T.remaining <= 0) T.remaining = T.total; T.active = true; runTimer() } }
function resetTimer() { clearInterval(T.iv); T.running = false; T.remaining = T.total; renderTimer(); saveRestState() }
function dismissTimer() { clearInterval(T.iv); T.running = false; T.active = false; T.remaining = T.total; renderTimer(); saveRestState() }
const stopAllTimers = dismissTimer;
function addTime(s) { T.remaining = Math.max(1, T.remaining + s); T.total = Math.max(T.total, T.remaining); if (T.running) T.end = Date.now() + T.remaining * 1000; renderTimer(); saveRestState() }
function renderTimer() {
  $('restBar').classList.toggle('hidden', !T.active); const pct = T.total ? 100 * (1 - T.remaining / T.total) : 0;
  $('rbTime').textContent = mmss(T.remaining); $('rbProg').style.width = pct + '%'; $('rbToggle').textContent = T.running ? 'Pausar' : 'Iniciar'; $('rbLabel').textContent = T.remaining <= 0 ? 'BORA!' : T.label;
  const d = $('tsDisplay'); if (d) { d.textContent = mmss(T.remaining); $('tsProg').style.width = pct + '%'; $('tsToggle').textContent = T.running ? 'Pausar' : 'Iniciar'; document.querySelectorAll('.tpresets button').forEach(b => b.classList.toggle('active', +b.dataset.s === T.total)) }
}
const prCelebrated = new Set();
function celebratePR(name, kg, prev) {
  const old = document.querySelector('.pr-pop'); if (old) old.remove();
  const el = document.createElement('div');
  el.className = 'pr-pop'; el.setAttribute('role', 'status');
  el.innerHTML = `<div class="pr-confetti" aria-hidden="true">${'<i></i>'.repeat(18)}</div><div class="pr-pop-card"><div class="pr-trophy" aria-hidden="true">🏆</div><strong>Novo recorde!</strong><span>${esc(name)} — ${fmt(kg)} kg</span><small>antes: ${fmt(prev)} kg</small></div>`;
  document.body.appendChild(el);
  try { navigator.vibrate && navigator.vibrate([80, 60, 160]) } catch { }
  setTimeout(() => el.classList.add('out'), 2600);
  setTimeout(() => el.remove(), 3100);
}
function timerSheet() { openSheet(`<h2>Descanso</h2><div class="timer-number" id="tsDisplay">${mmss(T.remaining)}</div><div class="progress"><div id="tsProg"></div></div><div class="tpresets">${[30, 60, 90, 120, 180].map(s => `<button data-act="tPreset" data-s="${esc(s)}">${mmss(s)}</button>`).join('')}</div><div class="footer-actions" style="justify-content:center"><button class="btn secondary" data-act="tAdd" data-s="-15">−15s</button><button class="btn" id="tsToggle" data-act="tToggle">Iniciar</button><button class="btn secondary" data-act="tAdd" data-s="15">+15s</button><button class="btn ghost" data-act="tDismiss">Pular</button></div><button class="btn ghost block" data-act="closeSheet">Fechar</button>`); renderTimer() }
let wl = null;
async function wake() { try { if ('wakeLock' in navigator && !wl) { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null }) } } catch { } }
function releaseWake() { try { wl && wl.release(); wl = null } catch { } }
let wasHidden = false;
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'hidden') { wasHidden = true; if (page === 'workouts') saveActiveWorkout(); saveRestState(); saveStateNow(); return }
  // Voltou da tela bloqueada/outro app com treino ativo: retorna à tela do
  // treino mesmo que ele tivesse navegado para outra aba antes de bloquear.
  if (wasHidden && me && subj && subj.self && selfRole(me.role) && billingStatus(mySub).key !== 'bloqueado') {
    const cardio = F.activeCardioSession();
    if (cardio) { if (page !== 'cardio') go('cardio'); F.openLiveCardio(); }
    const active = cardio ? null : restoreActiveWorkout();
    if (active && page !== 'workouts') { go('workouts'); applyActiveWorkout(active) }
    else if (active && !T.active) applyActiveWorkout(active);
  }
  wasHidden = false;
  if (subj && subj.self && (Object.values(S().drafts).some(d => d && d.startedAt) || (F.activeCardioSession() || {}).runningSince)) wake();
  if (me && currentUser) { try { const p = await getProfile(me.uid); if (p && p.active === false) authFail('Sua conta foi desativada.') } catch { } }
});

window.addEventListener('pagehide', () => { if (page === 'workouts') saveActiveWorkout(); saveRestState() });
let scrollSaveT = null;
window.addEventListener('scroll', () => {
  if (page !== 'workouts' || !readActiveWorkout()) return;
  clearTimeout(scrollSaveT); scrollSaveT = setTimeout(() => saveActiveWorkout(), 300);
}, { passive: true });

/* ============ ações (delegação de eventos) ============ */
const ACT = {
  go: d => { if (subj && !subj.self && ['students', 'professors', 'finance', 'account', 'library'].includes(d.p)) { stopSubject(); subj = null } go(d.p) },
  closeSheet: () => closeSheet(), closeStudent: () => closeStudent(),
  authMode: d => renderAuth(d.m), landing: () => showLanding('', true), landingLogin: () => renderAuth('login'), landingSetup: () => renderAuth('setup'), logout: async () => { clearActiveWorkout(); saveStateNow(); stopSubject(); try { await sb.auth.signOut() } catch { } },
  theme: d => { setTheme(d.t); renderAccount() },
  changePw: async () => {
    const cur = $('pwCur').value, nw = $('pwNew').value, err = $('pwErr'); err.textContent = ''; if (nw.length < 8) { err.textContent = 'A nova senha precisa ter pelo menos 8 caracteres.'; return }
    try { registering = true; const { error: e1 } = await sb.auth.signInWithPassword({ email: currentUser.email, password: cur }); if (e1) throw e1; const { error: e2 } = await sb.auth.updateUser({ password: nw }); if (e2) throw e2; registering = false; $('pwCur').value = ''; $('pwNew').value = ''; toast('Senha atualizada!') } catch (e) { registering = false; err.textContent = errMsg(e) }
  },
  startToday: () => { if (F.activeCardioSession()) { toast('Você tem um cardio em andamento. Finalize ele antes de começar o treino.'); go('cardio'); F.openLiveCardio(); return } const s = suggestedDay(); if (s && !isDayDone(s)) sel = s.id; else if (!curDay() || isExtraDay()) { const f = subj.plan.days[0]; if (f) sel = f.id } if (sel && validActiveSel(sel, todayKey())) saveActiveWorkout(null, true); go('workouts') },
  choosePlan: () => { const s = suggestedDay(); sel = s ? s.id : (subj.plan.days[0] ? subj.plan.days[0].id : sel); go('workouts'); toast('Escolha qualquer treino do plano para fazer hoje.') },
  extraToday: () => {
    if (F.activeCardioSession()) { toast('Você tem um cardio em andamento. Finalize ele antes de começar o treino.'); go('cardio'); F.openLiveCardio(); return }
    cleanOldExtraDrafts();
    sel = extraSelToday();
    const isNew = !S().drafts[sel];
    draftOf(); saveState(); saveActiveWorkout(null, true);
    go('workouts');
    if (isNew || !extrasOf().length) ACT.extraAdd();
  },
  studentFilter: d => { studentFilter = d.f; renderStudents() },
  subEdit: d => subSheet(d.id), subSave: d => saveSubscription(d.id), subPaid: d => markPaid(d.id), subCharge: d => copyCharge(d.id),
  subRemove: async d => { const u = usersCache.find(x => x.uid === d.id); if (!confirm('Remover a mensalidade de ' + (u ? u.name : 'esta pessoa') + '? Ela volta a ter acesso sem cobrança.')) return; try { await deleteSubscription(d.id); subsCache = subsCache.filter(s => s.userId !== d.id); closeSheet(); renderFinance(); toast('Mensalidade removida.') } catch (e) { toast(errMsg(e)) } },
  selDay: d => { sel = d.id; guidedEid = null; if (subj && subj.self && (readActiveWorkout() || (S().drafts[sel] && S().drafts[sel].startedAt))) saveActiveWorkout({ scrollY: 0 }); renderWorkouts() },
  newDay: () => dayForm('Novo dia de treino', '', 'saveNewDay', 'auto'),
  saveNewDay: () => { const n = $('dName').value.trim(); if (!n) return; const day = { id: uid(), name: n, weekday: readWeekday(n), exercises: [] }; subj.plan.days.push(day); sel = day.id; savePlan(); closeSheet(); renderWorkouts() },
  dayMenu: () => isExtraDay()
    ? openSheet(`<h2>${esc(curDay().name)}</h2><p class="muted" style="font-size:12.5px;line-height:1.55">Treino extra avulso de hoje. Ele não faz parte do plano e some depois de concluído ou descartado.</p><button class="menu-btn" data-act="renameDay">Renomear este treino extra</button><button class="menu-btn" data-act="delDay" style="color:var(--mut)">Descartar treino extra</button>`)
    : openSheet(`<h2>${esc(planDayLabel(curDay()))}</h2><button class="menu-btn" data-act="renameDay">Renomear e vincular dia da semana</button><button class="menu-btn" data-act="newDay">Novo dia de treino</button><button class="menu-btn" data-act="delDay" style="color:var(--mut)">Excluir este dia</button>`),
  renameDay: () => isExtraDay() ? dayForm('Renomear treino extra', curDay().name, 'saveRename') : dayForm('Editar ficha', curDay().name, 'saveRename', Number.isInteger(curDay().weekday) ? curDay().weekday : curDay().weekday === null ? 'none' : 'auto'),
  saveRename: () => { const n = $('dName').value.trim(); if (n) { if (isExtraDay()) { draftOf().extraName = n; saveState() } else { curDay().name = n; curDay().weekday = readWeekday(n); savePlan() } } closeSheet(); renderWorkouts() },
  delDay: () => {
    if (isExtraDay()) { if (!confirm('Descartar o treino extra de hoje? O plano não é alterado.')) return; delete S().drafts[sel]; clearActiveWorkout(); sel = null; setSelDefault(); saveStateNow(); closeSheet(); renderWorkouts(); return }
    if (!confirm('Excluir "' + curDay().name + '" e todos os seus exercícios? O histórico do aluno é mantido.')) return; subj.plan.days = subj.plan.days.filter(d => d.id !== sel); sel = null; setSelDefault(); savePlan(); closeSheet(); renderWorkouts()
  },
  addExMenu: () => openSheet(`<h2>Novo exercício</h2><button class="menu-btn" data-act="pickAdd">Escolher na biblioteca${me.role !== 'aluno' ? ' ou em Meus exercícios' : ''}</button><p class="muted" style="font-size:12px">…ou crie manualmente:</p>${F.exFormHTML()}<button class="btn block" data-act="createEx">Adicionar à ficha</button>`),
  extraAdd: () => openSheet(`<h2>${isExtraDay() ? 'Adicionar ao treino extra' : 'Exercício extra'}</h2><p class="muted" style="font-size:12.5px;line-height:1.55">Fez algo a mais hoje? Registre aqui. Fica só neste treino e <b style="color:var(--text)">não muda a sua ficha</b>.</p><button class="menu-btn" data-act="pickExtra">Escolher na biblioteca${me.role !== 'aluno' ? ' ou em Meus exercícios' : ''}</button><p class="muted" style="font-size:12px">…ou digite:</p>${F.exFormHTML()}<button class="btn block" data-act="createExtra">Adicionar a este treino</button>`),
  pickExtra: () => pickSheet('extra'), createExtra: () => { const o = F.readExForm(); if (!o.name) { alert('Digite o nome do exercício.'); return } addExtra({ id: uid(), lib: '', ...o }) },
  rmExtra: d => { if (!confirm('Remover este exercício extra do treino de hoje?')) return; const dr = draftOf(); dr.extras = extrasOf().filter(e => e.id !== d.eid); delete dr.sets[d.eid]; saveState(); renderWorkouts() },
  pickAdd: () => pickSheet('add'), pickSwap: d => pickSheet('swap', d.eid),
  createEx: () => { const o = F.readExForm(); if (!o.name) { alert('Digite o nome do exercício.'); return } if (isExtraDay()) { addExtra({ id: uid(), lib: '', ...o }); return } curDay().exercises.push({ id: uid(), lib: '', ...o }); savePlan(); closeSheet(); renderWorkouts() },
  exMenu: d => exMenu(d.eid),
  editEx: d => { const e = findEx(d.eid); openSheet(`<h2>Editar exercício</h2>${F.exFormHTML(e)}<button class="btn block" data-act="saveEx" data-eid="${esc(safeId(d.eid))}">Salvar</button>`) },
  saveEx: d => { const e = findEx(d.eid), o = F.readExForm(); if (!o.name) { alert('Digite o nome.'); return } Object.assign(e, o); if (e.extra) saveState(); else savePlan(); closeSheet(); renderWorkouts() },
  moveEx: d => { if (isExtraDay()) return; const a = curDay().exercises, i = a.findIndex(e => e.id === d.eid), j = i + +d.d; if (j < 0 || j >= a.length) return;[a[i], a[j]] = [a[j], a[i]]; savePlan(); closeSheet(); renderWorkouts() },
  delEx: d => { if (isExtraDay()) { ACT.rmExtra(d); return } if (!confirm('Remover este exercício da ficha?')) return; const day = curDay(); day.exercises = day.exercises.filter(e => e.id !== d.eid); savePlan(); closeSheet(); renderWorkouts() },
  usePick: d => {
    const e = X.MAP[d.id]; if (!e) return;
    if (pick.mode === 'extra' || isExtraDay()) { addExtra({ id: uid(), name: exName(e), type: 'reps', sets: '3', reps: '8–12', note: '', lib: e.id }); return }
    if (pick.mode === 'add') { curDay().exercises.push({ id: uid(), name: exName(e), sets: '3', reps: '8–12', note: '', lib: e.id }); toast('Adicionado — ajuste séries e reps em ⋯') }
    else { const x = findEx(pick.eid); if (x) x.lib = e.id; toast('Demonstração atualizada!') }
    savePlan(); closeSheet(); renderWorkouts();
  },
  unlink: d => { const x = findEx(d.eid); if (x) x.lib = 'none'; savePlan(); closeSheet(); renderWorkouts() },
  addSet: d => { const e = findEx(d.eid), dr = draftOf(); dr.n[e.id] = nSets(e) + 1; saveState(); renderWorkouts() },
  rmSet: d => { const e = findEx(d.eid), n = nSets(e); if (n <= 1) return; const dr = draftOf(); dr.n[e.id] = n - 1; if (dr.sets[e.id]) dr.sets[e.id].length = Math.min(dr.sets[e.id].length, n - 1); saveState(); renderWorkouts() },
  clearDraft: () => { if (!confirm(isExtraDay() ? 'Descartar o treino extra de hoje?' : 'Limpar todos os campos deste treino?')) return; const wasExtra = isExtraDay(); delete S().drafts[sel]; clearActiveWorkout(); if (wasExtra) { sel = null; setSelDefault() } saveStateNow(); renderWorkouts() },
  finish: () => finishWorkout(),
  guidedStart: () => { touch(); guidedOn = true; guidedEid = currentExerciseId() || guidedEid; saveActiveWorkout(null, true); renderWorkouts(); window.scrollTo({ top: 0, behavior: 'smooth' }) },
  guidedOff: () => { guidedOn = false; saveActiveWorkout(); renderWorkouts() },
  guidedGo: d => { guidedEid = d.eid; saveActiveWorkout(); renderWorkouts() },
  guidedPrev: () => { const list = allEx(), i = guidedIndex(list, S().drafts[sel] || { sets: {} }); if (i > 0) { guidedEid = list[i - 1].id; saveActiveWorkout(); renderWorkouts() } },
  guidedNext: () => { const list = allEx(), i = guidedIndex(list, S().drafts[sel] || { sets: {} }); if (i < list.length - 1) { guidedEid = list[i + 1].id; saveActiveWorkout(); renderWorkouts() } },
  guidedDone: d => { const chk = document.querySelector('#guidedBox .setchk[data-eid="' + CSS.escape(String(d.eid)) + '"][data-s="' + CSS.escape(String(d.s)) + '"]'); if (chk && !chk.checked) chk.click() },
  demo: d => { const e = findEx(d.eid); if (e && (e.video || e.howto)) { F.customDetail(e); return } const x = e && exFor(e); if (x) detailSheet(x.id, d.eid); else if (subj.canEdit) pickSheet('swap', d.eid); else toast(X.state === 'ok' ? 'Sem demonstração para este exercício.' : 'Carregando demonstrações…') },
  openEx: d => detailSheet(d.id), fav: (d, el) => { const f = favs(), i = f.indexOf(d.id); if (i >= 0) f.splice(i, 1); else f.push(d.id); setFavs(f); el.textContent = f.includes(d.id) ? '★' : '☆'; if (page === 'library') renderLibResults() },
  translate: async (d, el) => {
    const e = X.MAP[d.id]; el.disabled = true; el.textContent = 'Traduzindo…'; const out = await autoTranslate(e.instructions);
    if (out) { trCache[e.id] = out; try { localStorage.setItem('aresTr', JSON.stringify(trCache)) } catch { } $('instrBox').innerHTML = instrHTML(e) }
    else { window.open('https://translate.google.com/?sl=en&tl=pt&op=translate&text=' + encodeURIComponent(e.instructions.join('\n\n')), '_blank', 'noopener'); el.disabled = false; el.textContent = 'Traduzir para português' }
  },
  libMuscle: (d, el) => { lib.muscle = d.v; lib.shown = 24; document.querySelectorAll('#libChips .chip').forEach(c => c.classList.toggle('active', c === el)); renderLibResults() },
  libFav: () => { lib.favs = !lib.favs; lib.shown = 24; renderLibResults() }, libMore: () => { lib.shown += 24; renderLibResults() },
  retryDB: () => retryDB(() => { buildLibUI(); renderLibResults(); paintLibStatus(); rerender() }),
  viewSession: d => viewSession(d.id),
  delSession: d => { if (!confirm('Excluir este treino do histórico?')) return; deleteRow('sessions', d.id).catch(e => toast(errMsg(e))); subj.sessions = subj.sessions.filter(s => s.id !== d.id); saveSummary(); closeSheet(); rerender() },
  saveWeight: () => { const v = num($('bodyWeight').value); if (!v || v < 1 || v > 500) { alert('Digite um peso válido em kg.'); return } const k = todayKey(), ex = S().weights.find(w => w.date === k); if (ex) ex.weight = v; else S().weights.push({ date: k, weight: v }); S().weights.sort((a, b) => a.date.localeCompare(b.date)); saveStateNow(); $('bodyWeight').value = ''; renderProgress(); toast('Peso salvo!') },
  undoWeight: () => { S().weights.pop(); saveStateNow(); renderProgress() },
  export: () => { const x = { exportedAt: new Date().toISOString(), sessions: subj.sessions.map(s => { const o = { ...s }; delete o.id; return o }), weights: S().weights, measures: S().measures || [], proteinLog: S().proteinLog }; const url = URL.createObjectURL(new Blob([JSON.stringify(x, null, 2)], { type: 'application/json' })), a = document.createElement('a'); a.href = url; a.download = 'ares-gym-backup-' + todayKey() + '.json'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000) },
  importLegacy: async () => { const x = readLegacy(); if (!x) return; try { const n = await importData(x); localStorage.setItem('aresLegacyDone', '1'); toast(n + ' treinos importados!'); renderHome() } catch (e) { toast(errMsg(e)) } },
  skipLegacy: () => { try { localStorage.setItem('aresLegacyDone', '1') } catch { } renderHome() },
  saveGoal: () => { const v = num($('proteinGoal').value); if (!v || v < 1 || v > 500) { alert('Informe uma meta válida.'); return } S().proteinGoal = Math.round(v); saveStateNow(); renderDiet(); toast('Meta atualizada!') },
  addFood: () => { const n = $('foodName').value.trim(), p = num($('foodProtein').value); if (!n || !$('foodProtein').value || p < 0 || p > 500) { alert('Preencha o alimento e uma quantidade válida de proteína.'); return } const st = S(); st.foods.push({ name: n, protein: p }); st.recentFoods = [{ name: n, protein: p }, ...st.recentFoods.filter(f => f.name.toLowerCase() !== n.toLowerCase())].slice(0, 12); st.proteinLog[todayKey()] = foodTotal(); saveStateNow(); $('foodName').value = ''; $('foodProtein').value = ''; renderDiet(); toast('Consumo registrado!') },
  recent: d => { const f = S().recentFoods[+d.i]; if (!f) return; $('foodName').value = f.name; $('foodProtein').value = f.protein; $('foodProtein').focus() },
  rmFood: d => { S().foods.splice(+d.i, 1); S().proteinLog[todayKey()] = foodTotal(); saveStateNow(); renderDiet() },
  resetFood: () => { if (!confirm('Zerar os registros extras de proteína de hoje? As refeições marcadas continuam.')) return; S().foods = []; S().foodDate = todayKey(); S().proteinLog[todayKey()] = 0; saveStateNow(); renderDiet() },
  quickProtein: d => { const g = Math.min(100, Math.max(1, num(d.g) || 0)); const st = S(); st.foods.push({ name: 'Proteína rápida', protein: g }); st.proteinLog[todayKey()] = foodTotal(); saveStateNow(); renderDiet(); toast('+' + g + 'g de proteína registrados.') },
  undoProtein: () => { const st = S(); if (!st.foods.length) return; const f = st.foods.pop(); st.proteinLog[todayKey()] = foodTotal(); saveStateNow(); renderDiet(); toast('Removido: ' + f.name + ' (' + fmt(Number(f.protein)) + 'g).') },
  waterPlus: () => { const st = S(), k = todayKey(); st.waterLog = st.waterLog || {}; st.waterLog[k] = Math.min(10000, waterToday() + 250); saveStateNow(); renderDiet() },
  waterMinus: () => { const st = S(), k = todayKey(); st.waterLog = st.waterLog || {}; st.waterLog[k] = Math.max(0, waterToday() - 250); saveStateNow(); renderDiet() },
  waterGoal: () => openSheet(`<h2>Meta de água</h2><p class="muted" style="font-size:13px;line-height:1.55">Quanto você quer beber por dia? Cada copo conta 250 ml.</p><div class="quick-row">${[1500, 2000, 2500, 3000].map(v => `<button class="btn secondary" data-act="saveWaterGoal" data-ml="${v}">${fmt(v, 0)} ml</button>`).join('')}</div><div class="field"><label>OU DIGITE (ML/DIA)</label><input id="wGoal" class="wide-input" type="number" inputmode="numeric" min="250" max="10000" step="250" value="${esc(waterGoalMl())}"></div><button class="btn block" data-act="saveWaterGoal">Salvar meta</button>`),
  saveWaterGoal: d => { const v = Math.round(num(d && d.ml) || num(($('wGoal') || {}).value)); if (!v || v < 250 || v > 10000) { alert('Informe uma meta entre 250 e 10.000 ml.'); return } S().waterGoal = v; saveStateNow(); closeSheet(); renderDiet(); toast('Meta de água: ' + fmt(v, 0) + ' ml/dia.') },
  mealDone: d => { const tk = todayKey(), md = S().mealsDone || (S().mealsDone = {}), a = md[tk] || (md[tk] = []), i = a.indexOf(d.id); if (i >= 0) a.splice(i, 1); else a.push(d.id); saveStateNow(); renderDiet() },
  swapOpen: d => swapSheet(d.id),
  swapPick: d => { const m = subj.diet.meals.find(x => x.id === swapCtx.mealId); if (!m) return; const p = FD.parseItem((m.items || [])[+d.ix]); if (!p.food) { toast('Esse item não está na base — use a busca manual abaixo.'); return } swapCtx.ix = +d.ix; swapCtx.foodId = p.food.id; swapCtx.grams = p.grams; paintSwap(p.food, p.grams) },
  swapManual: () => { const food = FD.foodById($('swFood').value), grams = Math.round(num($('swGrams').value)); if (!food || grams < 5 || grams > 2000) { alert('Escolha o alimento e a quantidade em gramas (5 a 2.000).'); return } swapCtx.ix = -1; swapCtx.foodId = food.id; swapCtx.grams = grams; paintSwap(food, grams) },
  swapApply: d => {
    const e = swapEqs[+d.i]; if (!e || !swapCtx) return;
    const text = e.grams + 'g de ' + e.food.name.toLowerCase();
    if (subj.canEdit) {
      const m = subj.diet.meals.find(x => x.id === swapCtx.mealId); if (!m) return;
      m.items = m.items || [];
      if (swapCtx.ix >= 0) m.items[swapCtx.ix] = text; else m.items.push(text);
      saveDiet(); closeSheet(); renderDiet(); toast('Troca salva na dieta: ' + text + '.');
    } else if (swapCtx.ix >= 0) {
      const map = swapMap(); map[swapCtx.mealId + ':' + swapCtx.ix] = text;
      try { localStorage.setItem(swapKey(), JSON.stringify(map)) } catch { }
      closeSheet(); renderDiet(); toast('Troca de hoje anotada: ' + text + '. A dieta do professor não mudou.');
    } else closeSheet();
  },
  shopOpen: () => shopSheet(),
  shopToggle: d => { const set = shopChecked(); set.has(d.k) ? set.delete(d.k) : set.add(d.k); try { localStorage.setItem(shopKey(), JSON.stringify([...set])) } catch { } shopSheet() },
  shopClear: () => { try { localStorage.removeItem(shopKey()) } catch { } shopSheet() },
  shopCopy: () => copyText(shopTextNow(), 'Lista copiada!'),
  shopShare: () => { const t = shopTextNow(); if (navigator.share) navigator.share({ title: 'Lista de compras — ARES GYM', text: t }).catch(() => { }); else copyText(t, 'Lista copiada!') },
  addMeal: () => mealSheet(''), editMeal: d => mealSheet(d.id),
  saveMeal: d => { const name = $('mName').value.trim(); if (!name) { alert('Digite o nome da refeição.'); return } const macros = {}; MACROS.forEach(([k]) => { const v = num($('mMac_' + k).value); if (v > 0) macros[k] = Math.round(v) }); const m = { id: d.id || uid(), time: $('mTime').value || '', name, items: $('mItems').value.split('\n').map(s => s.trim()).filter(Boolean), note: $('mNote').value.trim(), macros }; const a = subj.diet.meals, i = a.findIndex(x => x.id === m.id); if (i >= 0) a[i] = m; else a.push(m); saveDiet(); closeSheet(); renderDiet() },
  delMeal: d => { if (!confirm('Remover esta refeição?')) return; subj.diet.meals = subj.diet.meals.filter(m => m.id !== d.id); saveDiet(); renderDiet() },
  dietGoal: () => openSheet(`<h2>Metas e orientações</h2><div class="field"><label>META DE PROTEÍNA (G POR DIA)</label><input id="gGoal" class="wide-input" type="number" inputmode="numeric" min="0" max="500" value="${esc(proteinGoal())}" placeholder="Ex.: 140"></div><div class="macro-grid">${[['kcal', 'KCAL / DIA'], ['carbs', 'CARBOIDRATO (G/DIA)'], ['fat', 'GORDURA (G/DIA)']].map(([k, l]) => `<div class="field"><label>${l}</label><input id="gMac_${k}" class="wide-input" type="number" inputmode="numeric" min="0" value="${num((subj.diet.macros || {})[k]) || ''}" placeholder="Opcional"></div>`).join('')}</div><div class="field"><label>ORIENTAÇÕES GERAIS</label><textarea id="gText" class="wide-input" style="min-height:140px" placeholder="Água, horários, suplementos, o que evitar…">${esc(subj.diet.guidance || '')}</textarea></div><button class="btn block" data-act="saveGoalDiet">Salvar</button>`),
  saveGoalDiet: () => { subj.diet.goal = Math.max(0, Math.round(num($('gGoal').value))) || 0; const rx = (subj.diet.macros || {}).cardioRx; subj.diet.macros = rx ? { cardioRx: rx } : {}; ['kcal', 'carbs', 'fat'].forEach(k => { const v = Math.round(num($('gMac_' + k).value)); if (v > 0) subj.diet.macros[k] = v }); subj.diet.guidance = $('gText').value.trim(); saveDiet(); closeSheet(); renderDiet() },
  newUser: d => newUserSheet(d.role),
  cuPassToggle: (d, el) => { const i = $('cuPass'); if (!i) return; i.type = i.type === 'password' ? 'text' : 'password'; el.textContent = i.type === 'password' ? 'Mostrar' : 'Ocultar' },
  cuPassGen: () => { const i = $('cuPass'); if (!i) return; const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%'; const buf = new Uint32Array(14); crypto.getRandomValues(buf); i.value = [...buf].map(n => chars[n % chars.length]).join(''); i.type = 'text'; toast('Senha forte gerada — copie e passe para a pessoa.') }, openStudent: d => { closeSheet(); openStudent(d.id) }, profSheet: d => profSheet(d.id),
  renameUser: async d => { const n = $('rnName').value.trim(); if (!n) return; try { await updateProfile(d.id, { name: n }) } catch (e) { toast(errMsg(e)); return } const u = usersCache.find(x => x.uid === d.id); if (u) u.name = n; if (subj && subj.uid === d.id) subj.profile.name = n; toast('Nome atualizado.'); closeSheet(); go(page) },
  toggleUser: d => { const u = usersCache.find(x => x.uid === d.id); if (!u) return; const off = u.active !== false; if (!confirm(off ? `Desativar ${u.name}? A pessoa não conseguirá mais entrar.` : `Reativar ${u.name}?`)) return; setActive(d.id, !off) },
  resetPw: async d => { const u = usersCache.find(x => x.uid === d.id); try { const { error } = await sb.auth.resetPasswordForEmail(u.email, { redirectTo: location.origin + location.pathname }); if (error) throw error; toast('Link enviado para ' + u.email) } catch (e) { toast(errMsg(e)) } },
  openTimer: () => timerSheet(), tToggle: () => { ac(); toggleTimer() }, tReset: () => resetTimer(), tDismiss: () => dismissTimer(), tAdd: d => addTime(+d.s), tPreset: d => { ac(); T.label = 'DESCANSO'; T.total = +d.s; T.remaining = +d.s; T.active = true; runTimer() }
};
F.init({ sb, me: () => me, subj: () => subj, state: () => S(), toast, openSheet, closeSheet, rerender, saveStateNow, saveSummary, findEx, curDay, savePlan, saveDiet, setSel: id => { sel = id }, wake, releaseWake, tone, applyInterval, startTimer: startRest, addPicked, hasActiveWorkout, openCardioShare: (a, j) => F3.openCardioShare(a, j) });
EV.init({ subj: () => subj, weekStreak, est1RM, openSheet, toast, saveStateNow, onRender: () => F3.renderFase3() });
F3.init({ subj: () => subj, weekStreak, openSheet, closeSheet, toast, errMsg });
Object.assign(ACT, F.ACT, EV.ACT, F3.ACT);
document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (!el) return; const f = ACT[el.dataset.act]; if (f) f(el.dataset, el) });
document.addEventListener('submit', e => { const f = e.target.closest('form[data-form]'); if (!f) return; e.preventDefault(); const fn = FORM[f.dataset.form]; if (fn) fn(f) });
document.addEventListener('input', e => {
  const t = e.target;
  if (t.classList.contains('setin') && subj && subj.self) { const r = setRow(t.dataset.eid, +t.dataset.s); r[t.dataset.f] = t.value; touch(); saveState() }
  else if (t.dataset.exnote !== undefined && subj && subj.self) { draftOf().notes[t.dataset.exnote] = t.value; touch(); saveState() }
  else if (t.id === 'sessNote' && subj && subj.self) { draftOf().note = t.value; saveState() }
  else if (t.id === 'libQ') { lib.q = t.value; lib.shown = 24; renderLibResults() }
  else if (t.id === 'pickQ') renderPick()
  else if (t.id === 'studentQ') { studentQ = t.value; paintStudents() }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.classList.contains('setchk')) {
    const eid = t.dataset.eid, s = +t.dataset.s, r = setRow(eid, s), row = t.closest('.setrow'), ex = findEx(eid), ty = E.typeOf(ex); r.done = t.checked;
    if (t.checked) {
      const ls = lastSet(ex.name, s, ex.lib), prev = s > 0 ? setRow(eid, s - 1) : null, plan = { time: { secs: ex.secs }, cardio: { min: ex.min, km: ex.km } }[ty] || {};
      (COLS[ty] || COLS.reps).forEach(([f]) => { if (r[f]) return; const v = ty === 'reps' ? ((ls && ls[f]) || (prev && prev[f]) || '') : (plan[f] || ''); const inp = row.querySelector(`[data-f="${esc(f)}"]`); if (v && inp) { r[f] = String(v); inp.value = v } });
    }
    row.classList.toggle('on', t.checked); const n = nSets(ex), a = draftOf().sets[eid] || []; t.closest('.exercise').classList.toggle('done', a.length >= n && a.slice(0, n).every(x => x.done));
    const list = curDay().exercises, ix = list.findIndex(x => x.id === eid), midGroup = ex.group && list[ix + 1] && list[ix + 1].group === ex.group;
    touch(); saveState(); updateWP();
    if (t.checked && ty === 'reps' && num(r.kg) > 0 && !prCelebrated.has(eid)) {
      const prev = maxLoadBefore(ex.name, ex.lib);
      if (prev > 0 && num(r.kg) > prev) { prCelebrated.add(eid); celebratePR(ex.name, num(r.kg), prev) }
    }
    if (t.checked && S().settings.autoRest && (ty === 'reps' || ty === 'time') && !midGroup) { ac(); startRest(S().settings.rest) }
    if (guidedOn) {
      if (t.checked && exIsDone(ex, draftOf())) { const nxt = allEx().find(x => !exIsDone(x, draftOf())); guidedEid = nxt ? nxt.id : eid; if (nxt) toast('Exercício concluído! Próximo: ' + nxt.name) }
      else guidedEid = eid;
      saveActiveWorkout(); renderWorkouts();
    }
  }
  else if (t.id === 'exSel') EV.renderExChart();
  else if (t.id === 'libEquip') { lib.equip = t.value; lib.shown = 24; renderLibResults() } else if (t.id === 'libLevel') { lib.level = t.value; lib.shown = 24; renderLibResults() }
  else if (t.id === 'setAuto') { S().settings.autoRest = t.checked; saveStateNow() } else if (t.id === 'setRest') { S().settings.rest = +t.value; saveStateNow() }
  else if (t.id === 'importFile') {
    const file = t.files[0]; if (!file) return; const rd = new FileReader();
    rd.onload = async () => { try { const x = JSON.parse(rd.result); if (!Array.isArray(x.sessions)) throw Error(); const n = await importData(x); renderProgress(); toast(n + ' treinos importados!') } catch { alert('Não foi possível importar. Escolha um backup válido do ARES GYM.') } }; rd.readAsText(file); t.value = '';
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('sheet').classList.contains('hidden')) closeSheet() });

/* ============ início ============ */
if (!CONFIGURED) { showLanding() }
else {
  sb.auth.onAuthStateChange(async (event, session) => {
    const user = session && session.user;
    currentUser = user || null;
    if (registering) return;
    if (event === 'PASSWORD_RECOVERY') { renderAuth('reset'); return }
    if (!user) { me = null; stopSubject(); subj = null; dismissTimer(); closeSheet(); await checkAdminExists(); await loadConfig(); await loadInvite(); const m = authMsg; authMsg = ''; if (invite) renderAuth('invite', m); else showLanding(m); return }
    if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') await boot(user);
  });
}
/* ============ aviso de nova versão (service worker) ============
   A versão nova instala e fica esperando (waiting). O aviso aparece sem
   bloquear a tela; só recarrega se a pessoa tocar em Atualizar. Tocando em
   Depois, não reaparece nesta sessão (numa próxima abertura, aparece de
   novo). Com treino ativo NA TELA do treino, o aviso espera sair dela —
   nada de banner por cima do descanso nem reload no meio da sessão. */
let swReg = null, swWaiting = null, swDismissed = false, swUpdating = false, swReloaded = false, swLastCheck = 0, swRetryTimer = null;
function workoutOnScreen() {
  if (document.querySelector('.cardio-live')) return true; // cardio ao vivo na tela
  if (page !== 'workouts') return false;
  try { const m = readActiveWorkout(); return !!(m && m.day === todayKey()) } catch { return false }
}
function reloadForUpdate() { if (swReloaded) return; swReloaded = true; location.reload() }
function showUpdateBanner(worker) {
  if (worker) swWaiting = worker;
  if (!swWaiting || swDismissed || swUpdating) return;
  if (document.querySelector('.update-banner')) return;
  if (workoutOnScreen()) { // adia: confere de novo até sair da tela do treino
    if (!swRetryTimer) swRetryTimer = setTimeout(() => { swRetryTimer = null; showUpdateBanner() }, 15000);
    return;
  }
  const el = document.createElement('div');
  el.className = 'update-banner'; el.setAttribute('role', 'status');
  const txt = document.createElement('div'); txt.className = 'ub-txt';
  const title = document.createElement('strong'); title.textContent = 'Nova versão disponível';
  const sub = document.createElement('small'); sub.textContent = 'Atualize para usar a versão mais recente do ARES GYM.';
  txt.append(title, sub);
  const later = document.createElement('button'); later.className = 'ub-later'; later.type = 'button'; later.textContent = 'Depois';
  later.onclick = () => { swDismissed = true; el.remove() };
  const now = document.createElement('button'); now.className = 'ub-update'; now.type = 'button'; now.textContent = 'Atualizar';
  now.onclick = () => {
    swUpdating = true; now.disabled = true; later.disabled = true; now.textContent = 'Atualizando…';
    if (swWaiting) swWaiting.postMessage({ type: 'SKIP_WAITING' });
    // Rede de segurança: se o controllerchange não vier (ex.: a versão nova
    // já assumiu), recarrega mesmo assim — uma única vez, só após o toque.
    setTimeout(reloadForUpdate, 4000);
  };
  el.append(txt, later, now);
  document.body.appendChild(el);
}
function checkForUpdate() {
  if (!swReg || Date.now() - swLastCheck < 60000) return;
  swLastCheck = Date.now();
  swReg.update().catch(() => { });
}
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // Só recarrega quando a troca de versão foi pedida no botão Atualizar.
  // Na primeira instalação o controllerchange também dispara (clients.claim)
  // e aí não pode recarregar.
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (swUpdating) reloadForUpdate() });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then(reg => {
      swReg = reg;
      if (reg.waiting && navigator.serviceWorker.controller) showUpdateBanner(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing; if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) showUpdateBanner(reg.waiting || nw);
        });
      });
      checkForUpdate(); // ao abrir
    }).catch(() => { });
  });
  // App instalado (principalmente no iPhone) pode ficar dias só "voltando"
  // sem recarregar: checa ao voltar pra frente e de tempos em tempos.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate() });
  window.addEventListener('focus', checkForUpdate);
  window.addEventListener('pageshow', checkForUpdate);
  setInterval(checkForUpdate, 45 * 60 * 1000);
}
