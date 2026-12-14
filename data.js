// ARES GYM — camada de dados (Supabase Auth + Postgres + Realtime)
// Mantém os formatos em memória que o app já usava com o Firestore:
// perfil { uid, name, email, role, active, professorId, createdAt(ms) },
// plan { days }, diet { meals, goal, guidance }, state { ... }, etc.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';

let supabaseConfig = {}, CFG_ERR = '';
try {
  const m = await import('./supabase-config.js');
  supabaseConfig = m.supabaseConfig || m.default || {};
  if (!m.supabaseConfig && !m.default) CFG_ERR = 'O arquivo supabase-config.js precisa começar com: export const supabaseConfig = { ... }';
} catch (e) { CFG_ERR = 'Não foi possível ler o supabase-config.js (' + (e && e.message || e) + ').'; }

export const CONFIGURED = !CFG_ERR && !!supabaseConfig.url && !!supabaseConfig.anonKey
  && !/COLE_AQUI/.test(supabaseConfig.url) && !/COLE_AQUI/.test(supabaseConfig.anonKey);
export { CFG_ERR };

export const sb = CONFIGURED ? createClient(supabaseConfig.url, supabaseConfig.anonKey) : null;

const must = ({ data, error }) => { if (error) throw error; return data; };

/* ============ perfil ============ */
export const profileFromRow = r => r && ({
  uid: r.id, name: r.name || '', email: r.email || '', username: r.username || '',
  role: r.role, active: r.active !== false, professorId: r.professor_id || null,
  inviteCode: r.invite_code || '', createdAt: r.created_at ? new Date(r.created_at).getTime() : 0
});

export async function getProfile(id) {
  const { data, error } = await sb.from('profiles').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return profileFromRow(data);
}

export async function insertProfile(p) {
  must(await sb.from('profiles').insert({
    id: p.uid, name: p.name, email: p.email,
    username: p.email && p.email.endsWith('@aresgym.app') ? p.email.split('@')[0] : null,
    role: p.role, professor_id: p.professorId || null,
    active: true, invite_code: p.inviteCode || null
  }));
}

export async function updateProfile(id, patch) {
  const row = {};
  if ('name' in patch) row.name = patch.name;
  if ('active' in patch) row.active = patch.active;
  must(await sb.from('profiles').update(row).eq('id', id));
}

export async function listUsers(me) {
  let q = sb.from('profiles').select('*');
  if (me.role !== 'admin') q = q.eq('professor_id', me.uid);
  const rows = must(await q);
  return rows.map(profileFromRow).filter(u => u.uid !== me.uid)
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

/* ============ documentos blob (plan/diet/state/...) ============ */
// guarda a última versão salva por nós, para ignorar o eco do Realtime
const lastSaved = new Map();
const keyOf = (table, userId) => table + ':' + userId;

export async function getRow(table, userId) {
  const { data, error } = await sb.from(table).select('*').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data;
}

export async function upsertRow(table, row) {
  lastSaved.set(keyOf(table, row.user_id), JSON.stringify(row));
  const { error } = await sb.from(table).upsert(row, { onConflict: 'user_id' });
  if (error) throw error;
}

// escuta uma linha (plan/diet) em tempo real; apply(row|null) recebe a linha
export function watchRow(table, userId, apply, onReady) {
  let first = true;
  const deliver = row => {
    if (row && lastSaved.get(keyOf(table, userId)) === JSON.stringify(stripMeta(row))) return;
    const wasFirst = first; first = false;
    apply(row, wasFirst);
    if (wasFirst) onReady && onReady();
  };
  getRow(table, userId).then(deliver).catch(e => { console.warn(e); deliver(null); });
  const ch = sb.channel('row-' + table + '-' + userId)
    .on('postgres_changes', { event: '*', schema: 'public', table, filter: 'user_id=eq.' + userId },
      payload => deliver(payload.new && payload.new.user_id ? payload.new : null))
    .subscribe();
  return () => { sb.removeChannel(ch); };
}
const stripMeta = row => { const o = { ...row }; delete o.updated_at; return o; };

/* ============ sessões / atividades / mensagens ============ */
export const sessionFromRow = r => ({
  id: r.id, date: r.date, day: r.day, name: r.name, duration: r.duration || 0,
  volume: Number(r.volume) || 0, sets: r.sets || 0, plan: r.plan || 0,
  prs: r.prs || [], entries: r.entries || [], note: r.note || ''
});
export const sessionToRow = (userId, s) => ({
  id: s.id, user_id: userId, date: s.date, day: s.day, name: s.name,
  duration: Math.round(s.duration || 0), volume: s.volume || 0, sets: s.sets || 0,
  plan: s.plan || 0, prs: s.prs || [], entries: s.entries || [], note: s.note || ''
});

export const activityFromRow = r => {
  const a = {
    id: r.id, date: r.date, day: r.day, type: r.type,
    min: r.duration_min == null ? '' : Number(r.duration_min),
    km: r.km == null ? '' : Number(r.km), secs: r.secs || 0,
    effort: r.effort || '', notes: r.notes || '', kcal: Number(r.kcal) || 0,
    source: r.source || 'manual'
  };
  if (r.gain) a.gain = Number(r.gain);
  if (r.track && r.track.length) a.track = r.track;
  return a;
};
export const activityToRow = (userId, a) => ({
  id: a.id, user_id: userId, date: a.date, day: a.day, type: a.type,
  duration_min: a.min === '' || a.min == null ? null : Number(a.min),
  km: a.km === '' || a.km == null ? null : Number(a.km),
  secs: Math.round(a.secs || 0), effort: String(a.effort || ''), notes: a.notes || '',
  kcal: a.kcal || 0, source: a.source || 'manual',
  gain: a.gain || 0, track: a.track || []
});

export const messageFromRow = r => ({
  id: r.id, from: r.from_id, fromName: r.from_name || '', text: r.body || '', at: Number(r.at_ms) || 0
});

export async function listSessions(userId) {
  const rows = must(await sb.from('sessions').select('*').eq('user_id', userId)
    .order('date', { ascending: false }).limit(400));
  return rows.map(sessionFromRow).reverse();
}
export async function listActivities(userId) {
  const rows = must(await sb.from('activities').select('*').eq('user_id', userId)
    .order('date', { ascending: false }).limit(200));
  return rows.map(activityFromRow);
}
export async function insertRows(table, rows) {
  if (!rows.length) return;
  must(await sb.from(table).insert(rows));
}
export async function deleteRow(table, id) {
  must(await sb.from(table).delete().eq('id', id));
}
export async function listMessages(studentId, limitN = 20) {
  const rows = must(await sb.from('messages').select('*').eq('student_id', studentId)
    .order('at_ms', { ascending: false }).limit(limitN));
  return rows.map(messageFromRow).reverse();
}
export function watchMessages(studentId, onInsert) {
  const ch = sb.channel('msgs-' + studentId)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: 'student_id=eq.' + studentId },
      payload => onInsert(messageFromRow(payload.new)))
    .subscribe();
  return () => { sb.removeChannel(ch); };
}

export const newId = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    }));

/* ============ mensalidade (subscriptions) ============ */
// Se a tabela ainda não existir (billing.sql não rodado), as leituras
// retornam vazio e o app segue sem cobrança/bloqueio — nada quebra.
export const subFromRow = r => r && ({
  userId: r.user_id, payeeId: r.payee_id, amount: Number(r.amount) || 0,
  dueDay: r.due_day || 10, nextDue: r.next_due_date || '',
  lastPaidAt: r.last_paid_at ? new Date(r.last_paid_at).getTime() : null,
  graceDays: r.grace_days == null ? 5 : r.grace_days,
  active: r.active !== false, notes: r.notes || ''
});
const billingMissing = e => e && (e.code === '42P01' || e.code === 'PGRST205' || /subscriptions/.test(String(e.message || '')) && /not exist|find the table|schema cache/i.test(String(e.message || '')));

export async function getMySubscription(userId) {
  const { data, error } = await sb.from('subscriptions').select('*').eq('user_id', userId).maybeSingle();
  if (error) { if (billingMissing(error)) return { sub: null, ready: false }; throw error; }
  return { sub: subFromRow(data), ready: true };
}
export async function listSubscriptions(payeeId) {
  const { data, error } = await sb.from('subscriptions').select('*').eq('payee_id', payeeId);
  if (error) { if (billingMissing(error)) return { subs: [], ready: false }; throw error; }
  return { subs: (data || []).map(subFromRow), ready: true };
}
export async function upsertSubscription(s) {
  const row = {
    user_id: s.userId, payee_id: s.payeeId, amount: s.amount || 0,
    due_day: s.dueDay, next_due_date: s.nextDue,
    last_paid_at: s.lastPaidAt ? new Date(s.lastPaidAt).toISOString() : null,
    grace_days: s.graceDays, active: s.active !== false, notes: s.notes || ''
  };
  const { data, error } = await sb.from('subscriptions').upsert(row, { onConflict: 'user_id' }).select('*').single();
  if (error) throw error;
  return subFromRow(data);
}
export async function deleteSubscription(userId) {
  const { error } = await sb.from('subscriptions').delete().eq('user_id', userId);
  if (error) throw error;
}

/* ============ fotos de progresso (Storage privado) ============ */
// Bucket progress-photos, pasta por usuário. Sem o photos.sql rodado,
// listPhotos devolve ready=false e o app mostra o aviso de ativação.
const PHOTOS_BUCKET = 'progress-photos';
const bucketMissing = e => e && (/bucket not found/i.test(String(e.message || '')) || e.statusCode === '404' || e.status === 404);

export async function listPhotos(userId) {
  const { data, error } = await sb.storage.from(PHOTOS_BUCKET).list(userId, { limit: 200, sortBy: { column: 'name', order: 'desc' } });
  if (error) { if (bucketMissing(error)) return { files: [], ready: false }; throw error; }
  return { files: (data || []).filter(o => o && o.name && o.id), ready: true };
}
export async function signedPhotoUrls(paths) {
  if (!paths.length) return {};
  const { data, error } = await sb.storage.from(PHOTOS_BUCKET).createSignedUrls(paths, 3600);
  if (error) throw error;
  const out = {};
  (data || []).forEach(r => { if (r.signedUrl) out[r.path] = r.signedUrl });
  return out;
}
export async function uploadPhoto(path, blob) {
  const { error } = await sb.storage.from(PHOTOS_BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false });
  if (error) throw error;
}
export async function deletePhoto(path) {
  const { error } = await sb.storage.from(PHOTOS_BUCKET).remove([path]);
  if (error) throw error;
}
