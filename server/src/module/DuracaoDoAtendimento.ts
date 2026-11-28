/**
 * Quanto tempo um atendimento com vários tratamentos ocupa na agenda.
 *
 * Regra da clínica: dois tratamentos são feitos juntos, no tempo do mais demorado
 * (30min + 1h = 1h; 30min + 30min = 30min; 1h + 1h30 = 1h30). A partir do terceiro, o
 * mais demorado continua "absorvendo" só um dos outros e os demais somam: 1h + 30min +
 * 30min = 1h30. Na prática: soma tudo e tira o segundo mais demorado.
 */
export class DuracaoDoAtendimento {
  /** Duração total a partir das durações de cada tratamento (minutos ou slots, tanto faz). */
  public static calcular(duracoes: number[]): number {
    const total = duracoes.reduce((soma, duracao) => soma + duracao, 0);
    if (duracoes.length < 2) {
      return total;
    }
    const segundaMaior = [...duracoes].sort((a, b) => b - a)[1];
    return total - segundaMaior;
  }
}
