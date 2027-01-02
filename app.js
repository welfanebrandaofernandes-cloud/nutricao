import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { NUTRIENTES, nutrientesDaPorcao, somarNutrientes, percentuaisReferencia, FONTE_REFERENCIAS, paraGramas, densidade } from './nutrientes.js?v=202701012105';
import { imc, classificarImc, tmb, gastoDoDia, balanco, mediaMovel7, relatorioSemanal, idadeEmAnos } from './calculos.js?v=202701012105';
import { CATEGORIAS } from './ia-refeicao.js?v=202701012105';
import './tela-acesa.js?v=202701012105'; // tela não apaga com o app aberto
import { telaCorrida, temCorridaAberta } from './corrida.js?v=202701012105';
import { interpretarFrase, termosDeBusca, gramasPelaMedida, normalizar } from './frase.js?v=202701012105';

const SUPABASE_URL = 'https://sfykiuewcjhfucbscnkb.supabase.co'; // mesmo banco do Controle TG (login único)
const SUPABASE_CHAVE_PUBLICA = 'sb_publishable_rgEqFrdGnE3TUQOTKQ-GXQ_0XhlKuTz'; // chave pública (protegida por RLS)
const sb = createClient(SUPABASE_URL, SUPABASE_CHAVE_PUBLICA);
const DONO_GARMIN = '25c571e2-cb1b-4c7f-b600-8bc2dc216cf4'; // só a conta principal tem relógio Garmin ligado
const temGarmin = () => estado.usuario?.id === DONO_GARMIN;

// ---------------- utilidades ----------------
const $ = s => document.querySelector(s);
const tela = $('#tela');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n0 = v => v == null ? '—' : Math.round(v).toLocaleString('pt-BR');
const n1 = v => v == null ? '—' : (Math.round(v * 10) / 10).toLocaleString('pt-BR');
const hojeISO = () => new Date().toLocaleDateString('en-CA');
const somaDias = (iso, d) => { const x = new Date(iso + 'T12:00:00'); x.setDate(x.getDate() + d); return x.toLocaleDateString('en-CA'); };
const dataBR = iso => new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
function aviso(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.append(t); setTimeout(() => t.remove(), 2600); }
function falha(e) { console.error(e); aviso('Erro: ' + (e?.message || e)); }
const carregando = (msg = 'Carregando…') => { tela.innerHTML = `<div class="carregando"><div class="giro"></div>${esc(msg)}</div>`; };
async function q(promessa) { const { data, error } = await promessa; if (error) throw error; return data; }

const estado = { recuperando: /type=recovery/.test(location.hash + location.search), usuario: null, perfil: null, dia: hojeISO(), aba: 'hoje', cacheAlimentos: new Map() };

async function alimentoCompleto(id) {
  if (estado.cacheAlimentos.has(id)) return estado.cacheAlimentos.get(id);
  const a = await q(sb.from('alimentos').select('id,nome,preparo,fonte,referencia,nutrientes,tracos,medidas_caseiras(medida,gramas,descricao)').eq('id', id).single());
  estado.cacheAlimentos.set(id, a); return a;
}
async function buscarAlimentos(termo) {
  if (!termo || termo.trim().length < 2) return [];
  const t = termo.trim();
  let r = await q(sb.rpc('buscar_alimentos', { termo: t, limite: 20 }));
  if (!r.some(x => x.completo) && t.length >= 3) {
    // TACO não tem: procura nos rótulos (Open Food Facts), que ficam guardados e entram na busca normal
    const { data } = await sb.functions.invoke('buscar-produtos', { body: { termo: t } }).catch(() => ({}));
    if (data?.itens?.length) r = await q(sb.rpc('buscar_alimentos', { termo: t, limite: 20 }));
  }
  return r;
}

// ---------------- perfil e gasto ----------------
async function pesoAtual(ate = hojeISO()) {
  const r = await q(sb.from('pesos').select('peso_kg,data').lte('data', ate).order('data', { ascending: false }).limit(1));
  return r[0] ? Number(r[0].peso_kg) : (estado.perfil?.peso_inicial_kg ? Number(estado.perfil.peso_inicial_kg) : null);
}
function perfilCompleto(p) { return p && p.altura_cm && p.data_nascimento && p.sexo; }
function calcularTmb(p, peso) {
  if (!perfilCompleto(p) || !peso) return null;
  return tmb({ pesoKg: peso, alturaCm: Number(p.altura_cm), idade: idadeEmAnos(p.data_nascimento), sexo: p.sexo, gorduraPct: p.gordura_pct ? Number(p.gordura_pct) : null });
}
// Treino manual do mesmo tipo e dia de um treino importado do Garmin é tratado como duplicado e não entra no gasto.
function semDuplicados(treinos) {
  const garmin = new Set(treinos.filter(t => t.origem === 'garmin').map(t => t.data + t.tipo));
  return treinos.filter(t => t.origem === 'garmin' || !garmin.has(t.data + t.tipo));
}
function calcularGasto(p, peso, treinosBrutos, resumoGarmin = null) {
  const treinos = semDuplicados(treinosBrutos);
  const exG = treinos.reduce((s, t) => s + (t.kcal_ativas ?? 0), 0);
  // Só usa o total do relógio em dia já encerrado e coerente (o dia atual ainda está incompleto).
  if (p.metodo_gasto === 'garmin' && resumoGarmin?.kcal_totais && resumoGarmin.data < hojeISO() && resumoGarmin.kcal_totais >= (resumoGarmin.kcal_basal ?? 0) + exG) {
    const ex = exG;
    return { metodo: 'garmin', tmb: resumoGarmin.kcal_basal ?? 0, diaADia: resumoGarmin.kcal_totais - (resumoGarmin.kcal_basal ?? 0) - ex, exercicios: ex,
      exerciciosIgnorados: 0, total: resumoGarmin.kcal_totais, formula: 'Garmin',
      observacao: 'Total do dia medido pelo relógio (já inclui basal e treinos; nada foi somado de novo). No dia atual o valor ainda cresce até a meia-noite.' };
  }
  const t = calcularTmb(p, peso); if (!t) return null;
  const tps = Number(p.treinos_por_semana) || 0;
  const fatorTotal = tps === 0 ? 'sedentario' : tps <= 3 ? 'leve' : tps <= 5 ? 'moderado' : tps <= 7 ? 'intenso' : 'muito_intenso';
  const g = gastoDoDia({ tmbKcal: t.kcal, metodo: p.metodo_gasto, estiloVida: p.estilo_vida, fatorTotal, treinos });
  return { ...g, formula: t.formula };
}

// ---------------- navegação ----------------
const telas = { hoje: telaHoje, treinos: telaTreinos, foto: iniciarFoto, peso: telaPeso, semana: telaSemana, perfil: telaPerfil, tg: telaTG };
document.querySelectorAll('#abas button').forEach(b => b.onclick = () => ir(b.dataset.aba));
function ir(aba) {
  if (aba !== 'tg') esconderTG();
  if (aba === 'foto') return iniciarFoto();
  if (aba === 'lancar') return telaLancar(estado.dia === hojeISO() ? categoriaPeloHorario() : 'almoco').catch(falha);
  estado.aba = aba;
  document.querySelectorAll('#abas button').forEach(b => b.classList.toggle('ativa', b.dataset.aba === aba));
  $('#topo-extra').innerHTML = '';
  telas[aba]().catch(falha);
}

// ---------------- CONTROLE TG (app separado, aberto dentro da aba) ----------------
// O Controle TG tem banco e login próprios; aqui ele só é exibido. O quadro é criado uma vez e mantido,
// para não recarregar a cada troca de aba.
const ENDERECO_TG = '../controle-tg/';
let quadroTG = null;
function ajustarQuadroTG() {
  if (!quadroTG || quadroTG.classList.contains('oculto')) return;
  const topo = $('header.topo').getBoundingClientRect().bottom, base = $('#abas').offsetHeight;
  quadroTG.style.top = topo + 'px';
  quadroTG.style.height = Math.max(200, window.innerHeight - topo - base) + 'px'; // iframe não estica só com top/bottom
}
function esconderTG() { quadroTG?.classList.add('oculto'); document.body.classList.remove('modo-tg'); }
async function telaTG() {
  $('#titulo').textContent = 'Controle TG';
  const modo = estado.tgModo || 'painel';
  $('#topo-extra').innerHTML = `<div class="chips" style="margin:0"><button id="tg-painel" style="${modo === 'painel' ? 'background:var(--primaria);color:#fff' : ''}">Painel</button><button id="tg-controle" style="${modo === 'controle' ? 'background:var(--primaria);color:#fff' : ''}">Registros</button></div>`;
  $('#tg-painel').onclick = () => { estado.tgModo = 'painel'; telaTG(); };
  $('#tg-controle').onclick = () => { estado.tgModo = 'controle'; telaTG(); };
  if (modo === 'painel') { esconderTG(); return telaTratamento().catch(falha); }
  tela.innerHTML = '';
  document.body.classList.add('modo-tg');
  if (!quadroTG) {
    quadroTG = document.createElement('iframe');
    quadroTG.id = 'quadro-tg'; quadroTG.title = 'Controle TG'; quadroTG.src = ENDERECO_TG;
    document.body.append(quadroTG);
    window.addEventListener('resize', ajustarQuadroTG);
  }
  quadroTG.classList.remove('oculto');
  ajustarQuadroTG();
}

// ---------------- login ----------------
function telaLogin(msg = '') {
  esconderTG();
  $('#abas').classList.add('oculto'); $('#titulo').textContent = 'Nutrição';
  tela.innerHTML = `<div class="cartao"><h2>Entrar</h2>
    ${msg ? `<div class="aviso">${esc(msg)}</div>` : ''}
    <label>E-mail</label><input id="email" type="email" autocomplete="email">
    <label>Senha</label><input id="senha" type="password" autocomplete="current-password">
    <div class="linha" style="margin-top:12px"><button id="entrar">Entrar</button><button class="secundario" id="cadastrar">Criar conta</button></div>
    <button class="fantasma" id="esqueci" style="margin-top:6px">Esqueci minha senha</button>
    <p class="pequeno">Use o mesmo e-mail e senha do Controle TG.</p></div>`;
  $('#esqueci').onclick = async () => {
    const email = $('#email').value.trim();
    if (!email) return telaLogin('Digite seu e-mail e toque de novo em "Esqueci minha senha".');
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    telaLogin(error ? 'Não consegui enviar: ' + error.message : 'Se o e-mail estiver cadastrado, chegará um link para criar uma senha nova. Abra o link neste mesmo aparelho.');
  };
  $('#entrar').onclick = async () => {
    const { error } = await sb.auth.signInWithPassword({ email: $('#email').value.trim(), password: $('#senha').value });
    if (error) telaLogin(error.message.includes('confirm') ? 'Confirme o e-mail antes de entrar (veja sua caixa de entrada).' : 'E-mail ou senha incorretos.');
  };
  $('#cadastrar').onclick = async () => {
    const senha = $('#senha').value;
    if (senha.length < 8) return telaLogin('A senha precisa ter pelo menos 8 caracteres.');
    const { data, error } = await sb.auth.signUp({ email: $('#email').value.trim(), password: senha, options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) return telaLogin(error.message.includes('Database error') ? 'Cadastro fechado: este e-mail não está autorizado.' : error.message);
    telaLogin(data.session ? '' : 'Conta criada. Abra o link de confirmação enviado ao seu e-mail e depois entre aqui.');
  };
}

async function iniciar() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return telaLogin();
  if (estado.recuperando) return telaNovaSenha();
  estado.usuario = session.user;
  estado.perfil = (await q(sb.from('perfis').select('*').eq('usuario_id', session.user.id))).at(0) || null;
  $('#abas').classList.remove('oculto');
  try { if (temGarmin() && Date.now() - Number(localStorage.getItem('ultimaSincGarmin') || 0) > 2 * 3600 * 1000) sincronizarGarmin(3).catch(() => {}); } catch {}
  ir(!perfilCompleto(estado.perfil) ? 'perfil' : temCorridaAberta() ? 'treinos' : 'hoje');
  if (!perfilCompleto(estado.perfil)) aviso('Preencha seu perfil para os cálculos funcionarem.');
}
function telaNovaSenha(msg = '') {
  $('#abas').classList.add('oculto'); $('#titulo').textContent = 'Nova senha';
  tela.innerHTML = `<div class="cartao"><h2>Criar nova senha</h2>${msg ? `<div class="aviso">${esc(msg)}</div>` : ''}
    <label>Nova senha (mínimo 8 caracteres)</label><input id="nova" type="password" autocomplete="new-password">
    <button class="grande" id="gravar" style="margin-top:12px">Salvar nova senha</button></div>`;
  $('#gravar').onclick = async () => {
    const senha = $('#nova').value;
    if (senha.length < 8) return telaNovaSenha('A senha precisa ter pelo menos 8 caracteres.');
    const { error } = await sb.auth.updateUser({ password: senha });
    if (error) return telaNovaSenha('Não consegui salvar: ' + error.message);
    aviso('Senha alterada'); estado.recuperando = false; estado.usuario = null; iniciar().catch(falha);
  };
}
sb.auth.onAuthStateChange((ev) => {
  if (ev === 'PASSWORD_RECOVERY') { estado.recuperando = true; return telaNovaSenha(); } if (ev === 'SIGNED_IN' && !estado.usuario) iniciar(); if (ev === 'SIGNED_OUT') { estado.usuario = null; telaLogin(); } });

// ---------------- HOJE ----------------
async function dadosDoDia(dia) {
  const [refeicoes, treinos] = await Promise.all([
    q(sb.from('refeicoes').select('id,categoria,origem,foto_caminho,criado_em,itens_refeicao(id,alimento_id,nome_exibido,gramas,unidade,quantidade,nutrientes,ia_confianca,fonte_nutricional)').eq('data', dia).order('criado_em')),
    q(sb.from('treinos').select('*').eq('data', dia).order('criado_em')),
  ]);
  const resumoGarmin = (await sb.from('garmin_resumos_diarios').select('*').eq('data', dia)).data?.[0] ?? null;
  const aguaMl = ((await sb.from('agua_registros').select('ml').eq('data', dia)).data ?? []).reduce((t, r) => t + r.ml, 0);
  const itens = refeicoes.flatMap(r => r.itens_refeicao);
  return { refeicoes, treinos, resumoGarmin, aguaMl, itens, soma: somarNutrientes(itens.map(i => i.nutrientes)) };
}

const ICONES = {
  fogo: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22c4 0 7-3 7-7 0-3-2-6-4-8 0 2-1 4-3 4 0-3-1-6-4-9 0 4-3 7-3 11 0 5 3 9 7 9z"/></svg>',
  alvo: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>',
  folha: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 19c0-8 6-14 15-14 0 9-6 15-14 15M5 19l7-7"/></svg>',
  passos: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M7 16c-2 0-3-2-3-5s1-6 3-6 3 3 3 6-1 5-3 5zM7 16v3M17 13c-2 0-3-2-3-4s1-5 3-5 3 2 3 5-1 4-3 4zM17 13v3"/></svg>',
  coracao: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/></svg>',
  raio: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  balanca: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3v18M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0z"/></svg>',
  talher: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 3c-2 1-3 4-3 7h3v11"/></svg>',
  seta: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6"/></svg>',
};
const COR_REF = { cafe_da_manha: '#fef3c7', lanche_da_manha: '#e0f2fe', almoco: '#dcfce7', lanche_da_tarde: '#fce7f3', jantar: '#ede9fe', ceia: '#e2e8f0' };

function anel(pct) {
  const r = 52, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct));
  return `<svg viewBox="0 0 120 120" class="anel"><circle cx="60" cy="60" r="${r}" stroke="var(--verde-claro)" stroke-width="10" fill="none"/>
    <circle cx="60" cy="60" r="${r}" stroke="${pct > 110 ? 'var(--alerta)' : 'var(--verde)'}" stroke-width="10" fill="none" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - p / 100)}" transform="rotate(-90 60 60)"/></svg>`;
}

async function telaHoje() {
  const p = estado.perfil || {};
  $('#titulo').innerHTML = `Olá, ${esc((p.nome || '').split(' ')[0] || 'tudo bem')}`;
  $('#topo-extra').innerHTML = `<button class="redondo" id="ir-perfil" aria-label="Perfil">👤</button>`;
  $('#ir-perfil').onclick = () => ir('perfil');
  carregando();
  const [d, peso] = await Promise.all([dadosDoDia(estado.dia), pesoAtual(estado.dia)]);
  const t = d.soma.total, kcal = t.kcal || 0, meta = p.meta_kcal || null;
  const gasto = calcularGasto(p, peso, d.treinos, d.resumoGarmin);
  const bal = gasto ? balanco(kcal, gasto.total) : null;
  const pct = meta ? Math.round(kcal / meta * 100) : 0;
  const status = !meta ? 'Defina sua meta no Perfil' : pct < 50 ? 'Bom começo, continue registrando' : pct <= 105 ? 'Você está no caminho certo!' : 'Acima da meta de hoje';
  const macro = (nome, v, m, cor, ic) => `<div class="macro"><div class="linha-mini"><span class="ic-mini" style="color:${cor}">${ic}</span><div><div class="rotulo">${nome}</div>
      <div class="valor-mini">${n0(v)}${m ? ` / ${m} g` : ' g'}</div></div></div><div class="barra"><i style="width:${m ? Math.min(100, (v || 0) / m * 100) : 0}%;background:${cor}"></i></div></div>`;
  const ehHoje = estado.dia === hojeISO();
  const g = d.resumoGarmin;
  const metaAgua = p.meta_agua_ml || (peso ? Math.round(peso * 35 / 100) * 100 : 2200); // 35 ml por kg

  let html = `<div class="sub-topo">${ehHoje ? 'Vamos fazer um ótimo dia!' : ''}</div>
  <div class="data-linha"><div><div class="data-grande">${ehHoje ? 'Hoje' : esc(dataBR(estado.dia))}, ${new Date(estado.dia + 'T12:00:00').toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })}</div>
    <div class="pequeno">Toque nas setas para ver outros dias</div></div>
    <div class="seletor-data"><button class="redondo" id="ant" aria-label="Dia anterior">‹</button><label class="redondo calendario" aria-label="Escolher data">📅<input type="date" id="dia" value="${estado.dia}"></label><button class="redondo" id="prox" aria-label="Próximo dia">›</button>${ehHoje ? '' : '<button class="redondo" id="ir-hoje" style="font-size:12px;width:auto;padding:0 10px">Hoje</button>'}</div></div>

  <div class="cartao destaque">
    <div class="topo-destaque">
      <div class="anel-caixa">${anel(pct)}<div class="anel-texto"><div class="pequeno">Meta do dia</div><div class="anel-num">${meta ? pct : '—'}<small>%</small></div><div class="verde-txt">${meta ? (pct <= 105 ? 'Continue assim' : 'Passou da meta') : ''}</div></div></div>
      <div class="lado-destaque">
        <div class="titulo-destaque">${status}</div>
        <div class="pequeno">${d.itens.length} alimentos em ${new Set(d.refeicoes.map(r => r.categoria)).size} de 6 refeições</div>
        <div class="barra grossa"><i style="width:${Math.min(100, pct)}%"></i></div>
        <div class="tres">
          <div><span class="ic-circ">${ICONES.fogo}</span><div class="rotulo">CONSUMIDAS</div><div class="num">${n0(kcal)}</div><div class="pequeno">kcal</div></div>
          <div><span class="ic-circ">${ICONES.alvo}</span><div class="rotulo">META</div><div class="num">${meta ? n0(meta) : '—'}</div><div class="pequeno">kcal</div></div>
          <div><span class="ic-circ">${ICONES.folha}</span><div class="rotulo">RESTAM</div><div class="num">${meta ? n0(Math.max(0, meta - kcal)) : '—'}</div><div class="pequeno">kcal</div></div>
        </div></div></div>
    <div class="macros">
      ${macro('Carboidratos', t.carboidrato_g, p.meta_carboidrato_g, '#65a30d', '🌾')}
      ${macro('Proteínas', t.proteina_g, p.meta_proteina_g || (peso ? Math.round(peso * 1.6) : null), '#16a34a', '🥩')}
      ${macro('Gorduras', t.gordura_g, p.meta_gordura_g, '#0d9488', '💧')}
      ${macro('Fibras', t.fibra_g, p.meta_fibra_g, '#84cc16', '🥦')}
    </div></div>

  <div class="grade-cartoes">
    <div class="cartao mini"><div class="mini-topo"><span class="ic-verde">${ICONES.raio}</span>Exercícios</div>
      <div class="mini-num">${gasto ? n0(gasto.exercicios) : '—'} <small>kcal</small></div>
      <div class="pequeno">${d.treinos.length ? d.treinos.map(x => `${x.origem === 'garmin' ? '⌚ ' : ''}${esc(TIPOS[x.tipo] || x.tipo)} ${n0(x.duracao_min)} min`).join(' · ') : 'Nenhum treino'}</div>
      <button class="link-verde" id="b-treino">+ Registrar</button></div>
    <div class="cartao mini"><div class="mini-topo"><span class="ic-verde">${ICONES.balanca}</span>Saldo</div>
      <div class="mini-num" style="color:${bal?.situacao === 'deficit' ? 'var(--verde)' : bal?.situacao === 'superavit' ? 'var(--alerta)' : 'inherit'}">${bal ? (bal.saldo > 0 ? '+' : '') + n0(bal.saldo) : '—'} <small>kcal</small></div>
      <div class="pequeno">${!bal ? 'Complete o perfil' : bal.situacao === 'deficit' ? 'Déficit estimado' : bal.situacao === 'superavit' ? 'Superávit estimado' : 'Manutenção'} · gasto ${gasto ? n0(gasto.total) : '—'}</div></div>
    ${(() => { const sn = g?.sono_bruto; if (!sn?.sleepTimeSeconds) return '';
      const h = Math.floor(sn.sleepTimeSeconds / 3600), m = Math.round(sn.sleepTimeSeconds % 3600 / 60);
      const hora = ms => ms ? new Date(ms).toISOString().slice(11, 16) : '—';
      const nota = sn.sleepScores?.overall?.value, alvo = 8 * 3600;
      return `<div class="cartao mini" style="grid-column:1/-1"><div class="mini-topo"><span class="ic-verde">🌙</span>Sono${nota != null ? ` · nota ${nota}` : ''}</div>
        <div class="linha"><div><div class="mini-num">${h}h${String(m).padStart(2, '0')}</div><div class="pequeno">dormiu ${hora(sn.sleepStartTimestampLocal)} → acordou ${hora(sn.sleepEndTimestampLocal)}</div></div>
        <div class="pequeno fixo" style="text-align:right">profundo ${Math.round((sn.deepSleepSeconds || 0) / 60)} min<br>REM ${Math.round((sn.remSleepSeconds || 0) / 60)} min<br>acordado ${Math.round((sn.awakeSleepSeconds || 0) / 60)} min</div></div>
        <div class="barra grossa"><i style="width:${Math.min(100, sn.sleepTimeSeconds / alvo * 100)}%"></i></div><div class="pequeno">Meta: 7–9 h · Garmin</div></div>`; })()}
    <div class="cartao mini"><div class="mini-topo"><span class="ic-verde">💧</span>Água</div>
      <div class="mini-num">${(d.aguaMl / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} <small>L de ${(metaAgua / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}</small></div>
      <div class="barra"><i style="width:${Math.min(100, d.aguaMl / metaAgua * 100)}%;background:#22d3ee"></i></div><div class="pequeno">${Math.round(d.aguaMl / 1100 * 10) / 10} de 2 garrafas · widget</div></div>
    <div class="cartao mini"><div class="mini-topo"><span class="ic-verde">${ICONES.passos}</span>Passos</div>
      <div class="mini-num">${g?.passos != null ? n0(g.passos) : '—'}</div><div class="pequeno">${g ? 'Garmin' : 'Sincronize o Garmin'}</div></div>
    <div class="cartao mini"><div class="mini-topo"><span class="ic-verde">${ICONES.coracao}</span>Coração</div>
      <div class="mini-num">${g?.fc_repouso ?? '—'} <small>bpm</small></div><div class="pequeno">FC de repouso${g?.kcal_totais ? ` · total ${n0(g.kcal_totais)} kcal` : ''}</div></div>
  </div>

  <div class="secao-titulo"><h2>Refeições de hoje</h2><button class="link-verde" id="b-foto">+ LANÇAR</button></div>`;

  for (const [cat, nome] of Object.entries(CATEGORIAS)) {
    const refs = d.refeicoes.filter(r => r.categoria === cat);
    const itens = refs.flatMap(r => r.itens_refeicao.map(i => ({ ...i, refeicao_id: r.id })));
    if (!itens.length) {
      html += `<div class="refeicao vazia"><span class="ic-ref" style="background:${COR_REF[cat]}">${ICONES.talher}</span>
        <div class="ref-corpo"><div class="rotulo">${nome.toUpperCase()}</div><div>Ainda não lançado</div></div>
        <button class="mais-verde" data-add="${cat}" aria-label="Lançar ${nome}">+</button></div>`;
      continue;
    }
    const s = somarNutrientes(itens.map(i => i.nutrientes)).total;
    html += `<details class="refeicao"><summary><span class="ic-ref" style="background:${COR_REF[cat]}">${ICONES.talher}</span>
      <div class="ref-corpo"><div class="rotulo">${nome.toUpperCase()}</div><div class="ref-nome">${esc(itens.slice(0, 2).map(i => i.nome_exibido.split(',')[0]).join(', '))}${itens.length > 2 ? ` +${itens.length - 2}` : ''}</div>
      <div class="pequeno">${n0(s.kcal)} kcal · P ${n0(s.proteina_g)} g · C ${n0(s.carboidrato_g)} g · G ${n0(s.gordura_g)} g</div></div><span class="seta">${ICONES.seta}</span></summary>
      ${itens.map(i => `<div class="item linha"><div><div>${esc(i.nome_exibido)}</div><div class="pequeno">${n0(i.quantidade ?? i.gramas)} ${i.unidade || 'g'} · ${n0(i.nutrientes.kcal)} kcal · P ${n1(i.nutrientes.proteina_g)} · C ${n1(i.nutrientes.carboidrato_g)} · G ${n1(i.nutrientes.gordura_g)}</div></div>
        <button class="fantasma fixo" data-editar="${i.id}" data-g="${i.quantidade ?? i.gramas}" data-un="${i.unidade || 'g'}" data-nome="${esc(i.nome_exibido)}">✏️</button><button class="fantasma fixo" data-apagar="${i.id}" data-ref="${i.refeicao_id}">🗑️</button></div>`).join('')}
      <div class="chips"><button data-add="${cat}">+ Lançar</button><button data-repetir="${cat}">Repetir em outro dia</button><button data-fav="${cat}">⭐ Favoritar</button><button data-usarfav="${cat}">Usar favorita</button></div></details>`;
  }

  html += `<button class="botao-escuro" id="b-favs">Refeições favoritas <span>${ICONES.seta}</span></button>`;

  const textoBal = !bal ? '' : bal.situacao === 'deficit' ? `Déficit estimado de ${n0(-bal.saldo)} kcal` : bal.situacao === 'superavit' ? `Superávit estimado de ${n0(bal.saldo)} kcal` : 'Próximo da manutenção';
  html += `<div class="cartao"><details><summary>Como o gasto foi calculado</summary>
      ${gasto ? `<table>
        <tr><td>Calorias ingeridas</td><td class="n">${n0(kcal)}</td></tr>
        <tr><td>Metabolismo basal (${gasto.formula})</td><td class="n">${n0(gasto.tmb)}</td></tr>
        <tr><td>${gasto.metodo === 'garmin' ? 'Atividade do dia (Garmin)' : gasto.metodo === 'componentes' ? 'Dia a dia (fora dos treinos)' : 'Atividade (fator total, já inclui treinos)'}</td><td class="n">${n0(gasto.diaADia)}</td></tr>
        <tr><td>Exercícios (calorias ativas)</td><td class="n">${n0(gasto.exercicios)}</td></tr>
        <tr><th>Gasto total estimado</th><th class="n">${n0(gasto.total)}</th></tr>
        <tr><th>${textoBal}</th><th class="n">${bal.saldo > 0 ? '+' : ''}${n0(bal.saldo)}</th></tr></table>
        ${g ? `<p class="pequeno">⌚ Garmin neste dia: total ${n0(g.kcal_totais)} kcal · ativas ${n0(g.kcal_ativas)} · FC repouso ${g.fc_repouso ?? '—'} bpm${p.metodo_gasto !== 'garmin' ? ' (só para comparação; escolha o método Garmin no Perfil para usar este total)' : ''}</p>` : ''}
        <p class="pequeno">${esc(gasto.observacao)} O gasto é uma estimativa (erro típico de ±10%). Peso usado: ${n1(peso)} kg.</p>`
      : '<p class="pequeno">Preencha altura, data de nascimento, sexo e peso no Perfil.</p>'}</details></div>`;

  const perc = percentuaisReferencia(t, p.sexo || 'M');
  html += `<div class="cartao"><details><summary>Vitaminas e minerais</summary>
    <table><tr><th>Nutriente</th><th class="n">Ingerido</th><th class="n">Ref.</th><th class="n">%</th></tr>
    ${NUTRIENTES.filter(x => perc[x.chave]).map(x => {
      const r = perc[x.chave], semDado = d.soma.itensSemDado[x.chave];
      const valor = r.ingerido == null ? (d.itens.length ? 'sem dado' : '—') : n1(r.ingerido) + (semDado ? '*' : '');
      return `<tr><td>${x.rotulo}${r.limite ? ' (limite)' : ''}</td><td class="n">${valor} ${r.ingerido == null ? '' : x.unidade}</td><td class="n">${n1(r.referencia)}</td>
        <td class="n" style="color:${r.percentual == null ? 'inherit' : r.limite ? (r.percentual > 100 ? 'var(--erro)' : 'inherit') : r.percentual < 50 ? 'var(--alerta)' : 'var(--verde)'}">${r.percentual == null ? '—' : r.percentual + '%'}</td></tr>`;
    }).join('')}</table>
    <p class="pequeno">* parte dos alimentos não tem esse dado na tabela. "sem dado": a TACO não publica esse nutriente (vitaminas D, E, K, B9, B12 e selênio). Referências: ${FONTE_REFERENCIAS}.</p></details></div>
  <div class="nota-verde">🌿 Valores nutricionais são estimativas baseadas na TACO e em medidas caseiras. Confira as porções para mais precisão.</div>`;
  tela.innerHTML = html;

  $('#ant').onclick = () => { estado.dia = somaDias(estado.dia, -1); telaHoje().catch(falha); };
  $('#prox').onclick = () => { estado.dia = somaDias(estado.dia, 1); telaHoje().catch(falha); };
  $('#dia').onchange = e => { estado.dia = e.target.value || hojeISO(); telaHoje().catch(falha); };
  if ($('#ir-hoje')) $('#ir-hoje').onclick = () => { estado.dia = hojeISO(); telaHoje().catch(falha); };
  $('#b-foto').onclick = () => telaLancar(ehHoje ? categoriaPeloHorario() : 'almoco');
  $('#b-treino').onclick = () => ir('treinos');
  $('#b-favs').onclick = () => usarFavorita(ehHoje ? categoriaPeloHorario() : 'almoco');
  tela.querySelectorAll('[data-apagar]').forEach(b => b.onclick = async () => {
    if (!confirm('Excluir este alimento?')) return;
    try {
      await q(sb.from('itens_refeicao').delete().eq('id', b.dataset.apagar));
      const restantes = await q(sb.from('itens_refeicao').select('id').eq('refeicao_id', b.dataset.ref).limit(1));
      if (!restantes.length) await q(sb.from('refeicoes').delete().eq('id', b.dataset.ref));
    } catch (e) { falha(e); }
    telaHoje().catch(falha);
  });
  tela.querySelectorAll('[data-editar]').forEach(b => b.onclick = async () => {
    const un = b.dataset.un;
    const g = prompt(`Nova quantidade em ${un === 'ml' ? 'mililitros (ml)' : 'gramas (g)'}:`, b.dataset.g);
    if (g == null) return; const v = Number(String(g).replace(',', '.'));
    if (!(v > 0 && v <= 5000)) return aviso('Quantidade inválida');
    await q(sb.from('itens_refeicao').update({ gramas: paraGramas(v, un, b.dataset.nome), quantidade: v, unidade: un, editado_pelo_usuario: true }).eq('id', b.dataset.editar)).catch(falha);
    telaHoje().catch(falha);
  });
  tela.querySelectorAll('[data-add]').forEach(b => b.onclick = () => telaLancar(b.dataset.add));
  tela.querySelectorAll('[data-repetir]').forEach(b => b.onclick = () => repetirRefeicao(d.refeicoes.filter(r => r.categoria === b.dataset.repetir), b.dataset.repetir));
  tela.querySelectorAll('[data-fav]').forEach(b => b.onclick = () => favoritar(d.refeicoes.filter(r => r.categoria === b.dataset.fav), b.dataset.fav));
  tela.querySelectorAll('[data-usarfav]').forEach(b => b.onclick = () => usarFavorita(b.dataset.usarfav));
}

async function repetirRefeicao(refs, cat) {
  const destino = prompt('Repetir para qual data? (AAAA-MM-DD)', hojeISO());
  if (!destino || !/^\d{4}-\d{2}-\d{2}$/.test(destino)) return;
  const itens = refs.flatMap(r => r.itens_refeicao).map(i => ({ alimento_id: i.alimento_id, nome_exibido: i.nome_exibido, gramas: Number(i.gramas), unidade: i.unidade, quantidade: i.quantidade }));
  await salvarRefeicao({ data: destino, categoria: cat, origem: 'repeticao', itens });
  aviso('Refeição repetida'); telaHoje().catch(falha);
}
async function favoritar(refs, cat) {
  const nome = prompt('Nome da refeição favorita:', CATEGORIAS[cat]);
  if (!nome) return;
  const itens = refs.flatMap(r => r.itens_refeicao).map(i => ({ alimento_id: i.alimento_id, nome_exibido: i.nome_exibido, gramas: Number(i.gramas), unidade: i.unidade || 'g', quantidade: Number(i.quantidade ?? i.gramas) }));
  await q(sb.from('refeicoes_favoritas').insert({ nome, categoria: cat, itens })).catch(falha);
  aviso('Favorita salva');
}
async function usarFavorita(cat) {
  const favs = await q(sb.from('refeicoes_favoritas').select('*').order('criado_em', { ascending: false }));
  if (!favs.length) return aviso('Nenhuma favorita ainda');
  tela.innerHTML = `<div class="cartao"><h2>Favoritas → ${CATEGORIAS[cat]}</h2>${favs.map(f => `<div class="item linha"><div><b>${esc(f.nome)}</b><div class="pequeno">${f.itens.map(i => `${esc(i.nome_exibido)} ${i.quantidade ?? i.gramas} ${i.unidade || 'g'}`).join(', ')}</div></div>
    <button class="fixo" data-usar="${f.id}">Usar</button><button class="fantasma fixo" data-del="${f.id}">🗑️</button></div>`).join('')}
    <button class="secundario grande" id="voltar" style="margin-top:10px">Voltar</button></div>`;
  $('#voltar').onclick = () => ir('hoje');
  tela.querySelectorAll('[data-usar]').forEach(b => b.onclick = () => {
    const f = favs.find(x => x.id == b.dataset.usar);
    telaConfirmacao({ categoria: cat, origem: 'favorita', itens: f.itens.map(i => ({ nome: i.nome_exibido, alimento_id: i.alimento_id, gramas: i.gramas, unidade: i.unidade || 'g', quantidade: i.quantidade ?? i.gramas, confianca: null })) });
  });
  tela.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { await q(sb.from('refeicoes_favoritas').delete().eq('id', b.dataset.del)); usarFavorita(cat); });
}

// ---------------- LANÇAMENTO RÁPIDO ----------------
const UNIDADE_IBGE = [[/^ovo|ovos/, 50], [/^pao frances|^pao$/, 50]]; // pesos de 1 unidade da tabela de medidas do IBGE
async function telaLancar(categoria) {
  $('#titulo').textContent = 'Lançar refeição'; $('#topo-extra').innerHTML = '';
  const ontem = somaDias(estado.dia, -1);
  const [freq, refsOntem] = await Promise.all([
    q(sb.from('alimentos_frequentes').select('*').eq('categoria', categoria).order('vezes', { ascending: false }).order('ultimo_uso', { ascending: false }).limit(10)),
    q(sb.from('refeicoes').select('itens_refeicao(alimento_id,nome_exibido,gramas,unidade,quantidade)').eq('data', ontem).eq('categoria', categoria)),
  ]);
  const itensOntem = refsOntem.flatMap(r => r.itens_refeicao);
  const receitas = await q(sb.from('alimentos').select('id,nome,ingredientes').eq('fonte', 'USUARIO').not('ingredientes', 'is', null).order('nome')).catch(() => []);
  const pesoReceita = r => (r.ingredientes || []).reduce((t, i) => t + Number(i.gramas || 0), 0);
  tela.innerHTML = `<div class="cartao"><div class="linha"><select id="l-cat">${Object.entries(CATEGORIAS).map(([c, n]) => `<option value="${c}" ${c === categoria ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <input type="date" id="l-data" value="${estado.dia}" class="fixo" style="width:150px"></div></div>
    <div class="cartao"><h2>O que você comeu?</h2>
      <textarea id="l-texto" rows="3" placeholder="ex.: 80 g de arroz, 1 concha de feijão, 170 g de frango grelhado, 80 g de batata na air fryer"></textarea>
      <div class="linha" style="margin-top:8px"><button class="secundario fixo" id="l-mic" style="width:64px;font-size:22px" aria-label="Falar">🎤</button><button class="grande" id="l-ok">Interpretar</button></div>
      <p class="pequeno oculto" id="l-ouvindo">🔴 Ouvindo… fale os alimentos e toque no 🎤 de novo para terminar.</p>
      <p class="pequeno">Use g, ml, unidade, fatia, colher, concha… e o preparo (grelhado, frito, cozido, na air fryer). O app aprende as suas correções.</p></div>
    ${freq.length ? `<div class="cartao"><h2>Seus de sempre — 1 toque</h2><div class="chips">${freq.map((f, k) => `<button data-freq="${k}">${esc(f.nome)} · ${n0(f.ultima_quantidade)} ${f.ultima_unidade || 'g'}</button>`).join('')}</div></div>` : ''}
    <div class="cartao"><h2>🥤 Vitaminas, tigelas e receitas — 1 toque</h2>
      <div class="chips">${receitas.map((r, k) => `<button data-rec="${k}">${esc(r.nome)} · ${n0(pesoReceita(r))} g</button>`).join('')}<button id="l-nova-vit">+ Nova vitamina ou tigela</button></div>
      <p class="pequeno">${receitas.length ? 'Um toque lança a receita inteira (1 copo). Para meia porção, use a busca e ajuste os gramas.' : 'Monte uma vez (ex.: vitamina de leite, banana, whey e chia; tigela de banana, maçã, whey e leite em pó) e depois lance com 1 toque.'}</p></div>
    <div class="cartao"><div class="chips">
      ${itensOntem.length ? `<button id="l-ontem">↻ Repetir ontem (${itensOntem.length} itens)</button>` : ''}
      <button id="l-tabela" style="background:var(--primaria);color:#fff">📋 Foto da tabela nutricional</button><button id="l-busca">🔍 Buscar alimento</button><button id="l-foto">🍽️ Foto do prato</button></div>
      <p class="pequeno">Dica: escreva os alimentos acima antes de tocar em Foto — a descrição ajuda a IA a acertar.</p></div>`;
  const cat = () => $('#l-cat').value, data = () => $('#l-data').value || estado.dia;
  $('#l-ok').onclick = async () => {
    const texto = $('#l-texto').value.trim(); if (!texto) return aviso('Escreva o que você comeu');
    const categoriaEscolhida = cat(), dataEscolhida = data();
    carregando('Interpretando…');
    try { const itens = await resolverFrase(texto); telaConfirmacao({ categoria: categoriaEscolhida, data: dataEscolhida, origem: 'manual', itens }); }
    catch (e) { falha(e); telaLancar(categoria); }
  };
  // Áudio: reconhecimento de voz do próprio navegador (Safari/Chrome), em português
  const Reconhecedor = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, usarTeclado = () => {};
  $('#l-mic').onclick = () => {
    usarTeclado = () => { const t = $('#l-texto'); t.focus(); aviso('Toque no 🎤 do teclado do iPhone e fale os alimentos'); };
    if (!Reconhecedor) return usarTeclado();
    if (rec) { rec.stop(); return; }
    rec = new Reconhecedor(); rec.lang = 'pt-BR'; rec.interimResults = true; rec.continuous = true;
    const antes = $('#l-texto').value.trim();
    rec.onresult = e => { $('#l-texto').value = [antes, [...e.results].map(r => r[0].transcript).join(' ')].filter(Boolean).join(', '); };
    rec.onerror = e => { console.log('voz:', e.error); usarTeclado(); };
    rec.onend = () => { rec = null; if (!$('#l-ouvindo')) return; $('#l-ouvindo').classList.add('oculto'); $('#l-mic').textContent = '🎤'; if ($('#l-texto').value.trim()) $('#l-ok').click(); };
    $('#l-ouvindo').classList.remove('oculto'); $('#l-mic').textContent = '⏹'; rec.start();
  };
  tela.querySelectorAll('[data-freq]').forEach(b => b.onclick = async () => {
    const f = freq[b.dataset.freq]; b.disabled = true;
    try { await salvarRefeicao({ data: data(), categoria: cat(), origem: 'repeticao', itens: [{ alimento_id: f.alimento_id, nome_exibido: f.nome, gramas: Number(f.ultimas_gramas), unidade: f.ultima_unidade || 'g', quantidade: Number(f.ultima_quantidade) }] });
          aviso(`✓ ${f.nome} adicionado`); b.textContent = '✓ ' + b.textContent; } catch (e) { falha(e); b.disabled = false; }
  });
  if (itensOntem.length) $('#l-ontem').onclick = async () => {
    await salvarRefeicao({ data: data(), categoria: cat(), origem: 'repeticao', itens: itensOntem.map(i => ({ alimento_id: i.alimento_id, nome_exibido: i.nome_exibido, gramas: Number(i.gramas), unidade: i.unidade || 'g', quantidade: Number(i.quantidade ?? i.gramas) })) }).catch(falha);
    aviso('Refeição de ontem repetida'); estado.dia = data(); ir('hoje');
  };
  $('#l-busca').onclick = () => telaConfirmacao({ categoria: cat(), data: data(), itens: [], origem: 'manual' });
  tela.querySelectorAll('[data-rec]').forEach(b => b.onclick = async () => {
    const r = receitas[b.dataset.rec], g = pesoReceita(r); b.disabled = true;
    try { await salvarRefeicao({ data: data(), categoria: cat(), origem: 'repeticao', itens: [{ alimento_id: r.id, nome_exibido: r.nome, gramas: g, unidade: 'g', quantidade: g }] });
      aviso(`✓ ${r.nome} adicionada`); b.textContent = '✓ ' + b.textContent; } catch (e) { falha(e); b.disabled = false; }
  });
  $('#l-nova-vit').onclick = () => { const c = cat(); criarAlimento('Vitamina', () => telaLancar(c), () => telaLancar(c), { modo: 'receita' }); };
  $('#l-tabela').onclick = () => { const c = cat(), d = data(); criarAlimento('', a => confirmarProduto(a, c, d), () => telaLancar(c)); };
  $('#l-foto').onclick = () => iniciarFoto(cat(), $('#l-texto').value.trim());
}

async function resolverFrase(texto) {
  const partes = interpretarFrase(texto);
  if (!partes.length) throw new Error('Não entendi a frase');
  const chave = p => normalizar(p.alimento + (p.preparo === 'air fryer' ? ' air fryer' : ''));
  const apelidos = await q(sb.from('apelidos_alimentos').select('termo,alimento_id').in('termo', [...new Set(partes.flatMap(p => [chave(p), normalizar(p.alimento)]))]));
  const mapa = new Map(apelidos.map(a => [a.termo, a.alimento_id]));
  return Promise.all(partes.map(async p => {
    let id = mapa.get(chave(p)) ?? (p.preparo === 'air fryer' ? null : mapa.get(normalizar(p.alimento))), confianca = id ? 'alta' : null, alternativas = [];
    for (const termo of termosDeBusca(p)) {
      const r = await buscarAlimentos(termo).catch(() => []);
      if (r.length && !alternativas.length) alternativas = r.slice(0, 6);
      if (!id && r[0]?.completo) { id = r[0].id; confianca = 'media'; alternativas = r.slice(0, 6); break; }
      if (id) break;
    }
    const alimento = id ? await alimentoCompleto(id) : null;
    let gramas = null, unidade = 'g', quantidade = null, medidaTexto = null;
    if (p.quantidade != null) {
      if (p.unidade === 'g' || p.unidade === 'ml') { unidade = p.unidade; quantidade = p.quantidade; gramas = paraGramas(quantidade, unidade, alimento?.nome); }
      else {
        medidaTexto = `${p.quantidade} ${p.unidade}`;
        gramas = gramasPelaMedida(p, alimento?.medidas_caseiras || [], densidade(alimento?.nome));
        if (gramas == null && p.unidade === 'unidade') { const u = UNIDADE_IBGE.find(([re]) => re.test(normalizar(p.alimento))); if (u) gramas = p.quantidade * u[1]; }
        if (gramas != null) { quantidade = gramas; medidaTexto += ` ≈ ${n0(gramas)} g`; } else medidaTexto += ' — informe os gramas';
      }
    }
    return { nome: p.original, termo: chave(p), alimento, alimento_id: id, gramas, quantidade, unidade, medidaTexto,
             confianca: alimento ? confianca : 'baixa', preparo: p.preparo, alternativas,
             observacao: !alimento ? 'Não achei esse alimento exato na tabela: escolha abaixo ou busque. Vou lembrar da sua escolha.' : p.preparo === 'air fryer' ? 'Air fryer: usada a versão assada (sem óleo de fritura).' : '' };
  }));
}

// ---------------- FOTO ----------------
function categoriaPeloHorario() {
  const h = new Date().getHours();
  return h < 9 ? 'cafe_da_manha' : h < 11 ? 'lanche_da_manha' : h < 15 ? 'almoco' : h < 18 ? 'lanche_da_tarde' : h < 21 ? 'jantar' : 'ceia';
}
function iniciarFoto(categoria = null, descricao = '') {
  const entrada = $('#entrada-foto');
  entrada.value = '';
  entrada.onchange = () => entrada.files[0] && processarFoto(entrada.files[0], categoria, descricao).catch(e => { falha(e); ir('hoje'); });
  entrada.click();
}
async function reduzirImagem(arquivo, max = 1024) {
  const bmp = await createImageBitmap(arquivo).catch(() => null);
  let img = bmp;
  if (!img) { img = new Image(); img.src = URL.createObjectURL(arquivo); await img.decode(); }
  const escala = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * escala); c.height = Math.round(img.height * escala);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise(res => c.toBlob(res, "image/jpeg", 0.8));
}
async function processarFoto(arquivo, categoriaEscolhida = null, descricao = '') {
  $('#titulo').textContent = 'Analisando foto';
  carregando('Reduzindo e enviando a foto…');
  const blob = await reduzirImagem(arquivo);
  const caminho = `${estado.usuario.id}/${estado.dia}-${crypto.randomUUID()}.jpg`;
  await q(sb.storage.from('fotos-refeicoes').upload(caminho, blob, { contentType: 'image/jpeg' }));
  const urlPrevia = URL.createObjectURL(blob);
  const categoria = categoriaEscolhida || (estado.dia === hojeISO() ? categoriaPeloHorario() : 'almoco');
  carregando('A IA está identificando os alimentos… (10 a 30 segundos)');
  const { data, error } = await sb.functions.invoke('analisar-refeicao', { body: { foto_caminho: caminho, categoria, descricao } });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).erro || msg; } catch {}
    tela.innerHTML = `<div class="cartao"><img class="foto-previa" src="${urlPrevia}"><div class="erro">${esc(msg)}</div>
      <div class="linha"><button id="manual">Registrar manualmente</button><button class="secundario" id="tentar">Tentar outra foto</button></div></div>`;
    $('#manual').onclick = () => telaConfirmacao({ categoria, itens: [], origem: 'foto', fotoCaminho: caminho, urlPrevia });
    $('#tentar').onclick = iniciarFoto;
    return;
  }
  for (const it of data.itens) if (it.alimento) estado.cacheAlimentos.set(it.alimento.id, it.alimento);
  telaConfirmacao({ categoria, origem: 'foto', fotoCaminho: caminho, urlPrevia, ia: data,
    itens: data.itens.map(i => ({ ...i, ia: { nome: i.nome, alimento_id: i.alimento_id, gramas: i.gramas, confianca: i.confianca } })) });
}

// ---------------- CONFIRMAÇÃO ----------------
async function telaConfirmacao(ctx) {
  $('#abas').classList.remove('oculto');
  $('#titulo').textContent = ctx.origem === 'foto' ? 'Confirme a refeição' : 'Adicionar alimentos';
  $('#topo-extra').innerHTML = '';
  for (const it of ctx.itens) if (it.alimento_id != null && !it.alimento) it.alimento = await alimentoCompleto(it.alimento_id).catch(() => null);
  const desenhar = () => {
    const linhas = ctx.itens.map((it, k) => {
      const nut = it.alimento && it.gramas > 0 ? nutrientesDaPorcao(it.alimento.nutrientes, it.gramas) : null;
      const medidas = it.alimento?.medidas_caseiras || [];
      return `<div class="item" data-k="${k}">
        <div class="linha"><div><b>${esc(it.ia?.nome || it.nome || 'Alimento')}</b> ${it.confianca ? `<span class="selo ${it.confianca}">confiança ${it.confianca === 'media' ? 'média' : it.confianca}</span>` : ''}</div>
          <button class="fantasma fixo" data-remover="${k}">✕</button></div>
        ${it.medidaTexto ? `<div class="pequeno">Você escreveu: ${esc(it.medidaTexto)}</div>` : ''}
        ${it.ia?.gramas ? `<div class="pequeno">IA estimou ${it.ia.gramas} g${it.gramas_min && it.gramas_max ? ` (entre ${it.gramas_min} e ${it.gramas_max} g)` : ''} · preparo: ${esc(it.preparo || '—')}</div>` : ''}
        ${it.observacao ? `<div class="pequeno">${esc(it.observacao)}</div>` : ''}
        <label>Alimento na tabela</label>
        <button class="secundario" style="width:100%;text-align:left" data-trocar="${k}">${it.alimento ? esc(it.alimento.nome) : '⚠️ Escolher alimento'}</button>
        ${it.alternativas?.length ? `<div class="pequeno" style="margin-top:4px">${it.alimento ? 'Trocar por:' : 'Escolha:'}</div><div class="chips">${it.alternativas.filter(a => a.id !== it.alimento?.id).slice(0, 5).map(a => `<button data-alt="${k}" data-id="${a.id}">${esc(a.nome)}</button>`).join('')}</div>` : ''}
        <label>Quantidade</label>
        <div class="linha"><input type="number" inputmode="decimal" min="1" max="5000" value="${it.quantidade ?? it.gramas ?? ''}" data-qtd="${k}" placeholder="informe">
          <button class="secundario fixo" data-menos="${k}" style="padding:8px 12px">−</button><button class="secundario fixo" data-mais="${k}" style="padding:8px 12px">+</button>
          <select class="fixo" data-un="${k}" style="width:76px"><option value="g" ${(it.unidade || 'g') === 'g' ? 'selected' : ''}>g</option><option value="ml" ${it.unidade === 'ml' ? 'selected' : ''}>ml</option></select>
          <label class="fixo pequeno" style="margin:0"><input type="checkbox" data-habitual="${k}" ${it.salvarHabitual ? 'checked' : ''} style="width:auto;min-height:auto"> porção habitual</label></div>
        <div class="chips">
          ${it.porcao_habitual ? `<button data-usarg="${k}" data-g="${it.porcao_habitual.gramas}">Habitual: ${n0(it.porcao_habitual.gramas)} g</button>` : ''}
          ${medidas.slice(0, 4).map(m => `<button data-usarg="${k}" data-g="${m.gramas}" title="${esc(m.descricao)}">1 ${esc(m.medida)} = ${n0(m.gramas)} g</button>`).join('')}
        </div>
        ${it.unidade === 'ml' && it.gramas ? `<div class="pequeno">${n0(it.quantidade)} ml ≈ ${n0(it.gramas)} g (densidade ${densidade(it.alimento?.nome)})</div>` : ''}
        <div class="pequeno" style="margin-top:6px">${nut ? `${n0(nut.kcal)} kcal · P ${n1(nut.proteina_g)} g · C ${n1(nut.carboidrato_g)} g · G ${n1(nut.gordura_g)} g · Fibras ${n1(nut.fibra_g)} g` : 'Escolha o alimento e a quantidade para calcular.'}</div>
      </div>`;
    }).join('');
    const validos = ctx.itens.filter(i => i.alimento && i.gramas > 0);
    const total = somarNutrientes(validos.map(i => nutrientesDaPorcao(i.alimento.nutrientes, i.gramas))).total;
    tela.innerHTML = `${ctx.urlPrevia ? `<img class="foto-previa" src="${ctx.urlPrevia}">` : ''}
      ${ctx.ia ? `<div class="aviso">${esc(ctx.ia.aviso_geral)}</div>` : ''}
      ${(ctx.ia?.avisos || []).map(a => `<div class="aviso">${esc(a)}</div>`).join('')}
      ${ctx.ia?.oleos_molhos ? `<div class="aviso">Óleos/molhos: ${esc(ctx.ia.oleos_molhos)} — se houve óleo, adicione-o como item (ex.: "Óleo de soja").</div>` : ''}
      ${ctx.ia?.perguntas?.length ? `<div class="cartao"><h2>A IA ficou em dúvida</h2>${ctx.ia.perguntas.map(p => `<div>• ${esc(p)}</div>`).join('')}<p class="pequeno">Ajuste as quantidades abaixo conforme sua resposta.</p></div>` : ''}
      <div class="cartao"><label>Refeição</label><div class="linha">
        <select id="cat">${Object.entries(CATEGORIAS).map(([c, n]) => `<option value="${c}" ${c === ctx.categoria ? 'selected' : ''}>${n}</option>`).join('')}</select>
        <input type="date" id="data-ref" value="${ctx.data || estado.dia}"></div></div>
      <div class="cartao"><h2>Alimentos</h2>${linhas || '<p class="pequeno">Nenhum alimento ainda.</p>'}
        <button class="secundario grande" id="add" style="margin-top:10px">+ Adicionar alimento</button></div>
      <div class="cartao"><h2>Total da refeição</h2><div class="grade">
        <div><div class="rotulo">Calorias</div><div class="numero">${n0(total.kcal)}</div></div>
        <div><div class="rotulo">Proteínas</div><div class="numero">${n1(total.proteina_g)} g</div></div>
        <div><div class="rotulo">Carboidratos</div><div class="numero">${n1(total.carboidrato_g)} g</div></div>
        <div><div class="rotulo">Gorduras</div><div class="numero">${n1(total.gordura_g)} g</div></div></div>
        ${ctx.itens.length !== validos.length ? `<div class="erro">${ctx.itens.length - validos.length} item(ns) sem alimento ou quantidade.</div>` : ''}
        <div class="linha" style="margin-top:12px"><button id="salvar" ${!validos.length || validos.length !== ctx.itens.length ? 'disabled' : ''}>Salvar refeição</button><button class="secundario" id="cancelar">Cancelar</button></div></div>`;
    ligar();
  };
  const ligar = () => {
    $('#cat').onchange = e => ctx.categoria = e.target.value;
    $('#data-ref').onchange = e => ctx.data = e.target.value;
    const recalc = it => { it.gramas = paraGramas(it.quantidade, it.unidade || 'g', it.alimento?.nome); };
    tela.querySelectorAll('[data-qtd]').forEach(inp => inp.onchange = () => { const it = ctx.itens[inp.dataset.qtd]; const v = Number(inp.value.replace(',', '.')); it.quantidade = v > 0 ? v : null; recalc(it); desenhar(); });
    const passo = (k, d) => { const it = ctx.itens[k]; it.quantidade = Math.max(5, (Number(it.quantidade ?? it.gramas) || 0) + d); it.gramas = paraGramas(it.quantidade, it.unidade || 'g', it.alimento?.nome); desenhar(); };
    tela.querySelectorAll('[data-menos]').forEach(b => b.onclick = () => passo(b.dataset.menos, -10));
    tela.querySelectorAll('[data-mais]').forEach(b => b.onclick = () => passo(b.dataset.mais, 10));
    tela.querySelectorAll('select[data-un]').forEach(sel => sel.onchange = () => { const it = ctx.itens[sel.dataset.un]; it.unidade = sel.value;
      if (it.gramas > 0) it.quantidade = sel.value === 'ml' ? Math.round(it.gramas / densidade(it.alimento?.nome)) : it.gramas; recalc(it); desenhar(); });
    tela.querySelectorAll('[data-habitual]').forEach(c => c.onchange = () => ctx.itens[c.dataset.habitual].salvarHabitual = c.checked);
    tela.querySelectorAll('[data-usarg]').forEach(b => b.onclick = () => { const it = ctx.itens[b.dataset.usarg]; it.unidade = 'g'; it.quantidade = it.gramas = Number(b.dataset.g); desenhar(); });
    tela.querySelectorAll('[data-remover]').forEach(b => b.onclick = () => { ctx.itens.splice(+b.dataset.remover, 1); desenhar(); });
    tela.querySelectorAll('[data-alt]').forEach(b => b.onclick = async () => { const it = ctx.itens[b.dataset.alt]; it.alimento = await alimentoCompleto(+b.dataset.id); it.alimento_id = it.alimento.id; it.gramas = paraGramas(it.quantidade ?? it.gramas, it.unidade || 'g', it.alimento.nome); desenhar(); });
    tela.querySelectorAll('[data-trocar]').forEach(b => b.onclick = () => escolherAlimento(ctx.itens[b.dataset.trocar].ia?.nome || ctx.itens[b.dataset.trocar].nome || '', async a => {
      const it = ctx.itens[b.dataset.trocar]; it.alimento = await alimentoCompleto(a.id); it.alimento_id = a.id; it.gramas = paraGramas(it.quantidade ?? it.gramas, it.unidade || 'g', a.nome); desenhar(); }, desenhar));
    $('#add').onclick = () => escolherAlimento('', async a => { ctx.itens.push({ nome: a.nome, alimento_id: a.id, alimento: await alimentoCompleto(a.id), gramas: null }); desenhar(); }, desenhar);
    $('#cancelar').onclick = async () => { if (ctx.fotoCaminho && confirm('Descartar esta foto?')) await sb.storage.from('fotos-refeicoes').remove([ctx.fotoCaminho]); ir('hoje'); };
    $('#salvar').onclick = async () => {
      $('#salvar').disabled = true;
      try {
        await salvarRefeicao({ data: ctx.data || estado.dia, categoria: ctx.categoria, origem: ctx.origem, fotoCaminho: ctx.fotoCaminho, ia: ctx.ia,
          itens: ctx.itens.map(i => ({ alimento_id: i.alimento.id, nome_exibido: i.alimento.nome, gramas: i.gramas, unidade: i.unidade || 'g', quantidade: i.quantidade ?? i.gramas, ia: i.ia, salvarHabitual: i.salvarHabitual })) });
        const aprender = ctx.itens.filter(i => i.termo && i.alimento).map(i => ({ usuario_id: estado.usuario.id, termo: i.termo, alimento_id: i.alimento.id, atualizado_em: new Date().toISOString() }));
        if (aprender.length) await sb.from('apelidos_alimentos').upsert(aprender, { onConflict: 'usuario_id,termo' });
        aviso('Refeição salva'); estado.dia = ctx.data || estado.dia; ir('hoje');
      } catch (e) { falha(e); $('#salvar').disabled = false; }
    };
  };
  desenhar();
}

const ROTULO_FONTE = { OFF: 'rótulo (Open Food Facts)',  PREPARACAO: 'preparação', USUARIO: 'seu', USDA: 'USDA', TACO: 'TACO' };
function escolherAlimento(termoInicial, aoEscolher, aoCancelar) {
  tela.innerHTML = `<div class="cartao"><h2>Buscar alimento</h2><input id="busca" placeholder="ex.: ovo mexido, café com leite, arroz" value="${esc(termoInicial)}">
    <div class="lista-busca" id="res"></div>
    <div class="linha" style="margin-top:10px"><button class="secundario" id="criar">+ Criar alimento ou receita</button><button class="fantasma fixo" id="voltar">Voltar</button></div>
    <p class="pequeno">Bases: TACO 4ª ed. (NEPA/UNICAMP), preparações calculadas a partir dela, leite líquido da USDA e alimentos criados por você.</p></div>`;
  let timer;
  const buscar = () => { clearTimeout(timer); timer = setTimeout(async () => {
    const r = await buscarAlimentos($('#busca').value).catch(() => []);
    $('#res').innerHTML = r.map(a => `<button data-id="${a.id}">${esc(a.nome)} <span class="pequeno">· ${n0(a.kcal)} kcal/100 g · ${ROTULO_FONTE[a.fonte] || a.fonte}</span></button>`).join('') || '<p class="pequeno" style="padding:8px">Nada encontrado. Tente outra palavra ou crie o alimento.</p>';
    $('#res').querySelectorAll('button').forEach(b => b.onclick = () => aoEscolher(r.find(x => x.id == b.dataset.id)));
  }, 250); };
  $('#busca').oninput = buscar; $('#voltar').onclick = aoCancelar;
  $('#criar').onclick = () => criarAlimento($('#busca').value, aoEscolher, () => escolherAlimento(termoInicial, aoEscolher, aoCancelar));
  buscar(); $('#busca').focus();
}

// Criar alimento pelo rótulo ou receita pelos ingredientes. Fica salvo só para o usuário.
function criarAlimento(nomeInicial, aoEscolher, aoVoltar, opcoes = {}) {
  const ingr = [];
  const num = id => { const v = $('#' + id).value.replace(',', '.').trim(); return v === '' ? null : Number(v); };
  const desenhar = (modo = 'rotulo') => {
    tela.innerHTML = `<div class="cartao"><h2>Novo alimento</h2>
      <label>Nome</label><input id="c-nome" value="${esc(nomeInicial)}" placeholder="ex.: Whey Protein Growth (baunilha)">
      <div class="chips"><button id="m-rot" style="${modo === 'rotulo' ? 'background:var(--primaria);color:#fff' : ''}">Pelo rótulo</button><button id="m-rec" style="${modo === 'receita' ? 'background:var(--primaria);color:#fff' : ''}">Receita (ingredientes)</button></div>
      ${modo === 'rotulo' ? `
        ${opcoes.codigo ? `<p class="pequeno">Código de barras: <b>${esc(opcoes.codigo)}</b> — fica guardado junto com o produto.</p>` : ''}
        <button class="secundario" id="c-foto">📷 Ler a tabela nutricional (câmera ou galeria)</button>
        <p class="pequeno">Ao tocar, escolha <b>Fototeca</b> (imagem salva, print da internet) ou <b>Tirar foto</b>. Os números aparecem abaixo para você conferir. Ou copie à mão usando a porção do rótulo.</p>
        <div class="linha"><div><label>Porção do rótulo</label><input id="c-porcao" type="number" inputmode="decimal" placeholder="ex.: 30"></div>
          <div class="fixo"><label>Unidade</label><select id="c-un" style="width:80px"><option value="g">g</option><option value="ml">ml</option></select></div></div>
        <div class="linha"><div><label>Calorias (kcal)</label><input id="c-kcal" type="number" inputmode="decimal"></div><div><label>Proteínas (g)</label><input id="c-prot" type="number" inputmode="decimal"></div></div>
        <div class="linha"><div><label>Carboidratos (g)</label><input id="c-carb" type="number" inputmode="decimal"></div><div><label>Gorduras totais (g)</label><input id="c-gord" type="number" inputmode="decimal"></div></div>
        <div class="linha"><div><label>Gorduras saturadas (g)</label><input id="c-sat" type="number" inputmode="decimal"></div><div><label>Fibras (g)</label><input id="c-fib" type="number" inputmode="decimal"></div></div>
        <div class="linha"><div><label>Sódio (mg)</label><input id="c-sod" type="number" inputmode="decimal"></div><div><label>Cálcio (mg)</label><input id="c-cal" type="number" inputmode="decimal"></div></div>
        <p class="pequeno">Campos em branco ficam "sem dado" (não viram zero).</p>`
      : `<p class="pequeno">Adicione os ingredientes crus com as quantidades usadas. Se souber o peso final pronto, informe (a água que evapora concentra os nutrientes).</p>
        ${ingr.map((i, k) => `<div class="item linha"><div>${esc(i.nome)}</div><div class="fixo">${n0(i.gramas)} g</div><button class="fantasma fixo" data-rm="${k}">✕</button></div>`).join('') || '<p class="pequeno">Nenhum ingrediente ainda.</p>'}
        <button class="secundario" id="add-ing">+ Ingrediente</button>
        <label>Peso final pronto (g, opcional)</label><input id="c-final" type="number" inputmode="decimal" placeholder="em branco = soma dos ingredientes">`}
      <button class="grande" id="c-salvar" style="margin-top:12px">Salvar e usar</button>
      <button class="fantasma" id="c-voltar">Voltar</button></div>`;
    $('#m-rot').onclick = () => { nomeInicial = $('#c-nome').value; desenhar('rotulo'); };
    $('#m-rec').onclick = () => { nomeInicial = $('#c-nome').value; desenhar('receita'); };
    $('#c-voltar').onclick = aoVoltar;
    if (modo === 'rotulo') $('#c-foto').onclick = () => {
      const entrada = $('#entrada-foto'); entrada.value = '';
      entrada.onchange = async () => {
        if (!entrada.files[0]) return;
        const btn = $('#c-foto'); btn.disabled = true; btn.textContent = 'Lendo a tabela…';
        try {
          const blob = await reduzirImagem(entrada.files[0], 1600);
          const b64 = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(blob); });
          const { data, error } = await sb.functions.invoke('buscar-produtos', { body: { rotulo_foto: b64 } });
          if (error) throw error;
          if (data?.erro) return aviso(data.erro);
          const v = data.rotulo || {};
          if (v.nome && !$('#c-nome').value.trim()) $('#c-nome').value = v.nome;
          const por = (id, x) => { if (x != null) $('#' + id).value = String(x); };
          por('c-porcao', v.porcao); if (v.unidade) $('#c-un').value = v.unidade;
          por('c-kcal', v.kcal); por('c-prot', v.proteina_g); por('c-carb', v.carboidrato_g); por('c-gord', v.gordura_g);
          por('c-sat', v.gordura_saturada_g); por('c-fib', v.fibra_g); por('c-sod', v.sodio_mg); por('c-cal', v.calcio_mg);
          aviso('Confira os números com a embalagem e salve');
        } catch (e) { falha(e); } finally { btn.disabled = false; btn.textContent = '📷 Ler a tabela nutricional (câmera ou galeria)'; }
      };
      entrada.click();
    };
    tela.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { nomeInicial = $('#c-nome').value; ingr.splice(+b.dataset.rm, 1); desenhar('receita'); });
    if (modo === 'receita') $('#add-ing').onclick = () => { nomeInicial = $('#c-nome').value;
      escolherIngrediente(async a => {
        const liquido = densidade(a.nome) !== 1 || /leite|suco|água|agua|bebida|iogurte/i.test(a.nome);
        const med = (a.medidas_caseiras || (await alimentoCompleto(a.id).catch(() => ({})))?.medidas_caseiras || [])[0];
        const dica = med ? ` (1 ${med.medida} = ${n0(med.gramas)} g)` : '';
        const v = Number(String(prompt(`Quanto de ${a.nome}? Em ${liquido ? 'ml' : 'gramas'}${dica}`, liquido ? '250' : '100') ?? '').replace(',', '.'));
        const g = liquido ? Math.round(paraGramas(v, 'ml', a.nome) * 10) / 10 : v;
        if (g > 0) ingr.push({ alimento_id: a.id, nome: liquido ? `${a.nome} (${n0(v)} ml)` : a.nome, gramas: g });
        desenhar('receita');
      }, () => desenhar('receita'));
    };
    $('#c-salvar').onclick = async () => {
      const nome = $('#c-nome').value.trim();
      if (nome.length < 2) return aviso('Informe o nome');
      try {
        let id;
        if (modo === 'rotulo') {
          const porcao = num('c-porcao'), un = $('#c-un').value;
          if (!(porcao > 0)) return aviso('Informe a porção do rótulo');
          if (num('c-kcal') == null) return aviso('Informe as calorias');
          const gramasPorcao = paraGramas(porcao, un, nome);
          const por100 = v => v == null ? null : Math.round(v * 100 / gramasPorcao * 1000) / 1000;
          const nutrientes = Object.fromEntries(NUTRIENTES.map(x => [x.chave, null]));
          Object.assign(nutrientes, { kcal: por100(num('c-kcal')), proteina_g: por100(num('c-prot')), carboidrato_g: por100(num('c-carb')),
            gordura_g: por100(num('c-gord')), gordura_saturada_g: por100(num('c-sat')), fibra_g: por100(num('c-fib')),
            sodio_mg: por100(num('c-sod')), calcio_mg: por100(num('c-cal')) });
          const r = await q(sb.from('alimentos').insert({ fonte: 'USUARIO', fonte_id: crypto.randomUUID(), nome, categoria: 'Meus alimentos', preparo: un === 'ml' ? 'líquido' : null,
            nutrientes, referencia: `Rótulo informado por você (porção de ${porcao} ${un})`, usuario_id: estado.usuario.id, codigo_barras: opcoes.codigo || null }).select('id').single());
          id = r.id;
          await sb.from('medidas_caseiras').insert({ alimento_id: id, medida: 'porção do rótulo', gramas: gramasPorcao, descricao: `${porcao} ${un}`, fonte: 'Rótulo (seu)' });
        } else {
          if (!ingr.length) return aviso('Adicione os ingredientes');
          id = await q(sb.rpc('criar_receita', { p_nome: nome, p_ingredientes: ingr.map(({ alimento_id, gramas }) => ({ alimento_id, gramas })), p_peso_final: num('c-final') }));
        }
        estado.cacheAlimentos.delete(id);
        aviso('Alimento criado'); aoEscolher(await alimentoCompleto(id));
      } catch (e) { falha(e); }
    };
  };
  desenhar(opcoes.modo || 'rotulo');
}
function escolherIngrediente(aoEscolher, aoVoltar) {
  tela.innerHTML = `<div class="cartao"><h2>Ingrediente</h2><input id="busca" placeholder="ex.: ovo cru, aveia, leite"><div class="lista-busca" id="res"></div>
    <button class="fantasma" id="voltar">Voltar</button></div>`;
  let timer;
  $('#busca').oninput = () => { clearTimeout(timer); timer = setTimeout(async () => {
    const r = await buscarAlimentos($('#busca').value).catch(() => []);
    $('#res').innerHTML = r.map(a => `<button data-id="${a.id}">${esc(a.nome)} <span class="pequeno">· ${n0(a.kcal)} kcal/100 g</span></button>`).join('');
    $('#res').querySelectorAll('button').forEach(b => b.onclick = () => aoEscolher(r.find(x => x.id == b.dataset.id)));
  }, 250); };
  $('#voltar').onclick = aoVoltar; $('#busca').focus();
}

async function salvarRefeicao({ data, categoria, origem, fotoCaminho = null, ia = null, itens }) {
  const iaResumo = ia ? { modelo: ia.modelo, itens: ia.itens?.map(({ alternativas, alimento, ...r }) => r), perguntas: ia.perguntas, avisos: ia.avisos, oleos_molhos: ia.oleos_molhos, resposta_bruta: ia.resposta_bruta } : null;
  const ref = await q(sb.from('refeicoes').insert({ data, categoria, origem, foto_caminho: fotoCaminho, ia_resposta: iaResumo, ia_modelo: ia?.modelo ?? null }).select('id').single());
  const linhas = itens.map(i => ({
    refeicao_id: ref.id, alimento_id: i.alimento_id, nome_exibido: i.nome_exibido, gramas: i.gramas, unidade: i.unidade || 'g', quantidade: i.quantidade ?? i.gramas,
    ia_nome: i.ia?.nome ?? null, ia_alimento_id: i.ia?.alimento_id ?? null, ia_gramas: i.ia?.gramas ?? null, ia_confianca: i.ia?.confianca ?? null,
    editado_pelo_usuario: !!i.ia && (i.ia.alimento_id !== i.alimento_id || i.ia.gramas !== i.gramas),
  }));
  try { await q(sb.from('itens_refeicao').insert(linhas)); }
  catch (e) { await sb.from('refeicoes').delete().eq('id', ref.id); throw e; }
  const habituais = itens.filter(i => i.salvarHabitual);
  for (const h of habituais) {
    const existente = await q(sb.from('porcoes_personalizadas').select('id').eq('alimento_id', h.alimento_id).eq('categoria', categoria));
    if (existente[0]) await q(sb.from('porcoes_personalizadas').update({ gramas: h.gramas, atualizado_em: new Date().toISOString() }).eq('id', existente[0].id));
    else await q(sb.from('porcoes_personalizadas').insert({ alimento_id: h.alimento_id, categoria, gramas: h.gramas }));
  }
  return ref.id;
}

// ---------------- TREINOS ----------------
const TIPOS = { musculacao: 'Musculação', corrida: 'Corrida', natacao: 'Natação', caminhada: 'Caminhada', bicicleta: 'Bicicleta', escada: 'Escada', outro: 'Outra atividade' };
// Seletor no topo da aba: Corrida (plano e modo treino) ou Geral (Garmin, registro manual e histórico).
async function telaTreinos() {
  const modo = estado.treinoModo || 'corrida', ativo = m => modo === m ? 'background:var(--primaria);color:#fff' : '';
  $('#titulo').textContent = 'Treinos';
  $('#topo-extra').innerHTML = `<div class="chips" style="margin:0"><button id="tr-corrida" style="${ativo('corrida')}">Corrida</button><button id="tr-geral" style="${ativo('geral')}">Geral</button></div>`;
  $('#tr-corrida').onclick = () => { estado.treinoModo = 'corrida'; telaTreinos().catch(falha); };
  $('#tr-geral').onclick = () => { estado.treinoModo = 'geral'; telaTreinos().catch(falha); };
  carregando();
  if (modo === 'corrida') return telaCorrida({ sb, q, tela, aviso, falha, hojeISO, pesoAtual, usuarioId: estado.usuario.id, temGarmin: temGarmin(), sincronizarGarmin, url: SUPABASE_URL, chave: SUPABASE_CHAVE_PUBLICA });
  const lista = await q(sb.from('treinos').select('*').order('data', { ascending: false }).order('criado_em', { ascending: false }).limit(60));
  const ultima = (await sb.from('garmin_sincronizacoes').select('*').order('criado_em', { ascending: false }).limit(1)).data?.[0];
  const garminIds = new Set(lista.filter(t => t.origem === 'garmin').map(t => t.data + t.tipo));
  tela.innerHTML = (temGarmin() ? `<div class="cartao"><h2>⌚ Garmin</h2>
    <div class="linha"><button id="g-sinc">🔄 Sincronizar</button><select id="g-dias" class="fixo" style="width:120px"><option value="7">7 dias</option><option value="30">30 dias</option></select></div>
    <p class="pequeno">${ultima ? `Última sincronização: ${new Date(ultima.criado_em).toLocaleString('pt-BR')} — ${ultima.erro ? esc(ultima.erro) : `${ultima.atividades} atividades e ${ultima.resumos} dias importados`}` : 'Ainda não sincronizado.'}</p></div>
` : '') + `    <div class="cartao"><h2>Registrar treino manualmente</h2>
    <div class="linha"><div><label>Data</label><input type="date" id="t-data" value="${estado.dia}"></div>
      <div><label>Tipo</label><select id="t-tipo">${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div></div>
    <div class="linha"><div><label>Duração (min)</label><input id="t-dur" type="number" inputmode="decimal"></div><div><label>Distância (km)</label><input id="t-dist" type="number" inputmode="decimal"></div></div>
    <div class="linha"><div><label>FC média (bpm)</label><input id="t-fcm" type="number" inputmode="numeric"></div><div><label>FC máxima (bpm)</label><input id="t-fcx" type="number" inputmode="numeric"></div></div>
    <div class="linha"><div><label>Calorias ativas</label><input id="t-ativas" type="number" inputmode="numeric"></div><div><label>Calorias totais</label><input id="t-totais" type="number" inputmode="numeric"></div></div>
    <label>Descrição (opcional)</label><input id="t-desc" placeholder="ex.: treino A — peito e tríceps">
    <p class="pequeno">No Garmin Connect, abra a atividade → "Calorias". Informe principalmente as <b>calorias ativas</b>: são elas que entram no balanço. As totais incluem o metabolismo basal, que já é contado à parte.</p>
    <button class="grande" id="t-salvar">Salvar treino</button></div>
    <div class="cartao"><h2>Histórico</h2>${lista.map(t => `<div class="item linha"><div><b>${t.origem === 'garmin' ? '⌚ ' : ''}${TIPOS[t.tipo]}</b> · ${dataBR(t.data)}${t.origem !== 'garmin' && garminIds.has(t.data + t.tipo) ? ' <span class="selo media">possível duplicado do Garmin — não entra no gasto</span>' : ''}<div class="pequeno">${n0(t.duracao_min)} min${t.distancia_km ? ` · ${n1(t.distancia_km)} km` : ''}${t.fc_media ? ` · FC ${t.fc_media}/${t.fc_max ?? '—'}` : ''} · ativas ${t.kcal_ativas ?? '—'} · totais ${t.kcal_totais ?? '—'} kcal${t.descricao ? ` · ${esc(t.descricao)}` : ''}</div></div>
      <button class="fantasma fixo" data-del="${t.id}">🗑️</button></div>`).join('') || '<p class="pequeno">Nenhum treino registrado.</p>'}</div>
    <p class="pequeno">Sincronização automática com o Garmin: a estrutura já está pronta (campo de origem e id da atividade). A Garmin oferece uma API pessoal oficial para seus próprios dados; quando você tiver a chave, ela entra aqui.</p>`;
  const num = id => { const v = $(id).value.replace(',', '.'); return v === '' ? null : Number(v); };
  $('#t-salvar').onclick = async () => {
    const reg = { data: $('#t-data').value, tipo: $('#t-tipo').value, duracao_min: num('#t-dur'), distancia_km: num('#t-dist'), fc_media: num('#t-fcm'), fc_max: num('#t-fcx'),
      kcal_ativas: num('#t-ativas'), kcal_totais: num('#t-totais'), descricao: $('#t-desc').value.trim() || null };
    if (!reg.data || !(reg.duracao_min > 0)) return aviso('Informe data e duração');
    if (reg.kcal_ativas == null && reg.kcal_totais == null) return aviso('Informe as calorias ativas (ou totais)');
    if (reg.kcal_ativas != null && reg.kcal_totais != null && reg.kcal_ativas > reg.kcal_totais) return aviso('Ativas não podem ser maiores que totais');
    try { await q(sb.from('treinos').insert(reg)); aviso('Treino salvo'); telaTreinos(); } catch (e) { falha(e); }
  };
  if ($('#g-sinc')) $('#g-sinc').onclick = async () => {
    $('#g-sinc').disabled = true; $('#g-sinc').textContent = 'Sincronizando…';
    const r = await sincronizarGarmin(Number($('#g-dias').value));
    aviso(r.erro ? r.erro : `${r.atividades} atividades e ${r.resumos} dias importados`); telaTreinos().catch(falha);
  };
  tela.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { if (confirm('Excluir treino?')) { await q(sb.from('treinos').delete().eq('id', b.dataset.del)); telaTreinos(); } });
}

async function sincronizarGarmin(dias = 7) {
  const { data, error } = await sb.functions.invoke('sincronizar-garmin', { body: { dias } });
  if (error) { try { return await error.context.json(); } catch { return { erro: error.message }; } }
  try { localStorage.setItem('ultimaSincGarmin', String(Date.now())); } catch {}
  return data;
}

// ---------------- PESO ----------------
function graficoPeso(serie) {
  if (serie.length < 2) return '<p class="pequeno">Registre pelo menos 2 pesagens para ver o gráfico.</p>';
  const W = 600, H = 200, m = 30;
  const ts = serie.map(s => new Date(s.data + 'T12:00:00').getTime());
  const vals = serie.flatMap(s => [s.peso_kg, s.media7]);
  const minV = Math.min(...vals) - 0.5, maxV = Math.max(...vals) + 0.5, t0 = Math.min(...ts), t1 = Math.max(...ts) || t0 + 1;
  const x = t => m + (t - t0) / (t1 - t0 || 1) * (W - 2 * m), y = v => H - m + 10 - (v - minV) / (maxV - minV) * (H - 2 * m);
  const linha = k => serie.map((s, i) => `${i ? 'L' : 'M'}${x(ts[i]).toFixed(1)},${y(s[k]).toFixed(1)}`).join(' ');
  return `<svg class="grafico" viewBox="0 0 ${W} ${H}">
    <text x="4" y="${y(maxV - 0.5)}" font-size="12" fill="#64748b">${n1(maxV - 0.5)}</text><text x="4" y="${y(minV + 0.5)}" font-size="12" fill="#64748b">${n1(minV + 0.5)}</text>
    <path d="${linha('peso_kg')}" fill="none" stroke="#94a3b8" stroke-width="1.5"/>${serie.map((s, i) => `<circle cx="${x(ts[i])}" cy="${y(s.peso_kg)}" r="2.5" fill="#94a3b8"/>`).join('')}
    <path d="${linha('media7')}" fill="none" stroke="#0f766e" stroke-width="3"/></svg>
    <p class="pequeno"><span style="color:#94a3b8">●</span> peso do dia · <span style="color:#0f766e">━</span> média móvel de 7 dias (use esta para avaliar tendência)</p>`;
}
async function telaPeso(periodo = 30) {
  $('#titulo').textContent = 'Peso'; carregando();
  const todos = await q(sb.from('pesos').select('id,data,peso_kg').order('data'));
  const mm = mediaMovel7(todos);
  const corte = periodo ? somaDias(hojeISO(), -periodo + 1) : '0000';
  const serie = mm.filter(s => s.data >= corte);
  const ultimo = mm.at(-1), ha30 = mm.filter(s => s.data <= somaDias(hojeISO(), -30)).at(-1);
  const p = estado.perfil || {};
  tela.innerHTML = `<div class="cartao"><h2>Registrar peso</h2><div class="linha"><input type="date" id="p-data" value="${hojeISO()}"><input id="p-kg" type="number" inputmode="decimal" step="0.1" placeholder="kg"><button class="fixo" id="p-salvar">Salvar</button></div></div>
    <div class="cartao"><div class="grade">
      <div><div class="rotulo">Último</div><div class="numero">${ultimo ? n1(ultimo.peso_kg) : '—'}</div><div class="pequeno">kg</div></div>
      <div><div class="rotulo">Média 7 dias</div><div class="numero">${ultimo ? n1(ultimo.media7) : '—'}</div><div class="pequeno">kg</div></div>
      <div><div class="rotulo">Variação 30 dias</div><div class="numero">${ultimo && ha30 ? (ultimo.media7 - ha30.media7 > 0 ? '+' : '') + n1(ultimo.media7 - ha30.media7) : '—'}</div><div class="pequeno">kg (médias)</div></div>
      <div><div class="rotulo">IMC</div><div class="numero">${ultimo && p.altura_cm ? n1(imc(ultimo.peso_kg, p.altura_cm)) : '—'}</div><div class="pequeno">${ultimo && p.altura_cm ? classificarImc(imc(ultimo.peso_kg, p.altura_cm)) : ''}</div></div></div></div>
    <div class="cartao"><div class="chips">${[[7, '7 dias'], [30, '30 dias'], [90, '90 dias'], [0, 'Tudo']].map(([d, r]) => `<button data-per="${d}" style="${d === periodo ? 'background:var(--primaria);color:#fff' : ''}">${r}</button>`).join('')}</div>
      ${graficoPeso(serie)}
      <p class="pequeno">Oscilações de um dia para o outro (água, sal, intestino) não são gordura. Avalie a média semanal.</p></div>
    <div class="cartao"><h2>Registros</h2><table>${[...mm].reverse().slice(0, 60).map(s => `<tr><td>${dataBR(s.data)}</td><td class="n">${n1(s.peso_kg)} kg</td><td class="n pequeno">média ${n1(s.media7)}</td><td class="n"><button class="fantasma" data-del="${s.data}">🗑️</button></td></tr>`).join('')}</table></div>`;
  tela.querySelectorAll('[data-per]').forEach(b => b.onclick = () => telaPeso(+b.dataset.per));
  $('#p-salvar').onclick = async () => {
    const kg = Number($('#p-kg').value.replace(',', '.'));
    if (!(kg >= 30 && kg <= 300)) return aviso('Peso inválido');
    try { await q(sb.from('pesos').upsert({ usuario_id: estado.usuario.id, data: $('#p-data').value, peso_kg: kg }, { onConflict: 'usuario_id,data' })); aviso('Peso salvo'); telaPeso(periodo); } catch (e) { falha(e); }
  };
  tela.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { if (confirm('Excluir pesagem?')) { await q(sb.from('pesos').delete().eq('data', b.dataset.del)); telaPeso(periodo); } });
}

// ---------------- SEMANA ----------------
async function telaSemana(fim = hojeISO()) {
  $('#titulo').textContent = 'Relatório semanal';
  $('#topo-extra').innerHTML = `<button class="secundario" id="ir-plano" style="width:auto;padding:8px 12px">🍽️ Plano alimentar</button>`;
  $('#ir-plano').onclick = () => telaPlano().catch(falha);
  carregando('Calculando a semana…');
  const ini = somaDias(fim, -6), iniAnt = somaDias(fim, -13), fimAnt = somaDias(fim, -7);
  const [refs, treinos, pesos] = await Promise.all([
    q(sb.from('refeicoes').select('data,itens_refeicao(nutrientes)').gte('data', ini).lte('data', fim)),
    q(sb.from('treinos').select('*').gte('data', ini).lte('data', fim)),
    q(sb.from('pesos').select('data,peso_kg').lte('data', fim).order('data')),
  ]);
  const resumos = (await sb.from('garmin_resumos_diarios').select('*').gte('data', ini).lte('data', fim)).data ?? [];
  const p = estado.perfil || {};
  const dias = [], gastos = [];
  for (let k = 0; k < 7; k++) {
    const d = somaDias(ini, k);
    const itens = refs.filter(r => r.data === d).flatMap(r => r.itens_refeicao);
    const t = somarNutrientes(itens.map(i => i.nutrientes)).total;
    dias.push({ data: d, kcal: t.kcal || 0, proteina_g: t.proteina_g || 0, carboidrato_g: t.carboidrato_g || 0, gordura_g: t.gordura_g || 0, temRegistro: itens.length > 0 });
    const pesoDia = [...pesos].reverse().find(x => x.data <= d)?.peso_kg ?? p.peso_inicial_kg;
    const g = calcularGasto(p, pesoDia ? Number(pesoDia) : null, treinos.filter(t => t.data === d), resumos.find(x => x.data === d));
    if (g) gastos.push({ data: d, total: g.total, exercicios: g.exercicios });
  }
  const r = relatorioSemanal({ dias, gastos, metas: p,
    pesosSemana: pesos.filter(x => x.data >= ini && x.data <= fim), pesosSemanaAnterior: pesos.filter(x => x.data >= iniAnt && x.data <= fimAnt) });
  tela.innerHTML = `<div class="cartao linha"><button class="fantasma fixo" id="ant">◀</button><div style="text-align:center"><b>${dataBR(ini)} a ${dataBR(fim)}</b></div><button class="fantasma fixo" id="prox">▶</button></div>
    <div class="cartao"><h2>Resumo</h2><p>${esc(r.resumo)}</p></div>
    <div class="cartao"><table>
      <tr><td>Total de calorias consumidas</td><td class="n">${n0(r.totalKcal)} kcal</td></tr>
      <tr><td>Média calórica diária</td><td class="n">${n0(r.mediaKcal)} kcal</td></tr>
      <tr><td>Média de proteínas</td><td class="n">${n0(r.mediaProteina)} g</td></tr>
      <tr><td>Média de carboidratos</td><td class="n">${n0(r.mediaCarboidrato)} g</td></tr>
      <tr><td>Média de gorduras</td><td class="n">${n0(r.mediaGordura)} g</td></tr>
      <tr><td>Calorias ativas dos exercícios</td><td class="n">${n0(r.kcalAtivasExercicios)} kcal</td></tr>
      <tr><td>Gasto médio estimado</td><td class="n">${n0(r.gastoMedioEstimado)} kcal</td></tr>
      <tr><td>Saldo médio estimado</td><td class="n">${r.saldoMedioEstimado == null ? '—' : (r.saldoMedioEstimado > 0 ? '+' : '') + n0(r.saldoMedioEstimado)} kcal</td></tr>
      <tr><td>Peso médio da semana</td><td class="n">${n1(r.mediaPesoSemana)} kg</td></tr>
      <tr><td>Variação vs. semana anterior</td><td class="n">${r.variacaoPesoKg == null ? '—' : (r.variacaoPesoKg > 0 ? '+' : '') + n0(r.variacaoPesoKg * 1000) + ' g'}</td></tr>
      <tr><td>Dias na meta calórica (±10%)</td><td class="n">${r.diasMetaKcal ?? '—'} de ${r.diasComRegistro}</td></tr>
      <tr><td>Dias na meta de proteína</td><td class="n">${r.diasMetaProteina ?? '—'} de ${r.diasComRegistro}</td></tr></table></div>
    <div class="cartao"><h2>Dia a dia</h2><table><tr><th>Dia</th><th class="n">kcal</th><th class="n">Prot.</th><th class="n">Gasto</th></tr>
      ${dias.map(d => `<tr><td>${dataBR(d.data)}</td><td class="n">${d.temRegistro ? n0(d.kcal) : '—'}</td><td class="n">${d.temRegistro ? n0(d.proteina_g) : '—'}</td><td class="n">${n0(gastos.find(g => g.data === d.data)?.total)}</td></tr>`).join('')}</table></div>`;
  $('#ant').onclick = () => telaSemana(somaDias(fim, -7)).catch(falha);
  $('#prox').onclick = () => telaSemana(somaDias(fim, 7)).catch(falha);
}

// ---------------- PERFIL ----------------
async function telaPerfil() {
  $('#titulo').textContent = 'Perfil e metas';
  const p = estado.perfil || {};
  const peso = await pesoAtual();
  const t = calcularTmb(p, peso);
  const g = calcularGasto(p, peso, []);
  const campo = (id, rot, tipo = 'number', extra = '') => `<div><label>${rot}</label><input id="${id}" type="${tipo}" ${tipo === 'number' ? 'inputmode="decimal"' : ''} value="${esc(p[id] ?? '')}" ${extra}></div>`;
  const sel = (id, rot, ops) => `<div><label>${rot}</label><select id="${id}">${Object.entries(ops).map(([k, v]) => `<option value="${k}" ${p[id] === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>`;
  tela.innerHTML = `<div class="cartao"><h2>Dados pessoais</h2>
    ${campo('nome', 'Nome', 'text')}
    <div class="linha">${campo('data_nascimento', 'Nascimento', 'date')}${sel('sexo', 'Sexo', { '': '—', M: 'Masculino', F: 'Feminino' })}</div>
    <div class="linha">${campo('altura_cm', 'Altura (cm)')}${campo('gordura_pct', '% de gordura (opcional)')}</div>
    <div class="linha">${campo('peso_inicial_kg', 'Peso inicial (kg)')}${campo('peso_desejado_kg', 'Peso desejado (kg)')}</div>
    <p class="pequeno">Peso atual: ${peso ? n1(peso) + ' kg' : '—'} (registre na aba Peso).</p>
    <div class="linha">${sel('objetivo', 'Objetivo', { '': '—', emagrecimento: 'Emagrecimento', manutencao: 'Manutenção', hipertrofia: 'Hipertrofia' })}${campo('treinos_por_semana', 'Treinos por semana')}</div></div>
    <div class="cartao"><h2>Como calcular o gasto</h2>
    ${sel('metodo_gasto', 'Método', { componentes: 'TMB + dia a dia + calorias ativas dos treinos (recomendado)', garmin: 'Total do dia medido pelo Garmin (requer sincronização)', fator_total: 'TMB × fator de atividade (não soma treinos)' })}
    ${sel('estilo_vida', 'Rotina fora dos treinos', { sedentario: 'Sedentária (sentado a maior parte)', leve: 'Leve (anda um pouco)', moderado: 'Moderada (em pé/andando boa parte)', intenso: 'Intensa (trabalho físico)' })}
    <p class="pequeno">No método recomendado, os treinos entram só pelas calorias ativas, então nada é contado duas vezes.</p></div>
    <div class="cartao"><h2>Metas diárias</h2>
    <div class="linha">${campo('meta_kcal', 'Calorias (kcal)')}${campo('meta_proteina_g', 'Proteínas (g)')}</div>
    <div class="linha">${campo('meta_carboidrato_g', 'Carboidratos (g)')}${campo('meta_gordura_g', 'Gorduras (g)')}</div>
    <div class="linha">${campo('meta_fibra_g', 'Fibras (g)')}${campo('meta_agua_ml', 'Água (ml)')}</div>
    <p class="pequeno">Em branco, o painel usa proteína 1,6 g e água 35 ml por kg do seu peso atual.</p>
    <button class="secundario grande" id="sugerir" style="margin-top:10px">Sugerir metas pelos meus dados</button></div>
    <div class="cartao"><h2>Cálculos</h2><table>
      <tr><td>IMC</td><td class="n">${peso && p.altura_cm ? `${n1(imc(peso, p.altura_cm))} (${classificarImc(imc(peso, p.altura_cm))})` : '—'}</td></tr>
      <tr><td>Metabolismo basal${t ? ` (${t.formula})` : ''}</td><td class="n">${t ? n0(t.kcal) + ' kcal' : '—'}</td></tr>
      <tr><td>Gasto em dia sem treino</td><td class="n">${g ? n0(g.total) + ' kcal' : '—'}</td></tr></table>
      <p class="pequeno">Estimativas por fórmula. Nos dias de treino, as calorias ativas são somadas.</p></div>
    <button class="grande" id="salvar">Salvar perfil</button>
    <button class="perigo grande" id="sair" style="margin-top:10px">Sair da conta</button>`;
  $('#sugerir').onclick = () => {
    const f = coletar(); const pe = peso || f.peso_inicial_kg;
    const gg = calcularGasto({ ...p, ...f }, pe, []);
    if (!gg) return aviso('Preencha nascimento, sexo, altura e peso');
    const kcal = f.objetivo === 'emagrecimento' ? Math.max(Math.round(gg.total - 500), calcularTmb({ ...p, ...f }, pe).kcal) : f.objetivo === 'hipertrofia' ? Math.round(gg.total + 300) : Math.round(gg.total);
    const prot = Math.round(pe * (f.objetivo === 'manutencao' ? 1.6 : 2.0)), gord = Math.round(pe * 0.8);
    const carb = Math.max(0, Math.round((kcal - prot * 4 - gord * 9) / 4)), fibra = Math.round(kcal / 1000 * 14);
    const agua = Math.round(pe * 35 / 100) * 100;
    Object.entries({ meta_kcal: kcal, meta_proteina_g: prot, meta_gordura_g: gord, meta_carboidrato_g: carb, meta_fibra_g: fibra, meta_agua_ml: agua }).forEach(([k, v]) => $('#' + k).value = v);
    aviso('Sugestão preenchida (base: dia sem treino). Confira e salve.');
  };
  function coletar() {
    const v = id => $('#' + id).value.trim();
    const nOuNull = id => v(id) === '' ? null : Number(v(id).replace(',', '.'));
    return { nome: v('nome') || null, data_nascimento: v('data_nascimento') || null, sexo: v('sexo') || null, altura_cm: nOuNull('altura_cm'), gordura_pct: nOuNull('gordura_pct'),
      peso_inicial_kg: nOuNull('peso_inicial_kg'), peso_desejado_kg: nOuNull('peso_desejado_kg'), objetivo: v('objetivo') || null, treinos_por_semana: nOuNull('treinos_por_semana'),
      metodo_gasto: v('metodo_gasto'), estilo_vida: v('estilo_vida'), meta_kcal: nOuNull('meta_kcal'), meta_proteina_g: nOuNull('meta_proteina_g'),
      meta_carboidrato_g: nOuNull('meta_carboidrato_g'), meta_gordura_g: nOuNull('meta_gordura_g'), meta_fibra_g: nOuNull('meta_fibra_g'), meta_agua_ml: nOuNull('meta_agua_ml') };
  }
  $('#salvar').onclick = async () => {
    try {
      const dados = { ...coletar(), usuario_id: estado.usuario.id, atualizado_em: new Date().toISOString() };
      estado.perfil = await q(sb.from('perfis').upsert(dados).select().single());
      if (dados.peso_inicial_kg && !(await q(sb.from('pesos').select('id').limit(1))).length)
        await q(sb.from('pesos').insert({ data: hojeISO(), peso_kg: dados.peso_inicial_kg }));
      aviso('Perfil salvo'); telaPerfil();
    } catch (e) { falha(e); }
  };
  $('#sair').onclick = () => sb.auth.signOut();
}

iniciar().catch(falha);



// Produto cadastrado pela tabela nutricional: abre a confirmação com 1 porção do rótulo já preenchida.
function confirmarProduto(alimento, categoria, data) {
  const med = (alimento.medidas_caseiras || [])[0];
  const g = med ? Number(med.gramas) : null;
  // A tabela é só a base: a quantidade consumida é o usuário quem informa; o cálculo segue a tabela.
  telaConfirmacao({ categoria, data, origem: 'manual', itens: [{ nome: alimento.nome, alimento, alimento_id: alimento.id, gramas: null, quantidade: null, unidade: 'g',
    medidaTexto: med ? `porção do rótulo: ${med.descricao || n0(g) + ' g'}` : null, confianca: 'alta', alternativas: [],
    observacao: 'Informe quanto você consumiu (em g ou ml). As calorias e os nutrientes são calculados pela tabela.' }] });
}


// ---------------- PAINEL DO TRATAMENTO (dados do Controle TG) ----------------
// Próxima dose em unidades da seringa, rodízio do local, nível estimado do remédio, sintomas × dose e previsão da meta de peso.
const n2 = v => v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const LOCAIS_APLICACAO = ['Abdômen – lado direito', 'Abdômen – lado esquerdo', 'Coxa – direita', 'Coxa – esquerda', 'Braço – direito', 'Braço – esquerdo'];
const MEIA_VIDA_DIAS = { Tirzepatida: 5, Retatrutida: 6 }; // meias-vidas publicadas (~5 e ~6 dias)
const SINTOMAS = [['nauseas', 'Náusea', '#dc2626'], ['apetite', 'Apetite', '#16a34a'], ['saciedade', 'Saciedade', '#2563eb'], ['constipacao', 'Intestino preso', '#a16207'], ['disposicao', 'Disposição', '#7c3aed']];
const medDaPrescricao = pr => /retatrutid/i.test(pr?.observacoes || '') ? 'Retatrutida' : 'Tirzepatida';
const difDias = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);

function graficoLinhas(series, { dias, hojeX, marcas = [], altura = 150, yMax, rotuloY = '' }) {
  // series: [{cor, pontos:[[x,y]], tracejado}] ; x em dias (0..dias)
  const W = 320, H = altura, E = 28, B = 18, T = 8;
  const max = yMax || Math.max(1, ...series.flatMap(s => s.pontos.map(p => p[1])));
  const X = x => E + x / dias * (W - E - 6), Y = y => T + (1 - y / max) * (H - T - B);
  const linhas = series.map(s => s.pontos.length ? `<polyline fill="none" stroke="${s.cor}" stroke-width="2" ${s.tracejado ? 'stroke-dasharray="4 3"' : ''} points="${s.pontos.map(p => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')}"/>` : '').join('');
  const m = marcas.map(k => `<line x1="${X(k.x)}" x2="${X(k.x)}" y1="${T}" y2="${H - B}" stroke="${k.cor || '#94a3b8'}" stroke-width="1" stroke-dasharray="2 2"/><text x="${X(k.x) + 2}" y="${T + 9}" font-size="8" fill="#475569">${esc(k.txt || '')}</text>`).join('');
  const hoje = hojeX != null ? `<line x1="${X(hojeX)}" x2="${X(hojeX)}" y1="${T}" y2="${H - B}" stroke="#0f172a" stroke-width="1.2"/><text x="${X(hojeX) - 12}" y="${H - 5}" font-size="9" fill="#0f172a">hoje</text>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="gráfico"><text x="2" y="${T + 8}" font-size="8" fill="#64748b">${n0(max)}</text><text x="2" y="${H - B}" font-size="8" fill="#64748b">0</text>
    <line x1="${E}" x2="${W - 6}" y1="${H - B}" y2="${H - B}" stroke="#cbd5e1"/>${m}${hoje}${linhas}${rotuloY ? `<text x="${E}" y="${H - 4}" font-size="8" fill="#64748b">${esc(rotuloY)}</text>` : ''}</svg>`;
}

async function telaTratamento() {
  document.body.classList.remove('modo-tg');
  carregando();
  const hoje = hojeISO();
  const [pessoas, prescricoes, aplicacoes, ampolas, diario, pesagens] = await Promise.all([
    q(sb.from('tg_pessoas').select('*').order('id')),
    q(sb.from('tg_prescricoes').select('*').order('data_inicio')),
    q(sb.from('tg_aplicacoes').select('*').eq('status', 'realizada').order('data')),
    q(sb.from('tg_vw_ampolas').select('*')),
    q(sb.from('tg_diario').select('*').gte('data', somaDias(hoje, -60)).order('data')),
    q(sb.from('tg_pesagens').select('*').order('data')),
  ]);
  if (!pessoas.length) { tela.innerHTML = '<div class="cartao"><p>Sem acesso aos dados do Controle TG.</p></div>'; return; }
  const ehWelfane = /welfane/i.test(estado.usuario?.email || '');
  // Cada login vê só o próprio painel: Welfane → Welfane; outra conta (Maria Eduarda) → a outra pessoa.
  const pessoa = pessoas.find(p => ehWelfane ? /welfane/i.test(p.nome) : !/welfane/i.test(p.nome)) || pessoas[0];
  const minhas = aplicacoes.filter(a => a.pessoa_id === pessoa.id);
  const prescDa = d => prescricoes.filter(p => p.pessoa_id === pessoa.id && p.data_inicio <= d && (!p.data_fim || p.data_fim >= d)).at(-1);
  const ultima = minhas.at(-1);
  const intervalo = prescDa(ultima?.data || hoje)?.intervalo_dias || 7;
  let proxima = ultima ? somaDias(ultima.data, intervalo) : hoje;
  const futuras = prescricoes.filter(p => p.pessoa_id === pessoa.id && p.data_inicio > proxima);
  const presc = prescDa(proxima) || futuras[0] || prescricoes.filter(p => p.pessoa_id === pessoa.id).at(-1);
  if (presc && presc.data_inicio > proxima) proxima = presc.data_inicio;
  const med = medDaPrescricao(presc);
  const dose = presc ? Number(presc.dose_mg) : null;
  const amp = ampolas.filter(a => !a.descartada && a.medicamento === med && Number(a.disponivel_mg) >= (dose || 0))
    .sort((a, b) => (b.data_abertura ? 1 : 0) - (a.data_abertura ? 1 : 0) || a.id - b.id)[0];
  const unidades = amp?.concentracao_mg_ml && dose ? dose / Number(amp.concentracao_mg_ml) * 100 : null;
  const ultimoLocal = [...minhas].reverse().find(a => a.local_aplicacao)?.local_aplicacao;
  const proxLocal = LOCAIS_APLICACAO[(LOCAIS_APLICACAO.indexOf(ultimoLocal) + 1) % LOCAIS_APLICACAO.length];
  const faltam = difDias(hoje, proxima);

  // Nível estimado: modelo de 1 compartimento com absorção (aproximação teórica, não é exame).
  const INI = -35, FIM = 14, dias = FIM - INI;
  const doses = minhas.map(a => ({ x: difDias(hoje, a.data), mg: Number(a.dose_aplicada_mg) || 0, med: ampolas.find(m => m.id === a.ampola_id)?.medicamento || 'Tirzepatida', futura: false }));
  for (let d = proxima, n = 0; difDias(hoje, d) <= FIM && n < 4 && presc; d = somaDias(d, presc.intervalo_dias || 7), n++)
    doses.push({ x: difDias(hoje, d), mg: Number(prescDa(d)?.dose_mg || dose), med: medDaPrescricao(prescDa(d) || presc), futura: true });
  const nivel = (t, filtro) => doses.filter(filtro).reduce((s, d) => { const dt = t - d.x; if (dt < 0) return s;
    const ke = Math.LN2 / (MEIA_VIDA_DIAS[d.med] || 5), ka = 1.5; return s + d.mg * ka / (ka - ke) * (Math.exp(-ke * dt) - Math.exp(-ka * dt)); }, 0);
  const meds = [...new Set(doses.map(d => d.med))];
  const cores = { Tirzepatida: '#db2777', Retatrutida: '#2563eb' };
  const series = meds.flatMap(m => [
    { cor: cores[m] || '#64748b', pontos: Array.from({ length: (0 - INI) * 2 + 1 }, (_, i) => { const t = INI + i / 2; return [t - INI, nivel(t, d => d.med === m && !d.futura)]; }) },
    { cor: cores[m] || '#64748b', tracejado: true, pontos: Array.from({ length: FIM * 2 + 1 }, (_, i) => { const t = i / 2; return [t - INI, nivel(t, d => d.med === m)]; }) }]);
  const nivelHoje = nivel(0, () => true);

  // Sintomas × dose (diário do TG, escala 0 a 5)
  const meuDiario = diario.filter(d => d.pessoa_id === pessoa.id);
  const D0 = -60;
  const sintSeries = SINTOMAS.map(([k, , cor]) => ({ cor, pontos: meuDiario.filter(d => d[k] != null).map(d => [difDias(hoje, d.data) - D0, d[k]]) }));
  const marcasDose = minhas.filter(a => difDias(hoje, a.data) >= D0).map(a => ({ x: difDias(hoje, a.data) - D0, txt: `${n2(a.dose_aplicada_mg)}mg` }));

  // Previsão da meta: tendência dos últimos 60 dias de pesagem
  const meusPesos = pesagens.filter(p => p.pessoa_id === pessoa.id);
  const recentes = meusPesos.filter(p => difDias(p.data, hoje) <= 60);
  let tendencia = null;
  if (recentes.length >= 2 && difDias(recentes[0].data, recentes.at(-1).data) >= 7) {
    const xs = recentes.map(p => difDias(recentes[0].data, p.data)), ys = recentes.map(p => Number(p.peso_kg));
    const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
    const b = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / xs.reduce((s, x) => s + (x - mx) ** 2, 0);
    tendencia = b * 7; // kg por semana
  }
  const pesoAtualTG = meusPesos.at(-1) ? Number(meusPesos.at(-1).peso_kg) : Number(pessoa.peso_inicial_kg);
  const meta = pessoa.meta_peso_kg ? Number(pessoa.meta_peso_kg) : null;
  let previsao = '';
  if (meta && pesoAtualTG <= meta) previsao = '<b>Meta atingida! 🎉</b>';
  else if (meta && tendencia != null && tendencia < -0.05) { const sem = (pesoAtualTG - meta) / -tendencia; previsao = `No ritmo atual, chega em <b>${n2(meta)} kg</b> por volta de <b>${dataBR(somaDias(hoje, Math.round(sem * 7)))}</b> (${n0(sem)} semanas).`; }
  else if (meta) previsao = 'Ainda sem tendência de queda suficiente para prever a data (precisa de pesagens em pelo menos 7 dias).';

  tela.innerHTML = `<div class="cartao destaque"><h2>Próxima aplicação</h2>
    <div class="linha"><div><div class="anel-num" style="font-size:28px">${faltam <= 0 ? (faltam === 0 ? 'Hoje' : `Atrasada ${-faltam} d`) : `em ${faltam} dia${faltam > 1 ? 's' : ''}`}</div>
      <div class="pequeno">${esc(dataBR(proxima))} · ${esc(med)}${amp ? ` · frasco <b>${esc(amp.codigo)}</b> (${esc(amp.marca || '')})` : ''}</div></div></div>
    <div class="linha" style="margin-top:8px">
      <div class="macro"><div class="rotulo">Dose</div><div class="valor-mini">${dose != null ? `${n2(dose)} mg` : '—'}</div></div>
      <div class="macro"><div class="rotulo">Na seringa U-100</div><div class="valor-mini">${unidades != null ? `${(Math.round(unidades * 2) / 2).toLocaleString('pt-BR')} unid.` : 'sem concentração'}</div>
        <div class="pequeno">${unidades != null ? `${(dose / Number(amp.concentracao_mg_ml)).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ml` : 'cadastre a concentração do frasco'}</div></div>
      <div class="macro"><div class="rotulo">Local sugerido</div><div class="valor-mini" style="font-size:14px">${esc(proxLocal)}</div><div class="pequeno">último: ${esc(ultimoLocal || '—')}</div></div>
    </div>
    ${amp ? `<div class="pequeno">Frasco ${esc(amp.codigo)}: restam ${n2(amp.disponivel_mg)} mg ≈ ${Math.floor(Number(amp.disponivel_mg) / (dose || 1))} doses.</div>` : '<div class="aviso">Nenhum frasco com saldo para esse remédio.</div>'}
  </div>
  <div class="cartao"><h2>Nível estimado do remédio</h2>
    ${graficoLinhas(series, { dias, hojeX: -INI, rotuloY: 'mg estimados no corpo' })}
    <div class="pequeno">${meds.map(m => `<span style="color:${cores[m]}">● ${m}</span>`).join(' ')} · linha cheia = passado, tracejada = próximas doses. Hoje ≈ <b>${n2(nivelHoje)} mg</b>.</div>
    <div class="pequeno">Estimativa teórica pela meia-vida publicada (tirzepatida ~5 dias, retatrutida ~6 dias). Não é exame.</div></div>
  <div class="cartao"><h2>Sintomas × dose (60 dias)</h2>
    ${meuDiario.length ? graficoLinhas(sintSeries, { dias: -D0, hojeX: -D0, marcas: marcasDose, yMax: 5 }) + `<div class="pequeno">${SINTOMAS.map(([, n, c]) => `<span style="color:${c}">● ${n}</span>`).join(' ')} · linhas pontilhadas = aplicações</div>` : '<p class="pequeno">Ainda sem registros de sintomas. Registre abaixo como está hoje.</p>'}
    <h2 style="margin-top:12px">Como está hoje? <span class="pequeno">(0 = nada · 5 = muito)</span></h2>
    ${SINTOMAS.map(([k, n]) => `<div class="linha" style="align-items:center"><div>${n}</div><div class="fixo"><input type="range" min="0" max="5" step="1" value="${meuDiario.find(d => d.data === hoje)?.[k] ?? 0}" id="s-${k}" style="width:150px"></div><div class="fixo" style="width:18px" id="v-${k}">${meuDiario.find(d => d.data === hoje)?.[k] ?? 0}</div></div>`).join('')}
    <button class="grande" id="s-salvar" style="margin-top:8px">Salvar sintomas de hoje</button></div>
  <div class="cartao"><h2>Previsão da meta de peso</h2>
    <div class="linha"><div class="macro"><div class="rotulo">Peso atual</div><div class="valor-mini">${n2(pesoAtualTG)} kg</div></div>
      <div class="macro"><div class="rotulo">Ritmo (60 dias)</div><div class="valor-mini">${tendencia != null ? `${tendencia > 0 ? '+' : ''}${tendencia.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} kg/sem` : '—'}</div></div></div>
    <div class="linha" style="margin-top:8px"><div><label>Meta de peso (kg)</label><input id="meta-peso" type="number" inputmode="decimal" value="${meta ?? ''}" placeholder="ex.: 70"></div><button class="fixo" id="meta-salvar" style="align-self:flex-end">Salvar</button></div>
    <p class="pequeno">${previsao || 'Informe a meta para ver a data prevista.'}</p></div>`;

  SINTOMAS.forEach(([k]) => $('#s-' + k).oninput = e => $('#v-' + k).textContent = e.target.value);
  $('#s-salvar').onclick = async () => {
    const dados = Object.fromEntries(SINTOMAS.map(([k]) => [k, Number($('#s-' + k).value)]));
    try {
      const existente = meuDiario.find(d => d.data === hoje);
      if (existente) await q(sb.from('tg_diario').update(dados).eq('id', existente.id));
      else await q(sb.from('tg_diario').insert({ pessoa_id: pessoa.id, data: hoje, ...dados, criado_por: estado.usuario?.email || null }));
      aviso('Sintomas salvos'); telaTratamento().catch(falha);
    } catch (e) { falha(e); }
  };
  $('#meta-salvar').onclick = async () => {
    const v = Number(String($('#meta-peso').value).replace(',', '.'));
    if (!(v > 30 && v < 300)) return aviso('Meta inválida');
    try { await q(sb.from('tg_pessoas').update({ meta_peso_kg: v }).eq('id', pessoa.id)); aviso('Meta salva'); telaTratamento().catch(falha); } catch (e) { falha(e); }
  };
}


// ---------------- PLANO ALIMENTAR ----------------
// Cardápio da semana gerado pela IA; calorias e proteínas calculadas pela base do app. Dá para trocar um prato e lançar no diário.
async function telaPlano(diaSel = null) {
  $('#titulo').textContent = 'Plano alimentar';
  $('#topo-extra').innerHTML = `<button class="fantasma" id="pl-voltar" style="width:auto">‹ Semana</button>`;
  $('#pl-voltar').onclick = () => telaSemana().catch(falha);
  carregando();
  const ult = (await q(sb.from('planos_alimentares').select('id,plano,criado_em').order('criado_em', { ascending: false }).limit(1)))[0];
  const gerar = async () => {
    carregando('Montando o cardápio da semana… (pode levar até 1 minuto)');
    try {
      const { data, error } = await sb.functions.invoke('plano-alimentar', { body: {} });
      if (error) throw error; if (data?.erro) { aviso(data.erro); return telaPlano(); }
      telaPlano().catch(falha);
    } catch (e) { falha(e); telaPlano(); }
  };
  if (!ult) {
    tela.innerHTML = `<div class="cartao"><h2>Seu cardápio da semana</h2><p>Monto 7 dias de café da manhã, almoço, lanche e jantar, com receitas variadas, batendo a sua meta de calorias e proteína do Perfil.</p>
      <p class="pequeno">A IA sugere os pratos; as calorias e proteínas são calculadas pela tabela TACO do app.</p><button class="grande" id="pl-gerar">Gerar cardápio</button></div>`;
    $('#pl-gerar').onclick = gerar; return;
  }
  const plano = ult.plano, dias = plano.dias || [];
  const hojeIdx = (new Date().getDay() + 6) % 7;
  const k = diaSel ?? Math.min(hojeIdx, dias.length - 1);
  const d = dias[k] || { refeicoes: [] };
  const totK = d.refeicoes.reduce((s, r) => s + (r.kcal || 0), 0), totP = d.refeicoes.reduce((s, r) => s + (r.proteina_g || 0), 0);
  tela.innerHTML = `<div class="chips">${dias.map((x, i) => `<button data-dia="${i}" style="${i === k ? 'background:var(--primaria);color:#fff' : ''}">${esc((x.dia || '').slice(0, 3))}</button>`).join('')}</div>
    <div class="cartao destaque"><div class="linha"><div><b>${esc(d.dia || '')}</b><div class="pequeno">Meta: ${n0(plano.metas?.kcal)} kcal · ${n0(plano.metas?.proteina_g)} g proteína</div></div>
      <div class="fixo" style="text-align:right"><b>${n0(totK)} kcal</b><div class="pequeno">${n0(totP)} g proteína</div></div></div></div>
    ${d.refeicoes.map((r, i) => `<div class="cartao"><div class="linha"><div><div class="pequeno">${esc(r.nome_categoria)}</div><h2 style="margin:2px 0">${esc(r.prato)}</h2></div>
        <div class="fixo" style="text-align:right"><b>${n0(r.kcal)}</b> kcal<div class="pequeno">${n0(r.proteina_g)} g prot.</div></div></div>
      <ul class="pequeno" style="margin:6px 0 6px 18px;padding:0">${r.itens.map(x => `<li>${esc(x.nome)} — ${n0(x.gramas)} g${x.alimento_id ? '' : ' <i>(fora da tabela, sem cálculo)</i>'}</li>`).join('')}</ul>
      ${r.preparo ? `<p class="pequeno"><b>Preparo:</b> ${esc(r.preparo)}</p>` : ''}
      <div class="linha"><button class="secundario" data-lancar="${i}">✓ Comi isso</button><button class="fantasma fixo" data-trocar="${i}">↻ Trocar</button></div></div>`).join('')}
    <button class="secundario grande" id="pl-novo">Gerar novo cardápio da semana</button>
    <p class="pequeno">Gerado em ${new Date(ult.criado_em).toLocaleDateString('pt-BR')}. Calorias e proteínas pela TACO; porções ajustadas à sua meta.</p>`;
  tela.querySelectorAll('[data-dia]').forEach(b => b.onclick = () => telaPlano(Number(b.dataset.dia)).catch(falha));
  $('#pl-novo').onclick = () => { if (confirm('Gerar um cardápio novo para a semana?')) gerar(); };
  tela.querySelectorAll('[data-lancar]').forEach(b => b.onclick = async () => {
    const r = d.refeicoes[b.dataset.lancar]; const itens = r.itens.filter(x => x.alimento_id);
    if (!itens.length) return aviso('Nenhum ingrediente com cálculo');
    b.disabled = true;
    try {
      await salvarRefeicao({ data: hojeISO(), categoria: r.categoria, origem: 'manual', itens: itens.map(x => ({ alimento_id: x.alimento_id, nome_exibido: x.alimento || x.nome, gramas: x.gramas, unidade: 'g', quantidade: x.gramas })) });
      aviso(`${r.nome_categoria} lançado no diário de hoje`); b.textContent = '✓ Lançado';
    } catch (e) { falha(e); b.disabled = false; }
  });
  tela.querySelectorAll('[data-trocar]').forEach(b => b.onclick = async () => {
    const i = Number(b.dataset.trocar), r = d.refeicoes[i]; b.disabled = true; b.textContent = 'Trocando…';
    try {
      const { data, error } = await sb.functions.invoke('plano-alimentar', { body: { troca: { categoria: r.categoria, evitar: r.prato } } });
      if (error) throw error; if (data?.erro || !data?.refeicao) { aviso(data?.erro || 'Não consegui trocar agora'); return telaPlano(k); }
      d.refeicoes[i] = data.refeicao;
      await q(sb.from('planos_alimentares').update({ plano }).eq('id', ult.id));
      telaPlano(k).catch(falha);
    } catch (e) { falha(e); telaPlano(k); }
  });
}
