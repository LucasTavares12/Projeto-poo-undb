import { DataAgenda } from "./DataAgenda";
import { DiasSemAtendimento } from "./DiasSemAtendimento";
import { HorarioDeFuncionamento } from "./HorarioDeFuncionamento";

/**
 * Como um dia aparece na lista de datas do cliente:
 * - disponivel: dá para escolher e tem horário livre;
 * - fechado: a clínica não abre nesse dia da semana (ex: domingo);
 * - sem-atendimento: folga, férias ou feriado do profissional;
 * - lotado: a clínica abre, mas não sobrou nenhum horário livre.
 */
export type SituacaoDoDia = "disponivel" | "fechado" | "sem-atendimento" | "lotado";

/**
 * Junta o que se sabe de cada dia (funcionamento da clínica, folgas do profissional e
 * horários livres) para a lista de datas mostrar cada um do jeito certo.
 */
export class CalendarioDoCliente {
  private readonly funcionamento: HorarioDeFuncionamento | null;
  private readonly diasSemAtendimento: DiasSemAtendimento;
  /** Horários livres por dia ("YYYY-MM-DD"); null enquanto não carregou. */
  private readonly horariosPorDia: Map<string, number> | null;

  constructor(
    funcionamento: HorarioDeFuncionamento | null,
    diasSemAtendimento: DiasSemAtendimento,
    horariosPorDia: { data: string; horarios: number }[] | null = null
  ) {
    this.funcionamento = funcionamento;
    this.diasSemAtendimento = diasSemAtendimento;
    this.horariosPorDia = horariosPorDia
      ? new Map(horariosPorDia.map((dia) => [dia.data, dia.horarios]))
      : null;
  }

  public situacao(dia: string): SituacaoDoDia {
    const data = new DataAgenda(dia);
    if (this.funcionamento && !this.funcionamento.abreNo(data.getNumeroDoDiaDaSemana())) {
      return "fechado";
    }
    if (this.diasSemAtendimento.estaFechado(dia)) {
      return "sem-atendimento";
    }
    if (this.horariosPorDia?.get(dia) === 0) {
      return "lotado";
    }
    return "disponivel";
  }

  public podeEscolher(dia: string): boolean {
    return this.situacao(dia) === "disponivel";
  }

  /** Etiqueta curta no próprio dia da lista (null = dia normal). */
  public static etiqueta(situacao: SituacaoDoDia): string | null {
    switch (situacao) {
      case "fechado":
        return "Fechado";
      case "sem-atendimento":
        return "Sem atendimento";
      case "lotado":
        return "Horários esgotados";
      default:
        return null;
    }
  }

  /** Aviso mostrado quando o cliente toca num dia que não dá para agendar. */
  public static aviso(situacao: SituacaoDoDia): string | null {
    switch (situacao) {
      case "fechado":
        return "Neste dia o estabelecimento fica fechado.";
      case "sem-atendimento":
        return "Não há atendimento neste dia.";
      case "lotado":
        return "Horários esgotados para esta data.";
      default:
        return null;
    }
  }
}
