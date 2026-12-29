// Plano de corrida e contas (sem tela nem banco, para poder testar separado).
// Etapa: { t:'c'|'d', km | seg, v }  c = corrida, d = descanso caminhando. v em km/h.
export const V_CAMINHADA = 5;
const corre = (medida, v) => ({ t: 'c', ...medida, v });
const km = x => ({ km: x }), min = x => ({ seg: Math.round(x * 60) });
const anda = seg => ({ t: 'd', seg, v: V_CAMINHADA });
const bloco = (titulo, etapas, vezes = 1) => ({ titulo, vezes, etapas });

export const TIPOS_CORRIDA = {
  base: { nome: 'Corrida e caminhada', cor: '#2dd4bf' },
  leve: { nome: 'Corrida leve', cor: '#4ade80' },
  tiros: { nome: 'Tiros', cor: '#fb7185' },
  ritmo: { nome: 'Ritmo', cor: '#facc15' },
  longo: { nome: 'Longo', cor: '#a78bfa' },
  meu: { nome: 'Meu treino', cor: '#38bdf8' },
};

// ---- modelos ----
const cc = (vezes, correMin, andaMin, v) => ({ tipo: 'base', nome: `${vezes} × ${String(correMin).replace('.', ',')} min correndo`, blocos: [
  bloco('Aquecimento', [anda(300)]),
  bloco('Principal', [corre(min(correMin), v), anda(andaMin * 60)], vezes),
  bloco('Desaquecimento', [anda(240)])] });
const f = n => String(n).replace('.', ',');
const leve = (d, v) => ({ tipo: 'leve', nome: `${f(d)} km leve`, blocos: [bloco('Aquecimento', [anda(180)]), bloco('Corrida leve', [corre(km(d), v)]), bloco('Desaquecimento', [anda(180)])] });
const longo = (d, v) => { // progressivo: 50% leve, 35% um pouco mais forte, 15% final
  const a = Math.round(d * 5) / 10, b = Math.round(d * 3.5) / 10, c = Math.round((d - a - b) * 10) / 10;
  return { tipo: 'longo', nome: `${f(d)} km longo`, blocos: [bloco('Aquecimento', [anda(180)]),
    bloco('Longo progressivo', [corre(km(a), v), corre(km(b), r1(v + 0.3)), corre(km(c), r1(v + 0.5))]), bloco('Desaquecimento', [anda(240)])] };
};
const tiros = (vezes, v, aquec = 1.3, vl = 8.2, desc = 60) => ({ tipo: 'tiros', nome: `${vezes} × 400 m`, blocos: [
  bloco('Aquecimento', [corre(km(aquec), vl), anda(90)]), bloco('Repetição', [corre(km(0.4), v), anda(desc)], vezes), bloco('Desaquecimento', [corre(km(aquec), vl)])] });
const variaveis = (vezes, forte, fraco, aquec = 1.2, vl = 8.3, des = aquec) => ({ tipo: 'ritmo', nome: `${vezes} × 400 m variáveis`, blocos: [
  bloco('Aquecimento', [corre(km(aquec), vl)]), bloco('Repetição sem parar', [corre(km(0.4), forte), corre(km(0.4), fraco)], vezes), bloco('Desaquecimento', [anda(90), corre(km(des), vl)])] });
const piramide = (aj = 0) => ({ tipo: 'tiros', nome: 'Pirâmide', blocos: [
  bloco('Aquecimento', [corre(km(1), 8.4), anda(90)]),
  bloco('Pirâmide', [[0.2, 11.2, 60], [0.4, 10.9, 90], [0.8, 10.1, 90], [1.2, 9.9, 120], [0.8, 10.1, 90], [0.4, 10.9, 90], [0.2, 11.2, 60]].flatMap(([d, v, s]) => [corre(km(d), r1(v + aj)), anda(s)])),
  bloco('Desaquecimento', [corre(km(1), 8.4)])] });
function r1(x) { return Math.round(x * 10) / 10; }

// ---- 24 semanas: do zero aos 15 km, 3 treinos por semana ----
const S = [
  ['Voltar a correr', [cc(8, 1, 2, 7.5), cc(8, 1, 2, 7.5), cc(9, 1, 2, 7.5)]],
  ['Voltar a correr', [cc(8, 1.5, 2, 7.5), cc(8, 1.5, 2, 7.5), cc(9, 1.5, 2, 7.5)]],
  ['Voltar a correr', [cc(7, 2, 2, 7.5), cc(7, 2, 2, 7.5), cc(8, 2, 2, 7.5)]],
  ['Voltar a correr', [cc(5, 2, 2, 7.5), cc(5, 2, 2, 7.5), cc(6, 2, 2, 7.5)], true],
  ['Correr sem parar', [cc(6, 3, 1.5, 7.6), cc(6, 3, 1.5, 7.6), cc(7, 3, 1.5, 7.6)]],
  ['Correr sem parar', [cc(4, 5, 2, 7.7), cc(4, 5, 2, 7.7), cc(5, 5, 2, 7.7)]],
  ['Correr sem parar', [cc(3, 8, 2, 7.8), cc(3, 8, 2, 7.8), cc(3, 9, 2, 7.8)]],
  ['Correr sem parar', [cc(2, 8, 2, 7.8), cc(2, 8, 2, 7.8), cc(2, 10, 2, 7.8)], true],
  ['Correr sem parar', [cc(2, 12, 2, 7.8), cc(2, 12, 2, 7.8), leve(3, 7.8)]],
  ['Ganhar ritmo', [leve(3, 7.9), variaveis(2, 8.8, 8, 0.8, 7.9), longo(4, 7.8)]],
  ['Ganhar ritmo', [leve(3.5, 8), tiros(4, 9.6, 1, 8, 90), longo(5, 7.9)]],
  ['Ganhar ritmo', [leve(3, 8), leve(3, 8), longo(4, 7.9)], true],
  ['Ganhar ritmo', [leve(4, 8), tiros(5, 10, 1, 8, 75), longo(6, 8)]],
  ['Ganhar ritmo', [leve(4, 8.1), variaveis(3, 9.4, 8.6, 1, 8.1), longo(7, 8)]],
  ['Ganhar ritmo', [leve(4.5, 8.2), tiros(5, 10.4, 1.3, 8.2), longo(8, 8.1)]],
  ['Ganhar ritmo', [leve(3.5, 8.2), leve(3, 8.2), longo(6, 8.1)], true],
  ['Chegar aos 15 km', [leve(5, 8.2), variaveis(3, 9.6, 8.8), longo(9, 8.1)]],
  ['Chegar aos 15 km', [leve(5, 8.3), tiros(6, 10.4), longo(10, 8.1)]],
  ['Chegar aos 15 km', [leve(5, 8.3), piramide(-0.2), longo(11, 8.1)]],
  ['Chegar aos 15 km', [leve(4, 8.3), leve(3, 8.3), longo(8, 8.1)], true],
  ['Chegar aos 15 km', [leve(5.5, 8.3), variaveis(4, 9.6, 8.8), longo(12, 8.1)]],
  ['Chegar aos 15 km', [leve(6, 8.3), tiros(6, 10.5), longo(13, 8.1)]],
  ['Chegar aos 15 km', [leve(5, 8.3), variaveis(3, 9.6, 8.8), longo(10, 8.1)], true],
  ['Chegar aos 15 km', [leve(4, 8.3), leve(3, 8.3), longo(15, 8)]],
];
export const PLANO = S.map(([fase, treinos, recuperacao = false], i) => ({ semana: i + 1, fase, recuperacao, treinos: treinos.map((t, j) => ({ ...t, chave: `s${i + 1}-${j + 1}` })) }));
export const TODOS_DO_PLANO = PLANO.flatMap(s => s.treinos.map(t => ({ ...t, semana: s.semana })));

// ---- os treinos que ele mandou como exemplo ----
const longo65 = { tipo: 'longo', nome: '6,5 km longo progressivo', blocos: [bloco('Longo progressivo', [corre(km(2), 8.3), corre(km(2), 8.6), corre(km(2), 9.1), corre(km(0.5), 9.2)])] };
const t400 = (n, aq) => ({ tipo: 'tiros', nome: `400 m repetições (${n} voltas)`, blocos: [bloco('Aquecimento', [corre(km(aq), 8.3), anda(90)]), bloco('Repetição', [corre(km(0.4), 10.4), anda(60)], n), bloco('Desaquecimento', [corre(km(1.5), 8.3)])] });
export const PRONTOS = [t400(6, 1.3), t400(5, 1.5), { ...piramide(), nome: 'Intervalos em pirâmide' }, { ...variaveis(3, 9.6, 8.8, 1.2, 8.4, 1.4), nome: '400 m variáveis' }, longo65];

// ---- contas ----
export const segundosDa = e => e.seg != null ? e.seg : Math.round(e.km / e.v * 3600);
export const kmDa = (e, seg = segundosDa(e)) => e.v * seg / 3600;
export function comAjuste(blocos, aj = 0) {
  return blocos.map(b => ({ ...b, etapas: b.etapas.map(e => e.t === 'c' ? { ...e, v: Math.max(4, r1(e.v + Number(aj))) } : { ...e }) }));
}
export function expandir(blocos) {
  return blocos.flatMap(b => Array.from({ length: b.vezes }, (_, i) => b.etapas.map(e => ({ ...e, bloco: b.titulo, volta: b.vezes > 1 ? i + 1 : 0, voltas: b.vezes }))).flat());
}
export function totais(etapas, real = null) {
  let seg = 0, dist = 0, cseg = 0, ckm = 0;
  etapas.forEach((e, i) => { const s = real ? (real[i] || 0) : segundosDa(e), d = kmDa(e, s); seg += s; dist += d; if (e.t === 'c') { cseg += s; ckm += d; } });
  return { seg, km: dist, corridaSeg: cseg, corridaKm: ckm };
}
export function proximo(registros) {
  const feitos = new Set(registros.filter(r => r.plano_chave && r.avancar).map(r => r.plano_chave));
  return TODOS_DO_PLANO.find(t => !feitos.has(t.chave)) || null;
}
// kcal ativas: ~1 kcal/kg/km correndo e ~0,5 kcal/kg/km caminhando (acima do repouso)
export const kcalAtivas = (peso, t) => peso ? Math.round(peso * (t.corridaKm + 0.5 * (t.km - t.corridaKm))) : null;
// Relógio do treino: recebe o estado e o "agora" e avança as etapas que já terminaram.
export function avancarRelogio(s, agora) {
  if (s.desde == null) return s;
  while (s.i < s.etapas.length) {
    const dur = segundosDa(s.etapas[s.i]) * 1000, passou = s.base + agora - s.desde;
    if (passou < dur) break;
    s.real[s.i] = dur / 1000; s.desde += dur - s.base; s.base = 0; s.i++;
  }
  return s;
}
