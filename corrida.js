// Corrida: plano, modo treino, treinos próprios e histórico. Fica dentro da aba Treinos.
import { PLANO, FASES, TODOS_DO_PLANO, PRONTOS, TIPOS_CORRIDA, V_CAMINHADA, segundosDa, kmDa, comAjuste, expandir, totais, proximo, kcalAtivas, avancarRelogio, maisDias, diasEntre, agenda, mudarVelocidade, juntarPartes, proximasTrocas, corrigirDistancia } from './corrida-plano.js?v=202701021300';
import { manterTela, telaAcesa } from './tela-acesa.js?v=202701021300';

const GUARDA = 'corridaEmAndamento';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nBR = (v, c = 1) => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: c });
const vel = v => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const relogio = s => { s = Math.max(0, Math.ceil(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const medida = e => e.km != null ? (e.km < 1 ? `${Math.round(e.km * 1000)} m` : `${nBR(e.km, 2)} km`) : e.seg < 120 ? `${e.seg} s` : `${e.seg % 60 ? relogio(e.seg) : e.seg / 60} min`;
const falada = e => e.km != null ? (e.km < 1 ? `${Math.round(e.km * 1000)} metros` : `${nBR(e.km, 2)} ${e.km < 2 ? 'quilômetro' : 'quilômetros'}`)
  : e.seg < 60 || e.seg % 60 && e.seg < 120 ? `${e.seg} segundos` : `${Math.floor(e.seg / 60)} minuto${e.seg >= 120 ? 's' : ''}${e.seg % 60 ? ` e ${e.seg % 60}` : ''}`;
const frase = e => e.t === 'c' ? `Corra ${falada(e)}, a ${vel(e.v)}${e.conv ? ', em ritmo de conversa' : ''}` : `Caminhe ${falada(e)}`;
const corDe = t => TIPOS_CORRIDA[t.tipo || 'meu'].cor;

let cx = null; // { sb, q, tela, aviso, falha, hojeISO, pesoAtual }
let D = null;  // dados carregados
let sub = 'plano';

export function temCorridaAberta() { return !!ler(); }
function ler() { try { return JSON.parse(localStorage.getItem(GUARDA)); } catch { return null; } }
function guardar(s) { try { s ? localStorage.setItem(GUARDA, JSON.stringify({ ...s, visto: Date.now() })) : localStorage.removeItem(GUARDA); } catch {} }

export async function telaCorrida(contexto) {
  cx = contexto;
  const { sb, q } = cx;
  const [cfg, meus, regs, garmin] = await Promise.all([
    q(sb.from('corrida_config').select('*')), q(sb.from('corrida_treinos').select('*').order('criado_em')),
    q(sb.from('corrida_registros').select('*').order('data', { ascending: false }).order('criado_em', { ascending: false }).limit(1000)), lerGarmin().catch(e => (console.error(e), []))]);
  D = { cfg: { ajuste_kmh: 0, voz: true, datas: [], ...cfg[0] }, meus, regs, garmin, zonas: null };
  D.zonas = await carregarZonas().catch(e => (console.error(e), null));
  await unirComGarmin().catch(e => console.error(e));
  await verInscricao().catch(e => console.error(e));
  desenhar();
  // Treino recente ainda sem os dados do relógio: busca sozinho, no máximo a cada 10 min.
  const limite = new Date(Date.now() - 2 * 864e5).toLocaleDateString('en-CA');
  if (cx.temGarmin && regs.some(r => r.data >= limite && r.duracao_seg > 0 && !doRelogio(r)) && Date.now() - Number(localStorage.getItem('ultimaSincGarmin') || 0) > 6e5) sincronizar(3, true);
}

// ---------------- Garmin ----------------
// Usa a sincronização que o app já tem (função sincronizar-garmin → tabela treinos).
const lerGarmin = () => cx.temGarmin ? cx.q(cx.sb.from('treinos').select('id,data,duracao_min,distancia_km,fc_media,fc_max,kcal_ativas,cadencia:garmin_bruto->averageRunningCadenceInStepsPerMinute').eq('origem', 'garmin').eq('tipo', 'corrida').order('data', { ascending: false }).limit(200)) : Promise.resolve([]);
// Liga cada treino do app à corrida do relógio no mesmo dia, com a duração mais próxima (diferença de até 40%).
function pares() {
  const usados = new Set(), m = new Map();
  for (const r of D.regs.filter(x => x.duracao_seg > 0)) {
    const g = D.garmin.filter(x => x.data === r.data && !usados.has(x.id)).map(x => [Math.abs(x.duracao_min * 60 - r.duracao_seg), x]).filter(([d]) => d <= r.duracao_seg * 0.4).sort((a, b) => a[0] - b[0])[0]?.[1];
    if (g) { usados.add(g.id); m.set(r.id, g); }
  }
  return { m, soltas: D.garmin.filter(g => !usados.has(g.id)) };
}
const doRelogio = r => pares().m.get(r.id);
// Quando a corrida do app tem par no relógio, fica só a do Garmin (dados reais): apaga a estimada e liga o registro a ela.
// Assim o treino não aparece duas vezes nem fica como "possível duplicado".
const doGarmin = id => (D.garmin || []).some(g => g.id === id);
async function unirComGarmin() {
  for (const [rid, g] of pares().m) {
    const r = D.regs.find(x => x.id === rid);
    if (!r || r.treino_id === g.id) continue;
    if (r.treino_id && !doGarmin(r.treino_id)) await cx.q(cx.sb.from('treinos').delete().eq('id', r.treino_id).eq('origem', 'manual'));
    await cx.q(cx.sb.from('corrida_registros').update({ treino_id: g.id }).eq('id', r.id));
    r.treino_id = g.id;
  }
}
const txtGarmin = g => [g.fc_media && `FC média ${g.fc_media}${zonaDe(g.fc_media) != null ? ` (${ZONAS[zonaDe(g.fc_media)][0]})` : ''}`, g.fc_max && `máx. ${g.fc_max}`, g.cadencia && `cadência ${Math.round(g.cadencia)}${g.cadencia < 160 ? ' ⚠️' : ''}`, g.kcal_ativas && `${g.kcal_ativas} kcal`].filter(Boolean).join(' · ');
async function sincronizar(dias, quieto = false) {
  try {
    const r = await cx.sincronizarGarmin(dias);
    if (r?.erro) { if (!quieto) cx.aviso(r.erro); return; }
    D.garmin = await lerGarmin();
    await unirComGarmin().catch(e => console.error(e));
    if (!quieto) cx.aviso('Garmin sincronizado');
  } catch (e) { if (!quieto) cx.falha(e); }
  finally { if (sub === 'historico' && cx.tela.querySelector('.cor-abas')) desenhar(); }
}

// ---------------- zonas de frequência cardíaca ----------------
// Karvonen: FC de repouso (média dos últimos dias do Garmin) e FC máxima = a maior entre 208 − 0,7 × idade e a maior já vista nas corridas.
const ZONAS = [['Z1', 'Recuperação', 0.5, 0.6, '#60a5fa'], ['Z2', 'Leve (conversa)', 0.6, 0.7, '#4ade80'], ['Z3', 'Moderada', 0.7, 0.8, '#facc15'], ['Z4', 'Forte (limiar)', 0.8, 0.9, '#fb923c'], ['Z5', 'Máxima', 0.9, 1, '#f43f5e']];
const ALVO = { base: [2, 2], leve: [2, 2], longo: [2, 2], escada: [3, 4], ritmo: [3, 4], tiros: [4, 5], teste: [4, 5] };
async function carregarZonas() {
  const [rep, perf] = await Promise.all([
    cx.q(cx.sb.from('garmin_resumos_diarios').select('fc_repouso').not('fc_repouso', 'is', null).order('data', { ascending: false }).limit(7)),
    cx.q(cx.sb.from('perfis').select('data_nascimento').limit(1))]);
  const fcRep = rep.length ? Math.round(rep.reduce((a, r) => a + r.fc_repouso, 0) / rep.length) : null;
  const nasc = perf[0]?.data_nascimento, idade = nasc ? (Date.now() - new Date(nasc + 'T12:00:00')) / 31557600000 : null;
  const vistaMax = Math.max(0, ...(D?.garmin || []).map(g => g.fc_max || 0));
  const teorica = idade ? Math.round(208 - 0.7 * idade) : null;
  const fcMax = Math.max(teorica || 0, vistaMax) || null;
  if (!fcRep || !fcMax) return null;
  const faixa = (a, b) => [Math.round(fcRep + (fcMax - fcRep) * a), Math.round(fcRep + (fcMax - fcRep) * b)];
  return { fcRep, fcMax, teorica, vistaMax, faixas: ZONAS.map(z => faixa(z[2], z[3])) };
}
const zonaDe = fc => { const z = D.zonas; if (!z || !fc) return null; const i = z.faixas.findIndex(([a, b]) => fc < b); return i < 0 ? 4 : Math.max(0, i); };
const txtAlvo = t => { const a = ALVO[t.tipo], z = D.zonas; if (!a || !z) return ''; const [de, ate] = a;
  return `<section class="cor-cx"><h2>Zona-alvo de frequência cardíaca</h2><p><b style="color:${ZONAS[ate - 1][4]}">Z${de}${ate !== de ? `–Z${ate}` : ''}</b> · ${z.faixas[de - 1][0]} a ${z.faixas[ate - 1][1]} bpm${de === 2 ? ' — se passar disso, diminua a velocidade' : ''}.</p></section>`; };
function htmlZonas() {
  const z = D.zonas;
  if (!z) return `<section class="cor-cx"><h2>Zonas de frequência cardíaca</h2><p class="cor-nota" style="margin:0">Para calcular, o app precisa da sua data de nascimento no Perfil e da FC de repouso do Garmin (sincronize o relógio).</p></section>`;
  return `<section class="cor-cx"><h2>Suas zonas de frequência cardíaca</h2>${ZONAS.map(([c, n, , , cor], i) => `<div class="linha" style="align-items:center;gap:8px;margin:3px 0"><b style="color:${cor};width:28px">${c}</b><span style="flex:1">${n}</span><span>${z.faixas[i][0]}–${z.faixas[i][1]} bpm</span></div>`).join('')}
    <small class="cor-nota">FC de repouso ${z.fcRep} bpm (Garmin, últimos dias) · FC máxima ${z.fcMax} bpm (${z.vistaMax >= (z.teorica || 0) ? 'a maior vista nas suas corridas' : 'estimada pela idade'}).</small></section>`;
}

// ---------------- recordes e carga ----------------
const pace = kmh => { if (!kmh) return '—'; const s = Math.round(3600 / kmh); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}/km`; };
function htmlRecordes(R, sem) {
  const feitos = R.filter(r => r.duracao_seg > 0);
  if (!feitos.length) return '';
  const vc = r => r.corrida_seg > 0 ? r.corrida_km / r.corrida_seg * 3600 : 0;
  const maior = feitos.reduce((a, r) => Number(r.distancia_km) > Number(a.distancia_km) ? r : a);
  const maisTempo = feitos.reduce((a, r) => r.duracao_seg > a.duracao_seg ? r : a);
  const rapido = feitos.filter(r => r.corrida_km >= 1).reduce((a, r) => !a || vc(r) > vc(a) ? r : a, null);
  const rap5 = feitos.filter(r => r.corrida_km >= 5).reduce((a, r) => !a || vc(r) > vc(a) ? r : a, null);
  const d = r => new Date(r.data + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  const atual = sem.at(-1).km, ant = sem.at(-2).km, media4 = sem.slice(-5, -1).reduce((a, x) => a + x.km, 0) / 4;
  const subida = ant > 0 ? (atual - ant) / ant : null;
  const carga = subida != null && subida > 0.1 && atual > 3
    ? `<div class="aviso">⚠️ Esta semana já está ${Math.round(subida * 100)}% acima da anterior (${nBR(ant)} → ${nBR(atual)} km). Aumentar mais de 10% por semana eleva o risco de lesão: segure o volume.</div>`
    : `<p class="cor-nota" style="margin:0">Carga em dia: esta semana ${nBR(atual)} km · média das 4 anteriores ${nBR(media4)} km.</p>`;
  let seq = 0; for (let i = sem.length - 1; i >= 0 && sem[i].km > 0; i--) seq++;
  return `<section class="cor-cx"><h2>Recordes pessoais</h2>
    <div class="linha" style="margin:3px 0"><span>Maior distância</span><b>${nBR(maior.distancia_km, 2)} km <small>(${d(maior)})</small></b></div>
    <div class="linha" style="margin:3px 0"><span>Treino mais longo</span><b>${relogio(maisTempo.duracao_seg)} <small>(${d(maisTempo)})</small></b></div>
    ${rapido ? `<div class="linha" style="margin:3px 0"><span>Corrida mais rápida (≥ 1 km)</span><b>${vel(vc(rapido))} km/h · ${pace(vc(rapido))} <small>(${d(rapido)})</small></b></div>` : ''}
    ${rap5 ? `<div class="linha" style="margin:3px 0"><span>Mais rápida com ≥ 5 km correndo</span><b>${vel(vc(rap5))} km/h · ${pace(vc(rap5))} <small>(${d(rap5)})</small></b></div>` : ''}
    <div class="linha" style="margin:3px 0"><span>Semanas seguidas correndo</span><b>${seq}</b></div></section>
    <section class="cor-cx"><h2>Carga da semana</h2>${carga}</section>`;
}

// ---------------- GPS (corrida na rua) ----------------
const distM = (a, b) => { const R = 6371000, r = x => x * Math.PI / 180, dLa = r(b.lat - a.lat), dLo = r(b.lon - a.lon);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };

function pintar(html) {
  cx.tela.innerHTML = `<div class="cor">${html}</div>`;
  window.scrollTo(0, 0);
}
function desenhar() {
  const abas = [['plano', 'Plano'], ['treinos', 'Meus treinos'], ['historico', 'Histórico']];
  const pend = ler();
  pintar(`<div class="cor-abas" role="tablist">${abas.map(([k, n]) => `<button role="tab" aria-selected="${k === sub}" data-sub="${k}">${n}</button>`).join('')}</div>
    ${pend ? `<div class="cor-pend"><b>Treino em andamento</b><span>${esc(pend.treino.nome)}</span><div class="linha"><button id="c-retomar">${pend.desde != null ? 'Continuar contando' : 'Retomar'}</button>${pend.desde != null ? '<button id="c-ponto" class="cor-sec">Voltar ao ponto em que saí</button>' : ''}<button id="c-descartar" class="cor-sec">Descartar</button></div></div>` : ''}
    ${{ plano: htmlPlano, treinos: htmlTreinos, historico: htmlHistorico }[sub]()}`);
  const t = cx.tela;
  t.querySelectorAll('[data-sub]').forEach(b => b.onclick = () => { sub = b.dataset.sub; desenhar(); });
  if (pend) {
    const abrir = parar => { const s = ler(); if (!s) return desenhar(); if (s.acabou) return telaFim(s, s.etapas.every((e, i) => s.real[i] >= segundosDa(e) - 1)); if (parar && s.desde != null) { avancarRelogio(s, s.visto); if (s.i < s.etapas.length) s.base += s.visto - s.desde; s.desde = null; avisar(null); } prepararSom(); abrirPlayer(s); };
    t.querySelector('#c-retomar').onclick = () => abrir(false);
    if (t.querySelector('#c-ponto')) t.querySelector('#c-ponto').onclick = () => abrir(true);
    t.querySelector('#c-descartar').onclick = () => { if (confirm('Descartar o treino em andamento?')) { guardar(null); haAvisos = true; avisar(null); desenhar(); } };
  }
  t.querySelectorAll('[data-plano]').forEach(b => b.onclick = () => detalhe(TODOS_DO_PLANO.find(x => x.chave === b.dataset.plano)));
  t.querySelectorAll('[data-pronto]').forEach(b => b.onclick = () => detalhe(PRONTOS[b.dataset.pronto]));
  t.querySelectorAll('[data-meu]').forEach(b => b.onclick = () => detalhe(D.meus.find(x => x.id == b.dataset.meu)));
  const novo = t.querySelector('#c-novo'); if (novo) novo.onclick = () => editor({ nome: '', blocos: structuredClone(PRONTOS[0].blocos) });
  t.querySelectorAll('[data-kmreg]').forEach(b => b.onclick = () => corrigirRegistro(D.regs.find(r => r.id == b.dataset.kmreg)).catch(cx.falha));
  t.querySelectorAll('[data-card]').forEach(b => b.onclick = () => compartilhar(D.regs.find(r => r.id == b.dataset.card)).catch(cx.falha));
  t.querySelectorAll('[data-delreg]').forEach(b => b.onclick = () => apagarRegistro(D.regs.find(r => r.id == b.dataset.delreg)).catch(cx.falha));
  ligarCalendario(t); ligarAvisos(() => { const y = window.scrollY; desenhar(); window.scrollTo(0, y); });
  const aj = t.querySelector('#c-ajuste');
  if (aj) aj.onchange = async () => { try { await salvarConfig({ ajuste_kmh: Number(aj.value) }); cx.aviso('Velocidades ajustadas'); desenhar(); } catch (e) { cx.falha(e); } };
  const gs = t.querySelector('#c-garmin'); if (gs) gs.onclick = () => { gs.disabled = true; gs.textContent = 'Sincronizando…'; sincronizar(30); };
  const vz = t.querySelector('#c-voz'); if (vz) vz.onchange = () => salvarConfig({ voz: vz.checked }).catch(cx.falha);
}
async function salvarConfig(m) {
  const { ajuste_kmh, voz, datas } = { ...D.cfg, ...m }, n = { ajuste_kmh, voz, datas };
  await cx.q(cx.sb.from('corrida_config').upsert({ usuario_id: cx.usuarioId, ...n, atualizado_em: new Date().toISOString() }));
  D.cfg = { ...D.cfg, ...m };
}

// o ajuste geral de velocidade vale só para o plano; treinos próprios ficam como foram escritos
const blocosDe = t => t.chave ? comAjuste(t.blocos, D.cfg.ajuste_kmh) : t.blocos;
const resumo = t => { const x = totais(expandir(blocosDe(t))); return `${nBR(x.km)} km · ${Math.round(x.seg / 60)} min`; };
const fita = t => { // desenho do treino: largura = tempo, altura = velocidade
  const es = expandir(blocosDe(t)); return `<div class="cor-fita" aria-hidden="true">${es.map(e => `<i style="flex:${segundosDa(e)} 0 0;height:${e.t === 'd' ? 22 : Math.max(35, Math.min(100, (e.v - 5) * 17))}%;${e.t === 'd' ? '' : `background:${corDe(t)}`}"></i>`).join('')}</div>`;
};

const DIAS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];
const dia = (iso, op = { day: 'numeric', month: 'short' }) => new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR', op);
const quando = iso => { const h = cx.hojeISO(); return iso === h ? 'Hoje' : iso === maisDias(h, 1) ? 'Amanhã' : dia(iso, { weekday: 'long', day: 'numeric', month: 'short' }); };

const marcados = () => agenda(D.regs, D.cfg.datas, cx.hojeISO());
const dataDe = t => marcados().find(a => a.treino.chave === t.chave)?.data;
let mes = null; // mês aberto no calendário (AAAA-MM)

function htmlMes() {
  const hoje = cx.hojeISO(), [a, m] = (mes ??= hoje.slice(0, 7)).split('-').map(Number), n = new Date(a, m, 0).getDate(), vazios = (new Date(a, m - 1, 1).getDay() + 6) % 7;
  const ag = new Map(marcados().map(x => [x.data, x.treino])), feitos = new Map(D.regs.filter(r => r.duracao_seg > 0).map(r => [r.data, r]));
  const cel = Array.from({ length: n }, (_, i) => {
    const iso = `${mes}-${String(i + 1).padStart(2, '0')}`, t = ag.get(iso), r = feitos.get(iso), marc = D.cfg.datas.includes(iso);
    const cor = t ? corDe(t) : r ? corDe(TODOS_DO_PLANO.find(x => x.chave === r.plano_chave) || {}) : '';
    return `<button data-data="${iso}" ${iso < hoje || r ? 'disabled' : ''} aria-pressed="${marc}" aria-label="${dia(iso, { day: 'numeric', month: 'long' })}${r ? ', treino feito' : t ? ', ' + esc(t.nome) : ''}" class="${iso === hoje ? 'hoje' : ''} ${r ? 'feito' : ''}" ${cor ? `style="--c:${cor}"` : ''}>${i + 1}${r ? '<i>✓</i>' : ''}</button>`;
  });
  return `<section class="cor-cx" id="k-mes"><div class="cor-mes"><button data-mes="-1" aria-label="Mês anterior" ${mes <= hoje.slice(0, 7) && !D.regs.length ? 'disabled' : ''}>‹</button><h2>${new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}</h2><button data-mes="1" aria-label="Próximo mês">›</button></div>
    <div class="cor-grade">${DIAS.map(d => `<small>${d}</small>`).join('')}${'<span></span>'.repeat(vazios)}${cel.join('')}</div>
    <p class="cor-nota" style="margin-bottom:0">Toque nos dias em que vai correr. A cor mostra o tipo do treino. Se faltar, ele passa para o próximo dia marcado.</p>${avisoDias()}</section>`;
}
function avisoDias() { // orientação, sem bloquear
  const hoje = cx.hojeISO(), ds = [...new Set([...marcados().map(x => x.data), ...D.regs.filter(r => r.duracao_seg > 0 && diasEntre(r.data, hoje) <= 7).map(r => r.data)])].sort();
  const seg = ds.find((d, i) => ds[i + 1] >= hoje && diasEntre(d, ds[i + 1]) === 1), cheia = ds.find((d, i) => ds[i + 4] >= hoje && diasEntre(d, ds[i + 4]) < 7);
  const m = [];
  if (seg) m.push(`${dia(seg)} e ${dia(maisDias(seg, 1))} são dias seguidos. Se puder, deixe um dia de descanso entre as corridas.`);
  if (cheia) m.push('Há 5 corridas ou mais em 7 dias. O plano foi pensado para cerca de 3 por semana.');
  return m.map(x => `<p class="cor-alerta">${x}</p>`).join('');
}
function htmlPlano() {
  const px = proximo(D.regs), hoje = cx.hojeISO(), ag = marcados(), dpx = ag[0]?.data;
  const feitos = new Map(D.regs.filter(r => r.plano_chave && r.avancar).map(r => [r.plano_chave, r])), dt = new Map(ag.map(x => [x.treino.chave, x.data]));
  const cartao = t => { const r = feitos.get(t.chave), d = dt.get(t.chave); return `<button class="cor-trein ${r ? 'feito' : ''} ${px?.chave === t.chave ? 'agora' : ''}" data-plano="${t.chave}" style="--c:${corDe(t)}"><b>${esc(t.nome)}</b><small>${r ? (r.duracao_seg ? `feito em ${dia(r.data)}` : 'pulado') : d ? quando(d) : 'sem dia marcado'} · ${resumo(t)}</small></button>`; };
  const nAtual = px ? px.semana : PLANO.length, ult = D.regs.find(r => r.duracao_seg > 0), parado = ult ? diasEntre(ult.data, hoje) : 0;
  return `${px ? `<section class="cor-prox" style="--c:${corDe(px)}"><small>${dpx ? quando(dpx) : 'Próximo treino'} · semana ${px.semana} de ${PLANO.length}</small><h2>${esc(px.nome)}</h2><p>${TIPOS_CORRIDA[px.tipo].nome} · ${resumo(px)}</p><p class="cor-obj">${esc(px.obj)}</p>${fita(px)}<button data-plano="${px.chave}">Ver e começar</button></section>`
    : '<section class="cor-prox" style="--c:#a78bfa"><h2>Plano concluído</h2><p>Você completou as 24 semanas até os 15 km.</p></section>'}
  ${px && parado >= 14 ? `<p class="cor-alerta">Você está há ${parado} dias sem correr. Antes de avançar, vale refazer um treino que já concluiu.</p>` : ''}
  ${htmlMes()}
  <div class="cor-prog"><div><b>${feitos.size}</b> de ${TODOS_DO_PLANO.length} treinos</div><i><u style="width:${feitos.size / TODOS_DO_PLANO.length * 100}%"></u></i></div>
  <p class="cor-nota">Cada semana do plano tem 3 treinos: qualidade, leve e longo. Se suas folgas forem poucas, ela pode levar mais de 7 dias, sem problema.</p>
  ${PLANO.map((s, i) => `${s.fase !== PLANO[i - 1]?.fase ? `<h3 class="cor-fase">${s.fase}</h3><p class="cor-nota" style="margin-top:0">${FASES[s.fase]}</p>` : ''}<details class="cor-cal ${s.semana === nAtual ? 'esta' : ''}" ${s.semana === nAtual || s.semana === nAtual + 1 ? 'open' : ''}><summary><span><b>Semana ${s.semana}</b><small>Total: ${nBR(s.treinos.reduce((a, t) => a + totais(expandir(blocosDe(t))).km, 0))} km</small></span>${s.recuperacao ? '<em>Mais leve</em>' : ''}</summary><div class="cor-tres">${s.treinos.map(cartao).join('')}</div></details>`).join('')}
  ${htmlAvisos()}
  <section class="cor-cx"><label for="c-ajuste">Ajustar as velocidades de corrida do plano</label><select id="c-ajuste">${[...new Set([-2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, Number(D.cfg.ajuste_kmh) || 0])].sort((a, b) => a - b).map(v => `<option value="${v}" ${Number(D.cfg.ajuste_kmh) === v ? 'selected' : ''}>${v === 0 ? 'Como está no plano' : `${v > 0 ? '+' : '−'}${vel(Math.abs(v))} km/h`}</option>`).join('')}</select>
  <label class="cor-chk"><input type="checkbox" id="c-voz" ${D.cfg.voz ? 'checked' : ''}> Avisos por voz durante o treino</label></section>
  <p class="cor-nota">Pare e procure atendimento se sentir dor no peito, tontura ou falta de ar fora do normal. Depois de muito tempo parado, vale fazer uma avaliação médica antes de aumentar a intensidade.</p>`;
}
let fila = Promise.resolve();
function ligarCalendario(t) {
  const redesenha = () => { const y = window.scrollY; desenhar(); window.scrollTo(0, y); };
  t.querySelectorAll('[data-mes]').forEach(b => b.onclick = () => { const [a, m] = mes.split('-').map(Number), d = new Date(a, m - 1 + Number(b.dataset.mes), 1); mes = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; redesenha(); });
  t.querySelectorAll('[data-data]').forEach(b => b.onclick = () => {
    const x = b.dataset.data, antes = D.cfg.datas, datas = antes.includes(x) ? antes.filter(d => d !== x) : [...antes, x].sort();
    D.cfg = { ...D.cfg, datas }; redesenha(); // mostra na hora; grava em seguida, um toque por vez
    fila = fila.then(() => salvarConfig({})).catch(e => { cx.falha(e); D.cfg = { ...D.cfg, datas: antes }; if (sub === 'plano' && document.querySelector('#k-mes')) redesenha(); });
  });
}
function htmlTreinos() {
  const cartao = (t, attr) => `<button class="cor-cartao" ${attr} style="--c:${corDe(t)}"><b>${esc(t.nome)}</b><small>${resumo(t)}</small>${fita(t)}</button>`;
  return `<button id="c-novo" class="cor-novo">Criar treino</button>
    ${D.meus.map(t => cartao(t, `data-meu="${t.id}"`)).join('')}
    <h3 class="cor-fase">Treinos prontos — dos seus exemplos e novos estilos</h3>${PRONTOS.map((t, i) => cartao(t, `data-pronto="${i}"`)).join('')}`;
}
function htmlHistorico() {
  const R = D.regs, { m, soltas } = pares();
  const data = iso => new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
  const garmin = cx.temGarmin ? `<section class="cor-cx"><h2>Garmin</h2><p class="cor-nota" style="margin-top:0">Grave a corrida no relógio como esteira. Batimentos e cadência entram no treino do mesmo dia.</p><button id="c-garmin" class="cor-sec cor-larg" style="margin:0">Sincronizar agora</button></section>` : '';
  const so = soltas.length ? `<h3 class="cor-fase">Gravadas só no relógio</h3>${soltas.map(g => `<div class="cor-reg"><div><b>${nBR(g.distancia_km, 2)} km</b><small>${data(g.data)} · ${Math.round(g.duracao_min)} min</small><small>${txtGarmin(g)}</small></div></div>`).join('')}` : '';
  if (!R.length) return garmin + '<p class="cor-vazio">Seus treinos concluídos aparecem aqui, com quilômetros por semana e velocidade média.</p>' + so;
  const seg = iso => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.toLocaleDateString('en-CA'); };
  const ini = new Date(seg(cx.hojeISO()) + 'T12:00:00');
  const sem = Array.from({ length: 8 }, (_, i) => { const d = new Date(ini); d.setDate(d.getDate() - 7 * (7 - i)); const k = d.toLocaleDateString('en-CA'); return { k, km: R.filter(r => seg(r.data) === k).reduce((a, r) => a + Number(r.distancia_km), 0) }; });
  const mx = Math.max(1, ...sem.map(s => s.km));
  const vm = r => r.corrida_seg > 0 ? r.corrida_km / r.corrida_seg * 3600 : 0;
  return `${garmin}<div class="cor-nums"><div><b>${nBR(R.reduce((a, r) => a + Number(r.distancia_km), 0))}</b><small>km no total</small></div><div><b>${nBR(Math.max(...R.map(r => Number(r.distancia_km))))}</b><small>km no maior treino</small></div><div><b>${R.length}</b><small>treinos</small></div></div>
  ${htmlRecordes(R, sem)}${htmlCadencia()}${htmlZonas()}
  <section class="cor-cx"><h2>Km por semana</h2><div class="cor-barras">${sem.map(s => `<div><small>${s.km ? nBR(s.km) : ''}</small><i style="height:${s.km / mx * 100}px"></i><small>${s.k.slice(8)}/${s.k.slice(5, 7)}</small></div>`).join('')}</div></section>
  ${R.map(r => `<div class="cor-reg"><div><b>${esc(r.nome)}</b><small>${new Date(r.data + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })} · ${nBR(r.distancia_km, 2)} km · ${relogio(r.duracao_seg)} · correndo a ${vel(vm(r))} km/h${r.esforco ? ` · esforço ${r.esforco}` : ''}${r.completo ? '' : ' · incompleto'}</small>${m.has(r.id) ? `<small class="cor-rel">Garmin: ${txtGarmin(m.get(r.id))}</small>` : ''}${r.observacao ? `<small>${esc(r.observacao)}</small>` : ''}</div><span class="cor-acoes">${r.duracao_seg ? `<button data-card="${r.id}">📤 Compartilhar</button><button data-kmreg="${r.id}">Corrigir km</button>` : ''}<button data-delreg="${r.id}" aria-label="Excluir registro">Excluir</button></span></div>`).join('')}${so}`;
}
// aceita "3,2"; recusa valores impossíveis para o tempo do treino (acima de 25 km/h)
const lerKm = (txt, seg) => { const v = Number(String(txt).replace(',', '.')); return v > 0 && v <= seg / 3600 * 25 ? Math.round(v * 1000) / 1000 : null; };
async function corrigirRegistro(r) {
  const txt = prompt('Quantos km o visor da esteira mostrou?', nBR(r.distancia_km, 2)); if (txt == null) return;
  const km = lerKm(txt, r.duracao_seg); if (!km) return cx.aviso('Confira a distância digitada');
  const n = corrigirDistancia({ km: Number(r.distancia_km), corridaKm: Number(r.corrida_km), seg: r.duracao_seg, corridaSeg: r.corrida_seg }, km), novo = { distancia_km: km, corrida_km: Math.round(n.corridaKm * 1000) / 1000 };
  await cx.q(cx.sb.from('corrida_registros').update(novo).eq('id', r.id));
  if (r.treino_id && !doGarmin(r.treino_id)) await cx.q(cx.sb.from('treinos').update({ distancia_km: Math.round(km * 100) / 100, kcal_ativas: kcalAtivas(await cx.pesoAtual().catch(() => null), n) }).eq('id', r.treino_id));
  D.regs = D.regs.map(x => x.id === r.id ? { ...x, ...novo } : x); cx.aviso('Distância corrigida'); desenhar();
}
async function apagarRegistro(r) {
  if (!confirm('Excluir este registro de corrida?')) return;
  await cx.q(cx.sb.from('corrida_registros').delete().eq('id', r.id));
  if (r.treino_id && !doGarmin(r.treino_id)) await cx.q(cx.sb.from('treinos').delete().eq('id', r.treino_id));
  D.regs = D.regs.filter(x => x.id !== r.id); desenhar();
}

// ---------------- detalhe ----------------
function detalhe(t) {
  const blocos = blocosDe(t), x = totais(expandir(blocos)); let n = 0;
  pintar(`<button class="cor-voltar" id="c-voltar">‹ Voltar</button><section class="cor-capa" style="--c:${corDe(t)}"><small>${TIPOS_CORRIDA[t.tipo || 'meu'].nome}${t.semana ? ` · semana ${t.semana}${dataDe(t) ? ` · ${quando(dataDe(t))}` : ''}` : ''}</small><h2>${esc(t.nome)}</h2>${fita(t)}<div class="cor-nums"><div><b>${nBR(x.km)}</b><small>km</small></div><div><b>${Math.round(x.seg / 60)}</b><small>min</small></div><div><b>${nBR(x.corridaKm)}</b><small>km correndo</small></div></div></section>
    ${t.obj ? `<section class="cor-cx cor-did"><h2>Para que serve</h2><p>${esc(t.obj)}</p><h2>Como fazer</h2><p>${esc(t.como)}</p><h2>Esforço esperado</h2><p>${t.esf} de 10</p></section>` : ''}
    ${blocos.map(b => { const princ = !/aquec/i.test(b.titulo); return `<section class="cor-bloco ${princ ? 'princ' : ''}" style="--c:${corDe(t)}"><header><b>${esc(b.titulo)}</b>${b.vezes > 1 ? `<span>${b.vezes} vezes</span>` : ''}</header>${b.etapas.map(e => `<div class="cor-et ${e.t}"><span>${++n}</span><div><b>${medida(e)}${e.conv ? ' em ritmo de conversa' : e.t === 'c' ? ` a ${vel(e.v)} km/h` : ' caminhando'}</b><small>${e.conv ? `${e.km != null ? `${relogio(segundosDa(e))} · ` : ''}até ${vel(e.v)} km/h, ou mais lento` : e.t === 'c' ? `${e.km != null ? `${relogio(segundosDa(e))} · ` : ''}faixa ${vel(e.v - 0.3)} a ${vel(e.v + 0.3)}` : `cerca de ${vel(e.v)} km/h`}</small></div><em>${e.t === 'c' ? 'Corrida' : 'Descanso'}</em></div>`).join('')}</section>`; }).join('')}
    ${inscrito ? '' : htmlAvisos()}
    ${txtAlvo(t)}
    <button class="cor-ir" id="c-comecar">Começar treino</button>
    <div class="linha">${t.id ? '<button class="cor-sec" id="c-editar">Editar</button><button class="cor-sec" id="c-excluir">Excluir</button>' : '<button class="cor-sec" id="c-copiar">Copiar e editar</button>'}${t.chave && proximo(D.regs)?.chave === t.chave ? '<button class="cor-sec" id="c-pular">Pular este</button>' : ''}</div>`);
  const $ = s => cx.tela.querySelector(s);
  $('#c-voltar').onclick = desenhar; ligarAvisos(() => detalhe(t));
  $('#c-comecar').onclick = () => {
    if (ler() && !confirm('Há outro treino em andamento. Descartar e começar este?')) return;
    prepararSom();
    const etapas = expandir(blocos);
    const gps = $('#c-gps')?.checked || false;
    if (gps && !('geolocation' in navigator)) return cx.aviso('Este aparelho não oferece GPS ao app');
    abrirPlayer({ treino: { nome: t.nome, chave: t.chave || null, cor: corDe(t), tipo: t.tipo || 'meu' }, etapas, i: 0, base: 0, desde: null, real: etapas.map(() => 0), novo: true, gps, gpsM: 0 });
  };
  if ($('#c-copiar')) $('#c-copiar').onclick = () => editor({ nome: t.nome + ' (cópia)', blocos: structuredClone(blocos) });
  if ($('#c-editar')) $('#c-editar').onclick = () => editor(structuredClone(t));
  if ($('#c-excluir')) $('#c-excluir').onclick = async () => { if (!confirm('Excluir este treino?')) return; try { await cx.q(cx.sb.from('corrida_treinos').delete().eq('id', t.id)); D.meus = D.meus.filter(m => m.id !== t.id); desenhar(); } catch (e) { cx.falha(e); } };
  if ($('#c-pular')) $('#c-pular').onclick = async () => {
    if (!confirm('Pular este treino e seguir para o próximo? Ele fica no histórico como não realizado.')) return;
    try { const [r] = await cx.q(cx.sb.from('corrida_registros').insert({ data: cx.hojeISO(), nome: t.nome, plano_chave: t.chave, completo: false, avancar: true, duracao_seg: 0, observacao: 'Pulado' }).select()); D.regs.unshift(r); desenhar(); } catch (e) { cx.falha(e); }
  };
}

// ---------------- editor ----------------
function editor(t) {
  const des = () => {
    pintar(`<button class="cor-voltar" id="e-voltar">‹ Cancelar</button><section class="cor-cx"><label for="e-nome">Nome do treino</label><input id="e-nome" maxlength="80" value="${esc(t.nome)}" placeholder="ex.: Tiros de 500 m"></section>
    ${t.blocos.map((b, i) => `<section class="cor-cx"><div class="cor-ed-topo"><div><label>Bloco</label><input data-b="${i}" data-k="titulo" maxlength="40" value="${esc(b.titulo)}"></div><div class="cor-vz"><label>Vezes</label><input data-b="${i}" data-k="vezes" inputmode="numeric" value="${b.vezes}"></div></div>
      ${b.etapas.map((e, j) => `<div class="cor-ed"><select data-b="${i}" data-e="${j}" data-k="t" aria-label="Tipo"><option value="c">Corrida</option><option value="d" ${e.t === 'd' ? 'selected' : ''}>Descanso</option></select><input data-b="${i}" data-e="${j}" data-k="valor" inputmode="decimal" aria-label="Quantidade" value="${e.km != null ? Math.round(e.km * 1000) : e.seg}"><select data-b="${i}" data-e="${j}" data-k="un" aria-label="Unidade"><option value="m">m</option><option value="s" ${e.km == null ? 'selected' : ''}>s</option></select><input data-b="${i}" data-e="${j}" data-k="v" inputmode="decimal" aria-label="Velocidade em km/h" value="${vel(e.v)}"><small>km/h</small><button data-tira="${i}-${j}" aria-label="Remover etapa">×</button></div>`).join('')}
      <div class="linha"><button class="cor-sec" data-mais="${i}">+ Etapa</button><button class="cor-sec" data-tirab="${i}">Remover bloco</button></div></section>`).join('')}
    <button class="cor-sec cor-larg" id="e-bloco">+ Bloco</button><button class="cor-ir" id="e-salvar">Salvar treino</button>`);
    const T = cx.tela, y = f => () => { const p = window.scrollY; f(); des(); window.scrollTo(0, p); };
    T.querySelector('#e-voltar').onclick = desenhar;
    T.querySelector('#e-nome').oninput = e => t.nome = e.target.value;
    T.querySelectorAll('[data-k]').forEach(c => c.onchange = () => {
      const b = t.blocos[c.dataset.b], k = c.dataset.k, num = Number(c.value.replace(',', '.'));
      if (c.dataset.e == null) { b[k] = k === 'vezes' ? Math.round(num) : c.value; return; }
      const e = b.etapas[c.dataset.e];
      if (k === 't') { e.t = c.value; if (e.t === 'd') { e.v = V_CAMINHADA; T.querySelector(`[data-b="${c.dataset.b}"][data-e="${c.dataset.e}"][data-k="v"]`).value = vel(e.v); } }
      else if (k === 'v') e.v = num;
      else { const g = x => T.querySelector(`[data-b="${c.dataset.b}"][data-e="${c.dataset.e}"][data-k="${x}"]`).value, val = Number(g('valor').replace(',', '.')); delete e.km; delete e.seg; if (g('un') === 'm') e.km = val / 1000; else e.seg = Math.round(val); }
    });
    T.querySelectorAll('[data-mais]').forEach(b => b.onclick = y(() => t.blocos[b.dataset.mais].etapas.push({ t: 'c', km: 0.4, v: 8 })));
    T.querySelectorAll('[data-tira]').forEach(b => b.onclick = y(() => { const [i, j] = b.dataset.tira.split('-'); t.blocos[i].etapas.splice(j, 1); }));
    T.querySelectorAll('[data-tirab]').forEach(b => b.onclick = y(() => t.blocos.splice(b.dataset.tirab, 1)));
    T.querySelector('#e-bloco').onclick = y(() => t.blocos.push({ titulo: 'Bloco', vezes: 1, etapas: [{ t: 'c', km: 0.4, v: 8 }] }));
    T.querySelector('#e-salvar').onclick = async ev => {
      const nome = t.nome.trim(), blocos = t.blocos.filter(b => b.etapas.length), et = blocos.flatMap(b => b.etapas);
      if (!nome) return cx.aviso('Dê um nome ao treino');
      if (!et.length) return cx.aviso('Inclua pelo menos uma etapa');
      if (blocos.some(b => !(b.vezes >= 1 && b.vezes <= 50))) return cx.aviso('As repetições vão de 1 a 50');
      if (et.some(e => !(e.v >= 1 && e.v <= 25))) return cx.aviso('Confira as velocidades (1 a 25 km/h)');
      if (et.some(e => !(e.km > 0 && e.km <= 50 || e.seg > 0 && e.seg <= 18000))) return cx.aviso('Confira as distâncias e tempos');
      ev.target.disabled = true;
      try {
        const [r] = await cx.q(t.id ? cx.sb.from('corrida_treinos').update({ nome, blocos }).eq('id', t.id).select() : cx.sb.from('corrida_treinos').insert({ nome, blocos }).select());
        D.meus = t.id ? D.meus.map(m => m.id === r.id ? r : m) : [...D.meus, r]; sub = 'treinos'; cx.aviso('Treino salvo'); desenhar();
      } catch (e) { ev.target.disabled = false; cx.falha(e); }
    };
  };
  des();
}

// ---------------- avisos com o app fora da tela (notificações) ----------------
const temPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
let inscrito = false;
async function verInscricao() {
  if (!temPush() || Notification.permission !== 'granted') return inscrito = false;
  const reg = await navigator.serviceWorker.getRegistration('./'), i = await reg?.pushManager.getSubscription();
  if (!i) return inscrito = false;
  return inscrito = (await cx.q(cx.sb.from('corrida_push_inscricoes').select('endpoint').eq('endpoint', i.endpoint))).length > 0;
}
const funcao = async acao => { const { data, error } = await cx.sb.functions.invoke('corrida-avisos', { body: { acao } }); if (error) throw new Error('não consegui falar com o servidor de avisos'); return data; };
async function ativarAvisos() {
  if (!temPush()) return cx.aviso('Abra pelo ícone na Tela de Início para ativar os avisos');
  if (await Notification.requestPermission() !== 'granted') return cx.aviso('Libere em Ajustes › Notificações › Nutrição');
  await navigator.serviceWorker.register('./sw.js');
  const reg = await navigator.serviceWorker.ready, { chave } = await funcao('chave');
  const bytes = Uint8Array.from(atob(chave.replace(/-/g, '+').replace(/_/g, '/')), x => x.charCodeAt(0));
  let i = await reg.pushManager.getSubscription();
  i ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
  const { endpoint, keys } = i.toJSON();
  await cx.q(cx.sb.from('corrida_push_inscricoes').upsert({ usuario_id: cx.usuarioId, endpoint, p256dh: keys.p256dh, auth: keys.auth }));
  inscrito = true; cx.aviso('Avisos ativados');
}
let filaAvisos = Promise.resolve(), esperaAvisos = null, haAvisos = false;
const mandar = lista => filaAvisos = filaAvisos.then(async () => { await cx.q(cx.sb.rpc('corrida_agendar_avisos', { p_avisos: lista })); if (lista.length) await funcao('disparar'); }).catch(e => console.error('avisos', e));
const hora = seg => new Date(Date.now() + seg * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const nomeEtapa = e => `${e.t === 'c' ? 'Corra' : 'Caminhe'} ${medida(e.orig ?? e)} a ${vel(e.v)} km/h`;
const detalheEtapa = (e, depois, fim) => `${e.volta ? `Volta ${e.volta} de ${e.voltas}. ` : ''}Até ${hora(fim)}. ${depois ? `Depois: ${depois.t === 'c' ? 'corra' : 'caminhe'} ${medida(depois)} a ${vel(depois.v)}` : 'Última etapa'}`;
// Avisos futuros; com agora = true, inclui um primeiro aviso imediato com a etapa em curso.
function montar(s, agora = false) {
  if (!s) return [];
  const tr = proximasTrocas(s, Date.now()); if (!tr.length) return [];
  const l = tr.map((x, i) => ({ x, fim: tr[i + 1]?.s })).filter(({ x }) => x.s > 4).slice(0, 400).map(({ x, fim }) => ({ s: Math.round((x.s - 3) * 10) / 10, // 3 s antes, para compensar a entrega
    t: x.e ? nomeEtapa(x.e) : 'Treino concluído', c: x.e ? detalheEtapa(x.e, x.depois, fim) : 'Abra o app para salvar.' }));
  if (agora && tr[0].s > 12) l.unshift({ s: 2, t: `Agora: ${nomeEtapa(s.etapas[s.i])}`, c: detalheEtapa(s.etapas[s.i], s.etapas[s.i + 1], tr[0].s) });
  return l;
}
// Ao bloquear a tela ou trocar de app: envia na hora a etapa atual e reagenda as próximas.
let acesso = null;
const lembrarAcesso = async () => { try { acesso = (await cx.sb.auth.getSession()).data.session?.access_token ?? null; } catch {} };
function avisarAoSair(s) {
  if (!inscrito || !acesso || s.desde == null) return;
  clearTimeout(esperaAvisos); haAvisos = true;
  const envia = (caminho, corpo) => fetch(cx.url + caminho, { method: 'POST', keepalive: true, headers: { apikey: cx.chave, Authorization: `Bearer ${acesso}`, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  // o segundo pedido só apressa o envio; se o iPhone o cortar, o servidor manda sozinho em até 30 s
  envia('/rest/v1/rpc/corrida_agendar_avisos', { p_avisos: montar(s, true) }).then(() => envia('/functions/v1/corrida-avisos', { acao: 'disparar' })).catch(e => console.error('avisos', e));
}
// Refaz a lista de avisos do treino. Sem treino correndo, apaga os que faltavam.
function avisar(s, ms = 0) {
  if (!inscrito) return;
  clearTimeout(esperaAvisos);
  esperaAvisos = setTimeout(() => {
    const lista = montar(s);
    if (!lista.length && !haAvisos) return;
    haAvisos = lista.length > 0; mandar(lista);
  }, ms);
}
const htmlAvisos = () => `<section class="cor-cx"><h2>Usar com a tela bloqueada ou outro app</h2>
  ${inscrito ? '<p class="cor-nota" style="margin-top:0">Notificações ativas: a cada troca de etapa você recebe um aviso, mesmo com YouTube ou Spotify na frente.</p><button class="cor-sec cor-larg" id="a-teste">Testar em 10 segundos</button>' : '<p class="cor-nota" style="margin-top:0">Receba uma notificação a cada troca de etapa, mesmo com YouTube ou Spotify na frente.</p><button class="cor-novo" id="a-ativar" style="margin:0">Ativar notificações</button>'}
  <label class="cor-chk"><input type="checkbox" id="a-bloq" ${controles() ? 'checked' : ''}> Botões de pausar e pular na tela bloqueada</label><small>Esta opção pausa a música de outros apps. Deixe desligada para usar Spotify ou YouTube.</small></section>`;
function ligarAvisos(redesenha) {
  const $ = s => cx.tela.querySelector(s);
  if ($('#a-ativar')) $('#a-ativar').onclick = async ev => { ev.target.disabled = true; try { await ativarAvisos(); } catch (e) { cx.falha(e); } redesenha(); };
  if ($('#a-teste')) $('#a-teste').onclick = async ev => { ev.target.disabled = true; await mandar([{ s: 10, t: 'Teste da corrida', c: 'Os avisos estão funcionando.' }]); cx.aviso('Bloqueie a tela agora e espere 10 s'); };
  if ($('#a-bloq')) $('#a-bloq').onchange = ev => { try { localStorage.setItem('corridaControles', ev.target.checked ? '1' : ''); } catch {} };
}

// ---------------- botões na tela bloqueada (opcional) ----------------
// Um áudio silencioso em repetição faz o iPhone tratar o treino como um player: mantém o app contando e mostra os botões.
const controles = () => { try { return localStorage.getItem('corridaControles') === '1'; } catch { return false; } };
let mudo = null;
function audioMudo() {
  if (mudo) return mudo;
  const n = 8000 * 10, b = new DataView(new ArrayBuffer(44 + n)), w = (p, t) => [...t].forEach((x, i) => b.setUint8(p + i, x.charCodeAt(0)));
  w(0, 'RIFF'); b.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 8000, true); b.setUint32(28, 8000, true); b.setUint16(32, 1, true); b.setUint16(34, 8, true); w(36, 'data'); b.setUint32(40, n, true);
  for (let i = 0; i < n; i++) b.setUint8(44 + i, 128);
  mudo = new Audio(URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))); mudo.loop = true; return mudo;
}

// ---------------- som, voz e tela acesa ----------------
let audio = null;
function prepararSom() { // precisa ser chamado dentro de um toque (regra do iPhone)
  try { if (navigator.audioSession) navigator.audioSession.type = controles() ? 'playback' : 'ambient'; } catch {}
  if (controles()) audioMudo().play().catch(() => {});
  try { audio ??= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch {}
  try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch {}
}
function bipe(freq = 880, dur = 0.12) {
  try { const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime; o.frequency.value = freq; g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(g).connect(audio.destination); o.start(t); o.stop(t + dur); } catch {}
}
function falar(txt) {
  if (!D.cfg.voz) return;
  try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(txt); u.lang = 'pt-BR'; const v = speechSynthesis.getVoices().find(x => /pt.BR/i.test(x.lang)); if (v) u.voice = v; speechSynthesis.speak(u); } catch {}
}

// ---------------- modo treino ----------------
function abrirPlayer(s) {
  document.querySelector('#cor-player')?.remove();
  const p = document.createElement('div'); p.id = 'cor-player'; p.style.setProperty('--c', s.treino.cor);
  p.innerHTML = `<header><button id="p-sair">Encerrar</button><span>${esc(s.treino.nome)}</span><span id="p-resta"></span></header>
    <div class="p-meio"><div id="p-fase"></div><div id="p-vel"></div><div id="p-un">km/h na esteira</div><div class="p-ajuste" role="group" aria-label="Mudar a velocidade">${[-0.5, -0.1, 0.1, 0.5].map(d => `<button data-v="${d}" aria-label="${d < 0 ? 'Diminuir' : 'Aumentar'} ${vel(Math.abs(d))} km/h">${d < 0 ? '−' : '+'}${vel(Math.abs(d))}</button>`).join('')}</div><div id="p-tempo"></div><div class="p-barra"><i id="p-bar"></i></div><div id="p-det"></div></div>
    <div id="p-prox"></div><div class="p-bot"><button id="p-ant">Voltar etapa</button><button id="p-play"></button><button id="p-pro">Pular etapa</button></div><small id="p-tela"></small>`;
  document.body.append(p); document.body.style.overflow = 'hidden';
  const $ = i => p.querySelector('#p-' + i);
  let ultimaEtapa = -1, ultimoSeg = null, fim = false;
  // GPS: soma a distância entre pontos precisos (≤ 30 m) enquanto o treino corre; mostra o ritmo do último minuto.
  let gpsId = null, ultPonto = null; const recentes = [];
  const gpsLigar = () => { if (!s.gps || gpsId != null) return; ultPonto = null;
    gpsId = navigator.geolocation.watchPosition(pos => {
      const c = pos.coords; if (c.accuracy > 30 || s.desde == null) return;
      const pt = { lat: c.latitude, lon: c.longitude, t: pos.timestamp };
      if (ultPonto) { const d = distM(ultPonto, pt), dt = (pt.t - ultPonto.t) / 1000; if (dt > 0 && d / dt < 12) { s.gpsM += d; recentes.push({ t: pt.t, d }); } }
      ultPonto = pt; while (recentes.length && pt.t - recentes[0].t > 60000) recentes.shift();
    }, err => cx.aviso(err.code === 1 ? 'Permita a localização para medir pelo GPS' : 'GPS sem sinal'), { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }); };
  const gpsDesligar = () => { if (gpsId != null) navigator.geolocation.clearWatch(gpsId); gpsId = null; ultPonto = null; };
  const gpsTexto = () => { if (!s.gps) return; const m = recentes.reduce((a, r) => a + r.d, 0), dt = recentes.length > 1 ? (recentes.at(-1).t - recentes[0].t) / 1000 : 0;
    const kmh = dt > 10 ? m / dt * 3.6 : 0; $('un').textContent = `na rua · GPS ${nBR(s.gpsM / 1000, 2)} km${kmh ? ` · agora ${pace(kmh)}` : ''} · alvo ${pace(s.etapas[s.i]?.v)}`; };
  const passou = () => (s.base + (s.desde != null ? Date.now() - s.desde : 0)) / 1000;
  const textos = (e, px) => {
    $('vel').textContent = vel(e.v);
    $('prox').innerHTML = px ? `<small>Depois</small><b>${medida(px)} ${px.t === 'c' ? 'correndo' : 'caminhando'} a ${vel(px.v)} km/h</b>` : '<small>Depois</small><b>Fim do treino</b>';
  };
  const pinta = () => {
    if (fim) return;
    avancarRelogio(s, Date.now());
    if (s.i >= s.etapas.length) return terminar(true);
    const e = s.etapas[s.i], dur = segundosDa(e), x = passou(), falta = dur - x, seg = Math.ceil(falta), px = s.etapas[s.i + 1];
    if (s.i !== ultimaEtapa) {
      if (s.desde != null) { bipe(1320, 0.35); falar(frase(e)); }
      ultimaEtapa = s.i; ultimoSeg = null; guardar(s);
      p.classList.toggle('desc', e.t === 'd');
      $('fase').textContent = `${e.t === 'c' ? 'Corra' : 'Caminhe'}${e.volta ? ` · volta ${e.volta} de ${e.voltas}` : ` · ${e.bloco}`}`;
      textos(e, px); midia();
    }
    if (seg !== ultimoSeg) {
      if (s.desde != null) {
        if (seg === 10 && dur >= 25 && px) falar(`Em 10 segundos, ${px.t === 'c' ? 'corra' : 'caminhe'} a ${vel(px.v)}`);
        if (seg <= 3 && seg >= 1 && ultimoSeg != null) bipe();
        if (seg % 5 === 0) guardar(s);
      }
      ultimoSeg = seg;
      $('tempo').textContent = relogio(falta);
      $('det').textContent = e.km != null ? `${Math.floor(((e.antes || 0) + kmDa(e, x)) * 1000)} de ${Math.round((e.orig?.km ?? e.km) * 1000)} m` : `etapa de ${medida(e.orig ? { seg: e.orig.seg } : e)}`;
      $('resta').textContent = `faltam ${relogio(falta + s.etapas.slice(s.i + 1).reduce((a, z) => a + segundosDa(z), 0))}`;
    }
    const tudo = e.orig ? (e.km != null ? ((e.antes || 0) + kmDa(e, x)) / e.orig.km : ((e.antes || 0) + x) / e.orig.seg) : x / dur;
    $('bar').style.width = Math.min(100, tudo * 100) + '%';
    $('play').textContent = s.desde != null ? 'Pausar' : s.novo ? 'Começar' : 'Continuar';
    gpsTexto();
    $('tela').textContent = s.desde == null ? '' : telaAcesa() ? 'Tela mantida acesa' : 'A tela pode apagar: desligue o Modo Pouca Energia';
  };
  const pausar = () => { gpsDesligar(); avancarRelogio(s, Date.now()); if (s.i < s.etapas.length) s.base += Date.now() - s.desde; s.desde = null; guardar(s); avisar(null); try { speechSynthesis.cancel(); mudo?.pause(); } catch {} pinta(); };
  const irPara = i => { avancarRelogio(s, Date.now()); if (s.i >= s.etapas.length) return pinta(); s.real[s.i] = i > s.i ? passou() : 0; if (i <= s.i) i = juntarPartes(s, i); s.i = i; s.base = 0; s.real[i] = 0; if (s.desde != null) s.desde = Date.now(); ultimaEtapa = -1; guardar(s); pinta(); if (!fim && s.desde != null) avisar(s, 800); };
  // etapa anterior de verdade (não a parte anterior da mesma etapa)
  const inicio = i => { const g = s.etapas[i]?.g; while (g && s.etapas[i - 1]?.g === g) i--; return i; };
  p.querySelectorAll('[data-v]').forEach(b => b.onclick = () => {
    const antes = s.i; avancarRelogio(s, Date.now()); if (s.i !== antes || s.i >= s.etapas.length) return pinta(); // a etapa virou no mesmo instante
    const e = s.etapas[s.i], nova = Math.round((e.v + Number(b.dataset.v)) * 10) / 10;
    if (nova > 20 || nova < 1) return cx.aviso('A velocidade vai de 1 a 20 km/h');
    mudarVelocidade(s, nova, Date.now()); ultimaEtapa = s.i; ultimoSeg = null; guardar(s.novo ? null : s); if (s.desde != null) avisar(s, 1200);
    textos(s.etapas[s.i], s.etapas[s.i + 1]); if (s.etapas[s.i].v !== nova) cx.aviso('Vale a partir da próxima volta'); pinta();
  });
  $('play').onclick = () => s.desde != null ? pausar() : (ultimaEtapa = -1, iniciarEtapa());
  function iniciarEtapa() { prepararSom(); s.desde = Date.now(); s.novo = false; gpsLigar(); pinta(); avisar(s); manterTela().then(pinta); }
  $('pro').onclick = () => irPara(s.i + 1);
  $('ant').onclick = () => { const a = inicio(s.i); irPara(passou() > 5 || a < s.i ? s.i : Math.max(0, a - 1)); };
  $('sair').onclick = () => {
    if (s.novo) { guardar(null); fechar(); return desenhar(); }
    if (s.desde != null) pausar();
    if (!fim && confirm('Encerrar o treino agora? Você ainda poderá salvar o que fez.')) { s.real[s.i] = passou(); terminar(false); }
  };
  const volta = () => { if (document.visibilityState === 'visible' && s.desde != null) { audio?.resume?.(); manterTela().then(pinta); } else { guardar(s.novo ? null : s); avisarAoSair(s); } };
  document.addEventListener('visibilitychange', volta);
  const midia = () => { // texto e andamento na tela bloqueada
    if (!controles() || !('mediaSession' in navigator) || fim) return;
    try {
      const e = s.etapas[s.i], m = navigator.mediaSession; if (!e) return;
      m.metadata = new MediaMetadata({ title: `${e.t === 'c' ? 'Corra' : 'Caminhe'} a ${vel(e.v)} km/h`, artist: `${medida(e.orig ?? e)}${e.volta ? ` · volta ${e.volta} de ${e.voltas}` : ''}`, album: s.treino.nome, artwork: [{ src: new URL('icone-512.png', location.href).href, sizes: '512x512', type: 'image/png' }] });
      m.playbackState = s.desde != null ? 'playing' : 'paused';
      const d = segundosDa(e); m.setPositionState?.({ duration: d, position: Math.min(d, passou()), playbackRate: 1 });
    } catch {}
  };
  if (controles() && 'mediaSession' in navigator) for (const [k, f] of [['play', () => { if (s.desde == null) $('play').click(); }], ['pause', () => { if (s.desde != null) $('play').click(); }], ['nexttrack', () => $('pro').click()], ['previoustrack', () => $('ant').click()]]) try { navigator.mediaSession.setActionHandler(k, () => { f(); midia(); }); } catch {}
  lembrarAcesso(); const renova = setInterval(lembrarAcesso, 60000);
  const tique = setInterval(pinta, 200);
  function fechar() { fim = true; gpsDesligar(); clearInterval(tique); clearInterval(renova); document.removeEventListener('visibilitychange', volta); try { mudo?.pause(); if ('mediaSession' in navigator) { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; } } catch {} p.remove(); document.body.style.overflow = ''; }
  function terminar(tudo) {
    s.desde = null; s.acabou = true; avisar(null);
    const completo = s.etapas.every((e, i) => s.real[i] >= segundosDa(e) - 1);
    guardar(s); fechar();
    if (tudo) { bipe(1320, 0.6); falar(completo ? 'Treino concluído. Parabéns!' : 'Fim do treino.'); }
    telaFim(s, completo);
  }
  if (s.desde != null) { avisar(s); gpsLigar(); manterTela().then(pinta); }
  pinta();
}

// ---------------- fim ----------------
function telaFim(s, completo) {
  let x = totais(s.etapas, s.real), esf = null; const calc = x;
  pintar(`<section class="cor-capa" style="--c:${s.treino.cor}"><small>${completo ? 'Treino concluído' : 'Treino encerrado antes do fim'}</small><h2>${esc(s.treino.nome)}</h2><div class="cor-nums"><div><b>${nBR(x.km, 2)}</b><small>km</small></div><div><b>${relogio(x.seg)}</b><small>tempo</small></div><div><b>${vel(x.corridaSeg ? x.corridaKm / x.corridaSeg * 3600 : 0)}</b><small>km/h correndo</small></div></div></section>
    <section class="cor-cx"><h2>Como foi o esforço?</h2><div class="cor-esf">${Array.from({ length: 10 }, (_, i) => `<button data-esf="${i + 1}" aria-pressed="false">${i + 1}</button>`).join('')}</div><small>1 = muito fácil · 5 = moderado · 10 = no limite</small>
    <label for="f-km">${s.gps ? 'Distância medida pelo GPS, em km (pode corrigir)' : 'Distância no visor da esteira, em km (opcional)'}</label><input id="f-km" inputmode="decimal" placeholder="pelo app: ${nBR(x.km, 2)}" value="${s.gps && s.gpsM > 50 ? nBR(s.gpsM / 1000, 2) : ''}"><small>O app calcula pelas velocidades marcadas. O visor da esteira é o valor mais confiável.</small>
    <label for="f-obs">Observação (opcional)</label><input id="f-obs" maxlength="300" placeholder="ex.: panturrilha pesada">
    <div id="f-rep" hidden><label for="f-av">Próximo passo no plano</label><select id="f-av"><option value="1">Avançar para o próximo treino</option><option value="0">Repetir este treino</option></select><small id="f-dica"></small></div></section>
    <button class="cor-ir" id="f-salvar">Salvar treino</button><button class="cor-sec cor-larg" id="f-desc">Descartar</button>`);
  const $ = q => cx.tela.querySelector(q);
  const sugere = () => {
    if (!s.treino.chave) return; const rep = !completo || esf >= 9; $('#f-rep').hidden = false; $('#f-av').value = rep ? '0' : '1';
    $('#f-dica').textContent = rep ? (completo ? 'Foi pesado: repetir antes de avançar reduz o risco de lesão.' : 'Como não terminou, a sugestão é repetir.') : '';
  };
  sugere();
  cx.tela.querySelectorAll('[data-esf]').forEach(b => b.onclick = () => { esf = Number(b.dataset.esf); cx.tela.querySelectorAll('[data-esf]').forEach(k => k.setAttribute('aria-pressed', k === b)); sugere(); });
  $('#f-desc').onclick = () => { if (confirm('Descartar este treino sem salvar?')) { guardar(null); desenhar(); } };
  $('#f-salvar').onclick = async ev => {
    if (!esf) return cx.aviso('Marque o esforço de 1 a 10');
    if (x.seg < 1) return cx.aviso('Nenhum tempo registrado: use Descartar');
    const visor = $('#f-km').value.trim(); x = calc;
    if (visor) { const km = lerKm(visor, x.seg); if (!km) return cx.aviso('Confira a distância da esteira'); x = corrigirDistancia(calc, km); }
    ev.target.disabled = true; let geral = null;
    try {
      const peso = await cx.pesoAtual().catch(() => null), kcal = kcalAtivas(Number(peso?.peso_kg ?? peso) || null, x);
      geral = await cx.q(cx.sb.from('treinos').insert({ data: cx.hojeISO(), tipo: 'corrida', duracao_min: Math.max(0.1, Math.round(x.seg / 6) / 10), distancia_km: Math.round(x.km * 100) / 100, kcal_ativas: kcal, descricao: `${s.treino.nome} (calorias estimadas)` }).select('id').single());
      const [r] = await cx.q(cx.sb.from('corrida_registros').insert({ data: cx.hojeISO(), nome: s.treino.nome, plano_chave: s.treino.chave, completo, avancar: s.treino.chave ? $('#f-av').value === '1' : true, duracao_seg: Math.round(x.seg), distancia_km: Math.round(x.km * 1000) / 1000, corrida_km: Math.round(x.corridaKm * 1000) / 1000, corrida_seg: Math.round(x.corridaSeg), esforco: esf, observacao: $('#f-obs').value.trim() || null, treino_id: geral.id }).select());
      D.regs.unshift(r); guardar(null); sub = 'plano';
      const msg = await adaptar(s.treino.chave, esf, completo, x).catch(() => null);
      cx.aviso(msg || 'Treino salvo'); desenhar();
    } catch (e) { if (geral) await cx.sb.from('treinos').delete().eq('id', geral.id); ev.target.disabled = false; cx.falha(e); }
  };
}


// ---------------- plano que se adapta ----------------
// Compara o esforço que você marcou com o esperado do treino. Muito mais fácil: as velocidades do plano sobem 0,2 km/h.
// Bem mais difícil ou não terminou: descem 0,2 km/h. Se correu mais rápido que o plano sem sofrer, sobem até 0,5 km/h por treino.
// Limite de −2 a +4 km/h sobre o plano original.
async function adaptar(chave, esf, completo, feito) {
  if (!chave) return null;
  const t = TODOS_DO_PLANO.find(x => x.chave === chave); if (!t?.esf) return null;
  const [baixo, alto = baixo] = String(t.esf).match(/\d+/g)?.map(Number) || []; if (!baixo) return null;
  const atual = Number(D.cfg.ajuste_kmh || 0);
  // velocidade real x velocidade planejada (já com o ajuste atual), só nas partes correndo
  const pl = totais(expandir(comAjuste(t.blocos, atual)));
  const vPlano = pl.corridaSeg > 0 ? pl.corridaKm / pl.corridaSeg * 3600 : 0;
  const vReal = feito?.corridaSeg > 0 ? feito.corridaKm / feito.corridaSeg * 3600 : 0;
  let passo = 0, motivo = '';
  if (!completo || esf >= alto + 2) { passo = -0.2; motivo = 'foi pesado'; }
  else if (vPlano && vReal > vPlano + 0.3 && esf <= alto + 1) { passo = Math.min(0.5, Math.round((vReal - vPlano) * 0.8 * 10) / 10); motivo = `você correu a ${vel(vReal)} km/h com esforço tranquilo`; }
  else if (esf <= baixo - 2) { passo = 0.2; motivo = 'foi mais fácil que o esperado'; }
  if (!passo) return 'Treino salvo · esforço dentro do esperado, plano mantido';
  const novo = Math.max(-2, Math.min(4, Math.round((atual + passo) * 10) / 10));
  if (novo === atual) return 'Treino salvo';
  await salvarConfig({ ajuste_kmh: novo });
  return `Treino salvo · ${motivo}: velocidades do plano ${passo > 0 ? '+' : '−'}${vel(Math.abs(passo))} km/h (ajuste total ${novo > 0 ? '+' : ''}${vel(novo)})`;
}


// ---------------- cadência (passos por minuto, do Garmin) ----------------
// Faixa usada como referência: 165–180 ppm. Abaixo de 160, passos mais curtos e rápidos costumam reduzir o impacto.
function htmlCadencia() {
  const c = (D.garmin || []).filter(g => g.cadencia > 0).slice(0, 5);
  if (!c.length) return '';
  const media = Math.round(c.reduce((a, g) => a + Number(g.cadencia), 0) / c.length);
  const dica = media < 160 ? `Está baixa. Tente passos <b>mais curtos e mais rápidos</b>, sem aumentar a velocidade: mire em ${Math.min(170, media + 10)} ppm (cerca de +5% a cada poucas semanas). Isso diminui o impacto no joelho e na canela.`
    : media < 165 ? `Perto do ideal. Se quiser, aumente um pouco (passos mais curtos) até uns 165–170 ppm.`
    : `Boa cadência. Mantenha.`;
  return `<section class="cor-cx"><h2>Cadência</h2><p style="margin:0 0 4px"><b>${media} passos/min</b> <small>(média das últimas ${c.length} corridas no Garmin)</small></p><p class="cor-nota" style="margin:0">${dica} Dica: um metrônomo ou playlist no ritmo alvo ajuda.</p></section>`;
}

// ---------------- card para compartilhar ----------------
async function compartilhar(r) {
  if (!r) return;
  const g = pares().m.get(r.id), W = 1080, H = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d'), tipo = TODOS_DO_PLANO.find(t => t.chave === r.plano_chave)?.tipo || 'meu', cor = TIPOS_CORRIDA[tipo]?.cor || '#38bdf8';
  const gr = c.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#0f172a'); gr.addColorStop(1, '#1e293b'); c.fillStyle = gr; c.fillRect(0, 0, W, H);
  c.fillStyle = cor; c.fillRect(0, 0, W, 18);
  const txt = (t, x, y, tam, peso = '600', cl = '#fff', al = 'left') => { c.font = `${peso} ${tam}px -apple-system, system-ui, sans-serif`; c.fillStyle = cl; c.textAlign = al; c.fillText(t, x, y); };
  const vmed = r.corrida_seg > 0 ? r.corrida_km / r.corrida_seg * 3600 : 0;
  txt('CORRIDA NA ESTEIRA', 80, 150, 38, '700', cor);
  txt(new Date(r.data + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }), 80, 205, 36, '400', '#cbd5e1');
  let nome = r.nome; c.font = '800 72px -apple-system, system-ui, sans-serif'; while (c.measureText(nome).width > W - 160 && nome.length > 4) nome = nome.slice(0, -2);
  txt(nome === r.nome ? nome : nome + '…', 80, 320, 72, '800');
  const bloco = (rot, val, un, x, y) => { txt(rot, x, y, 32, '500', '#94a3b8'); txt(val, x, y + 110, 120, '800'); if (un) { c.font = '800 120px -apple-system, system-ui, sans-serif'; const w = c.measureText(val).width; txt(un, x + w + 14, y + 110, 40, '600', '#cbd5e1'); } };
  bloco('DISTÂNCIA', nBR(r.distancia_km, 2), 'km', 80, 480);
  bloco('TEMPO', relogio(r.duracao_seg), '', 580, 480);
  bloco('VELOCIDADE CORRENDO', vel(vmed), 'km/h', 80, 760);
  bloco('RITMO', pace(vmed).replace('/km', ''), '/km', 580, 760);
  const extra = [g?.fc_media && `FC média ${g.fc_media} bpm`, g?.cadencia && `cadência ${Math.round(g.cadencia)}`, r.esforco && `esforço ${r.esforco}/10`].filter(Boolean).join('  ·  ');
  if (extra) txt(extra, 80, 1040, 38, '500', '#e2e8f0');
  c.fillStyle = cor; c.fillRect(80, 1110, 120, 8);
  txt('Sistema de Nutrição · Corrida', 80, 1250, 32, '500', '#64748b');
  const blob = await new Promise(ok => cv.toBlob(ok, 'image/png'));
  const arq = new File([blob], `Corrida ${r.data}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [arq] })) { try { await navigator.share({ files: [arq], title: r.nome }); return; } catch (e) { if (e?.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = arq.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
