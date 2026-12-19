// Regras do reconhecimento de refeições: instrução para a IA, formato da resposta e validação.
// Independe do provedor de IA (Gemini hoje; outro amanhã).

export const CATEGORIAS = {
  cafe_da_manha: 'Café da manhã', lanche_da_manha: 'Lanche da manhã', almoco: 'Almoço',
  lanche_da_tarde: 'Lanche da tarde', jantar: 'Jantar', ceia: 'Ceia',
};
export const CONFIANCAS = ['alta', 'media', 'baixa'];
export const LIMITE_GRAMAS = 2000;
export const MAX_ITENS = 20;

export const ESQUEMA_RESPOSTA = {
  type: 'object',
  properties: {
    itens: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          nome: { type: 'string', description: 'Nome do alimento como aparece na foto, em português' },
          alimento_id: { type: ['integer', 'null'], description: 'id da lista de alimentos; null se nenhum corresponder' },
          preparo: { type: 'string', description: 'cru, cozido, grelhado, frito, assado, refogado, ensopado ou não identificado' },
          gramas: { type: 'number', description: 'estimativa central em gramas' },
          gramas_min: { type: 'number' },
          gramas_max: { type: 'number' },
          confianca: { type: 'string', enum: CONFIANCAS },
          observacao: { type: 'string', description: 'por que a confiança é essa; óleo, molho, partes escondidas' },
        },
        required: ['nome', 'alimento_id', 'preparo', 'gramas', 'gramas_min', 'gramas_max', 'confianca'],
      },
    },
    oleos_molhos: { type: 'string', description: 'óleos, manteiga, molhos ou temperos visíveis; vazio se nada visível' },
    perguntas: { type: 'array', items: { type: 'string' }, description: 'perguntas curtas ao usuário quando algo não dá para saber pela foto' },
    nao_e_comida: { type: 'boolean' },
  },
  required: ['itens', 'perguntas', 'nao_e_comida'],
};

/**
 * Monta a instrução enviada junto com a foto.
 * alimentos: [{id, nome}]   porcoes: [{alimento_id, nome, gramas, categoria}]   correcoes: [{ia_nome, ia_gramas, final_nome, final_gramas}]
 * @param {{alimentos: {id:number, nome:string}[], porcoes?: any[], correcoes?: any[], categoria: string, descricao?: string}} p
 */
export function montarInstrucao({ alimentos, porcoes = [], correcoes = [], categoria, descricao = '' }) {
  const lista = alimentos.map(a => `${a.id}|${a.nome}`).join('\n');
  const habitos = porcoes.length
    ? porcoes.map(p => `- ${p.nome}: costuma comer ${p.gramas} g${p.categoria ? ` no(a) ${CATEGORIAS[p.categoria] ?? p.categoria}` : ''}`).join('\n')
    : '(nenhuma ainda)';
  const hist = correcoes.length
    ? correcoes.map(c => `- IA estimou ${c.ia_gramas} g de "${c.ia_nome}"; o usuário corrigiu para ${c.final_gramas} g de "${c.final_nome}"`).join('\n')
    : '(nenhuma ainda)';
  return `Você é um nutricionista analisando a FOTO de uma refeição brasileira (${CATEGORIAS[categoria] ?? 'refeição'}).

TAREFA
1. Identifique cada alimento visível, separadamente (ex.: arroz, feijão e frango são 3 itens).
2. Identifique o modo de preparo (cru, cozido, grelhado, frito, assado...). Se não der para saber, diga "não identificado".
3. Estime o peso em gramas de cada item, com uma faixa mínima e máxima realista. Use referências da foto (prato ~25 cm, talheres, copo).
4. Escolha o alimento correspondente na LISTA abaixo, pelo id. Prefira a versão com o mesmo preparo (ex.: "Arroz, tipo 1, cozido" e não o cru).
   Se nada da lista corresponder com segurança, use alimento_id null — NÃO force um alimento parecido.
5. Informe óleos, manteiga, molhos e temperos visíveis em "oleos_molhos". Se o óleo for relevante e não der para ver, pergunte.
6. Confiança: "alta" só se o alimento e a porção estão claros; "media" se a porção é incerta; "baixa" se o alimento ou a quantidade estão escondidos/ambíguos.
7. Quando não for possível estimar com segurança, faça perguntas curtas, por exemplo:
   "Qual o peso aproximado do frango?", "Foi usado óleo no preparo?", "O ovo foi frito ou cozido?", "Quantas colheres de arroz?".
8. Estimativa visual NÃO é medição: nunca afirme exatidão. Se a foto não for de comida, marque nao_e_comida = true e devolva itens vazios.

${descricao ? `O USUÁRIO DESCREVEU A REFEIÇÃO (use como verdade para identificar os alimentos, quantidades e preparo; a foto serve para estimar o que ele não informou):
"${String(descricao).slice(0, 500)}"

` : ''}PORÇÕES HABITUAIS DO USUÁRIO (use como referência; a foto continua sendo a principal evidência)
${habitos}

CORREÇÕES RECENTES DO USUÁRIO (indicam se você costuma superestimar ou subestimar)
${hist}

LISTA DE ALIMENTOS (id|nome — TACO, valores por 100 g)
${lista}

Responda apenas no formato JSON pedido.`;
}

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v) ? +v : null);
const limitar = (v, min, max) => Math.min(max, Math.max(min, v));

/**
 * Valida e limpa a resposta da IA. Nada vindo da IA é confiado sem checagem.
 * idsValidos: Set de ids de alimentos existentes.
 */
export function validarResposta(bruta, idsValidos) {
  let r = bruta;
  if (typeof r === 'string') {
    const limpo = r.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    try { r = JSON.parse(limpo); } catch { return { itens: [], perguntas: [], avisos: ['A IA devolveu uma resposta ilegível. Tente outra foto ou registre manualmente.'], oleos_molhos: '', nao_e_comida: false }; }
  }
  if (!r || typeof r !== 'object') r = {};
  const avisos = [];
  const itens = [];
  for (const it of Array.isArray(r.itens) ? r.itens.slice(0, MAX_ITENS) : []) {
    const nome = typeof it?.nome === 'string' ? it.nome.trim().slice(0, 120) : '';
    if (!nome) continue;
    let gramas = num(it.gramas);
    if (gramas == null || gramas <= 0) { avisos.push(`Sem estimativa de peso para "${nome}"; informe a quantidade.`); gramas = null; }
    else if (gramas > LIMITE_GRAMAS) { avisos.push(`Estimativa exagerada para "${nome}" (${Math.round(gramas)} g); confira.`); gramas = LIMITE_GRAMAS; }
    let gmin = num(it.gramas_min), gmax = num(it.gramas_max);
    if (gramas != null) {
      gmin = gmin != null && gmin > 0 ? Math.min(gmin, gramas) : null;
      gmax = gmax != null && gmax > 0 ? limitar(Math.max(gmax, gramas), gramas, LIMITE_GRAMAS) : null;
    } else { gmin = gmax = null; }
    let id = num(it.alimento_id);
    if (id != null && !idsValidos.has(id)) { avisos.push(`A IA indicou um alimento inexistente para "${nome}"; escolha na lista.`); id = null; }
    let confianca = CONFIANCAS.includes(it.confianca) ? it.confianca : 'baixa';
    if (id == null || gramas == null) confianca = 'baixa';
    itens.push({
      nome, alimento_id: id, preparo: typeof it.preparo === 'string' ? it.preparo.slice(0, 40) : 'não identificado',
      gramas: gramas == null ? null : Math.round(gramas),
      gramas_min: gmin == null ? null : Math.round(gmin), gramas_max: gmax == null ? null : Math.round(gmax),
      confianca, observacao: typeof it.observacao === 'string' ? it.observacao.slice(0, 300) : '',
    });
  }
  const perguntas = (Array.isArray(r.perguntas) ? r.perguntas : []).filter(p => typeof p === 'string' && p.trim()).map(p => p.trim().slice(0, 200)).slice(0, 6);
  const naoEComida = r.nao_e_comida === true;
  if (naoEComida) avisos.push('A foto não parece ser de uma refeição.');
  else if (!itens.length) avisos.push('Nenhum alimento foi identificado. Tente uma foto mais próxima e de cima, ou registre manualmente.');
  return { itens, perguntas, avisos, oleos_molhos: typeof r.oleos_molhos === 'string' ? r.oleos_molhos.slice(0, 300) : '', nao_e_comida: naoEComida };
}

/** Anexa a porção habitual do usuário como sugestão (não substitui a estimativa; o usuário decide). */
export function anexarPorcoesHabituais(itens, porcoes, categoria) {
  return itens.map(it => {
    if (it.alimento_id == null) return it;
    const daCategoria = porcoes.find(p => p.alimento_id === it.alimento_id && p.categoria === categoria);
    const geral = porcoes.find(p => p.alimento_id === it.alimento_id && !p.categoria);
    const p = daCategoria || geral;
    return p ? { ...it, porcao_habitual: { gramas: Number(p.gramas), descricao: p.descricao || null } } : it;
  });
}
