-- ARES GYM — Fase 3: fotos de progresso + metas de macros da dieta
-- Rode no SQL Editor do Supabase, na área PRIVATE (New query), sem tradução
-- automática do navegador. Resultado esperado: Success. No rows returned.
-- Idempotente: rodar de novo não apaga fotos nem dietas.

-- 1) Metas diárias de macros (kcal/carboidrato/gordura) na dieta.
--    A meta de proteína continua na coluna goal, como antes.
alter table public.diets
  add column if not exists macros jsonb not null default '{}'::jsonb;

-- 2) Bucket PRIVADO das fotos de progresso.
--    public = false: nenhuma foto abre por link público; o app usa
--    URLs assinadas temporárias (1 hora).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('progress-photos', 'progress-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = 5242880,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- 3) Policies: cada foto fica em progress-photos/<user_id>/arquivo.jpg
--    - dono (aluno/solo ativo): lê, envia e exclui as próprias;
--    - professor do aluno e admin: só leem;
--    - ninguém mais, e nada público.
drop policy if exists progress_photos_select on storage.objects;
create policy progress_photos_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'progress-photos'
    and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (
      ((storage.foldername(name))[1])::uuid = auth.uid()
      or public.is_admin()
      or public.is_professor_of(((storage.foldername(name))[1])::uuid)
    )
  );

drop policy if exists progress_photos_insert on storage.objects;
create policy progress_photos_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'progress-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.my_role() in ('aluno', 'solo')
  );

drop policy if exists progress_photos_update on storage.objects;
create policy progress_photos_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'progress-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'progress-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists progress_photos_delete on storage.objects;
create policy progress_photos_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'progress-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
