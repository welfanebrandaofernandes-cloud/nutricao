-- Sistema de Nutrição — esquema principal
-- Todas as tabelas pessoais têm usuario_id e são protegidas por RLS (migração 002).

create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;

-- ============ BASE NUTRICIONAL ============
-- Valores por 100 g de parte comestível. null = a fonte não publica o dado (nunca é zero).
create table public.alimentos (
  id            bigint generated always as identity primary key,
  fonte         text not null check (fonte in ('TACO','TBCA','USDA','USUARIO')),
  fonte_id      text not null,
  nome          text not null,
  categoria     text,
  base          text,
  preparo       text,            -- cru, cozido, grelhado, frito...
  qualificadores text,
  nutrientes    jsonb not null,  -- chaves padronizadas (ver nucleo/nutrientes.js)
  tracos        text[] not null default '{}', -- nutrientes marcados como "Tr" (traço) na fonte
  referencia    text not null,   -- citação da fonte
  usuario_id    uuid references auth.users(id) on delete cascade, -- só para alimentos criados pelo usuário
  nome_busca    text generated always as (lower(nome)) stored,
  unique (fonte, fonte_id)
);
create index alimentos_busca_trgm on public.alimentos using gin (nome_busca extensions.gin_trgm_ops);

create table public.medidas_caseiras (
  id          bigint generated always as identity primary key,
  alimento_id bigint not null references public.alimentos(id) on delete cascade,
  medida      text not null,     -- colher de sopa, concha, unidade...
  gramas      numeric(8,2) not null check (gramas > 0),
  descricao   text,
  fonte       text not null
);
create index medidas_caseiras_alimento on public.medidas_caseiras(alimento_id);

-- ============ PERFIL E METAS ============
create table public.perfis (
  usuario_id        uuid primary key references auth.users(id) on delete cascade,
  nome              text,
  data_nascimento   date,
  sexo              text check (sexo in ('M','F')),
  altura_cm         numeric(5,1) check (altura_cm between 100 and 250),
  peso_inicial_kg   numeric(5,1) check (peso_inicial_kg between 30 and 300),
  peso_desejado_kg  numeric(5,1) check (peso_desejado_kg between 30 and 300),
  gordura_pct       numeric(4,1) check (gordura_pct between 3 and 60),
  objetivo          text check (objetivo in ('emagrecimento','manutencao','hipertrofia')),
  treinos_por_semana int check (treinos_por_semana between 0 and 21),
  -- Estilo de vida FORA dos treinos (trabalho, deslocamento, casa). Usado no método "componentes".
  estilo_vida       text not null default 'leve' check (estilo_vida in ('sedentario','leve','moderado','intenso')),
  -- 'componentes' = TMB × fator do dia a dia + calorias ATIVAS dos treinos (padrão, evita duplicar)
  -- 'fator_total' = TMB × fator que já inclui exercícios; treinos NÃO são somados
  metodo_gasto      text not null default 'componentes' check (metodo_gasto in ('componentes','fator_total')),
  meta_kcal         int check (meta_kcal between 800 and 6000),
  meta_proteina_g   int check (meta_proteina_g between 0 and 500),
  meta_carboidrato_g int check (meta_carboidrato_g between 0 and 1000),
  meta_gordura_g    int check (meta_gordura_g between 0 and 400),
  meta_fibra_g      int check (meta_fibra_g between 0 and 150),
  atualizado_em     timestamptz not null default now()
);

-- ============ REFEIÇÕES ============
create table public.refeicoes (
  id           bigint generated always as identity primary key,
  usuario_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data         date not null,
  categoria    text not null check (categoria in ('cafe_da_manha','lanche_da_manha','almoco','lanche_da_tarde','jantar','ceia')),
  origem       text not null default 'manual' check (origem in ('foto','manual','repeticao','favorita')),
  foto_caminho text,             -- caminho no bucket privado fotos-refeicoes
  ia_resposta  jsonb,            -- resposta bruta da IA, para auditoria
  ia_modelo    text,
  observacoes  text,
  criado_em    timestamptz not null default now()
);
create index refeicoes_usuario_data on public.refeicoes(usuario_id, data);

create table public.itens_refeicao (
  id                    bigint generated always as identity primary key,
  refeicao_id           bigint not null references public.refeicoes(id) on delete cascade,
  usuario_id            uuid not null default auth.uid() references auth.users(id) on delete cascade,
  alimento_id           bigint not null references public.alimentos(id),
  nome_exibido          text not null,
  gramas                numeric(7,1) not null check (gramas > 0 and gramas <= 5000),
  -- dados da estimativa da IA (preservados mesmo após correção)
  ia_nome               text,
  ia_alimento_id        bigint references public.alimentos(id),
  ia_gramas             numeric(7,1),
  ia_confianca          text check (ia_confianca in ('alta','media','baixa')),
  editado_pelo_usuario  boolean not null default false,
  -- foto dos nutrientes no momento do registro (calculada no servidor, ver gatilho)
  nutrientes            jsonb not null default '{}'::jsonb,
  fonte_nutricional     text,
  criado_em             timestamptz not null default now()
);
create index itens_refeicao_refeicao on public.itens_refeicao(refeicao_id);
create index itens_refeicao_usuario on public.itens_refeicao(usuario_id);

-- ============ APRENDIZADO ============
create table public.porcoes_personalizadas (
  id           bigint generated always as identity primary key,
  usuario_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  alimento_id  bigint not null references public.alimentos(id) on delete cascade,
  categoria    text check (categoria in ('cafe_da_manha','lanche_da_manha','almoco','lanche_da_tarde','jantar','ceia')),
  gramas       numeric(7,1) not null check (gramas > 0 and gramas <= 5000),
  descricao    text,
  atualizado_em timestamptz not null default now()
);
create unique index porcoes_unicas on public.porcoes_personalizadas(usuario_id, alimento_id, coalesce(categoria,''));

create table public.correcoes (
  id                 bigint generated always as identity primary key,
  usuario_id         uuid not null references auth.users(id) on delete cascade,
  item_id            bigint references public.itens_refeicao(id) on delete set null,
  ia_nome            text,
  ia_alimento_id     bigint references public.alimentos(id),
  ia_gramas          numeric(7,1),
  final_alimento_id  bigint not null references public.alimentos(id),
  final_gramas       numeric(7,1) not null,
  criado_em          timestamptz not null default now()
);
create index correcoes_usuario on public.correcoes(usuario_id, criado_em desc);

create table public.refeicoes_favoritas (
  id          bigint generated always as identity primary key,
  usuario_id  uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nome        text not null,
  categoria   text check (categoria in ('cafe_da_manha','lanche_da_manha','almoco','lanche_da_tarde','jantar','ceia')),
  itens       jsonb not null,   -- [{alimento_id, gramas, nome_exibido}]
  criado_em   timestamptz not null default now()
);

-- ============ TREINOS ============
create table public.treinos (
  id                bigint generated always as identity primary key,
  usuario_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data              date not null,
  tipo              text not null check (tipo in ('musculacao','corrida','natacao','caminhada','bicicleta','outro')),
  descricao         text,
  duracao_min       numeric(6,1) not null check (duracao_min > 0 and duracao_min <= 1440),
  distancia_km      numeric(7,2) check (distancia_km >= 0),
  fc_media          int check (fc_media between 30 and 250),
  fc_max            int check (fc_max between 30 and 250),
  kcal_ativas       int check (kcal_ativas between 0 and 10000),
  kcal_totais       int check (kcal_totais between 0 and 10000),
  origem            text not null default 'manual' check (origem in ('manual','garmin')),
  garmin_atividade_id text,     -- preenchido apenas pela futura sincronização oficial
  criado_em         timestamptz not null default now(),
  check (kcal_ativas is null or kcal_totais is null or kcal_ativas <= kcal_totais),
  check (fc_media is null or fc_max is null or fc_media <= fc_max)
);
create index treinos_usuario_data on public.treinos(usuario_id, data);
create unique index treinos_garmin_unico on public.treinos(usuario_id, garmin_atividade_id) where garmin_atividade_id is not null;

-- ============ CORPO ============
create table public.pesos (
  id          bigint generated always as identity primary key,
  usuario_id  uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data        date not null,
  peso_kg     numeric(5,2) not null check (peso_kg between 30 and 300),
  criado_em   timestamptz not null default now(),
  unique (usuario_id, data)
);

create table public.medidas_corporais (
  id          bigint generated always as identity primary key,
  usuario_id  uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data        date not null,
  medidas     jsonb not null,   -- {cintura_cm, quadril_cm, braco_cm, ...}
  foto_caminho text,
  criado_em   timestamptz not null default now()
);

-- ============ CÁLCULO DE NUTRIENTES NO SERVIDOR ============
-- Garante que o valor salvo sempre corresponde a alimento × gramas, mesmo que o app envie outra coisa.
create or replace function public.calcular_nutrientes_item()
returns trigger language plpgsql security definer set search_path = '' as $$
declare a record;
begin
  select nutrientes, fonte, referencia, usuario_id into a from public.alimentos where id = new.alimento_id;
  if a is null then raise exception 'Alimento % não encontrado', new.alimento_id; end if;
  if a.usuario_id is not null and a.usuario_id <> new.usuario_id then
    raise exception 'Alimento não pertence ao usuário';
  end if;
  select coalesce(jsonb_object_agg(k, case when jsonb_typeof(v) = 'number'
            then to_jsonb(round((v::text::numeric) * new.gramas / 100, 3)) else 'null'::jsonb end), '{}'::jsonb)
    into new.nutrientes
    from jsonb_each(a.nutrientes) as e(k, v);
  new.fonte_nutricional := a.referencia;
  return new;
end $$;

create trigger itens_refeicao_nutrientes
before insert or update of alimento_id, gramas on public.itens_refeicao
for each row execute function public.calcular_nutrientes_item();

-- Registra automaticamente as correções do usuário em relação à estimativa da IA
create or replace function public.registrar_correcao()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.ia_gramas is not null and (new.alimento_id is distinct from new.ia_alimento_id or new.gramas <> new.ia_gramas) then
    insert into public.correcoes(usuario_id, item_id, ia_nome, ia_alimento_id, ia_gramas, final_alimento_id, final_gramas)
    values (new.usuario_id, new.id, new.ia_nome, new.ia_alimento_id, new.ia_gramas, new.alimento_id, new.gramas);
  end if;
  return new;
end $$;

create trigger itens_refeicao_correcao
after insert or update of alimento_id, gramas on public.itens_refeicao
for each row execute function public.registrar_correcao();

-- O usuário do item precisa ser o dono da refeição
create or replace function public.validar_dono_item()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.refeicoes r where r.id = new.refeicao_id and r.usuario_id = new.usuario_id) then
    raise exception 'Refeição não pertence ao usuário';
  end if;
  return new;
end $$;
create trigger itens_refeicao_dono before insert or update on public.itens_refeicao
for each row execute function public.validar_dono_item();

-- ============ BUSCA DE ALIMENTOS ============
create or replace function public.buscar_alimentos(termo text, limite int default 15)
returns table (id bigint, nome text, preparo text, fonte text, kcal numeric, semelhanca real)
language sql stable security invoker set search_path = '' as $$
  select a.id, a.nome, a.preparo, a.fonte,
         (a.nutrientes->>'kcal')::numeric,
         extensions.similarity(extensions.unaccent(a.nome_busca), extensions.unaccent(lower(termo)))
  from public.alimentos a
  where extensions.unaccent(a.nome_busca) ilike '%' || extensions.unaccent(lower(termo)) || '%'
     or extensions.similarity(extensions.unaccent(a.nome_busca), extensions.unaccent(lower(termo))) > 0.2
  order by (extensions.unaccent(a.nome_busca) ilike extensions.unaccent(lower(termo)) || '%') desc,
           extensions.similarity(extensions.unaccent(a.nome_busca), extensions.unaccent(lower(termo))) desc
  limit least(greatest(limite,1),50);
$$;

-- ============ RESUMO DIÁRIO ============
create or replace view public.resumo_diario with (security_invoker = true) as
select r.usuario_id, r.data,
       count(i.id)                                        as itens,
       sum((i.nutrientes->>'kcal')::numeric)              as kcal,
       sum((i.nutrientes->>'proteina_g')::numeric)        as proteina_g,
       sum((i.nutrientes->>'carboidrato_g')::numeric)     as carboidrato_g,
       sum((i.nutrientes->>'gordura_g')::numeric)         as gordura_g,
       sum((i.nutrientes->>'fibra_g')::numeric)           as fibra_g
from public.refeicoes r
join public.itens_refeicao i on i.refeicao_id = r.id
group by r.usuario_id, r.data;
