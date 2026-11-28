/**
 * Data de calendário (sem hora) no formato usado pela API: "YYYY-MM-DD".
 * Concentra a criação e a formatação de datas da agenda em um único objeto.
 */
export class DataAgenda {
  private readonly valor: string;

  constructor(valor: string) {
    this.valor = valor.slice(0, 10);
  }

  /** Dia atual no fuso do navegador (toISOString usaria UTC e viraria o dia à noite). */
  public static hoje(): DataAgenda {
    const agora = new Date();
    const mes = String(agora.getMonth() + 1).padStart(2, "0");
    const dia = String(agora.getDate()).padStart(2, "0");
    return new DataAgenda(`${agora.getFullYear()}-${mes}-${dia}`);
  }

  /** "DD/MM/YYYY", como a data é exibida para o usuário. */
  public formatar(): string {
    const [ano, mes, dia] = this.valor.split("-");
    return dia && mes && ano ? `${dia}/${mes}/${ano}` : this.valor;
  }

  /** A mesma data andando N dias (negativo volta). Conta em UTC para não sofrer com horário de verão. */
  public somarDias(dias: number): DataAgenda {
    const data = this.paraDate();
    data.setUTCDate(data.getUTCDate() + dias);
    return new DataAgenda(data.toISOString());
  }

  /** Segunda-feira da semana desta data (a agenda mostra a semana de segunda a domingo). */
  public inicioDaSemana(): DataAgenda {
    // getUTCDay: 0 = domingo ... 6 = sábado; quantos dias voltar até a segunda.
    const diasDesdeSegunda = (this.paraDate().getUTCDay() + 6) % 7;
    return this.somarDias(-diasDesdeSegunda);
  }

  /** Dia do mês, sem zero à esquerda (ex: 5). */
  public getDia(): number {
    return this.paraDate().getUTCDate();
  }

  /** Número do dia da semana: 0 = domingo ... 6 = sábado. */
  public getNumeroDoDiaDaSemana(): number {
    return this.paraDate().getUTCDay();
  }

  /** Dia da semana abreviado, sem ponto (ex: "seg"). */
  public getDiaDaSemanaCurto(): string {
    return DataAgenda.DIA_DA_SEMANA.format(this.paraDate()).replace(".", "");
  }

  /** Mês abreviado, sem ponto (ex: "out"). */
  public getMesCurto(): string {
    return DataAgenda.MES.format(this.paraDate()).replace(".", "");
  }

  /** Dia da semana por extenso (ex: "terça-feira"). */
  public getDiaDaSemana(): string {
    return DataAgenda.DIA_DA_SEMANA_LONGO.format(this.paraDate());
  }

  /** Nome do mês com o ano (ex: "outubro de 2026"). */
  public getNomeDoMes(): string {
    return DataAgenda.MES_E_ANO.format(this.paraDate());
  }

  /** Por extenso, para títulos (ex: "terça-feira, 21 de outubro"). */
  public formatarPorExtenso(): string {
    return DataAgenda.POR_EXTENSO.format(this.paraDate());
  }

  private static readonly DIA_DA_SEMANA = new Intl.DateTimeFormat("pt-BR", {
    weekday: "short",
    timeZone: "UTC",
  });

  private static readonly MES = new Intl.DateTimeFormat("pt-BR", { month: "short", timeZone: "UTC" });

  private static readonly DIA_DA_SEMANA_LONGO = new Intl.DateTimeFormat("pt-BR", {
    weekday: "long",
    timeZone: "UTC",
  });

  private static readonly MES_E_ANO = new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  private static readonly POR_EXTENSO = new Intl.DateTimeFormat("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });

  private paraDate(): Date {
    return new Date(`${this.valor}T00:00:00Z`);
  }

  /** "DD/MM", sem o ano (gráficos, períodos no mesmo ano). */
  public formatarDiaMes(): string {
    return this.formatar().slice(0, 5);
  }

  /** "AAAA-MM" do mês desta data, no formato dos relatórios. */
  public getMes(): string {
    return this.valor.slice(0, 7);
  }

  public toString(): string {
    return this.valor;
  }
}
