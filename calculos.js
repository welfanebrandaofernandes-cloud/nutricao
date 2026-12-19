// Cálculos corporais e de balanço energético. Tudo aqui é ESTIMATIVA e o app deve dizer isso.

export const FATORES_ESTILO_VIDA = {
  // Atividade FORA dos treinos (trabalho, deslocamento, casa). Inclui o efeito térmico dos alimentos.
  sedentario: 1.2, leve: 1.3, moderado: 1.4, intenso: 1.5,
};
export const FATORES_TOTAIS = {
  // Fatores clássicos que JÁ incluem exercícios (usados só no método "fator_total").
  sedentario: 1.2, leve: 1.375, moderado: 1.55, intenso: 1.725, muito_intenso: 1.9,
};

export function idadeEmAnos(dataNascimento, hoje = new Date()) {
  const n = new Date(dataNascimento + 'T12:00:00');
  let idade = hoje.getFullYear() - n.getFullYear();
  const m = hoje.getMonth() - n.getMonth();
  if (m < 0 || (m === 0 && hoje.getDate() < n.getDate())) idade--;
  return idade;
}

export function imc(pesoKg, alturaCm) {
  if (!(pesoKg > 0) || !(alturaCm > 0)) return null;
  const v = pesoKg / (alturaCm / 100) ** 2;
  return Math.round(v * 10) / 10;
}

export function classificarImc(v) {
  if (v == null) return null;
  if (v < 18.5) return 'Abaixo do peso';
  if (v < 25) return 'Peso adequado';
  if (v < 30) return 'Sobrepeso';
  if (v < 35) return 'Obesidade grau I';
  if (v < 40) return 'Obesidade grau II';
  return 'Obesidade grau III';
}

/**
 * Taxa metabólica basal (kcal/dia).
 * Com % de gordura: Katch-McArdle (370 + 21,6 × massa magra). Sem: Mifflin-St Jeor.
 */
export function tmb({ pesoKg, alturaCm, idade, sexo, gorduraPct = null }) {
  if (!(pesoKg > 0)) throw new Error('Peso inválido');
  if (gorduraPct != null && gorduraPct > 0) {
    const magra = pesoKg * (1 - gorduraPct / 100);
    return { kcal: Math.round(370 + 21.6 * magra), formula: 'Katch-McArdle' };
  }
  if (!(alturaCm > 0) || !(idade > 0) || !['M', 'F'].includes(sexo)) throw new Error('Dados incompletos para a TMB');
  const base = 10 * pesoKg + 6.25 * alturaCm - 5 * idade;
  return { kcal: Math.round(sexo === 'M' ? base + 5 : base - 161), formula: 'Mifflin-St Jeor' };
}

/**
 * Calorias ativas de um treino, sem incluir o metabolismo basal do período.
 * O Garmin mostra "calorias ativas" e "calorias totais"; totais = ativas + basal do período.
 * Se só houver totais, desconta a TMB proporcional à duração.
 */
export function kcalAtivasDoTreino(treino, tmbKcalDia) {
  if (treino.kcal_ativas != null) return { kcal: treino.kcal_ativas, estimado: false };
  if (treino.kcal_totais != null) {
    const basalPeriodo = tmbKcalDia * (treino.duracao_min / 1440);
    return { kcal: Math.max(0, Math.round(treino.kcal_totais - basalPeriodo)), estimado: true };
  }
  return { kcal: 0, estimado: true, semDado: true };
}

/**
 * Gasto energético do dia SEM DUPLICAR calorias.
 * - método 'componentes': TMB × fator do dia a dia (sem treino) + calorias ATIVAS dos treinos.
 * - método 'fator_total': TMB × fator que já embute exercícios; treinos NÃO entram de novo.
 */
export function gastoDoDia({ tmbKcal, metodo = 'componentes', estiloVida = 'leve', fatorTotal = 'moderado', treinos = [] }) {
  if (metodo === 'fator_total') {
    const f = FATORES_TOTAIS[fatorTotal];
    if (!f) throw new Error('Fator total inválido');
    const total = Math.round(tmbKcal * f);
    return {
      metodo, tmb: tmbKcal, diaADia: total - tmbKcal, exercicios: 0, exerciciosIgnorados: treinos.length,
      total, observacao: 'O fator de atividade já inclui os treinos; eles não foram somados de novo.',
    };
  }
  const f = FATORES_ESTILO_VIDA[estiloVida];
  if (!f) throw new Error('Estilo de vida inválido');
  const diaADia = Math.round(tmbKcal * (f - 1));
  let exercicios = 0, algumEstimado = false;
  for (const t of treinos) {
    const a = kcalAtivasDoTreino(t, tmbKcal);
    exercicios += a.kcal; algumEstimado ||= a.estimado;
  }
  return {
    metodo, tmb: tmbKcal, diaADia, exercicios, exerciciosIgnorados: 0,
    total: tmbKcal + diaADia + exercicios,
    observacao: algumEstimado
      ? 'Algum treino tinha só calorias totais; o basal do período foi descontado para não contar duas vezes.'
      : 'Treinos somados pelas calorias ativas (sem o basal, que já está na TMB).',
  };
}

/** Saldo = ingerido − gasto. Classificação com faixa de tolerância (estimativas têm erro). */
export function balanco(ingeridoKcal, gastoKcal, tolerancia = 100) {
  const saldo = Math.round(ingeridoKcal - gastoKcal);
  const situacao = saldo < -tolerancia ? 'deficit' : saldo > tolerancia ? 'superavit' : 'manutencao';
  return { saldo, situacao };
}

/** Média móvel de 7 dias do peso (usa os registros existentes na janela; não inventa dias). */
export function mediaMovel7(pesos /* [{data:'YYYY-MM-DD', peso_kg}] */) {
  const ord = [...pesos].sort((a, b) => a.data.localeCompare(b.data));
  return ord.map((p) => {
    const fim = new Date(p.data + 'T12:00:00');
    const ini = new Date(fim); ini.setDate(ini.getDate() - 6);
    const janela = ord.filter(q => { const d = new Date(q.data + 'T12:00:00'); return d >= ini && d <= fim; });
    const media = janela.reduce((s, q) => s + Number(q.peso_kg), 0) / janela.length;
    return { data: p.data, peso_kg: Number(p.peso_kg), media7: Math.round(media * 100) / 100, registrosNaJanela: janela.length };
  });
}

const fmt = (n, casas = 0) => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });

/**
 * Relatório semanal.
 * dias: [{data, kcal, proteina_g, carboidrato_g, gordura_g, temRegistro}]  (só dias com registro entram nas médias)
 * gastos: [{data, total, exercicios}]
 * pesosSemana / pesosSemanaAnterior: [{data, peso_kg}]
 */
export function relatorioSemanal({ dias, gastos, pesosSemana = [], pesosSemanaAnterior = [], metas = {} }) {
  const comRegistro = dias.filter(d => d.temRegistro);
  const n = comRegistro.length;
  const soma = k => comRegistro.reduce((s, d) => s + (Number(d[k]) || 0), 0);
  const media = k => (n ? soma(k) / n : null);
  const gastosComRegistro = gastos.filter(g => comRegistro.some(d => d.data === g.data));
  const gastoMedio = gastosComRegistro.length ? gastosComRegistro.reduce((s, g) => s + g.total, 0) / gastosComRegistro.length : null;
  const kcalAtivas = gastos.reduce((s, g) => s + (g.exercicios || 0), 0);
  const mediaPeso = arr => (arr.length ? arr.reduce((s, p) => s + Number(p.peso_kg), 0) / arr.length : null);
  const pAtual = mediaPeso(pesosSemana), pAnterior = mediaPeso(pesosSemanaAnterior);
  const variacaoPeso = pAtual != null && pAnterior != null ? Math.round((pAtual - pAnterior) * 1000) / 1000 : null;

  const r = {
    diasComRegistro: n,
    totalKcal: Math.round(soma('kcal')),
    mediaKcal: media('kcal') == null ? null : Math.round(media('kcal')),
    mediaProteina: media('proteina_g') == null ? null : Math.round(media('proteina_g')),
    mediaCarboidrato: media('carboidrato_g') == null ? null : Math.round(media('carboidrato_g')),
    mediaGordura: media('gordura_g') == null ? null : Math.round(media('gordura_g')),
    kcalAtivasExercicios: Math.round(kcalAtivas),
    gastoMedioEstimado: gastoMedio == null ? null : Math.round(gastoMedio),
    saldoMedioEstimado: gastoMedio == null || media('kcal') == null ? null : Math.round(media('kcal') - gastoMedio),
    mediaPesoSemana: pAtual == null ? null : Math.round(pAtual * 100) / 100,
    variacaoPesoKg: variacaoPeso,
    diasMetaKcal: metas.meta_kcal ? comRegistro.filter(d => Math.abs(d.kcal - metas.meta_kcal) <= metas.meta_kcal * 0.1).length : null,
    diasMetaProteina: metas.meta_proteina_g ? comRegistro.filter(d => d.proteina_g >= metas.meta_proteina_g).length : null,
  };
  r.resumo = textoResumo(r);
  return r;
}

export function textoResumo(r) {
  if (!r.diasComRegistro) return 'Nenhuma refeição registrada nesta semana.';
  const f = [];
  f.push(`Nesta semana você registrou refeições em ${r.diasComRegistro} de 7 dias.`);
  f.push(`Sua ingestão média foi de ${fmt(r.mediaKcal)} kcal por dia e a de proteína, ${fmt(r.mediaProteina)} g.`);
  if (r.saldoMedioEstimado != null) {
    const s = r.saldoMedioEstimado;
    f.push(s < -100 ? `O balanço estimado ficou em déficit médio de ${fmt(-s)} kcal por dia.`
         : s > 100 ? `O balanço estimado ficou em superávit médio de ${fmt(s)} kcal por dia.`
         : 'O balanço estimado ficou próximo da manutenção.');
  }
  if (r.variacaoPesoKg != null) {
    const g = Math.round(Math.abs(r.variacaoPesoKg) * 1000);
    f.push(r.variacaoPesoKg < 0 ? `A média do seu peso caiu ${fmt(g)} g em relação à semana anterior.`
         : r.variacaoPesoKg > 0 ? `A média do seu peso subiu ${fmt(g)} g em relação à semana anterior.`
         : 'A média do seu peso ficou igual à da semana anterior.');
  }
  if (r.diasComRegistro < 7) f.push('Dias sem registro ficaram fora das médias.');
  f.push('Lembre-se: o déficit é uma estimativa e não equivale a gordura perdida medida; o peso varia com água, sal e intestino.');
  return f.join(' ');
}
