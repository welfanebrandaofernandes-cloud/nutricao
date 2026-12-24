-- Sistema de Nutrição — complementos (preparações, ml, Garmin, apelidos, água, rótulos)
-- Reúne as mudanças feitas depois das migrações 001 e 002.

-- ---------- Alimentos: novas fontes e colunas ----------
alter table public.alimentos drop constraint if exists alimentos_fonte_check;
alter table public.alimentos add constraint alimentos_fonte_check
  check (fonte in ('TACO','TBCA','USDA','USUARIO','PREPARACAO','OFF'));
alter table public.alimentos add column if not exists ingredientes jsonb;   -- receitas: [{alimento_id, gramas}]
alter table public.alimentos add column if not exists marca text;          -- produtos de rótulo

-- ---------- Itens: quantidade digitada e unidade ----------
alter table public.itens_refeicao add column if not exists unidade text not null default 'g' check (unidade in ('g','ml'));
alter table public.itens_refeicao add column if not exists quantidade numeric(8,1);

-- ---------- Perfil: método pelo total do Garmin ----------
alter table public.perfis drop constraint if exists perfis_metodo_gasto_check;
alter table public.perfis add constraint perfis_metodo_gasto_check check (metodo_gasto in ('componentes','fator_total','garmin'));

-- ---------- Treinos do Garmin ----------
alter table public.treinos add column if not exists garmin_bruto jsonb;
drop index if exists public.treinos_garmin_unico;
alter table public.treinos add constraint treinos_garmin_unico unique (usuario_id, garmin_atividade_id);

create table if not exists public.garmin_resumos_diarios (
  usuario_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data         date not null,
  kcal_totais  int, kcal_ativas int, kcal_basal int,
  fc_repouso   int, fc_min int, fc_max int,
  passos       int,
  sono_bruto   jsonb,
  bruto        jsonb not null default '{}'::jsonb,
  atualizado_em timestamptz not null default now(),
  primary key (usuario_id, data)
);
create table if not exists public.garmin_sincronizacoes (
  id          bigint generated always as identity primary key,
  usuario_id  uuid not null default auth.uid() references auth.users(id) on delete cascade,
  inicio      date, fim date,
  atividades  int not null default 0,
  resumos     int not null default 0,
  erro        text,
  criado_em   timestamptz not null default now()
);

-- ---------- Apelidos aprendidos (frase rápida) ----------
create table if not exists public.apelidos_alimentos (
  id          bigint generated always as identity primary key,
  usuario_id  uuid not null default auth.uid() references auth.users(id) on delete cascade,
  termo       text not null,
  alimento_id bigint not null references public.alimentos(id) on delete cascade,
  atualizado_em timestamptz not null default now(),
  unique (usuario_id, termo)
);

-- ---------- Água (app e widget do iPhone) ----------
create table if not exists public.agua_registros (
  id          bigint generated always as identity primary key,
  usuario_id  uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data        date not null,
  ml          int not null check (ml between -1100 and 1100 and ml <> 0),
  origem      text not null default 'app' check (origem in ('app','widget')),
  criado_em   timestamptz not null default now()
);
create index if not exists agua_usuario_data on public.agua_registros(usuario_id, data);

-- ---------- RLS das novas tabelas ----------
alter table public.garmin_resumos_diarios enable row level security;
alter table public.garmin_sincronizacoes  enable row level security;
alter table public.apelidos_alimentos     enable row level security;
alter table public.agua_registros         enable row level security;
do $$ declare t text; begin
  foreach t in array array['garmin_resumos_diarios','garmin_sincronizacoes','apelidos_alimentos','agua_registros'] loop
    execute format('create policy %1$s_dono on public.%1$s for all to authenticated
                    using (usuario_id = (select auth.uid())) with check (usuario_id = (select auth.uid()))', t);
  end loop;
end $$;

-- ---------- Alimentos mais usados (um toque) ----------
create or replace view public.alimentos_frequentes with (security_invoker = true) as
select distinct on (r.categoria, i.alimento_id)
       r.categoria, i.alimento_id, a.nome,
       count(*) over (partition by r.categoria, i.alimento_id) as vezes,
       max(i.criado_em) over (partition by r.categoria, i.alimento_id) as ultimo_uso,
       i.gramas as ultimas_gramas, i.quantidade as ultima_quantidade, i.unidade as ultima_unidade
from public.itens_refeicao i
join public.refeicoes r on r.id = i.refeicao_id
join public.alimentos a on a.id = i.alimento_id
order by r.categoria, i.alimento_id, i.criado_em desc;

-- ---------- Receitas e preparações ----------
-- Nutrientes por 100 g da receita pronta: soma dos ingredientes ÷ peso final.
-- Um nutriente fica null se algum ingrediente não tiver o dado (nunca inventa zero).
create or replace function public.calcular_receita(p_ingredientes jsonb, p_peso_final numeric default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with ing as (
    select (x->>'alimento_id')::bigint as alimento_id, (x->>'gramas')::numeric as gramas
    from jsonb_array_elements(p_ingredientes) x
  ), tot as (select coalesce(nullif(p_peso_final, 0), sum(gramas)) as peso from ing),
  chaves as (
    select distinct k from ing join public.alimentos a on a.id = ing.alimento_id, jsonb_object_keys(a.nutrientes) k
  )
  select jsonb_object_agg(c.k, (
    select case when bool_and(jsonb_typeof(a.nutrientes->c.k) = 'number')
                then round(sum((a.nutrientes->>c.k)::numeric * ing.gramas / 100) * 100 / (select peso from tot), 3) end
    from ing join public.alimentos a on a.id = ing.alimento_id))
  from chaves c;
$$;

create or replace function public.criar_receita(p_nome text, p_ingredientes jsonb, p_peso_final numeric default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Faça login'; end if;
  if coalesce(trim(p_nome), '') = '' or jsonb_array_length(coalesce(p_ingredientes, '[]')) = 0 then
    raise exception 'Informe o nome e os ingredientes';
  end if;
  if exists (select 1 from jsonb_array_elements(p_ingredientes) x
             left join public.alimentos a on a.id = (x->>'alimento_id')::bigint
             where a.id is null or (a.usuario_id is not null and a.usuario_id <> v_uid)
                or (x->>'gramas')::numeric <= 0) then
    raise exception 'Ingrediente inválido';
  end if;
  insert into public.alimentos (fonte, fonte_id, nome, categoria, preparo, nutrientes, ingredientes, referencia, usuario_id)
  values ('USUARIO', gen_random_uuid()::text, trim(p_nome), 'Minhas receitas', 'receita',
          public.calcular_receita(p_ingredientes, p_peso_final), p_ingredientes,
          'Receita sua: soma dos ingredientes (TACO e outras fontes) por 100 g', v_uid)
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.criar_receita(text,jsonb,numeric) from public, anon;
grant execute on function public.criar_receita(text,jsonb,numeric) to authenticated;
grant execute on function public.calcular_receita(jsonb,numeric) to authenticated;

-- ---------- Busca (palavras em qualquer ordem, plural, sinônimos) ----------
drop function if exists public.buscar_alimentos(text, int);
create function public.buscar_alimentos(termo text, limite int default 15)
returns table (id bigint, nome text, preparo text, fonte text, kcal numeric, semelhanca real, completo boolean)
language sql stable security invoker set search_path = '' as $$
  with t as (
    select extensions.unaccent(lower(trim(regexp_replace(regexp_replace(regexp_replace(termo, '(mu[çs]s?arela|mussarela)', 'mozarela', 'gi'), 'su[ií]n[oa]s?', 'porco', 'gi'), '\s+', ' ', 'g')))) as txt
  ), p as (
    select array(select case when w = 'paes' then 'pao' when length(w) > 3 and w ~ '[aoiu]s$' then left(w, -1) else w end
                 from unnest(regexp_split_to_array((select txt from t), '[\s,]+')) w
                 where w <> '' and w not in ('de','da','do','das','dos','com','e','a','o','ao','na','no','em','um','uma')) as pal
  ), r as (
    select a.*, (cardinality(p.pal) > 0 and (select bool_and(extensions.unaccent(a.nome_busca) like '%' || w || '%') from unnest(p.pal) w)) as completo,
           extensions.similarity(extensions.unaccent(a.nome_busca), (select txt from t)) as sem
    from public.alimentos a, p
    where a.nutrientes->>'kcal' is not null
  )
  select r.id, r.nome, r.preparo, r.fonte, (r.nutrientes->>'kcal')::numeric, r.sem, r.completo
  from r
  where r.completo or r.sem > 0.3
  order by r.completo desc,
           (r.usuario_id is not null) desc,
           ((select txt from t) like '% com %' or r.nome_busca not like '% com %') desc,
           ((select txt from t) ~ '\mcru' or extensions.unaccent(r.nome_busca) !~ '\mcrua?\M') desc,
           (r.fonte <> 'OFF') desc,
           (extensions.unaccent(r.nome_busca) like (select txt from t) || '%') desc,
           r.sem desc, length(r.nome)
  limit least(greatest(limite,1),50);
$$;
revoke execute on function public.buscar_alimentos(text,int) from public, anon;
grant execute on function public.buscar_alimentos(text,int) to authenticated;
