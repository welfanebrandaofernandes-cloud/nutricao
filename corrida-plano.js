// Plano de corrida e contas (sem tela nem banco, para poder testar separado).
// Etapa: { t:'c'|'d', km | seg, v }  c = corrida, d = descanso caminhando. v em km/h.
export const V_CAMINHADA = 5;
const corre = (medida, v) => ({ t: 'c', ...medida, v });
const km = x => ({ km: x }), min = x => ({ seg: Math.round(x * 60) });
const anda = seg => ({ t: 'd', seg, v: V_CAMINHADA });
const bloco = (titulo, etapas, vezes = 1) => ({ titulo, vezes, etapas });

export const TIPOS_CORRIDA = {
  base: { nome: 'Corrida e caminhada', cor: '#2dd4bf' },
  escada: { nome: 'Escada', cor: '#fb923c' },
  leve: { nome: 'Corrida leve', cor: '#4ade80' },
  tiros: { nome: 'Tiros', cor: '#fb7185' },
  ritmo: { nome: 'Ritmo', cor: '#facc15' },
  teste: { nome: 'Contrarrelógio', cor: '#f472b6' },
  longo: { nome: 'Longo', cor: '#a78bfa' },
  meu: { nome: 'Meu treino', cor: '#38bdf8' },
};

// ---- modelos ----
// Cada treino leva obj (para que serve), como (dica de execução) e esf (esforço-alvo de 1 a 10).
const f = n => String(n).replace('.', ',');
function r1(x) { return Math.round(x * 10) / 10; }
const conversa = (medida, v) => ({ ...corre(medida, v), conv: true });
const aq = (m = 5) => bloco('Aquecimento', [anda(m * 60)]), des = (m = 4) => bloco('Desaquecimento', [anda(m * 60)]);
const txt = {
  blocos: ['Acostumar pernas e tendões ao impacto, em doses pequenas.', 'Corra solto, sem disputar com a esteira. A caminhada faz parte do treino: não pule.', '3 a 4'],
  escada: ['Aprender a sustentar trechos maiores e voltar a respirar bem depois.', 'O trecho do meio é o mais longo: chegue nele com sobra.', '4 a 5'],
  trocas: ['Ensinar o corpo a mudar de velocidade sem perder o controle.', 'Mude a esteira com calma. Na parte rápida, passos curtos e ligeiros, não passadas longas.', '5 a 6'],
  curtos: ['Melhorar a passada com trechos curtos e um pouco mais rápidos.', 'Rápido, mas controlado: você deve terminar achando que faria mais dois.', '6'],
  longoBase: ['Aumentar o tempo total em movimento. É o treino mais importante da semana.', 'Comece mais devagar do que gostaria. Hoje a meta é terminar, não a velocidade.', '4 a 5'],
  leve: ['Somar quilômetros sem cansar, para chegar inteiro nos treinos fortes.', 'Teste da conversa: se não consegue falar uma frase inteira, reduza 0,3 km/h.', '3 a 4'],
  acel: ['Manter a corrida fácil e terminar com pernas rápidas.', 'As acelerações são curtas e soltas, sem forçar. Segure no apoio ao mudar a velocidade.', '4'],
  fartlek: ['Alternar forte e fácil sem parar, para recuperar correndo.', 'O trecho fácil precisa ser fácil de verdade.', '6'],
  tiros: ['Desenvolver velocidade e fôlego.', 'Faça todas as voltas no mesmo ritmo. Se a última sair muito pior, a primeira foi rápida demais.', '7 a 8'],
  piramide: ['Treinar vários ritmos no mesmo dia.', 'Quanto maior o trecho, menor a velocidade. Guarde energia para a descida.', '7 a 8'],
  ritmo: ['Sustentar um ritmo firme por mais tempo, a base dos 15 km.', 'Confortavelmente difícil: dá para dizer poucas palavras, não uma frase.', '6 a 7'],
  teste: ['Medir sua evolução. Anote a sensação e compare com o próximo teste.', 'A velocidade é uma sugestão: se sobrar no meio, suba 0,2 km/h. Termine cansado, mas inteiro.', '8 a 9'],
  longo: ['Construir a resistência para os 15 km.', 'Ritmo de conversa do começo ao fim. Leve água a partir de 60 minutos.', '4 a 5'],
  prog: ['Aprender a terminar forte mesmo cansado.', 'Segure a ansiedade no início: a velocidade só sobe na segunda metade.', '5 a 6'],
};
const T = (tipo, chaveTxt, nome, blocos) => { const [obj, como, esf] = txt[chaveTxt]; return { tipo, nome, obj, como, esf, blocos }; };
// base: corrida e caminhada
const blocosCC = (vezes, c, d, v, nome = `${vezes} × ${f(c)} min`) => T('base', 'blocos', nome, [aq(), bloco('Corra e caminhe', [conversa(min(c), v), anda(d * 60)], vezes), des()]);
const escada = (mins, d, v, nome = 'Escada ' + mins.map(f).join('-')) => T('escada', 'escada', nome, [aq(), bloco('Escada', mins.flatMap((m, i) => i < mins.length - 1 ? [corre(min(m), v), anda(d * 60)] : [corre(min(m), v)])), des()]);
const trocas = (vezes, a, va, b, vb, d) => T('ritmo', 'trocas', `Troca de marcha ${vezes}x`, [aq(), bloco('Fácil, forte e caminhada', [corre(min(a), va), corre(min(b), vb), anda(d * 60)], vezes), des()]);
const curtos = (vezes, c, v, d) => T('tiros', 'curtos', `${vezes} × ${c < 1 ? `${c * 60} s` : `${f(c)} min`} ligeiro`, [aq(), bloco('Repetição', [corre(min(c), v), anda(d * 60)], vezes), des()]);
const longoCC = (vezes, c, d, v) => T('longo', 'longoBase', vezes > 1 ? `Longo ${vezes} × ${f(c)} min` : `${f(c)} min sem parar`, [aq(6), vezes > 1 ? bloco('Longo com caminhada', [conversa(min(c), v), anda(d * 60)], vezes) : bloco('Sem parar', [conversa(min(c), v)]), des(5)]);
// corrida contínua
const leve = (d, v) => T('leve', 'leve', `${f(d)} km leve`, [aq(3), bloco('Corrida leve', [conversa(km(d), v)]), des(3)]);
const acel = (d, v, n = 4, va = 10) => T('leve', 'acel', `${f(d)} km leve + acelerações`, [aq(3), bloco('Corrida leve', [conversa(km(d), v)]), bloco('Acelerações', [anda(60), corre({ seg: 20 }, va)], n), des(4)]);
const fartlek = (vezes, c, v, d, vl) => T('ritmo', 'fartlek', `Forte e fácil ${vezes}x`, [bloco('Aquecimento', [conversa(km(0.8), vl)]), bloco('Repetição sem parar', [corre(min(c), v), corre(min(d), vl)], vezes), des()]);
const tiros = (vezes, dist, v, desc, aquec = 1, vl = 8) => T('tiros', 'tiros', `${vezes} × ${dist < 1 ? `${Math.round(dist * 1000)} m` : `${f(dist)} km`}`, [bloco('Aquecimento', [conversa(km(aquec), vl), anda(90)]), bloco('Repetição', [corre(km(dist), v), anda(desc)], vezes), bloco('Desaquecimento', [conversa(km(aquec), vl)])]);
const variaveis = (vezes, forte, fraco, aquec = 1.2, vl = 8.3, desaq = aquec) => T('ritmo', 'fartlek', `${vezes * 2} × 400 m alternados`, [bloco('Aquecimento', [conversa(km(aquec), vl)]), bloco('Repetição sem parar', [corre(km(0.4), forte), corre(km(0.4), fraco)], vezes), bloco('Desaquecimento', [anda(90), conversa(km(desaq), vl)])]);
const ritmo = (vezes, dist, v, vl = 8.2) => T('ritmo', 'ritmo', vezes > 1 ? `Ritmo ${vezes} × ${f(dist)} km` : `Ritmo ${f(dist)} km direto`, [bloco('Aquecimento', [conversa(km(1), vl)]), vezes > 1 ? bloco('Ritmo firme', [corre(km(dist), v), anda(120)], vezes) : bloco('Ritmo firme', [corre(km(dist), v)]), bloco('Desaquecimento', [anda(60), conversa(km(0.8), vl)])]);
const piramide = (aj = 0) => T('tiros', 'piramide', 'Pirâmide', [bloco('Aquecimento', [conversa(km(1), 8.4), anda(90)]),
  bloco('Pirâmide', [[0.2, 11.2, 60], [0.4, 10.9, 90], [0.8, 10.1, 90], [1.2, 9.9, 120], [0.8, 10.1, 90], [0.4, 10.9, 90], [0.2, 11.2, 60]].flatMap(([d, v, s]) => [corre(km(d), r1(v + aj)), anda(s)])),
  bloco('Desaquecimento', [conversa(km(1), 8.4)])]);
const contra = (d, v, vl = 8) => T('teste', 'teste', `${f(d)} km contrarrelógio`, [bloco('Aquecimento', [conversa(km(0.8), vl), anda(120)]), bloco('Contrarrelógio', [corre(km(d), v)]), bloco('Desaquecimento', [anda(120), conversa(km(0.5), vl)])]);
const forteLeve = (vezes, forte, fraco, vl = 8.2) => T('ritmo', 'fartlek', '1 km forte/leve', [bloco('Aquecimento', [conversa(km(0.8), vl)]), bloco('Repetição sem parar', [corre(km(1), forte), corre(km(1), fraco)], vezes), des()]);
const longo = (d, v) => T('longo', 'longo', `${f(d)} km longo`, [aq(3), bloco('Longo', [conversa(km(d), v)]), des()]);
const longoProg = (d, v) => { const a = r1(d * 0.5), b = r1(d * 0.3), c = r1(d - a - b);
  return T('longo', 'prog', `${f(d)} km longo progressivo`, [aq(3), bloco('Longo progressivo', [conversa(km(a), v), corre(km(b), r1(v + 0.3)), corre(km(c), r1(v + 0.6))]), des()]); };

export const FASES = {
  'Voltar a correr': 'Corrida e caminhada para as articulações se adaptarem. O fôlego volta antes dos tendões, então não tenha pressa.',
  'Correr sem parar': 'Os trechos crescem e as caminhadas diminuem, até 3 km direto.',
  'Ganhar ritmo': 'Entram os treinos de velocidade. Um dia forte por semana, os outros fáceis.',
  'Chegar aos 15 km': 'O longão manda na semana. A última semana é leve para você chegar descansado.',
};
// ---- 24 semanas: do zero aos 15 km. Cada semana: um dia fácil, um de qualidade e um longo ----
const S = [
  ['Voltar a correr', [blocosCC(8, 1, 2, 7.5), escada([1, 1.5, 2, 1.5, 1], 2, 7.5), longoCC(6, 1.5, 2, 7.4)]],
  ['Voltar a correr', [blocosCC(6, 1.5, 2, 7.5), curtos(8, 0.75, 8, 1.5), longoCC(5, 2, 2, 7.4)]],
  ['Voltar a correr', [blocosCC(6, 2, 2, 7.5), escada([1, 2, 3, 2, 1], 1.5, 7.6), longoCC(4, 3.5, 2, 7.4)]],
  ['Voltar a correr', [blocosCC(5, 2, 2, 7.5), trocas(3, 1.5, 7.5, 0.5, 8.3, 2), longoCC(3, 4, 2, 7.4)], true],
  ['Correr sem parar', [blocosCC(4, 4, 2, 7.6), curtos(8, 1, 8.3, 1.5), longoCC(3, 6, 2, 7.5)]],
  ['Correr sem parar', [blocosCC(3, 6, 2, 7.7), escada([2, 3, 4, 3, 2], 1.5, 7.8), longoCC(2, 10, 2, 7.6)]],
  ['Correr sem parar', [blocosCC(3, 7, 1.5, 7.7), trocas(4, 3, 7.7, 1, 8.6, 1.5), longoCC(2, 12, 2, 7.6)]],
  ['Correr sem parar', [blocosCC(2, 8, 2, 7.7), curtos(6, 1, 8.6, 1.5), longoCC(1, 15, 0, 7.6)], true],
  ['Correr sem parar', [blocosCC(2, 11, 1, 7.8), escada([3, 4, 5, 4, 3], 1, 7.9), leve3Direto()]],
  ['Ganhar ritmo', [leve(3, 7.9), fartlek(5, 1, 9, 2, 7.9), longo(4, 7.8)]],
  ['Ganhar ritmo', [acel(3, 8, 4, 9.5), tiros(4, 0.4, 9.6, 90), longoProg(5, 7.8)]],
  ['Ganhar ritmo', [leve(3, 8), contra(2, 9.2), longo(4, 7.9)], true],
  ['Ganhar ritmo', [leve(4, 8), tiros(5, 0.4, 10, 75), longo(6, 7.9)]],
  ['Ganhar ritmo', [acel(4, 8.1), variaveis(3, 9.4, 8.6, 1, 8.1), longoProg(7, 7.9)]],
  ['Ganhar ritmo', [leve(4.5, 8.2), tiros(3, 0.8, 9.7, 90, 1, 8.2), longo(8, 8)]],
  ['Ganhar ritmo', [leve(3.5, 8.2), contra(3, 9.3), longo(6, 8)], true],
  ['Chegar aos 15 km', [leve(5, 8.2), piramide(-0.4), longoProg(9, 8)]],
  ['Chegar aos 15 km', [acel(4.5, 8.2), forteLeve(2, 9.4, 8.3), longo(10, 8.1)]],
  ['Chegar aos 15 km', [leve(5, 8.3), tiros(6, 0.4, 10.4, 60, 1.3, 8.3), longoProg(11, 8)]],
  ['Chegar aos 15 km', [leve(4, 8.3), contra(5, 9.3, 8.2), longo(8, 8.1)], true],
  ['Chegar aos 15 km', [leve(5.5, 8.3), tiros(3, 1, 9.8, 90, 1, 8.3), longoProg(12, 8)]],
  ['Chegar aos 15 km', [acel(5, 8.3), ritmo(1, 3, 9.2), longo(13, 8.1)]],
  ['Chegar aos 15 km', [leve(5, 8.3), piramide(-0.2), longo(10, 8.1)], true],
  ['Chegar aos 15 km', [leve(4, 8.3), acel(2.5, 8.3), { ...longo(15, 8), nome: '15 km: o objetivo' }]],
];
function leve3Direto() { return { ...T('longo', 'longoBase', '3 km sem parar', [aq(), bloco('Sem parar', [conversa(km(3), 7.7)]), des(5)]) }; }
export const PLANO = S.map(([fase, t, recuperacao = false], i) => [fase, i ? [t[1], t[0], t[2]] : t, recuperacao]).map(([fase, treinos, recuperacao], i) => ({ semana: i + 1, fase, recuperacao, treinos: treinos.map((t, j) => ({ ...t, chave: `s${i + 1}-${j + 1}` })) }));
export const TODOS_DO_PLANO = PLANO.flatMap(s => s.treinos.map(t => ({ ...t, semana: s.semana })));

// ---- os treinos que ele mandou como exemplo ----
const longo65 = { ...T('longo', 'prog', '6,5 km longo progressivo', []), blocos: [bloco('Longo progressivo', [conversa(km(2), 8.3), corre(km(2), 8.6), corre(km(2), 9.1), corre(km(0.5), 9.2)])] };
const t400 = (n, dist) => ({ ...T('tiros', 'tiros', `400 m repetições (${n} voltas)`, []), blocos: [bloco('Aquecimento', [conversa(km(dist), 8.3), anda(90)]), bloco('Repetição', [corre(km(0.4), 10.4), anda(60)], n), bloco('Desaquecimento', [conversa(km(1.5), 8.3)])] });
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
// Ajusta os totais à distância do visor da esteira. A diferença vem das trocas de velocidade e paradas,
// então sai da caminhada; a parte corrida só muda se não houver caminhada suficiente.
export function corrigirDistancia(t, km) {
  const anda = t.km - t.corridaKm, resto = km - t.corridaKm;
  const corridaKm = anda > 0.05 && resto >= 0 ? t.corridaKm : t.km > 0 ? t.corridaKm * km / t.km : 0;
  return { ...t, km, corridaKm };
}
// Troca a distância calculada pela que a esteira mostrou. Se for menor, o que falta sai primeiro da caminhada
// (descanso parado); se for maior, corrida e caminhada crescem na mesma proporção.
export function comDistancia(t, km) {
  if (!(km > 0)) return t;
  return { ...t, km, corridaKm: km > t.km && t.km > 0 ? t.corridaKm * km / t.km : Math.min(t.corridaKm, km) };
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

// Muda a velocidade no meio da etapa: o trecho já feito fica guardado com a velocidade antiga e o resto
// vira uma nova parte (mesmo grupo g). As próximas etapas iguais também passam para a nova velocidade.
export function mudarVelocidade(s, nova, agora) {
  avancarRelogio(s, agora);
  const e = s.etapas[s.i]; if (!e) return s;
  nova = Math.min(20, Math.max(1, r1(nova))); if (nova === e.v) return s;
  const x = (s.base + (s.desde != null ? agora - s.desde : 0)) / 1000, v0 = e.v;
  s.etapas.slice(s.i + 1).forEach(z => { if (z.t === e.t && z.v === v0 && !!z.conv === !!e.conv) z.v = nova; });
  if (x < 1) { e.v = nova; return s; }
  if (segundosDa(e) - x < 2) return s; // etapa acabando: vale só para as próximas
  const g = e.g ?? `g${s.i}-${agora}`, orig = e.orig ?? (e.km != null ? { km: e.km } : { seg: e.seg });
  const resto = { ...e, v: nova, g, orig, antes: (e.antes || 0) + (e.km != null ? kmDa(e, x) : x) };
  if (e.km != null) resto.km = e.km - kmDa(e, x); else resto.seg = e.seg - x;
  const feita = { ...e, seg: x, g, orig }; delete feita.km;
  s.etapas.splice(s.i, 1, feita, resto); s.real.splice(s.i, 1, x, 0);
  s.i++; s.base = 0; if (s.desde != null) s.desde = agora;
  return s;
}
// Desfaz as partes de uma etapa (para recomeçá-la inteira). Devolve a posição dela.
export function juntarPartes(s, i) {
  const e = s.etapas[i]; if (!e?.g) return i;
  let a = i, b = i; while (s.etapas[a - 1]?.g === e.g) a--; while (s.etapas[b + 1]?.g === e.g) b++;
  const { g, orig, antes, km, seg, ...z } = s.etapas[b];
  s.etapas.splice(a, b - a + 1, { ...z, ...orig }); s.real.splice(a, b - a + 1, 0);
  return a;
}

// Momentos (em segundos a partir de agora) em que cada próxima etapa começa. O último item (e: null) é o fim.
export function proximasTrocas(s, agora) {
  if (s.desde == null || s.i >= s.etapas.length) return [];
  let t = segundosDa(s.etapas[s.i]) - (s.base + agora - s.desde) / 1000; const l = [];
  for (let i = s.i + 1; i < s.etapas.length; i++) { l.push({ s: t, e: s.etapas[i], depois: s.etapas[i + 1] ?? null }); t += segundosDa(s.etapas[i]); }
  l.push({ s: t, e: null, depois: null });
  return l;
}

// ---- calendário livre ---- a pessoa marca os dias; os treinos pendentes entram nesses dias, em ordem.
export const maisDias = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
export const diasEntre = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);
export function agenda(registros, datas, hoje) {
  const feitos = new Set(registros.filter(r => r.plano_chave && r.avancar).map(r => r.plano_chave));
  const correuHoje = registros.some(r => r.data === hoje && r.duracao_seg > 0);
  const livres = [...new Set(datas)].sort().filter(d => d > hoje || (d === hoje && !correuHoje));
  return TODOS_DO_PLANO.filter(t => !feitos.has(t.chave)).slice(0, livres.length).map((t, i) => ({ data: livres[i], treino: t }));
}
