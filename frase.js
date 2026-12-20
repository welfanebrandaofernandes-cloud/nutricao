// Interpreta frases como "80 g de arroz, 1 concha de feijão e 170 g de picanha suína grelhada".
export const normalizar = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

const NUMEROS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, meia: 0.5, meio: 0.5 };
const QTD = '(\\d+(?:[.,]\\d+)?|um|uma|dois|duas|tres|quatro|cinco|seis|meia|meio)';
const UNIDADES = [
  [/^(kg|quilos?)$/, 'kg'], [/^(g|gr|grs|gramas?)$/, 'g'], [/^(ml|mls|mililitros?)$/, 'ml'], [/^(l|litros?)$/, 'l'],
  [/^(unidades?|un|und)$/, 'unidade'], [/^fatias?$/, 'fatia'], [/^conchas?$/, 'concha'], [/^xicaras?$/, 'xícara'],
  [/^copos?$/, 'copo'], [/^pedacos?$/, 'pedaço'], [/^files?$/, 'filé'], [/^bifes?$/, 'bife'], [/^porc(ao|oes)$/, 'porção'],
  [/^colher(es)?$/, 'colher'], [/^escumadeiras?$/, 'escumadeira'], [/^pegadores?$/, 'pegador'], [/^xicaras?$/, 'xícara'],
];
const UNIDADE_RE = '(kg|quilos?|gramas?|grs?|g|mls?|mililitros?|litros?|l|unidades?|und|un|fatias?|conchas?|xicaras?|copos?|pedacos?|files?|bifes?|porcao|porcoes|colher(?:es)?(?: de (?:sopa|cha|sobremesa))?|escumadeiras?|pegadores?)';
const PREPAROS = [
  [/\b(na |no |em )?(air ?fr[a-z]*|fritadeira( eletrica)?)\b/, 'air fryer'], [/\bgrelhad[oa]s?\b/, 'grelhado'], [/\bfrit[oa]s?\b/, 'frito'],
  [/\bcozid[oa]s?\b/, 'cozido'], [/\bassad[oa]s?\b/, 'assado'], [/\bmexid[oa]s?\b/, 'mexido'], [/\brefogad[oa]s?\b/, 'refogado'],
  [/\b(no )?vapor\b/, 'vapor'], [/\bcru[as]?\b/, 'cru'],
];
const RUIDO = /\b(congelad[oa]s?|caseir[oa]s?|bem|pouco|tipo)\b/g;

function paraNumero(t) { return NUMEROS[t] ?? Number(String(t).replace(',', '.')); }
function unidadePadrao(u) {
  const base = u.split(' ')[0];
  for (const [re, nome] of UNIDADES) if (re.test(base)) return nome === 'colher' ? (/cha/.test(u) ? 'colher de chá' : /sobremesa/.test(u) ? 'colher de sobremesa' : 'colher de sopa') : nome;
  return null;
}

/** Divide a frase em itens e extrai quantidade, unidade, alimento e preparo de cada um. */
export function interpretarFrase(frase) {
  const t = normalizar(frase).replace(/(\d)\s*(g|ml|kg|l)\b/g, '$1 $2');
  const qtdNC = QTD.replace('(', '(?:'), uniNC = UNIDADE_RE.replace(/\((?!\?)/g, '(?:');
  const partes = t.split(new RegExp(`\\s*(?:,(?!\\d)|;|\\n|\\+|\\s(?:e|mais|com)\\s(?=${qtdNC}\\b))\\s*`))
    // separa também "arroz 80 g de batata": nova quantidade+unidade+"de" no meio do trecho começa outro item
    .flatMap(p => p.split(new RegExp(`\\s(?=${qtdNC}\\s*(?:${uniNC}\\s+)?de\\s)`)))
    .filter(p => p && p.trim() && !/^(e|mais|com)$/.test(p.trim()));
  return partes.map(p => p.trim()).filter(p => p.length > 1).map(original => {
    let s = ` ${original} `, quantidade = null, unidade = null, preparo = null;
    const m = s.match(new RegExp(`\\s${QTD}\\s*${UNIDADE_RE}?\\s+(?:de\\s+)?`)) ;
    if (m && !/^\s*$/.test(s.replace(m[0], ' '))) {
      quantidade = paraNumero(m[1]);
      if (m[2]) unidade = unidadePadrao(m[2]);
      s = s.replace(m[0], ' ');
    } else {
      const fim = s.match(new RegExp(`\\s${QTD}\\s*${UNIDADE_RE}\\s*$`));
      if (fim) { quantidade = paraNumero(fim[1]); unidade = unidadePadrao(fim[2]); s = s.replace(fim[0], ' '); }
    }
    if (unidade === 'kg') { quantidade *= 1000; unidade = 'g'; }
    if (unidade === 'l') { quantidade *= 1000; unidade = 'ml'; }
    for (const [re, nome] of PREPAROS) if (re.test(s)) { preparo = preparo ?? nome; if (nome === 'air fryer') s = s.replace(re, ' '); }
    const alimento = s.replace(RUIDO, ' ').replace(/^\s*(de|do|da)\s+/, '').replace(/\s+/g, ' ').trim()
      .split(' ').map(w => (w === "paes" ? "pao" : w.length > 3 && /[aoiu]s$/.test(w) ? w.slice(0, -1) : w)).join(' ');   // ovos mexidos -> ovo mexido
    // número grande sem unidade ("80 de batata") = gramas; pequeno ("2 ovos") = unidades
    if (quantidade != null && unidade == null) unidade = quantidade >= 10 ? 'g' : 'unidade';
    return { original, alimento, quantidade, unidade, preparo };
  }).filter(i => i.alimento);
}

/** Termos de busca em ordem de preferência (preparo ajuda a escolher cru × cozido etc.). */
export function termosDeBusca(item) {
  const termos = [];
  if (item.preparo === 'air fryer') { termos.push(`${item.alimento} assad`, `${item.alimento} sem oleo`); }
  termos.push(item.alimento);
  if (item.preparo === 'mexido') termos.unshift(`${item.alimento} mexido`);
  const palavras = item.alimento.split(' ').filter(w => w.length > 2);
  if (palavras.length > 1) termos.push(palavras[0] + ' ' + palavras.at(-1), palavras[0]);
  return [...new Set(termos)];
}

/** Converte quantidade + unidade em gramas usando as medidas caseiras do alimento. null = usuário precisa informar. */
export function gramasPelaMedida(item, medidas = [], densidade = 1) {
  if (item.quantidade == null) return null;
  if (item.unidade === 'g') return item.quantidade;
  if (item.unidade === 'ml') return Math.round(item.quantidade * densidade * 10) / 10;
  const alvo = normalizar(item.unidade);
  const m = medidas.find(x => normalizar(x.medida).startsWith(alvo)) || medidas.find(x => normalizar(x.medida).includes(alvo.split(' ')[0]));
  return m ? Math.round(item.quantidade * Number(m.gramas) * 10) / 10 : null;
}
