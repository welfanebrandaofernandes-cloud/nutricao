-- Sistema de Nutrição — segurança (RLS), fotos e cadastro restrito

-- ---------- RLS ----------
alter table public.alimentos              enable row level security;
alter table public.medidas_caseiras       enable row level security;
alter table public.perfis                 enable row level security;
alter table public.refeicoes              enable row level security;
alter table public.itens_refeicao         enable row level security;
alter table public.porcoes_personalizadas enable row level security;
alter table public.correcoes              enable row level security;
alter table public.refeicoes_favoritas    enable row level security;
alter table public.treinos                enable row level security;
alter table public.pesos                  enable row level security;
alter table public.medidas_corporais      enable row level security;

-- Base nutricional: leitura para usuários logados; alimentos próprios só pelo dono
create policy alimentos_leitura on public.alimentos for select to authenticated
  using (usuario_id is null or usuario_id = (select auth.uid()));
create policy alimentos_proprios_inserir on public.alimentos for insert to authenticated
  with check (fonte = 'USUARIO' and usuario_id = (select auth.uid()));
create policy alimentos_proprios_alterar on public.alimentos for update to authenticated
  using (fonte = 'USUARIO' and usuario_id = (select auth.uid()))
  with check (fonte = 'USUARIO' and usuario_id = (select auth.uid()));
create policy alimentos_proprios_excluir on public.alimentos for delete to authenticated
  using (fonte = 'USUARIO' and usuario_id = (select auth.uid()));

create policy medidas_leitura on public.medidas_caseiras for select to authenticated using (true);

-- Tabelas pessoais: cada usuário só enxerga e altera o que é seu
do $$
declare t text;
begin
  foreach t in array array['refeicoes','itens_refeicao','porcoes_personalizadas','refeicoes_favoritas',
                           'treinos','pesos','medidas_corporais'] loop
    execute format('create policy %1$s_dono on public.%1$s for all to authenticated
                    using (usuario_id = (select auth.uid())) with check (usuario_id = (select auth.uid()))', t);
  end loop;
end $$;

create policy perfis_dono on public.perfis for all to authenticated
  using (usuario_id = (select auth.uid())) with check (usuario_id = (select auth.uid()));

-- Correções: gravadas só pelo gatilho; o usuário pode ler e apagar as suas
create policy correcoes_leitura on public.correcoes for select to authenticated using (usuario_id = (select auth.uid()));
create policy correcoes_excluir on public.correcoes for delete to authenticated using (usuario_id = (select auth.uid()));

-- Funções internas não devem ser chamadas diretamente pela API
revoke execute on function public.calcular_nutrientes_item() from public, anon, authenticated;
revoke execute on function public.registrar_correcao()      from public, anon, authenticated;
revoke execute on function public.validar_dono_item()       from public, anon, authenticated;
revoke execute on function public.buscar_alimentos(text,int) from public, anon;
grant  execute on function public.buscar_alimentos(text,int) to authenticated;

-- ---------- FOTOS (bucket privado) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos-refeicoes', 'fotos-refeicoes', false, 8388608, array['image/jpeg','image/png','image/webp','image/heic'])
on conflict (id) do nothing;

-- Cada usuário só acessa a própria pasta: <usuario_id>/arquivo.jpg
create policy fotos_ler on storage.objects for select to authenticated
  using (bucket_id = 'fotos-refeicoes' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy fotos_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos-refeicoes' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy fotos_excluir on storage.objects for delete to authenticated
  using (bucket_id = 'fotos-refeicoes' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------- CADASTRO RESTRITO ----------
-- Sistema pessoal: só o primeiro cadastro é aceito; os demais são bloqueados.
create or replace function public.bloquear_novos_cadastros()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from auth.users where id <> new.id) then
    raise exception 'Cadastro fechado: este sistema é de uso pessoal.';
  end if;
  return new;
end $$;
revoke execute on function public.bloquear_novos_cadastros() from public, anon, authenticated;
create trigger bloquear_novos_cadastros before insert on auth.users
for each row execute function public.bloquear_novos_cadastros();

-- Cria o perfil vazio junto com a conta
create or replace function public.criar_perfil()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.perfis(usuario_id) values (new.id) on conflict do nothing;
  return new;
end $$;
revoke execute on function public.criar_perfil() from public, anon, authenticated;
create trigger criar_perfil after insert on auth.users
for each row execute function public.criar_perfil();
