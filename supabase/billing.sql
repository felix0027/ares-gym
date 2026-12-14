-- ============================================================================
-- ARES GYM — mensalidade (Fase 2)
-- ----------------------------------------------------------------------------
-- Como usar: Supabase Dashboard > SQL Editor > New query (área PRIVATE, não
-- a de Logs) > cole este arquivo inteiro > Run. Passo a passo em SUPABASE.md.
--
-- Modelo de cobrança (pagamento manual, fora do app — Pix/combinado):
--   professor        paga para o admin
--   aluno com personal paga para o professor dele
--   aluno solo       paga para o admin
-- O app só controla valor, vencimento, quem pagou, alertas e bloqueio
-- após a tolerância. Sem gateway de pagamento.
--
-- Idempotente: pode rodar de novo sem apagar dados.
-- Contas SEM linha nesta tabela não são cobradas nem bloqueadas
-- (compatibilidade com contas criadas antes desta fase).
-- ============================================================================

create table if not exists public.subscriptions (
  user_id       uuid primary key references public.profiles (id) on delete cascade,
  payee_id      uuid not null references public.profiles (id) on delete cascade,
  amount        numeric not null default 0 check (amount >= 0),
  due_day       int not null default 10 check (due_day between 1 and 31),
  next_due_date date not null default current_date,
  last_paid_at  timestamptz,
  grace_days    int not null default 5 check (grace_days between 0 and 60),
  active        boolean not null default true,
  notes         text not null default '',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (user_id <> payee_id)
);

create index if not exists subscriptions_payee_idx on public.subscriptions (payee_id);
create index if not exists subscriptions_due_idx   on public.subscriptions (next_due_date);

alter table public.subscriptions enable row level security;

-- ----------------------------------------------------------------------------
-- Validação do par pagador/recebedor (vale mesmo para admin):
--   recebedor admin     -> pagador professor ou solo
--   recebedor professor -> pagador aluno vinculado a esse professor
-- ----------------------------------------------------------------------------
create or replace function public.validate_subscription()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  payer_role text;
  payer_professor uuid;
  payee_role text;
begin
  select role, professor_id into payer_role, payer_professor
    from public.profiles where id = new.user_id;
  select role into payee_role
    from public.profiles where id = new.payee_id;

  if payer_role is null or payee_role is null then
    raise exception 'Pagador ou recebedor não encontrado.';
  end if;
  if payer_role = 'admin' then
    raise exception 'Administrador não paga mensalidade.';
  end if;
  if payee_role = 'admin' then
    if payer_role not in ('professor', 'solo') then
      raise exception 'Para o administrador, só professor ou aluno solo paga mensalidade.';
    end if;
  elsif payee_role = 'professor' then
    if payer_role <> 'aluno' or payer_professor is distinct from new.payee_id then
      raise exception 'Professor só cobra os próprios alunos.';
    end if;
  else
    raise exception 'Recebedor precisa ser administrador ou professor.';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists subscriptions_validate on public.subscriptions;
create trigger subscriptions_validate
  before insert or update on public.subscriptions
  for each row execute function public.validate_subscription();

-- ----------------------------------------------------------------------------
-- RLS
-- Leitura: o próprio pagador, quem recebe, ou admin.
-- Escrita: só quem recebe (admin cobra professores/solos; professor cobra
-- os próprios alunos — o trigger acima garante o par certo). O pagador
-- nunca edita a própria mensalidade.
-- ----------------------------------------------------------------------------
drop policy if exists subscriptions_select on public.subscriptions;
create policy subscriptions_select on public.subscriptions
  for select to authenticated
  using (
    user_id = auth.uid()
    or payee_id = auth.uid()
    or public.is_admin()
  );

drop policy if exists subscriptions_insert on public.subscriptions;
create policy subscriptions_insert on public.subscriptions
  for insert to authenticated
  with check (
    payee_id = auth.uid()
    and public.my_role() in ('admin', 'professor')
  );

drop policy if exists subscriptions_update on public.subscriptions;
create policy subscriptions_update on public.subscriptions
  for update to authenticated
  using (
    payee_id = auth.uid()
    and public.my_role() in ('admin', 'professor')
  )
  with check (
    payee_id = auth.uid()
    and public.my_role() in ('admin', 'professor')
  );

drop policy if exists subscriptions_delete on public.subscriptions;
create policy subscriptions_delete on public.subscriptions
  for delete to authenticated
  using (
    payee_id = auth.uid()
    and public.my_role() in ('admin', 'professor')
  );

-- Grants explícitos (reforço de segurança): a RLS é a barreira principal,
-- mas anon/public não precisam de acesso nenhum à tabela.
revoke all on table public.subscriptions from public, anon;
grant select, insert, update, delete on table public.subscriptions to authenticated;
grant all on table public.subscriptions to service_role;
revoke execute on function public.validate_subscription() from public, anon, authenticated;
