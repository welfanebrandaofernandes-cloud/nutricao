// Chaves padronizadas de nutrientes (valores por 100 g na base; por porção nos itens).
// Usado no banco, no app e nos testes. Não inventar valores: ausência = null.

export const NUTRIENTES = [
  // chave,              rótulo,                 unidade, grupo
  ['kcal',               'Calorias',             'kcal', 'macro'],
  ['proteina_g',         'Proteínas',            'g',    'macro'],
  ['carboidrato_g',      'Carboidratos',         'g',    'macro'],
  ['gordura_g',          'Gorduras totais',      'g',    'macro'],
  ['gordura_saturada_g', 'Gorduras saturadas',   'g',    'macro'],
  ['gordura_trans_g',    'Gorduras trans',       'g',    'macro'],
  ['fibra_g',            'Fibras',               'g',    'macro'],
  ['colesterol_mg',      'Colesterol',           'mg',   'macro'],
  ['vit_a_mcg',          'Vitamina A (RAE)',     'µg',   'vitamina'],
  ['vit_c_mg',           'Vitamina C',           'mg',   'vitamina'],
  ['vit_d_mcg',          'Vitamina D',           'µg',   'vitamina'],
  ['vit_e_mg',           'Vitamina E',           'mg',   'vitamina'],
  ['vit_k_mcg',          'Vitamina K',           'µg',   'vitamina'],
  ['vit_b1_mg',          'Vitamina B1 (tiamina)','mg',   'vitamina'],
  ['vit_b2_mg',          'Vitamina B2 (riboflavina)','mg','vitamina'],
  ['vit_b3_mg',          'Vitamina B3 (niacina)','mg',   'vitamina'],
  ['vit_b6_mg',          'Vitamina B6',          'mg',   'vitamina'],
  ['vit_b9_mcg',         'Vitamina B9 (folato)', 'µg',   'vitamina'],
  ['vit_b12_mcg',        'Vitamina B12',         'µg',   'vitamina'],
  ['calcio_mg',          'Cálcio',               'mg',   'mineral'],
  ['ferro_mg',           'Ferro',                'mg',   'mineral'],
  ['magnesio_mg',        'Magnésio',             'mg',   'mineral'],
  ['potassio_mg',        'Potássio',             'mg',   'mineral'],
  ['sodio_mg',           'Sódio',                'mg',   'mineral'],
  ['zinco_mg',           'Zinco',                'mg',   'mineral'],
  ['fosforo_mg',         'Fósforo',              'mg',   'mineral'],
  ['selenio_mcg',        'Selênio',              'µg',   'mineral'],
].map(([chave, rotulo, unidade, grupo]) => ({ chave, rotulo, unidade, grupo }));

export const CHAVES = NUTRIENTES.map(n => n.chave);

// TACO (composição) -> chave padronizada. Nutrientes que a TACO não publica ficam fora (=> null).
export const MAPA_TACO = {
  energy_kcal: 'kcal', protein_g: 'proteina_g', carbohydrate_g: 'carboidrato_g', lipids_g: 'gordura_g',
  dietary_fiber_g: 'fibra_g', cholesterol_mg: 'colesterol_mg', rae_mcg: 'vit_a_mcg', vitamin_c_mg: 'vit_c_mg',
  thiamine_mg: 'vit_b1_mg', riboflavin_mg: 'vit_b2_mg', niacin_mg: 'vit_b3_mg', pyridoxine_mg: 'vit_b6_mg',
  calcium_mg: 'calcio_mg', iron_mg: 'ferro_mg', magnesium_mg: 'magnesio_mg', potassium_mg: 'potassio_mg',
  sodium_mg: 'sodio_mg', zinc_mg: 'zinco_mg', phosphorus_mg: 'fosforo_mg',
};

// Referências diárias para adultos 19–50 anos (DRIs — IOM/NASEM: RDA ou AI).
// Sódio é LIMITE máximo (OMS: < 2.000 mg/dia), não meta.
export const REFERENCIAS_DIARIAS = {
  M: { vit_a_mcg: 900, vit_c_mg: 90, vit_d_mcg: 15, vit_e_mg: 15, vit_k_mcg: 120, vit_b1_mg: 1.2, vit_b2_mg: 1.3,
       vit_b3_mg: 16, vit_b6_mg: 1.3, vit_b9_mcg: 400, vit_b12_mcg: 2.4, calcio_mg: 1000, ferro_mg: 8,
       magnesio_mg: 420, potassio_mg: 3400, sodio_mg: 2000, zinco_mg: 11, fosforo_mg: 700, selenio_mcg: 55 },
  F: { vit_a_mcg: 700, vit_c_mg: 75, vit_d_mcg: 15, vit_e_mg: 15, vit_k_mcg: 90, vit_b1_mg: 1.1, vit_b2_mg: 1.1,
       vit_b3_mg: 14, vit_b6_mg: 1.3, vit_b9_mcg: 400, vit_b12_mcg: 2.4, calcio_mg: 1000, ferro_mg: 18,
       magnesio_mg: 320, potassio_mg: 2600, sodio_mg: 2000, zinco_mg: 8, fosforo_mg: 700, selenio_mcg: 55 },
};
export const LIMITES_MAXIMOS = new Set(['sodio_mg']);
export const FONTE_REFERENCIAS = 'DRIs (Institute of Medicine / NASEM), adultos 19–50 anos; sódio: limite da OMS';

const ehTraco = v => v && typeof v === 'object' && v.trace === true;

/** Converte um alimento da TACO para {nutrientes, tracos}. Traço (Tr) vira 0 e fica marcado. */
export function converterTaco(alimentoTaco, perfilGordura /* objeto {saturated_g, trans_c18_1_g, ...} ou null */) {
  const nutrientes = Object.fromEntries(CHAVES.map(k => [k, null]));
  const tracos = [];
  for (const [orig, chave] of Object.entries(MAPA_TACO)) {
    const v = alimentoTaco.nutrients[orig];
    if (typeof v === 'number') nutrientes[chave] = v;
    else if (ehTraco(v)) { nutrientes[chave] = 0; tracos.push(chave); }
  }
  if (perfilGordura) {
    const sat = perfilGordura.saturated_g;
    if (typeof sat === 'number') nutrientes.gordura_saturada_g = sat;
    else if (ehTraco(sat)) { nutrientes.gordura_saturada_g = 0; tracos.push('gordura_saturada_g'); }
    const t1 = perfilGordura.trans_c18_1_g, t2 = perfilGordura.trans_c18_2_g;
    const val = x => (typeof x === 'number' ? x : ehTraco(x) ? 0 : null);
    // Só soma trans quando as duas colunas existem; se uma faltar, não inventa.
    if (val(t1) !== null && val(t2) !== null) {
      nutrientes.gordura_trans_g = Math.round((val(t1) + val(t2)) * 100) / 100;
      if (ehTraco(t1) && ehTraco(t2)) tracos.push('gordura_trans_g');
    }
  }
  return { nutrientes, tracos };
}

/** Nutrientes de uma porção: valor_por_100g × gramas / 100. null continua null. */
export function nutrientesDaPorcao(nutrientesPor100g, gramas) {
  if (!(gramas > 0)) throw new Error('Quantidade deve ser maior que zero');
  const r = {};
  for (const k of CHAVES) {
    const v = nutrientesPor100g?.[k];
    r[k] = typeof v === 'number' ? Math.round(v * gramas / 100 * 1000) / 1000 : null;
  }
  return r;
}

/**
 * Soma vários itens. Para cada nutriente informa o total e quantos itens não têm o dado
 * (assim o app mostra "pelo menos X" em vez de fingir um total completo).
 */
export function somarNutrientes(listaDeNutrientes) {
  const total = {}, itensSemDado = {};
  for (const k of CHAVES) {
    let soma = 0, temAlgum = false, faltando = 0;
    for (const n of listaDeNutrientes) {
      const v = n?.[k];
      if (typeof v === 'number') { soma += v; temAlgum = true; } else faltando++;
    }
    total[k] = temAlgum ? Math.round(soma * 100) / 100 : null;
    itensSemDado[k] = faltando;
  }
  return { total, itensSemDado, quantidadeItens: listaDeNutrientes.length };
}

/** Percentual atingido de cada micronutriente em relação à referência diária. */
export function percentuaisReferencia(totalDia, sexo = 'M') {
  const ref = REFERENCIAS_DIARIAS[sexo] || REFERENCIAS_DIARIAS.M;
  const out = {};
  for (const [k, alvo] of Object.entries(ref)) {
    const v = totalDia?.[k];
    out[k] = { ingerido: v ?? null, referencia: alvo, percentual: typeof v === 'number' ? Math.round(v / alvo * 100) : null,
               limite: LIMITES_MAXIMOS.has(k) };
  }
  return out;
}

// ---------- Líquidos (ml) ----------
// A TACO dá valores por 100 g. Para ml, converte pela densidade aproximada do alimento.
const DENSIDADES = [
  [/óleo|oleo|azeite/i, 0.92], [/mel\b/i, 1.42], [/leite condensado/i, 1.30], [/iogurte|coalhada/i, 1.05],
  [/leite/i, 1.03], [/creme de leite/i, 1.00], [/suco|refrigerante|caldo de cana/i, 1.04],
];
export function densidade(nomeAlimento) {
  for (const [re, d] of DENSIDADES) if (re.test(nomeAlimento || '')) return d;
  return 1.0; // água, café, chá, bebidas em geral
}
export function paraGramas(quantidade, unidade, nomeAlimento) {
  if (!(quantidade > 0)) return null;
  return unidade === 'ml' ? Math.round(quantidade * densidade(nomeAlimento) * 10) / 10 : quantidade;
}
