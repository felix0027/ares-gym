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


const logoImg = new Image(); logoImg.src = 'icon.svg';
function drawLogo(x) {
  x.save(); x.beginPath(); x.roundRect(72, 72, 104, 104, 26); x.clip();
  if (logoImg.complete && logoImg.naturalWidth) x.drawImage(logoImg, 72, 72, 104, 104);
  else { x.fillStyle = '#000'; x.fillRect(72, 72, 104, 104); x.fillStyle = '#fff'; x.font = '900 68px system-ui, sans-serif'; x.textAlign = 'center'; x.fillText('A', 124, 148); }
  x.restore();
}
// Fundo + logo + rodapé comuns aos cartões compartilháveis (1080×1350).
function drawBrand(x, W, H) {
  x.fillStyle = '#09090b'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#a3e635'; x.fillRect(0, 0, W, 14);
  drawLogo(x);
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
function workoutStats(sess) {
  const all = sess.entries || [];
  const done = all.filter(e => e.done || entrySets(e) > 0);
  const entries = done.length ? done : all;
  const sets = num(sess.sets) || entries.reduce((n, e) => n + entrySets(e), 0);
  const vol = num(sess.volume) || entries.reduce((n, e) => n + (e.setsData || []).reduce((m, r) => m + num(r.kg) * num(r.reps), 0), 0);
  return { entries, sets, vol: Math.round(vol), prs: sess.prs || [], min: sess.duration ? Math.max(1, Math.round(sess.duration / 60)) : 0 };
}

function drawWorkoutCard(sess, showName) {
  const st = workoutStats(sess), W = 1080, H = 1350;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  drawBrand(x, W, H);
  // brilho verde sutil no canto e "A" gigante vazado ao fundo
  const glow = x.createRadialGradient(W - 60, 240, 40, W - 60, 240, 560);
  glow.addColorStop(0, 'rgba(163,230,53,.16)'); glow.addColorStop(1, 'rgba(163,230,53,0)');
  x.fillStyle = glow; x.fillRect(0, 0, W, H);
  x.strokeStyle = 'rgba(163,230,53,.10)'; x.lineWidth = 3;
  x.font = '900 720px system-ui, sans-serif'; x.textAlign = 'right';
  x.strokeText('A', W + 40, H - 40); x.textAlign = 'left';
  // título: nome da ficha (até 2 linhas)
  x.fillStyle = '#a3e635'; x.font = '700 34px system-ui, sans-serif';
  x.fillText('TREINO CONCLUÍDO', 72, 276);
  x.fillStyle = '#fafafa'; x.font = '800 68px system-ui, sans-serif';
  const lines = wrap2(x, sess.name || 'Treino', W - 144);
  lines.forEach((l, i) => x.fillText(l, 72, 352 + i * 76));
  let y = 352 + lines.length * 76;
  const date = sess.date ? new Date(sess.date) : null;
  const dateTxt = date && !isNaN(date) ? date.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }) : '';
  const who = showName && subj().profile && subj().profile.name ? String(subj().profile.name).split(' ')[0] : '';
  x.fillStyle = '#a1a1aa'; x.font = '500 36px system-ui, sans-serif';
  x.fillText(fitText(x, [who, dateTxt].filter(Boolean).join(' · '), W - 144), 72, y + 4);
  y += 54;
  // números do treino em grade grande (campo que a sessão antiga não
  // tem é omitido; a última linha estica para preencher a largura)
  const cells = [];
  if (st.min) cells.push([st.min + ' min', 'duração']);
  cells.push([String(st.entries.length), st.entries.length === 1 ? 'exercício' : 'exercícios']);
  if (st.sets) cells.push([String(st.sets), st.sets === 1 ? 'série' : 'séries']);
  if (st.vol) cells.push([fmt(st.vol, 0) + ' kg', 'volume total']);
  const perRow = cells.length === 1 ? 1 : 2, cellH = 168, gap = 24;
  for (let r = 0; r * perRow < cells.length; r++) {
    const row = cells.slice(r * perRow, r * perRow + perRow);
    const cw = (W - 144 - (row.length - 1) * gap) / row.length;
    row.forEach(([v, l], i) => {
      const cx = 72 + i * (cw + gap), cy = y + r * (cellH + gap);
      x.fillStyle = '#18181b'; x.beginPath(); x.roundRect(cx, cy, cw, cellH, 28); x.fill();
      x.strokeStyle = '#27272a'; x.lineWidth = 2; x.stroke();
      // fonte encolhe até caber (ex.: "12.400 kg") sem cortar
      let fs = 72; x.font = '800 ' + fs + 'px system-ui, sans-serif';
      while (fs > 40 && x.measureText(v).width > cw - 72) { fs -= 4; x.font = '800 ' + fs + 'px system-ui, sans-serif' }
      x.fillStyle = '#a3e635'; x.fillText(fitText(x, v, cw - 72), cx + 40, cy + 92);
      x.fillStyle = '#d4d4d8'; x.font = '500 34px system-ui, sans-serif';
      x.fillText(fitText(x, l, cw - 72), cx + 40, cy + 140);
    });
  }
  y += Math.ceil(cells.length / perRow) * (cellH + gap) - gap + 28;
  // recordes da sessão
  if (st.prs.length) {
    x.fillStyle = '#292524'; x.beginPath(); x.roundRect(72, y, W - 144, 96, 28); x.fill();
    x.strokeStyle = '#a16207'; x.lineWidth = 2; x.stroke();
    x.fillStyle = '#facc15'; x.font = '800 40px system-ui, sans-serif';
    const prTxt = '🏆 ' + st.prs.length + (st.prs.length === 1 ? ' recorde: ' : ' recordes: ') +
      st.prs.map(p => entryName({ exercise: p.exercise, lib: '' }) + ' ' + fmt(p.load) + ' kg').join(' · ');
    x.fillText(fitText(x, prTxt, W - 144 - 80), 112, y + 62);
    y += 96 + 28;
  }
  // fechamento ancorado acima do rodapé, para o cartão não ficar vazio
  const fy = Math.max(y + 30, H - 252);
  x.strokeStyle = '#27272a'; x.lineWidth = 2;
  x.beginPath(); x.moveTo(72, fy); x.lineTo(W - 72, fy); x.stroke();
  x.fillStyle = '#fafafa'; x.font = '800 46px system-ui, sans-serif';
  x.fillText(st.prs.length ? 'Recorde batido. Segue o jogo.' : 'Mais um treino entregue.', 72, fy + 78);
  x.fillStyle = '#a1a1aa'; x.font = '500 32px system-ui, sans-serif';
  x.fillText('Constância vence motivação.', 72, fy + 130);
  return cv;
}


/* ---- opção "com foto": story 1080×1920, foto só no aparelho ----
   A foto escolhida é composta no canvas local e nunca é enviada nem
   guardada: fechar a prévia descarta tudo. */
function drawCover(x, img, dx, dy, dw, dh) {
  const iw = img.width || img.naturalWidth, ih = img.height || img.naturalHeight;
  const s = Math.max(dw / iw, dh / ih), sw = dw / s, sh = dh / s;
  x.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, dx, dy, dw, dh);
}
function drawWorkoutPhotoCard(sess, showName, photo) {
  const st = workoutStats(sess), W = 1080, H = 1920;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  // fundo preto com faixas diagonais e filetes verde-neon
  x.fillStyle = '#050506'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#0d0d10';
  x.beginPath(); x.moveTo(0, 0); x.lineTo(760, 0); x.lineTo(300, H); x.lineTo(0, H); x.closePath(); x.fill();
  x.fillStyle = '#101014';
  x.beginPath(); x.moveTo(W, 0); x.lineTo(W, 520); x.lineTo(560, 0); x.closePath(); x.fill();
  x.strokeStyle = 'rgba(163,230,53,.55)'; x.lineWidth = 4;
  x.beginPath(); x.moveTo(W - 40, 0); x.lineTo(120, H); x.stroke();
  x.strokeStyle = 'rgba(163,230,53,.18)';
  x.beginPath(); x.moveTo(0, 260); x.lineTo(420, 0); x.stroke();
  const glow = x.createRadialGradient(W - 80, 620, 40, W - 80, 620, 640);
  glow.addColorStop(0, 'rgba(163,230,53,.14)'); glow.addColorStop(1, 'rgba(163,230,53,0)');
  x.fillStyle = glow; x.fillRect(0, 0, W, H);
  // cartão da foto, inclinado à esquerda
  x.save(); x.translate(330, 730); x.rotate(-0.035);
  x.shadowColor = 'rgba(0,0,0,.65)'; x.shadowBlur = 48; x.shadowOffsetY = 24;
  x.fillStyle = '#18181b'; x.beginPath(); x.roundRect(-300, -580, 600, 1160, 36); x.fill();
  x.shadowColor = 'transparent';
  x.save(); x.beginPath(); x.roundRect(-300, -580, 600, 1160, 36); x.clip();
  if (photo) drawCover(x, photo, -300, -580, 600, 1160);
  x.restore();
  x.strokeStyle = '#fafafa'; x.lineWidth = 5;
  x.beginPath(); x.roundRect(-300, -580, 600, 1160, 36); x.stroke();
  x.restore();
  // cartão do treino, inclinado e sobreposto à direita
  x.save(); x.translate(745, 895); x.rotate(0.03);
  x.shadowColor = 'rgba(0,0,0,.7)'; x.shadowBlur = 52; x.shadowOffsetY = 26;
  x.fillStyle = '#0c0c0e'; x.beginPath(); x.roundRect(-305, -490, 610, 980, 36); x.fill();
  x.shadowColor = 'transparent';
  x.save(); x.beginPath(); x.roundRect(-305, -490, 610, 980, 36); x.clip();
  x.fillStyle = '#a3e635'; x.fillRect(-305, -490, 610, 10);
  const g2 = x.createRadialGradient(300, -360, 30, 300, -360, 520);
  g2.addColorStop(0, 'rgba(163,230,53,.16)'); g2.addColorStop(1, 'rgba(163,230,53,0)');
  x.fillStyle = g2; x.fillRect(-305, -490, 610, 980);
  x.strokeStyle = 'rgba(163,230,53,.10)'; x.lineWidth = 3;
  x.font = '900 520px system-ui, sans-serif'; x.textAlign = 'right';
  x.strokeText('A', 330, 470); x.textAlign = 'left';
  x.restore();
  x.strokeStyle = '#3f3f46'; x.lineWidth = 2;
  x.beginPath(); x.roundRect(-305, -490, 610, 980, 36); x.stroke();
  // cabeçalho do cartão
  x.save(); x.beginPath(); x.roundRect(-253, -408, 84, 84, 20); x.clip();
  if (logoImg.complete && logoImg.naturalWidth) x.drawImage(logoImg, -253, -408, 84, 84);
  else { x.fillStyle = '#000'; x.fillRect(-253, -408, 84, 84); x.fillStyle = '#fff'; x.font = '900 54px system-ui, sans-serif'; x.textAlign = 'center'; x.fillText('A', -211, -348); x.textAlign = 'left' }
  x.restore();
  x.fillStyle = '#fafafa'; x.font = '800 46px system-ui, sans-serif'; x.fillText('ARES GYM', -148, -362);
  x.fillStyle = '#a1a1aa'; x.font = '500 26px system-ui, sans-serif'; x.fillText('Treino · Dieta · Evolução', -146, -326);
  x.fillStyle = '#a3e635'; x.font = '700 28px system-ui, sans-serif'; x.fillText('TREINO CONCLUÍDO', -253, -258);
  x.fillStyle = '#fafafa'; x.font = '800 52px system-ui, sans-serif';
  const lines = wrap2(x, sess.name || 'Treino', 506);
  lines.forEach((l, i) => x.fillText(l, -253, -196 + i * 60));
  let y = -196 + lines.length * 60;
  const date = sess.date ? new Date(sess.date) : null;
  const dateTxt = date && !isNaN(date) ? date.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }) : '';
  const who = showName && subj().profile && subj().profile.name ? String(subj().profile.name).split(' ')[0] : '';
  x.fillStyle = '#a1a1aa'; x.font = '500 27px system-ui, sans-serif';
  x.fillText(fitText(x, [who, dateTxt].filter(Boolean).join(' · '), 506), -253, y);
  y += 34;
  const cells = [];
  if (st.min) cells.push([st.min + ' min', 'duração']);
  cells.push([String(st.entries.length), st.entries.length === 1 ? 'exercício' : 'exercícios']);
  if (st.sets) cells.push([String(st.sets), st.sets === 1 ? 'série' : 'séries']);
  if (st.vol) cells.push([fmt(st.vol, 0) + ' kg', 'volume total']);
  const perRow = cells.length === 1 ? 1 : 2, cellH = 132, gap = 18;
  for (let r = 0; r * perRow < cells.length; r++) {
    const row = cells.slice(r * perRow, r * perRow + perRow);
    const cw = (506 - (row.length - 1) * gap) / row.length;
    row.forEach(([v, l], i) => {
      const cx = -253 + i * (cw + gap), cy = y + r * (cellH + gap);
      x.fillStyle = '#18181b'; x.beginPath(); x.roundRect(cx, cy, cw, cellH, 22); x.fill();
      x.strokeStyle = '#27272a'; x.lineWidth = 2; x.stroke();
      let fs = 54; x.font = '800 ' + fs + 'px system-ui, sans-serif';
      while (fs > 32 && x.measureText(v).width > cw - 48) { fs -= 3; x.font = '800 ' + fs + 'px system-ui, sans-serif' }
      x.fillStyle = '#a3e635'; x.fillText(fitText(x, v, cw - 48), cx + 26, cy + 70);
      x.fillStyle = '#d4d4d8'; x.font = '500 26px system-ui, sans-serif';
      x.fillText(fitText(x, l, cw - 48), cx + 26, cy + 108);
    });
  }
  y += Math.ceil(cells.length / perRow) * (cellH + gap) - gap + 24;
  if (st.prs.length) {
    x.fillStyle = '#292524'; x.beginPath(); x.roundRect(-253, y, 506, 76, 22); x.fill();
    x.strokeStyle = '#a16207'; x.lineWidth = 2; x.stroke();
    x.fillStyle = '#facc15'; x.font = '800 30px system-ui, sans-serif';
    const prTxt = '🏆 ' + st.prs.length + (st.prs.length === 1 ? ' recorde: ' : ' recordes: ') +
      st.prs.map(p => entryName({ exercise: p.exercise, lib: '' }) + ' ' + fmt(p.load) + ' kg').join(' · ');
    x.fillText(fitText(x, prTxt, 446), -223, y + 50);
    y += 100;
  }
  const fy = Math.max(y + 16, 268);
  x.strokeStyle = '#27272a'; x.lineWidth = 2;
  x.beginPath(); x.moveTo(-253, fy); x.lineTo(253, fy); x.stroke();
  x.fillStyle = '#fafafa'; x.font = '800 36px system-ui, sans-serif';
  x.fillText(st.prs.length ? 'Recorde batido. Segue o jogo.' : 'Mais um treino entregue.', -253, fy + 58);
  x.fillStyle = '#a1a1aa'; x.font = '500 26px system-ui, sans-serif';
  x.fillText('Constância vence motivação.', -253, fy + 100);
  x.fillStyle = '#71717a'; x.font = '500 24px system-ui, sans-serif';
  x.fillText('@treinecom.ares', -253, fy + 148);
  x.restore();
  // fechamento embaixo: frase + logo
  x.textAlign = 'center';
  x.strokeStyle = '#3f3f46'; x.lineWidth = 2;
  x.beginPath(); x.moveTo(70, 1588); x.lineTo(300, 1588); x.moveTo(780, 1588); x.lineTo(1010, 1588); x.stroke();
  x.fillStyle = '#fafafa'; x.font = '600 40px system-ui, sans-serif';
  x.fillText('D I S C I P L I N A   É   O   Q U E', W / 2, 1602);
  x.fillStyle = '#a3e635'; x.font = '800 46px system-ui, sans-serif';
  x.fillText('T E   F A Z   E V O L U I R', W / 2, 1668);
  x.save(); x.beginPath(); x.roundRect(W / 2 - 252, 1736, 104, 104, 26); x.clip();
  if (logoImg.complete && logoImg.naturalWidth) x.drawImage(logoImg, W / 2 - 252, 1736, 104, 104);
  else { x.fillStyle = '#000'; x.fillRect(W / 2 - 252, 1736, 104, 104); x.fillStyle = '#fff'; x.font = '900 68px system-ui, sans-serif'; x.fillText('A', W / 2 - 200, 1812) }
  x.restore();
  x.textAlign = 'left'; x.fillStyle = '#fafafa'; x.font = '800 62px system-ui, sans-serif';
  x.fillText('ARES GYM', W / 2 - 116, 1808);
  return cv;
}

let wShareBlob = null, wShareUrl = '', wShareSess = null, wShareFile = 'ares-gym-treino.png';
let wShareMode = 'padrao', wSharePhoto = null;
async function refreshWorkoutPreview() {
  if (!wShareSess) return;
  const showName = $('wShName') && $('wShName').checked;
  const cv = wShareMode === 'foto' && wSharePhoto ? drawWorkoutPhotoCard(wShareSess, showName, wSharePhoto) : drawWorkoutCard(wShareSess, showName);
  const imgEl = $('wShareImg'); if (imgEl) imgEl.classList.toggle('story', wShareMode === 'foto' && !!wSharePhoto);
  wShareBlob = await new Promise(res => cv.toBlob(res, 'image/png'));
  if (wShareUrl) URL.revokeObjectURL(wShareUrl);
  wShareUrl = URL.createObjectURL(wShareBlob);
  const img = $('wShareImg'); if (img) img.src = wShareUrl;
}
// Abre a prévia da imagem de um treino. justFinished muda só o texto:
// o fluxo de conclusão e a limpeza do treino ativo já aconteceram antes.
export async function openWorkoutShare(sess, justFinished) {
  if (!sess) return;
  wShareSess = sess; wShareMode = 'padrao'; wSharePhoto = null;
  wShareFile = 'ares-gym-treino-' + (sess.day || todayKey()) + '.png';
  const prs = (sess.prs || []).length;
  C.openSheet(`<h2>${justFinished ? (prs ? 'Treino concluído com recorde! 🏆' : 'Treino concluído! 💪') : 'Imagem do treino'}</h2><p class="muted" style="font-size:12.5px;line-height:1.55">${justFinished ? 'Treino salvo no histórico. ' : ''}A imagem é gerada na hora a partir deste treino — nada fica guardado no servidor. Peso e medidas nunca entram nela.</p>
  <label class="checkrow"><input type="checkbox" id="wShName" checked> ${subj().self ? 'Mostrar meu primeiro nome' : 'Mostrar o primeiro nome do aluno'}</label>
  <div class="seg" role="tablist" aria-label="Modelo da imagem"><button id="wModePadrao" class="on" data-act="workoutShareMode" data-m="padrao">Padrão</button><button id="wModeFoto" data-act="workoutShareMode" data-m="foto">Com foto 📸</button></div>
  <input type="file" id="wPhotoFile" accept="image/*" class="hidden">
  <button id="wPhotoSwap" class="btn secondary block hidden" data-act="workoutSharePhotoPick" style="margin-top:10px">Trocar a foto</button>
  <p id="wPhotoNote" class="muted hidden" style="font-size:12px;line-height:1.5;margin-top:8px">A foto é montada no seu aparelho e não é enviada para o servidor.</p>
  <img id="wShareImg" class="share-img" alt="Prévia da imagem do treino">
  <div class="footer-actions"><button class="btn" data-act="workoutShareSend">Compartilhar</button><button class="btn secondary" data-act="workoutShareDownload">Baixar imagem</button></div>
  <button class="btn ghost block" data-act="closeSheet">${justFinished ? 'Continuar' : 'Fechar'}</button>`);
  $('wShName').addEventListener('change', refreshWorkoutPreview);
  $('wPhotoFile').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0]; e.target.value = '';
    if (!file) { if (!wSharePhoto) ACT.workoutShareMode({ m: 'padrao' }); return }
    try {
      // imageOrientation: respeita a orientação EXIF da foto do celular
      try { wSharePhoto = await createImageBitmap(file, { imageOrientation: 'from-image' }) }
      catch { wSharePhoto = await createImageBitmap(file).catch(() => new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = URL.createObjectURL(file) })) }
      $('wPhotoSwap').classList.remove('hidden');
      await refreshWorkoutPreview();
    } catch { C.toast('Não consegui abrir essa foto. Tente outra.'); if (!wSharePhoto) ACT.workoutShareMode({ m: 'padrao' }) }
  });
  await refreshWorkoutPreview();
}

/* ================= imagem do cardio concluído =================
   Mesmo padrão do cartão de treino (1080×1350, gerada na hora, nada
   guardado no servidor), na identidade mono premium da tela de cardio. */
const ACT_LABEL = { caminhada: 'Caminhada', corrida: 'Corrida', bike: 'Bicicleta', esteira: 'Esteira', escada: 'Escada', eliptico: 'Elíptico', natacao: 'Natação', trilha: 'Trilha', remo: 'Remo', outro: 'Cardio' };
function drawCardioCard(a, showName) {
  const W = 1080, H = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  x.fillStyle = '#0a0a0c'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#f5f5f7'; x.fillRect(0, 0, W, 14);
  drawLogo(x);
  x.textAlign = 'left'; x.fillStyle = '#fafafa'; x.font = '800 54px system-ui, sans-serif'; x.fillText('ARES GYM', 208, 128);
  x.fillStyle = '#a1a1aa'; x.font = '500 30px system-ui, sans-serif'; x.fillText('Treino · Dieta · Evolução', 210, 172);
  x.fillStyle = '#71717a'; x.font = '500 28px system-ui, sans-serif'; x.fillText('@treinecom.ares', 72, H - 64);
  // "A" gigante vazado ao fundo, em cinza
  x.strokeStyle = 'rgba(245,245,247,.08)'; x.lineWidth = 3;
  x.font = '900 720px system-ui, sans-serif'; x.textAlign = 'right';
  x.strokeText('A', W + 40, H - 40); x.textAlign = 'left';
  const secs = num(a.secs) || Math.round(num(a.min) * 60), km = num(a.km);
  const dur = secs >= 3600 ? Math.floor(secs / 3600) + ':' + String(Math.floor(secs % 3600 / 60)).padStart(2, '0') + ':' + String(secs % 60).padStart(2, '0')
    : Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
  const pace = km > 0 && secs > 0 ? (a.type === 'natacao'
    ? Math.floor(secs / (km * 10) / 60) + ':' + String(Math.round(secs / (km * 10) % 60)).padStart(2, '0') + ' /100m'
    : Math.floor(secs / km / 60) + ':' + String(Math.round(secs / km % 60)).padStart(2, '0') + ' /km') : '';
  x.fillStyle = '#a1a1aa'; x.font = '700 34px system-ui, sans-serif';
  x.fillText('CARDIO CONCLUÍDO', 72, 276);
  x.fillStyle = '#fafafa'; x.font = '800 68px system-ui, sans-serif';
  const lines = wrap2(x, ACT_LABEL[a.type] || 'Cardio', W - 144);
  lines.forEach((l, i) => x.fillText(l, 72, 352 + i * 76));
  let y = 352 + lines.length * 76;
  const date = a.date ? new Date(a.date) : null;
  const dateTxt = date && !isNaN(date) ? date.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }) : '';
  const who = showName && subj().profile && subj().profile.name ? String(subj().profile.name).split(' ')[0] : '';
  x.fillStyle = '#a1a1aa'; x.font = '500 36px system-ui, sans-serif';
  x.fillText(fitText(x, [who, dateTxt].filter(Boolean).join(' · '), W - 144), 72, y + 4);
  y += 54;
  const cells = [[dur, 'tempo']];
  if (km) cells.push([fmt(km, 2) + ' km', 'distância']);
  if (pace) cells.push([pace, 'ritmo médio']);
  if (num(a.kcal)) cells.push([Math.round(num(a.kcal)) + ' kcal', 'estimativa']);
  const perRow = cells.length === 1 ? 1 : 2, cellH = 168, gap = 24;
  for (let r = 0; r * perRow < cells.length; r++) {
    const row = cells.slice(r * perRow, r * perRow + perRow);
    const cw = (W - 144 - (row.length - 1) * gap) / row.length;
    row.forEach(([v, l], i) => {
      const cx = 72 + i * (cw + gap), cy = y + r * (cellH + gap);
      x.fillStyle = '#141417'; x.beginPath(); x.roundRect(cx, cy, cw, cellH, 28); x.fill();
      x.strokeStyle = '#26262c'; x.lineWidth = 2; x.stroke();
      let fs = 72; x.font = '800 ' + fs + 'px system-ui, sans-serif';
      while (fs > 40 && x.measureText(v).width > cw - 72) { fs -= 4; x.font = '800 ' + fs + 'px system-ui, sans-serif' }
      x.fillStyle = '#f5f5f7'; x.fillText(fitText(x, v, cw - 72), cx + 40, cy + 92);
      x.fillStyle = '#a1a1aa'; x.font = '500 34px system-ui, sans-serif';
      x.fillText(fitText(x, l, cw - 72), cx + 40, cy + 140);
    });
  }
  y += Math.ceil(cells.length / perRow) * (cellH + gap) - gap + 28;
  const fy = Math.max(y + 30, H - 252);
  x.strokeStyle = '#26262c'; x.lineWidth = 2;
  x.beginPath(); x.moveTo(72, fy); x.lineTo(W - 72, fy); x.stroke();
  x.fillStyle = '#fafafa'; x.font = '800 46px system-ui, sans-serif';
  x.fillText('Cardio entregue.', 72, fy + 78);
  x.fillStyle = '#a1a1aa'; x.font = '500 32px system-ui, sans-serif';
  x.fillText('Constância vence motivação.', 72, fy + 130);
  return cv;
}
let cShareBlob = null, cShareUrl = '', cShareAct = null, cShareFile = 'ares-gym-cardio.png';
async function refreshCardioPreview() {
  if (!cShareAct) return;
  const cv = drawCardioCard(cShareAct, $('cShName') && $('cShName').checked);
  cShareBlob = await new Promise(res => cv.toBlob(res, 'image/png'));
  if (cShareUrl) URL.revokeObjectURL(cShareUrl);
  cShareUrl = URL.createObjectURL(cShareBlob);
  const img = $('cShareImg'); if (img) img.src = cShareUrl;
}
export async function openCardioShare(a, justFinished) {
  if (!a) return;
  cShareAct = a;
  cShareFile = 'ares-gym-cardio-' + (a.day || todayKey()) + '.png';
  const secs = num(a.secs) || Math.round(num(a.min) * 60);
  C.openSheet(`<h2>${justFinished ? 'Cardio concluído! 💪' : 'Imagem do cardio'}</h2><p class="muted" style="font-size:12.5px;line-height:1.55">${justFinished ? 'Salvo no histórico: ' + (ACT_LABEL[a.type] || 'Cardio') + ' · ' + Math.round(secs / 60) + ' min' + (num(a.km) ? ' · ' + fmt(num(a.km), 2) + ' km' : '') + '. ' : ''}A imagem é gerada na hora — nada fica guardado no servidor.</p>
  <label class="checkrow"><input type="checkbox" id="cShName" checked> ${subj().self ? 'Mostrar meu primeiro nome' : 'Mostrar o primeiro nome do aluno'}</label>
  <img id="cShareImg" class="share-img" alt="Prévia da imagem do cardio">
  <div class="footer-actions"><button class="btn" data-act="cardioShareSend">Compartilhar</button><button class="btn secondary" data-act="cardioShareDownload">Baixar imagem</button></div>
  <button class="btn ghost block" data-act="closeSheet">${justFinished ? 'Continuar' : 'Fechar'}</button>`);
  $('cShName').addEventListener('change', refreshCardioPreview);
  await refreshCardioPreview();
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
  cardioShare: d => { const a = (subj().acts || []).find(x => x.id === d.id); if (a) openCardioShare(a, false) },
  cardioShareDownload: () => {
    if (!cShareBlob) return;
    const a = document.createElement('a'); a.href = cShareUrl; a.download = cShareFile;
    document.body.appendChild(a); a.click(); a.remove();
  },
  cardioShareSend: async () => {
    if (!cShareBlob) return;
    const file = new File([cShareBlob], cShareFile, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Meu cardio no ARES GYM' }) } catch { /* usuário cancelou */ }
    } else { ACT.cardioShareDownload(); C.toast('Imagem baixada — é só postar onde quiser.') }
  },
  workoutShareMode: d => {
    wShareMode = d.m === 'foto' ? 'foto' : 'padrao';
    const bp = $('wModePadrao'), bf = $('wModeFoto');
    if (bp) bp.classList.toggle('on', wShareMode === 'padrao');
    if (bf) bf.classList.toggle('on', wShareMode === 'foto');
    const note = $('wPhotoNote'); if (note) note.classList.toggle('hidden', wShareMode !== 'foto');
    const swap = $('wPhotoSwap'); if (swap) swap.classList.toggle('hidden', !(wShareMode === 'foto' && wSharePhoto));
    if (wShareMode === 'foto' && !wSharePhoto) { const i = $('wPhotoFile'); if (i) i.click() }
    refreshWorkoutPreview();
  },
  workoutSharePhotoPick: () => { const i = $('wPhotoFile'); if (i) i.click() },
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
