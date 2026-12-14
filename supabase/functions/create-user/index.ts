// ARES GYM — Edge Function create-user
// ----------------------------------------------------------------------------
// Cria professor/aluno/aluno solo pelo servidor, porque criar usuário de
// outro usuário exige a chave service_role — e ela NUNCA pode ir para o front.
//
// Quem pode chamar (validado aqui dentro, não confia no front):
//   - admin ativo     -> cria professor, aluno (professorId opcional) ou
//                        aluno solo (sem professor; professor_id forçado null);
//   - professor ativo -> cria só aluno, e o aluno fica ligado a ele
//                        (professor_id é forçado para o id de quem chamou).
// Aluno, solo, usuário desativado ou sem login: 401/403.
// O app é pago e o acesso é liberado pelo administrador após contato:
// não há cadastro solo aberto (solo_signup permanece desligado).
//
// Corpo esperado (JSON):
//   { name, email, username?, password, role, professorId? }
//   username: opcional; se ausente, deriva da parte antes do @ do e-mail.
//   role: "professor" | "aluno" | "solo"  (admin NÃO é criado por aqui:
//   o primeiro admin nasce na tela de primeiro acesso. Solo só o admin
//   cria, e professor_id é sempre null para solo)
//   email: e-mail real ou o falso usuario@aresgym.app montado pelo front.
//
// Resposta de sucesso (201):
//   { id, profile: { uid, name, email, username, role, professorId,
//                    active: true, createdAt } }   // createdAt em ms
// Erros: JSON { error: "..." } com status 400/401/403/405/409/500.
//
// Variáveis de ambiente: SUPABASE_URL, SUPABASE_ANON_KEY e
// SUPABASE_SERVICE_ROLE_KEY já são injetadas pela plataforma do Supabase
// nas Edge Functions — não precisa cadastrar nada nem colar chave alguma.
// ----------------------------------------------------------------------------

import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function error(message: string, status: number): Response {
  return json({ error: message }, status);
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// O username vira a parte antes do @ do e-mail falso, então só pode ter
// caracteres seguros para isso.
const USERNAME_RE = /^[a-z0-9._-]{1,64}$/;

function isDuplicate(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes("already registered") ||
    m.includes("already exists") ||
    m.includes("duplicate") ||
    m.includes("unique")
  );
}

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return error("Método não permitido. Use POST.", 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return error("Função sem configuração do Supabase no servidor.", 500);
  }

  // 1) Exige Authorization: Bearer <token de quem está logado> e valida o JWT.
  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token || token === authHeader.trim()) {
    return error("Faça login para criar usuários.", 401);
  }

  const anonClient = createClient(supabaseUrl, anonKey);
  const { data: userData, error: userError } =
    await anonClient.auth.getUser(token);
  if (userError || !userData.user) {
    return error("Sessão inválida ou expirada. Faça login de novo.", 401);
  }
  const callerId = userData.user.id;

  // Cliente service_role: bypassa a RLS. Só existe aqui dentro.
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 2) Quem chamou precisa ser admin ou professor, e estar ativo.
  const { data: caller, error: callerError } = await adminClient
    .from("profiles")
    .select("id, role, active")
    .eq("id", callerId)
    .maybeSingle();
  if (callerError) {
    return error("Erro ao verificar quem está criando o usuário.", 500);
  }
  if (!caller || caller.active !== true) {
    return error("Sua conta não está ativa para criar usuários.", 403);
  }
  if (caller.role !== "admin" && caller.role !== "professor") {
    return error("Só admin ou professor pode criar usuários.", 403);
  }

  // 3) Valida o corpo.
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return error("Corpo da requisição inválido.", 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return error("Corpo da requisição inválido (JSON esperado).", 400);
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  // Username ausente (front antigo): deriva da parte antes do @ do e-mail,
  // que no login só com usuário é o próprio usuário.
  const username = (
    typeof body.username === "string" && body.username.trim()
      ? body.username.trim().toLowerCase()
      : email.split("@")[0].replace(/[^a-z0-9._-]/g, ".").replace(/^\.+|\.+$/g, "")
  );
  const password = typeof body.password === "string" ? body.password : "";
  const role = typeof body.role === "string" ? body.role.trim() : "";
  const professorIdRaw =
    typeof body.professorId === "string" ? body.professorId.trim() : "";

  if (!name) return error("Informe o nome.", 400);
  if (!EMAIL_RE.test(email)) return error("E-mail inválido.", 400);
  if (!USERNAME_RE.test(username)) {
    return error(
      "Usuário inválido: use só letras minúsculas, números, ponto, hífen ou underline.",
      400,
    );
  }
  // Login por usuário monta usuario@aresgym.app: se o e-mail é o falso,
  // ele tem que bater com o username, senão a pessoa nunca consegue entrar.
  if (email.endsWith("@aresgym.app") && email !== `${username}@aresgym.app`) {
    return error("E-mail falso não bate com o usuário informado.", 400);
  }
  if (password.length < 6) {
    return error("A senha provisória precisa ter pelo menos 6 caracteres.", 400);
  }
  if (role !== "professor" && role !== "aluno" && role !== "solo") {
    return error('Papel inválido: use "professor", "aluno" ou "solo".', 400);
  }
  if (caller.role === "professor" && role !== "aluno") {
    return error("Professor só pode criar aluno.", 403);
  }
  if (role === "solo" && caller.role !== "admin") {
    return error("Só o administrador pode criar aluno solo.", 403);
  }

  // 4) Decide o professor_id do novo usuário.
  let professorId: string | null = null;
  if (role === "aluno") {
    if (caller.role === "professor") {
      // Forçado: professor nunca cria aluno para outro professor.
      professorId = callerId;
    } else if (professorIdRaw) {
      if (!UUID_RE.test(professorIdRaw)) {
        return error("professorId inválido.", 400);
      }
      const { data: professor, error: professorError } = await adminClient
        .from("profiles")
        .select("id, role, active")
        .eq("id", professorIdRaw)
        .maybeSingle();
      if (professorError) {
        return error("Erro ao verificar o professor informado.", 500);
      }
      if (!professor || professor.role !== "professor" || professor.active !== true) {
        return error("Professor informado não existe ou não está ativo.", 400);
      }
      professorId = professor.id;
    }
    // Admin criando aluno sem professorId: professor_id fica null.
  }
  // role === "professor" ou "solo": professor_id sempre null
  // (professorId enviado é ignorado).

  // 5) Cria o usuário no Auth já confirmado (e-mail falso não recebe
  //    confirmação, e a senha é provisória, definida por quem cria).
  const { data: created, error: createError } =
    await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name, username, role },
    });
  if (createError || !created.user) {
    const message = createError?.message ?? "";
    if (isDuplicate(message)) {
      return error("E-mail ou usuário já cadastrado.", 409);
    }
    return error("Não foi possível criar o usuário. Confira os dados.", 400);
  }
  const newId = created.user.id;

  // 6) Insere o profile. Se falhar, apaga o usuário do Auth (rollback)
  //    para não sobrar login órfão sem profile.
  const { data: profile, error: profileError } = await adminClient
    .from("profiles")
    .insert({
      id: newId,
      name,
      email,
      username,
      role,
      professor_id: professorId,
      active: true,
      invite_code: null,
    })
    .select("id, name, email, username, role, professor_id, active, created_at")
    .single();

  if (profileError || !profile) {
    await adminClient.auth.admin.deleteUser(newId);
    const message = profileError?.message ?? "";
    if (isDuplicate(message)) {
      return error("E-mail ou usuário já cadastrado.", 409);
    }
    return error("Não foi possível salvar o perfil do usuário.", 500);
  }

  const createdAtMs = Date.parse(profile.created_at as string);

  return json(
    {
      id: newId,
      profile: {
        uid: newId,
        name: profile.name,
        email: profile.email,
        username: profile.username,
        role: profile.role,
        professorId: profile.professor_id,
        active: true,
        createdAt: Number.isNaN(createdAtMs) ? Date.now() : createdAtMs,
      },
    },
    201,
  );
}

Deno.serve(async (req: Request): Promise<Response> => {
  try {
    return await handle(req);
  } catch {
    // Nunca vaza detalhe interno; o log da função no Dashboard tem o erro.
    return error("Erro interno ao criar o usuário.", 500);
  }
});
