// ARES GYM — Fase 3: fotos de progresso (bucket privado, URL assinada)
// e exportar evolução (imagem via canvas, baixar/compartilhar).
import { $, esc, num, fmt, todayKey, dayLabel, exFor, exName } from './util.js';
import { listPhotos, uploadPhoto, deletePhoto, signedPhotoUrls, newId } from './data.js';

let C = null;
export const init = ctx => { C = ctx };
const subj = () => C.subj();
const S = () => subj().state;

/* ================= fotos de progresso ================= */
// Arquivos em progress-photos/<user_id>/<AAAA-MM-DD>_<peso>_<id>.jpg
// (peso 0 = não informado). Sem tabela nova: a lista vem do Storage.
let photos = null, photosUid = '', photosReady = null, compareSel = [];

const parsePhoto = (uid, o) => {
  const m = String(o.name || '').match(/^(\d{4}-\d{2}-\d{2})_([\d.]+)_/);
  return { path: uid + '/' + o.name, name: o.name, date: m ? m[1] : '', weight: m && Number(m[2]) > 0 ? Number(m[2]) : 0, url: '' };
};

async function loadPhotos() {
  const uid = subj().uid;
  if (photosUid !== uid) { photos = null; photosReady = null; compareSel = []; photosUid = uid }
  const box = $('photosCard'); if (!box) return;
  if (photos === null) {
    box.innerHTML = '<div class="empty">Carregando fotos…</div>';
    try {
      const r = await listPhotos(uid);
      photosReady = r.ready;
      photos = (r.files || []).map(o => parsePhoto(uid, o)).sort((a, b) => b.date.localeCompare(a.date) || b.name.localeCompare(a.name));
      if (photos.length) {
        const urls = await signedPhotoUrls(photos.map(p => p.path));
        photos.forEach(p => { p.url = urls[p.path] || '' });
      }
    } catch (e) { photos = []; photosReady = true; C.toast(C.errMsg(e)) }
    if (photosUid !== subj().uid) return; // trocou de aluno no meio
  }
  paintPhotos();
}

function paintPhotos() {
  const box = $('photosCard'); if (!box || photos === null) return;
  const self = subj().self;
  let h = `<div class="row top"><div><h3 class="section-title">Fotos de progresso</h3><p class="muted sm">${self ? 'Privadas: só você, seu professor e o administrador veem.' : 'Fotos privadas do aluno.'}</p></div>${photos.length ? `<span class="chipx big">${photos.length} foto${photos.length === 1 ? '' : 's'}</span>` : ''}</div>`;
  if (photosReady === false) {
    h += '<div class="notice">Fotos ainda não ativadas neste projeto. O administrador precisa rodar o arquivo <b>supabase/photos.sql</b> no SQL Editor do Supabase (passo 9 do SUPABASE.md). O resto do app funciona normalmente.</div>';
    box.innerHTML = h; return;
  }
  if (self) h += `<div class="photo-add"><div class="field"><label>DATA</label><input id="phDate" type="date" class="wide-input" value="${esc(todayKey())}" max="${todayKey()}"></div><div class="field"><label>PESO (KG, OPCIONAL)</label><input id="phWeight" type="number" inputmode="decimal" min="1" max="500" step=".1" class="wide-input" placeholder="Ex.: 74.0"></div><button class="btn secondary" data-act="photoPick">+ Enviar foto</button><input type="file" id="photoFile" accept="image/*" class="hidden"></div><p class="muted sm">A foto é reduzida no aparelho antes de enviar, para economizar espaço.</p>`;
  if (!photos.length) { h += `<div class="empty">${self ? 'Nenhuma foto ainda. Envie a primeira para acompanhar sua evolução visual.' : 'O aluno ainda não enviou fotos de progresso.'}</div>`; box.innerHTML = h; bindPhotoInput(); return }
  const sel = compareSel.filter(p => photos.some(x => x.path === p));
  const pair = sel.length === 2 ? sel.map(p => photos.find(x => x.path === p)).sort((a, b) => a.date.localeCompare(b.date)) : null;
  if (pair) h += `<div class="photo-compare">${pair.map(p => `<figure><img src="${esc(p.url)}" alt="Foto de progresso de ${esc(dayLabel(p.date))}"><figcaption>${esc(dayLabel(p.date))}${p.weight ? ' · ' + fmt(p.weight) + ' kg' : ''}</figcaption></figure>`).join('')}</div><p class="muted sm">Comparando as duas fotos selecionadas. Toque em outras duas para trocar.</p>`;
  else h += '<p class="muted sm">Toque em duas fotos para comparar lado a lado.</p>';
  h += `<div class="photo-grid">${photos.map(p => `<figure class="photo-item ${sel.includes(p.path) ? 'sel' : ''}"><button class="photo-thumb" data-act="photoCompare" data-p="${esc(p.path)}" aria-label="Selecionar foto de ${esc(dayLabel(p.date))} para comparar"><img src="${esc(p.url)}" alt="Foto de progresso de ${esc(dayLabel(p.date))}" loading="lazy"></button><figcaption>${esc(dayLabel(p.date))}${p.weight ? ' · ' + fmt(p.weight) + ' kg' : ''}</figcaption>${self ? `<button class="linkundo" data-act="photoDel" data-p="${esc(p.path)}">Excluir</button>` : ''}</figure>`).join('')}</div>`;
  box.innerHTML = h; bindPhotoInput();
}

function bindPhotoInput() {
  const inp = $('photoFile'); if (!inp) return;
  inp.addEventListener('change', async () => {
    const file = inp.files && inp.files[0]; inp.value = '';
    if (!file) return;
    const date = ($('phDate') && $('phDate').value) || todayKey();
    const weight = num($('phWeight') && $('phWeight').value);
    try {
      C.toast('Preparando e enviando foto…');
      const blob = await compressImage(file);
      const path = subj().uid + '/' + date + '_' + (weight > 0 ? weight : 0) + '_' + newId() + '.jpg';
      await uploadPhoto(path, blob);
      photos = null; await loadPhotos(); C.toast('Foto enviada!');
    } catch (e) { C.toast(C.errMsg(e)) }
  });
}

// Redimensiona para no máximo 1280px no maior lado e converte para JPEG.
async function compressImage(file) {
  let bmp = null;
  try { bmp = await createImageBitmap(file) } catch { /* cai no Image abaixo */ }
  if (!bmp) bmp = await new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = URL.createObjectURL(file) });
  const w = bmp.width, h = bmp.height, scale = Math.min(1, 1280 / Math.max(w, h));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w * scale)); cv.height = Math.max(1, Math.round(h * scale));
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  return new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error('Não foi possível preparar a foto.')), 'image/jpeg', 0.82));
}

/* ================= exportar evolução ================= */
function shareStats() {
  const ss = subj().sessions, acts = subj().acts || [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 29);
  const ck = cutoff.toISOString().slice(0, 10);
  const recent = ss.filter(s => s.day >= ck);
  const days = new Set([...ss.map(s => s.day), ...acts.map(a => a.day)].filter(Boolean));
  const prs = ss.reduce((n, s) => n + (s.prs ? s.prs.length : 0), 0);
  const vol = ss.reduce((n, s) => n + (s.volume || 0), 0);
  const w = S().weights || [], ms = S().measures || [];
  return {
    total: ss.length, recent: recent.length, activeDays: days.size,
    streak: C.weekStreak(), prs, vol,
    weight: w.length ? Number(w[w.length - 1].weight) : 0,
    weightDelta: w.length > 1 ? Number(w[w.length - 1].weight) - Number(w[0].weight) : null,
    waist: ms.length && ms[ms.length - 1].waist ? Number(ms[ms.length - 1].waist) : 0
  };
}


// Fundo + logo + rodapé comuns aos cartões compartilháveis (1080×1350).
function drawBrand(x, W, H) {
  x.fillStyle = '#09090b'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#a3e635'; x.fillRect(0, 0, W, 14);
  x.fillStyle = '#a3e635'; x.beginPath(); x.roundRect(72, 72, 104, 104, 26); x.fill();
  x.fillStyle = '#09090b'; x.font = '900 68px system-ui, sans-serif'; x.textAlign = 'center'; x.fillText('A', 124, 148);
  x.textAlign = 'left'; x.fillStyle = '#fafafa'; x.font = '800 54px system-ui, sans-serif'; x.fillText('ARES GYM', 208, 128);
  x.fillStyle = '#a1a1aa'; x.font = '500 30px system-ui, sans-serif'; x.fillText('Treino · Dieta · Evolução', 210, 172);
  x.fillStyle = '#71717a'; x.font = '500 28px system-ui, sans-serif';
  x.fillText('@treinecom.ares', 72, H - 64);
}
// Corta o texto com reticências para caber em maxW (fonte já definida em x).
function fitText(x, txt, maxW) {
  txt = String(txt || '');
  if (x.measureText(txt).width <= maxW) return txt;
  while (txt.length > 1 && x.measureText(txt + '…').width > maxW) txt = txt.slice(0, -1).trimEnd();
  return txt + '…';
}
// Quebra em até 2 linhas; a segunda é cortada com reticências se precisar.
function wrap2(x, txt, maxW) {
  const words = String(txt || '').split(/\s+/).filter(Boolean), lines = [''];
  words.forEach(w => {
    const t = lines[lines.length - 1] ? lines[lines.length - 1] + ' ' + w : w;
    if (x.measureText(t).width <= maxW || !lines[lines.length - 1]) lines[lines.length - 1] = t;
    else if (lines.length < 2) lines.push(w);
    else lines[1] += ' ' + w;
  });
  return lines.map((l, i) => i === 1 ? fitText(x, l, maxW) : l);
}

function drawShareCard(opts) {
  const st = shareStats(), W = 1080, H = 1350;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  drawBrand(x, W, H);
  x.fillStyle = '#fafafa'; x.font = '800 64px system-ui, sans-serif';
  x.fillText(opts.name ? 'Evolução de ' + String(subj().profile.name).split(' ')[0] : 'Minha evolução', 72, 300);
  x.fillStyle = '#a1a1aa'; x.font = '500 32px system-ui, sans-serif';
  x.fillText('Últimos 30 dias · ' + new Date().toLocaleDateString('pt-BR'), 72, 352);
  const cells = [
    [String(st.recent), 'treinos em 30 dias'],
    [String(st.total), 'treinos no total'],
    [st.streak + (st.streak === 1 ? ' semana' : ' semanas'), 'de sequência ativa'],
    [String(st.prs), 'recordes de carga'],
    [fmt(st.vol / 1000, 1) + ' t', 'de volume levantado'],
    [String(st.activeDays), 'dias ativos registrados']
  ];
  if (opts.weight && st.weight) cells.push([fmt(st.weight) + ' kg', st.weightDelta != null && st.weightDelta !== 0 ? 'peso atual (' + (st.weightDelta > 0 ? '+' : '−') + fmt(Math.abs(st.weightDelta)) + ' kg)' : 'peso atual']);
  if (opts.measures && st.waist) cells.push([fmt(st.waist) + ' cm', 'de cintura']);
  cells.slice(0, 8).forEach(([v, l], i) => {
    const cx = 72 + (i % 2) * 484, cy = 420 + Math.floor(i / 2) * 196;
    x.fillStyle = '#18181b'; x.beginPath(); x.roundRect(cx, cy, 452, 168, 24); x.fill();
    x.strokeStyle = '#27272a'; x.stroke();
    x.fillStyle = '#a3e635'; x.font = '800 58px system-ui, sans-serif'; x.fillText(v, cx + 36, cy + 84);
    x.fillStyle = '#d4d4d8'; x.font = '500 29px system-ui, sans-serif'; x.fillText(l, cx + 36, cy + 132);
  });
  return cv;
}

let shareBlob = null, shareUrl = '';
async function refreshSharePreview() {
  const opts = { name: $('shName').checked, weight: $('shWeight').checked, measures: $('shMeas').checked };
  const cv = drawShareCard(opts);
  shareBlob = await new Promise(res => cv.toBlob(res, 'image/png'));
  if (shareUrl) URL.revokeObjectURL(shareUrl);
  shareUrl = URL.createObjectURL(shareBlob);
  $('shareImg').src = shareUrl;
}

/* ================= imagem do treino concluído =================
   Gerada na hora a partir dos dados da sessão salva — nenhuma imagem
   fica guardada no servidor, então não pesa e não expira: o histórico
   regenera a mesma imagem quando quiser, inclusive de treinos antigos. */
const entrySets = e => (e.setsData && e.setsData.length) || num(e.sets) || 0;
const entryMaxLoad = e => Math.max(num(e.load), ...((e.setsData || []).map(r => num(r.kg))), 0);
// Nome em português: o salvo já é PT; histórico antigo em inglês com
// vínculo de biblioteca é traduzido quando a biblioteca já carregou.
const entryName = e => { const lib = exFor({ name: e.exercise, lib: e.lib }); return lib ? exName(lib) : (e.exercise || 'Exercício') };
function entryBest(e) {
  const sd = e.setsData || [], kg = entryMaxLoad(e);
  if (kg > 0) return fmt(kg) + ' kg';
  const secs = Math.max(0, ...sd.map(r => num(r.secs)));
  if (secs > 0) return secs >= 60 ? Math.floor(secs / 60) + 'min' + (secs % 60 ? ' ' + (secs % 60) + 's' : '') : secs + 's';
  const km = Math.max(0, ...sd.map(r => num(r.km)));
  if (km > 0) return fmt(km) + ' km';
  const rounds = Math.max(0, ...sd.map(r => num(r.rounds)));
  if (rounds > 0) return rounds + (rounds === 1 ? ' round' : ' rounds');
  return entrySets(e) ? entrySets(e) + (entrySets(e) === 1 ? ' série' : ' séries') : '';
}
function workoutStats(sess) {
  const all = sess.entries || [];
  const done = all.filter(e => e.done || entrySets(e) > 0);
  const entries = done.length ? done : all;
  const sets = num(sess.sets) || entries.reduce((n, e) => n + entrySets(e), 0);
  const vol = num(sess.volume) || entries.reduce((n, e) => n + (e.setsData || []).reduce((m, r) => m + num(r.kg) * num(r.reps), 0), 0);
  const top = entries.slice().sort((a, b) => entryMaxLoad(b) - entryMaxLoad(a) || entrySets(b) - entrySets(a));
  return { entries, sets, vol: Math.round(vol), top, prs: sess.prs || [], min: sess.duration ? Math.max(1, Math.round(sess.duration / 60)) : 0 };
}

function drawWorkoutCard(sess, showName) {
  const st = workoutStats(sess), W = 1080, H = 1350;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  drawBrand(x, W, H);
  // título: nome da ficha (até 2 linhas)
  x.fillStyle = '#a3e635'; x.font = '700 30px system-ui, sans-serif';
  x.fillText('TREINO CONCLUÍDO', 72, 262);
  x.fillStyle = '#fafafa'; x.font = '800 56px system-ui, sans-serif';
  const lines = wrap2(x, sess.name || 'Treino', W - 144);
  lines.forEach((l, i) => x.fillText(l, 72, 334 + i * 66));
  let y = 334 + lines.length * 66;
  const date = sess.date ? new Date(sess.date) : null;
  const dateTxt = date && !isNaN(date) ? date.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }) : '';
  const who = showName && subj().profile && subj().profile.name ? String(subj().profile.name).split(' ')[0] : '';
  x.fillStyle = '#a1a1aa'; x.font = '500 32px system-ui, sans-serif';
  x.fillText(fitText(x, [who, dateTxt].filter(Boolean).join(' · '), W - 144), 72, y + 6);
  y += 46;
  // números do treino (campo que a sessão antiga não tem é omitido)
  const cells = [];
  if (st.min) cells.push([st.min + ' min', 'duração']);
  cells.push([String(st.entries.length), st.entries.length === 1 ? 'exercício' : 'exercícios']);
  if (st.sets) cells.push([String(st.sets), st.sets === 1 ? 'série' : 'séries']);
  if (st.vol) cells.push([fmt(st.vol, 0) + ' kg', 'volume total']);
  const cw = (W - 144 - (cells.length - 1) * 24) / cells.length;
  cells.forEach(([v, l], i) => {
    const cx = 72 + i * (cw + 24);
    x.fillStyle = '#18181b'; x.beginPath(); x.roundRect(cx, y, cw, 138, 24); x.fill();
    x.strokeStyle = '#27272a'; x.stroke();
    // fonte encolhe até caber (ex.: "12.400 kg" em 4 células) sem cortar
    let fs = 46; x.font = '800 ' + fs + 'px system-ui, sans-serif';
    while (fs > 30 && x.measureText(v).width > cw - 48) { fs -= 4; x.font = '800 ' + fs + 'px system-ui, sans-serif' }
    x.fillStyle = '#a3e635'; x.fillText(fitText(x, v, cw - 48), cx + 28, y + 68);
    x.fillStyle = '#d4d4d8'; x.font = '500 26px system-ui, sans-serif';
    x.fillText(fitText(x, l, cw - 48), cx + 28, y + 110);
  });
  y += 138 + 32;
  // recordes da sessão
  if (st.prs.length) {
    x.fillStyle = '#292524'; x.beginPath(); x.roundRect(72, y, W - 144, 84, 24); x.fill();
    x.strokeStyle = '#a16207'; x.stroke();
    x.fillStyle = '#facc15'; x.font = '800 34px system-ui, sans-serif';
    const prTxt = '🏆 ' + st.prs.length + (st.prs.length === 1 ? ' recorde: ' : ' recordes: ') +
      st.prs.map(p => entryName({ exercise: p.exercise, lib: '' }) + ' ' + fmt(p.load) + ' kg').join(' · ');
    x.fillText(fitText(x, prTxt, W - 144 - 64), 104, y + 56);
    y += 84 + 32;
  }
  // exercícios principais com a maior carga (ou melhor marca)
  const room = Math.max(0, Math.floor((H - 130 - y - 26) / 68));
  const shown = st.top.slice(0, Math.min(room, st.top.length > room ? room - 1 : room));
  if (shown.length) {
    x.fillStyle = '#71717a'; x.font = '700 26px system-ui, sans-serif';
    x.fillText('EXERCÍCIOS', 72, y + 8); y += 26;
    shown.forEach(e => {
      y += 68;
      x.fillStyle = '#fafafa'; x.font = '600 32px system-ui, sans-serif';
      const best = entryBest(e);
      x.textAlign = 'right'; x.fillStyle = '#a3e635'; x.font = '800 32px system-ui, sans-serif';
      if (best) x.fillText(best, W - 72, y);
      const bw = best ? x.measureText(best).width + 32 : 0;
      x.textAlign = 'left'; x.fillStyle = '#fafafa'; x.font = '600 32px system-ui, sans-serif';
      x.fillText(fitText(x, entryName(e), W - 144 - bw), 72, y);
      x.strokeStyle = '#27272a'; x.beginPath(); x.moveTo(72, y + 22); x.lineTo(W - 72, y + 22); x.stroke();
    });
    const rest = st.top.length - shown.length;
    if (rest > 0) {
      y += 68; x.fillStyle = '#a1a1aa'; x.font = '500 32px system-ui, sans-serif';
      x.fillText('+ ' + rest + (rest === 1 ? ' exercício' : ' exercícios'), 72, y);
    }
  }
  return cv;
}

let wShareBlob = null, wShareUrl = '', wShareSess = null, wShareFile = 'ares-gym-treino.png';
async function refreshWorkoutPreview() {
  if (!wShareSess) return;
  const cv = drawWorkoutCard(wShareSess, $('wShName') && $('wShName').checked);
  wShareBlob = await new Promise(res => cv.toBlob(res, 'image/png'));
  if (wShareUrl) URL.revokeObjectURL(wShareUrl);
  wShareUrl = URL.createObjectURL(wShareBlob);
  const img = $('wShareImg'); if (img) img.src = wShareUrl;
}
// Abre a prévia da imagem de um treino. justFinished muda só o texto:
// o fluxo de conclusão e a limpeza do treino ativo já aconteceram antes.
export async function openWorkoutShare(sess, justFinished) {
  if (!sess) return;
  wShareSess = sess;
  wShareFile = 'ares-gym-treino-' + (sess.day || todayKey()) + '.png';
  const prs = (sess.prs || []).length;
  C.openSheet(`<h2>${justFinished ? (prs ? 'Treino concluído com recorde! 🏆' : 'Treino concluído! 💪') : 'Imagem do treino'}</h2><p class="muted" style="font-size:12.5px;line-height:1.55">${justFinished ? 'Treino salvo no histórico. ' : ''}A imagem é gerada na hora a partir deste treino — nada fica guardado no servidor. Peso e medidas nunca entram nela.</p>
  <label class="checkrow"><input type="checkbox" id="wShName" checked> ${subj().self ? 'Mostrar meu primeiro nome' : 'Mostrar o primeiro nome do aluno'}</label>
  <img id="wShareImg" class="share-img" alt="Prévia da imagem do treino">
  <div class="footer-actions"><button class="btn" data-act="workoutShareSend">Compartilhar</button><button class="btn secondary" data-act="workoutShareDownload">Baixar imagem</button></div>
  <button class="btn ghost block" data-act="closeSheet">${justFinished ? 'Continuar' : 'Fechar'}</button>`);
  $('wShName').addEventListener('change', refreshWorkoutPreview);
  await refreshWorkoutPreview();
}

export function renderFase3() {
  const sc = $('shareCard');
  if (sc) sc.innerHTML = `<div class="row top"><div><h3 class="section-title">Compartilhar evolução</h3><p class="muted sm">Gere uma imagem com seus números para baixar ou postar.</p></div><button class="btn small" data-act="shareOpen">Gerar imagem</button></div>`;
  loadPhotos();
}

export const ACT = {
  photoPick: () => { const i = $('photoFile'); if (i) i.click() },
  photoCompare: d => {
    const i = compareSel.indexOf(d.p);
    if (i >= 0) compareSel.splice(i, 1);
    else { compareSel.push(d.p); if (compareSel.length > 2) compareSel.shift() }
    paintPhotos();
  },
  photoDel: async d => {
    if (!confirm('Excluir esta foto de progresso?')) return;
    try { await deletePhoto(d.p); photos = null; compareSel = compareSel.filter(p => p !== d.p); await loadPhotos(); C.toast('Foto excluída.') }
    catch (e) { C.toast(C.errMsg(e)) }
  },
  shareOpen: async () => {
    C.openSheet(`<h2>Compartilhar evolução</h2><p class="muted" style="font-size:12.5px;line-height:1.55">Escolha o que aparece na imagem. Nada além disso é compartilhado.</p>
    <label class="checkrow"><input type="checkbox" id="shName" checked> Mostrar meu primeiro nome</label>
    <label class="checkrow"><input type="checkbox" id="shWeight"> Mostrar peso atual</label>
    <label class="checkrow"><input type="checkbox" id="shMeas"> Mostrar medida de cintura</label>
    <img id="shareImg" class="share-img" alt="Prévia da imagem de evolução">
    <div class="footer-actions"><button class="btn" data-act="shareSend">Compartilhar</button><button class="btn secondary" data-act="shareDownload">Baixar imagem</button></div>
    <button class="btn ghost block" data-act="closeSheet">Fechar</button>`);
    ['shName', 'shWeight', 'shMeas'].forEach(id => $(id).addEventListener('change', refreshSharePreview));
    await refreshSharePreview();
  },
  shareDownload: () => {
    if (!shareBlob) return;
    const a = document.createElement('a'); a.href = shareUrl; a.download = 'ares-gym-evolucao-' + todayKey() + '.png';
    document.body.appendChild(a); a.click(); a.remove();
  },
  workoutShare: d => { const sess = subj().sessions.find(x => x.id === d.id); if (sess) openWorkoutShare(sess, false) },
  workoutShareDownload: () => {
    if (!wShareBlob) return;
    const a = document.createElement('a'); a.href = wShareUrl; a.download = wShareFile;
    document.body.appendChild(a); a.click(); a.remove();
  },
  workoutShareSend: async () => {
    if (!wShareBlob) return;
    const file = new File([wShareBlob], wShareFile, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Meu treino no ARES GYM' }) } catch { /* usuário cancelou */ }
    } else { ACT.workoutShareDownload(); C.toast('Imagem baixada — é só postar onde quiser.') }
  },
  shareSend: async () => {
    if (!shareBlob) return;
    const file = new File([shareBlob], 'ares-gym-evolucao.png', { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Minha evolução no ARES GYM' }) } catch { /* usuário cancelou */ }
    } else { ACT.shareDownload(); C.toast('Imagem baixada — é só postar onde quiser.') }
  }
};
