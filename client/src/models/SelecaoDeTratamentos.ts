import type { CodigoFormaDePagamento, Tratamento } from "../services/types";

/** Tratamentos escolhidos para um agendamento, com os totais que aparecem na tela. */
export class SelecaoDeTratamentos {
  private readonly tratamentos: Tratamento[];

  constructor(tratamentos: Tratamento[]) {
    this.tratamentos = tratamentos;
  }

  /**
   * Quanto o tratamento custa nesta forma de pagamento: no cartão de crédito, o valor do
   * crédito (se a clínica cadastrou um); nas outras formas, o valor normal. Mesma regra do
   * servidor (Tratamento.getValorPara), que é quem calcula o total gravado.
   */
  public static valorDe(tratamento: Tratamento, forma: CodigoFormaDePagamento | null): number {
    if (forma === "CARTAO_CREDITO" && tratamento.valorCartaoCredito != null) {
      return tratamento.valorCartaoCredito;
    }
    return tratamento.valor;
  }

  /** true se o tratamento tem um valor diferente quando pago no cartão de crédito. */
  public static temValorNoCredito(tratamento: Tratamento): boolean {
    return tratamento.valorCartaoCredito != null && tratamento.valorCartaoCredito !== tratamento.valor;
  }

  public getQuantidade(): number {
    return this.tratamentos.length;
  }

  /** Total na forma de pagamento escolhida (sem forma = valor normal). */
  public getValorTotal(forma: CodigoFormaDePagamento | null = null): number {
    return this.tratamentos.reduce(
      (total, tratamento) => total + SelecaoDeTratamentos.valorDe(tratamento, forma),
      0
    );
  }

  /**
   * Duração do atendimento. Mesma regra do servidor (DuracaoDoAtendimento): dois tratamentos
   * duram o tempo do mais demorado; a partir do terceiro, os outros somam. Na prática: soma
   * tudo e tira o segundo mais demorado (1h + 30min + 30min = 1h30).
   */
  public getDuracaoTotalMinutos(): number {
    const duracoes = this.tratamentos.map((tratamento) => tratamento.duracaoMinutos);
    const total = duracoes.reduce((soma, duracao) => soma + duracao, 0);
    if (duracoes.length < 2) {
      return total;
    }
    return total - [...duracoes].sort((a, b) => b - a)[1];
  }

  public getNomes(): string[] {
    return this.tratamentos.map((tratamento) => tratamento.nome);
  }
}
