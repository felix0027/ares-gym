-- ============================================================================
-- ARES GYM — reforços de segurança (auditoria de 14 dez 2026)
-- ----------------------------------------------------------------------------
-- Como usar: Supabase Dashboard > SQL Editor > New query (área PRIVATE, não
-- a de Logs) > cole este arquivo inteiro > Run. Passo a passo em SUPABASE.md.
--
-- O que faz:
--   1. Convite de uso único: invites ganha max_uses/uses; validate_invite
--      só aceita convite com uso disponível e um trigger consome o uso no
--      cadastro do aluno (com lock da linha, sem corrida entre dois
--      cadastros simultâneos com o mesmo link).
--   2. Grants explícitos em subscriptions (mensalidade): revoga anon/public
--      e concede só o necessário para authenticated/service_role. A RLS
--      continua sendo a barreira principal.
--
-- Idempotente: pode rodar de novo sem apagar dados. Convites já existentes
-- passam a valer por mais um uso (uses começa em 0) até expirarem; os novos
-- já nascem com validade de 7 dias pelo app.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Convite de uso único
-- ----------------------------------------------------------------------------
alter table public.invites
  add column if not exists max_uses int not null default 1 check (max_uses >= 1),
  add column if not exists uses int not null default 0 check (uses >= 0),
  add column if not exists used_at timestamptz;

-- RPC pública (antes do login): só devolve convite ativo, não expirado,
-- de professor ativo e ainda com uso disponível.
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

revoke execute on function public.validate_invite(text) from public;
grant execute on function public.validate_invite(text) to anon, authenticated, service_role;

-- Consome o convite no cadastro: trava a linha do convite (for update),
-- confere validade/uso/professor e incrementa uses na mesma transação do
-- insert do profile. Se o insert falhar, o consumo volta atrás junto.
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

  select * into inv
    from public.invites
   where code = trim(new.invite_code)
   for update;

  if not found
     or inv.active <> true
     or inv.expires_at <= now()
     or inv.uses >= inv.max_uses
     or inv.professor_id is distinct from new.professor_id then
    raise exception 'Convite inválido, expirado ou já utilizado.';
  end if;

  update public.invites
     set uses = uses + 1,
         used_at = now(),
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

-- ----------------------------------------------------------------------------
-- 2. Grants explícitos da mensalidade
-- ----------------------------------------------------------------------------
revoke all on table public.subscriptions from public, anon;
grant select, insert, update, delete on table public.subscriptions to authenticated;
grant all on table public.subscriptions to service_role;

revoke execute on function public.validate_subscription() from public, anon, authenticated;
