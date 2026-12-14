-- ============================================================================
-- ARES GYM — schema do Supabase (migração Firebase -> Supabase, sem dados)
-- ----------------------------------------------------------------------------
-- Como usar: Supabase Dashboard > SQL Editor > New query > cole este arquivo
-- inteiro > Run. Veja o passo a passo completo em SUPABASE.md.
--
-- Idempotente: pode rodar de novo sem apagar dados (create table if not
-- exists, drop policy if exists antes de cada create policy, seed com
-- on conflict do nothing, realtime só adiciona o que ainda não está lá).
-- Observação: rodar de novo NÃO altera colunas de tabelas já criadas; se um
-- dia uma coluna mudar, isso precisa de um alter table próprio.
--
-- Segurança: RLS ligada em todas as tabelas. A chave pública (anon /
-- publishable) pode ficar no front porque quem protege os dados são as
-- policies abaixo. A chave service_role NUNCA vai para o front nem para
-- chat/GitHub — ela só é usada dentro da Edge Function create-user.
--
-- Papéis: admin | professor | aluno | solo.
-- Login por usuário (sem e-mail) vira e-mail falso usuario@aresgym.app no
-- Supabase Auth; o username fica guardado em profiles.username.
-- ============================================================================

create extension if not exists pgcrypto;

-- ============================================================================
-- Tabelas
-- ============================================================================

create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  name         text,
  email        text,
  username     text unique,
  role         text check (role in ('admin', 'professor', 'aluno', 'solo')),
  professor_id uuid references public.profiles (id) on delete set null,
  active       boolean not null default true,
  invite_code  text,
  created_at   timestamptz not null default now()
);

create table if not exists public.app_config (
  id          int primary key check (id = 1),
  solo_signup boolean not null default false
);

create table if not exists public.invites (
  code           text primary key,
  professor_id   uuid references public.profiles (id) on delete cascade,
  professor_name text,
  active         boolean not null default true,
  max_uses       int not null default 1 check (max_uses >= 1),
  uses           int not null default 0 check (uses >= 0),
  used_at        timestamptz,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz default (now() + make_interval(days => 7))
);

create table if not exists public.plans (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  days       jsonb not null default '[]'::jsonb,
  updated_at timestamptz default now()
);

create table if not exists public.diets (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  meals      jsonb not null default '[]'::jsonb,
  goal       numeric not null default 0,
  guidance   text not null default '',
  updated_at timestamptz default now()
);

create table if not exists public.user_state (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  state      jsonb not null default '{}'::jsonb,
  updated_at timestamptz default now()
);

create table if not exists public.summaries (
  user_id       uuid primary key references public.profiles (id) on delete cascade,
  last_day      text,
  days          jsonb,
  planned       int,
  pcts          jsonb,
  msg_at        bigint,
  updated_at_ms bigint
);

create table if not exists public.professor_settings (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  alert_days  int not null default 4,
  seen        jsonb not null default '{}'::jsonb,
  invite_code text,
  invite_exp  bigint
);

create table if not exists public.custom_exercises (
  owner_id   uuid primary key references public.profiles (id) on delete cascade,
  items      jsonb not null default '[]'::jsonb,
  updated_at timestamptz default now()
);

create table if not exists public.templates (
  owner_id   uuid primary key references public.profiles (id) on delete cascade,
  items      jsonb not null default '[]'::jsonb,
  updated_at timestamptz default now()
);

create table if not exists public.sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references public.profiles (id) on delete cascade,
  date       timestamptz,
  day        text,
  name       text,
  duration   int,
  volume     numeric,
  sets       int,
  plan       int,
  prs        jsonb,
  entries    jsonb,
  note       text,
  created_at timestamptz default now()
);

create table if not exists public.activities (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid references public.profiles (id) on delete cascade,
  date         timestamptz,
  day          text,
  type         text,
  duration_min numeric,
  km           numeric,
  secs         int,
  effort       text,
  notes        text,
  kcal         numeric,
  source       text,
  gain         numeric,
  track        jsonb,
  created_at   timestamptz default now()
);

create table if not exists public.messages (
  id         uuid primary key default gen_random_uuid(),
  student_id uuid references public.profiles (id) on delete cascade,
  from_id    uuid references public.profiles (id) on delete set null,
  from_name  text,
  body       text,
  at_ms      bigint,
  created_at timestamptz default now()
);

-- Índices (as PKs e o unique de username já têm índice próprio)
create index if not exists profiles_professor_id_idx on public.profiles (professor_id);
create index if not exists profiles_role_idx         on public.profiles (role);
create index if not exists invites_professor_id_idx  on public.invites (professor_id);
create index if not exists invites_expires_at_idx    on public.invites (expires_at);
create index if not exists sessions_user_date_idx    on public.sessions (user_id, date desc);
create index if not exists activities_user_date_idx  on public.activities (user_id, date desc);
create index if not exists messages_student_at_idx   on public.messages (student_id, at_ms);
create index if not exists messages_from_idx         on public.messages (from_id);

-- Configuração inicial: cadastro solo começa desligado.
insert into public.app_config (id, solo_signup)
values (1, false)
on conflict (id) do nothing;

-- ============================================================================
-- RLS ligada em todas as tabelas
-- ============================================================================

alter table public.profiles           enable row level security;
alter table public.app_config         enable row level security;
alter table public.invites            enable row level security;
alter table public.plans              enable row level security;
alter table public.diets              enable row level security;
alter table public.user_state         enable row level security;
alter table public.summaries          enable row level security;
alter table public.professor_settings enable row level security;
alter table public.custom_exercises   enable row level security;
alter table public.templates          enable row level security;
alter table public.sessions           enable row level security;
alter table public.activities         enable row level security;
alter table public.messages           enable row level security;

-- ============================================================================
-- Funções auxiliares e RPCs
-- security definer + search_path fixo: leem profiles/invites/app_config sem
-- cair na RLS (evita recursão nas policies) e sem depender do search_path
-- de quem chama. auth.uid() continua sendo o usuário do JWT de quem chamou.
-- ============================================================================

-- Papel de quem está logado (null se não houver profile ou estiver desativado).
-- As policies dos dados usam "my_role() is not null" no acesso do próprio
-- dono: usuário desativado (active = false) perde o acesso aos dados, mas
-- continua lendo o próprio profile para o front mostrar o aviso.
drop function if exists public.my_role() cascade;
create function public.my_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role
  from public.profiles
  where id = auth.uid()
    and active = true
$$;

drop function if exists public.is_admin() cascade;
create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role = 'admin'
      and active = true
  )
$$;

-- true se quem chama é professor ativo do usuário p_user_id.
drop function if exists public.is_professor_of(uuid) cascade;
create function public.is_professor_of(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles me
    join public.profiles aluno on aluno.id = p_user_id
    where me.id = auth.uid()
      and me.role = 'professor'
      and me.active = true
      and aluno.professor_id = auth.uid()
  )
$$;

-- RPC pública (antes do login, link ?convite=CODE): só devolve convite
-- ativo, não expirado e de professor ativo. Código inválido/expirado =
-- zero linhas (não vaza se o código existe).
drop function if exists public.validate_invite(text) cascade;
create function public.validate_invite(p_code text)
returns table (professor_id uuid, professor_name text, expires_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select i.professor_id,
         coalesce(i.professor_name, p.name) as professor_name,
         i.expires_at
  from public.invites i
  join public.profiles p on p.id = i.professor_id
  where i.code = trim(p_code)
    and i.active = true
    and i.expires_at > now()
    and i.uses < i.max_uses
    and p.role = 'professor'
    and p.active = true
$$;

-- Consome o convite no cadastro do aluno (uso único, com lock da linha
-- para dois cadastros simultâneos não usarem o mesmo link).
create or replace function public.consume_invite()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  inv record;
begin
  if new.role <> 'aluno' or new.invite_code is null then
    return new;
  end if;
  select * into inv from public.invites
   where code = trim(new.invite_code) for update;
  if not found
     or inv.active <> true
     or inv.expires_at <= now()
     or inv.uses >= inv.max_uses
     or inv.professor_id is distinct from new.professor_id then
    raise exception 'Convite inválido, expirado ou já utilizado.';
  end if;
  update public.invites
     set uses = uses + 1, used_at = now(),
         active = (uses + 1 < max_uses)
   where code = inv.code;
  return new;
end;
$$;

drop trigger if exists profiles_consume_invite on public.profiles;
create trigger profiles_consume_invite
  before insert on public.profiles
  for each row execute function public.consume_invite();

revoke execute on function public.consume_invite() from public, anon, authenticated;

-- RPC pública: o cadastro solo está liberado?
drop function if exists public.get_solo_signup() cascade;
create function public.get_solo_signup()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select solo_signup from public.app_config where id = 1), false)
$$;

-- RPC pública: já existe admin? (controla a tela de primeiro acesso)
-- Conta admin mesmo desativado, para ninguém "reabrir" o primeiro acesso
-- desativando o admin existente.
drop function if exists public.has_admin() cascade;
create function public.has_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles where role = 'admin'
  )
$$;

-- ============================================================================
-- Trigger: protege os campos sensíveis de profiles no update
-- - service_role / SQL Editor (auth.uid() null): liberado.
-- - admin ativo: liberado.
-- - o próprio usuário: só pode mudar name (active não muda: ninguém se
--   reativa sozinho).
-- - professor do aluno: só name e active (desativar/reativar o aluno).
-- - ninguém que não seja admin muda role, professor_id, email, username,
--   invite_code, id ou created_at.
-- ============================================================================

drop function if exists public.protect_profile_fields() cascade;
create function public.protect_profile_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- service_role (Edge Function) e SQL Editor não têm auth.uid().
  if auth.uid() is null then
    return new;
  end if;

  if public.is_admin() then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.role is distinct from old.role
     or new.professor_id is distinct from old.professor_id
     or new.email is distinct from old.email
     or new.username is distinct from old.username
     or new.invite_code is distinct from old.invite_code
     or new.created_at is distinct from old.created_at then
    raise exception 'sem permissão para alterar role, professor, e-mail, usuário ou convite do perfil';
  end if;

  -- O próprio usuário só altera o nome.
  if auth.uid() = old.id then
    if new.active is distinct from old.active then
      raise exception 'sem permissão para ativar/desativar o próprio perfil';
    end if;
    return new;
  end if;

  -- O professor do aluno pode alterar nome e active.
  if public.is_professor_of(old.id) then
    return new;
  end if;

  raise exception 'sem permissão para alterar este perfil';
end;
$$;

drop trigger if exists protect_profile_fields on public.profiles;
create trigger protect_profile_fields
  before update on public.profiles
  for each row
  execute function public.protect_profile_fields();

-- ============================================================================
-- Policies — profiles
-- ============================================================================

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or public.is_admin()
    or public.is_professor_of(id)
  );

-- Insert direto pelo front só nestes três casos (professor e aluno criado
-- pelo professor/admin vêm da Edge Function com service_role, que bypassa
-- a RLS):
--   solo  -> só com solo_signup ligado e sem professor;
--   aluno -> só com invite_code válido (ativo, não expirado) e
--            professor_id igual ao dono do convite;
--   admin -> só o primeiro, enquanto ainda não existe nenhum admin.
drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles
  for insert to authenticated
  with check (
    id = auth.uid()
    and active = true
    and (
      (
        role = 'solo'
        and professor_id is null
        and public.get_solo_signup()
      )
      or (
        role = 'aluno'
        and professor_id is not null
        and invite_code is not null
        and exists (
          select 1
          from public.validate_invite(invite_code) v
          where v.professor_id = profiles.professor_id
        )
      )
      or (
        role = 'admin'
        and professor_id is null
        and not public.has_admin()
      )
    )
  );

-- Update: próprio, professor do aluno ou admin. O que cada um pode mudar
-- de fato é limitado pelo trigger protect_profile_fields acima.
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated
  using (
    id = auth.uid()
    or public.is_admin()
    or public.is_professor_of(id)
  )
  with check (
    id = auth.uid()
    or public.is_admin()
    or public.is_professor_of(id)
  );

-- Sem policy de delete em profiles: ninguém apaga perfil pelo front.
-- (Desativar é active = false; apagar de verdade é pelo Dashboard.)

-- ============================================================================
-- Policies — app_config (front lê via RPC get_solo_signup)
-- ============================================================================

drop policy if exists app_config_select on public.app_config;
create policy app_config_select on public.app_config
  for select to authenticated
  using (true);

drop policy if exists app_config_insert on public.app_config;
create policy app_config_insert on public.app_config
  for insert to authenticated
  with check (public.is_admin());

drop policy if exists app_config_update on public.app_config;
create policy app_config_update on public.app_config
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Sem delete.

-- ============================================================================
-- Policies — invites (sem select para anon; antes do login é validate_invite)
-- ============================================================================

drop policy if exists invites_all on public.invites;
create policy invites_all on public.invites
  for all to authenticated
  using (
    (professor_id = auth.uid() and public.my_role() = 'professor')
    or public.is_admin()
  )
  with check (
    (professor_id = auth.uid() and public.my_role() = 'professor')
    or public.is_admin()
  );

-- ============================================================================
-- Policies — plans e diets
-- Leitura: próprio, professor do aluno ou admin.
-- Escrita: admin, professor do aluno, ou o próprio se for solo
-- (aluno não edita o próprio treino/dieta; professor não edita o dele aqui).
-- ============================================================================

drop policy if exists plans_select on public.plans;
create policy plans_select on public.plans
  for select to authenticated
  using (
    (user_id = auth.uid() and public.my_role() is not null)
    or public.is_admin()
    or public.is_professor_of(user_id)
  );

drop policy if exists plans_insert on public.plans;
create policy plans_insert on public.plans
  for insert to authenticated
  with check (
    public.is_admin()
    or public.is_professor_of(user_id)
    or (user_id = auth.uid() and public.my_role() = 'solo')
  );

drop policy if exists plans_update on public.plans;
create policy plans_update on public.plans
  for update to authenticated
  using (
    public.is_admin()
    or public.is_professor_of(user_id)
    or (user_id = auth.uid() and public.my_role() = 'solo')
  )
  with check (
    public.is_admin()
    or public.is_professor_of(user_id)
    or (user_id = auth.uid() and public.my_role() = 'solo')
  );

drop policy if exists plans_delete on public.plans;
create policy plans_delete on public.plans
  for delete to authenticated
  using (
    public.is_admin()
    or public.is_professor_of(user_id)
    or (user_id = auth.uid() and public.my_role() = 'solo')
  );

drop policy if exists diets_select on public.diets;
create policy diets_select on public.diets
  for select to authenticated
  using (
    (user_id = auth.uid() and public.my_role() is not null)
    or public.is_admin()
    or public.is_professor_of(user_id)
  );

drop policy if exists diets_insert on public.diets;
create policy diets_insert on public.diets
  for insert to authenticated
  with check (
    public.is_admin()
    or public.is_professor_of(user_id)
    or (user_id = auth.uid() and public.my_role() = 'solo')
  );

drop policy if exists diets_update on public.diets;
create policy diets_update on public.diets
  for update to authenticated
  using (
    public.is_admin()
    or public.is_professor_of(user_id)
    or (user_id = auth.uid() and public.my_role() = 'solo')
  )
  with check (
    public.is_admin()
    or public.is_professor_of(user_id)
    or (user_id = auth.uid() and public.my_role() = 'solo')
  );

drop policy if exists diets_delete on public.diets;
create policy diets_delete on public.diets
  for delete to authenticated
  using (
    public.is_admin()
    or public.is_professor_of(user_id)
    or (user_id = auth.uid() and public.my_role() = 'solo')
  );

-- ============================================================================
-- Policies — user_state e summaries
-- Leitura: próprio, professor do aluno ou admin. Escrita: só o próprio
-- (admin também pode).
-- ============================================================================

drop policy if exists user_state_select on public.user_state;
create policy user_state_select on public.user_state
  for select to authenticated
  using (
    (user_id = auth.uid() and public.my_role() is not null)
    or public.is_admin()
    or public.is_professor_of(user_id)
  );

drop policy if exists user_state_insert on public.user_state;
create policy user_state_insert on public.user_state
  for insert to authenticated
  with check ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin());

drop policy if exists user_state_update on public.user_state;
create policy user_state_update on public.user_state
  for update to authenticated
  using ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin())
  with check ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin());

drop policy if exists user_state_delete on public.user_state;
create policy user_state_delete on public.user_state
  for delete to authenticated
  using ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin());

drop policy if exists summaries_select on public.summaries;
create policy summaries_select on public.summaries
  for select to authenticated
  using (
    (user_id = auth.uid() and public.my_role() is not null)
    or public.is_admin()
    or public.is_professor_of(user_id)
  );

drop policy if exists summaries_insert on public.summaries;
create policy summaries_insert on public.summaries
  for insert to authenticated
  with check ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin());

drop policy if exists summaries_update on public.summaries;
create policy summaries_update on public.summaries
  for update to authenticated
  using ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin())
  with check ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin());

drop policy if exists summaries_delete on public.summaries;
create policy summaries_delete on public.summaries
  for delete to authenticated
  using ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin());

-- ============================================================================
-- Policies — sessions e activities
-- Leitura: próprio, professor do aluno ou admin. Escrita: só o próprio
-- (admin também pode).
-- ============================================================================

drop policy if exists sessions_select on public.sessions;
create policy sessions_select on public.sessions
  for select to authenticated
  using (
    (user_id = auth.uid() and public.my_role() is not null)
    or public.is_admin()
    or public.is_professor_of(user_id)
  );

drop policy if exists sessions_insert on public.sessions;
create policy sessions_insert on public.sessions
  for insert to authenticated
  with check ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin());

drop policy if exists sessions_update on public.sessions;
create policy sessions_update on public.sessions
  for update to authenticated
  using ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin())
  with check ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin());

drop policy if exists sessions_delete on public.sessions;
create policy sessions_delete on public.sessions
  for delete to authenticated
  using ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin());

drop policy if exists activities_select on public.activities;
create policy activities_select on public.activities
  for select to authenticated
  using (
    (user_id = auth.uid() and public.my_role() is not null)
    or public.is_admin()
    or public.is_professor_of(user_id)
  );

drop policy if exists activities_insert on public.activities;
create policy activities_insert on public.activities
  for insert to authenticated
  with check ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin());

drop policy if exists activities_update on public.activities;
create policy activities_update on public.activities
  for update to authenticated
  using ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin())
  with check ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin());

drop policy if exists activities_delete on public.activities;
create policy activities_delete on public.activities
  for delete to authenticated
  using ((user_id = auth.uid() and public.my_role() is not null) or public.is_admin());

-- ============================================================================
-- Policies — messages
-- Leitura: o aluno da conversa, o professor dele ou admin.
-- Insert: from_id tem que ser quem está logado, e a conversa é a própria,
-- a de um aluno seu (professor) ou qualquer uma (admin).
-- Sem update/delete: mensagem enviada não se edita nem apaga pelo front.
-- ============================================================================

drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages
  for select to authenticated
  using (
    (student_id = auth.uid() and public.my_role() is not null)
    or public.is_admin()
    or public.is_professor_of(student_id)
  );

drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages
  for insert to authenticated
  with check (
    from_id = auth.uid()
    and (
      (student_id = auth.uid() and public.my_role() is not null)
      or public.is_admin()
      or public.is_professor_of(student_id)
    )
  );

-- ============================================================================
-- Policies — professor_settings, custom_exercises e templates
-- Só o dono (nem admin lê).
-- ============================================================================

drop policy if exists professor_settings_all on public.professor_settings;
create policy professor_settings_all on public.professor_settings
  for all to authenticated
  using (user_id = auth.uid() and public.my_role() is not null)
  with check (user_id = auth.uid() and public.my_role() is not null);

drop policy if exists custom_exercises_all on public.custom_exercises;
create policy custom_exercises_all on public.custom_exercises
  for all to authenticated
  using (owner_id = auth.uid() and public.my_role() is not null)
  with check (owner_id = auth.uid() and public.my_role() is not null);

drop policy if exists templates_all on public.templates;
create policy templates_all on public.templates
  for all to authenticated
  using (owner_id = auth.uid() and public.my_role() is not null)
  with check (owner_id = auth.uid() and public.my_role() is not null);

-- ============================================================================
-- Grants
-- A RLS é quem protege; o grant só abre a porta para a policy decidir.
-- anon não ganha acesso a tabela nenhuma (só às 3 RPCs públicas).
-- ============================================================================

revoke all on
  public.profiles, public.app_config, public.invites, public.plans,
  public.diets, public.user_state, public.summaries,
  public.professor_settings, public.custom_exercises, public.templates,
  public.sessions, public.activities, public.messages
from anon, public;

grant select, insert, update, delete on
  public.profiles, public.app_config, public.invites, public.plans,
  public.diets, public.user_state, public.summaries,
  public.professor_settings, public.custom_exercises, public.templates,
  public.sessions, public.activities, public.messages
to authenticated;

grant all on
  public.profiles, public.app_config, public.invites, public.plans,
  public.diets, public.user_state, public.summaries,
  public.professor_settings, public.custom_exercises, public.templates,
  public.sessions, public.activities, public.messages
to service_role;

-- Funções auxiliares: só quem está logado (as policies rodam como ele).
revoke execute on function public.my_role() from public;
revoke execute on function public.is_admin() from public;
revoke execute on function public.is_professor_of(uuid) from public;
grant execute on function public.my_role() to authenticated, service_role;
grant execute on function public.is_admin() to authenticated, service_role;
grant execute on function public.is_professor_of(uuid) to authenticated, service_role;

-- RPCs públicas: anon (antes do login) + authenticated.
revoke execute on function public.validate_invite(text) from public;
revoke execute on function public.get_solo_signup() from public;
revoke execute on function public.has_admin() from public;
grant execute on function public.validate_invite(text) to anon, authenticated, service_role;
grant execute on function public.get_solo_signup() to anon, authenticated, service_role;
grant execute on function public.has_admin() to anon, authenticated, service_role;

-- ============================================================================
-- Realtime: plans, diets e messages
-- replica identity full para o Realtime conseguir entregar update/delete
-- com a linha antiga (a RLS continua valendo para quem assina).
-- ============================================================================

alter table public.plans    replica identity full;
alter table public.diets    replica identity full;
alter table public.messages replica identity full;

do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['plans', 'diets', 'messages'] loop
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end;
$$;
