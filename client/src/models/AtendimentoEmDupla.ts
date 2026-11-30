import type { Agendamento, AgendaSemanal, BlocoDaAgenda } from "../services/types";
import { HorarioMarcado } from "./HorarioMarcado";

/**
 * Agendamento como o painel mostra: quem veio em dupla aparece como um atendimento só.
 * `dupla` traz as duas pessoas (na ordem de atendimento); valor, duração e serviços já vêm
 * somados. O id é o da primeira pessoa: o servidor aplica as ações (etapa, cancelar,
 * remarcar, pagamento) às duas.
 */
export type AtendimentoDoPainel = Agendamento & { dupla?: Agendamento[] };

export class AtendimentoEmDupla {
  /** Junta as pessoas do mesmo grupo num atendimento só (as sozinhas ficam como estão). */
  public static juntar(lista: Agendamento[]): AtendimentoDoPainel[] {
    const porGrupo = new Map<number, Agendamento[]>();
    for (const agendamento of lista) {
      if (agendamento.grupoId) {
        const membros = porGrupo.get(agendamento.grupoId) ?? [];
        membros.push(agendamento);
        porGrupo.set(agendamento.grupoId, membros);
      }
    }

    const juntados = new Set<number>();
    const resultado: AtendimentoDoPainel[] = [];
    for (const agendamento of lista) {
      const membros = agendamento.grupoId ? porGrupo.get(agendamento.grupoId)! : [];
      if (membros.length < 2) {
        resultado.push(agendamento);
        continue;
      }
      if (juntados.has(agendamento.grupoId!)) {
        continue;
      }
      juntados.add(agendamento.grupoId!);
      resultado.push(AtendimentoEmDupla.unir(membros));
    }
    return resultado;
  }

  private static unir(membros: Agendamento[]): AtendimentoDoPainel {
    const dupla = [...membros].sort((a, b) =>
      HorarioMarcado.de(a).compararCom(HorarioMarcado.de(b))
    );
    const primeiro = dupla[0];
    return {
      ...primeiro,
      tratamentos: dupla.flatMap((membro) => membro.tratamentos),
      valorTotal: dupla.reduce((total, membro) => total + membro.valorTotal, 0),
      duracaoTotalMinutos: dupla.reduce((total, membro) => total + membro.duracaoTotalMinutos, 0),
      dupla,
    };
  }

  /**
   * Agenda da semana com a dupla num quadrado só: os blocos seguidos do mesmo grupo viram
   * um bloco com a soma das faixas.
   */
  public static juntarNaAgenda(agenda: AgendaSemanal): AgendaSemanal {
    return {
      ...agenda,
      dias: agenda.dias.map((dia) => ({ ...dia, blocos: AtendimentoEmDupla.juntarBlocos(dia.blocos) })),
    };
  }

  private static juntarBlocos(blocos: BlocoDaAgenda[]): BlocoDaAgenda[] {
    const resultado: BlocoDaAgenda[] = [];
    for (const bloco of blocos) {
      const anterior = resultado[resultado.length - 1];
      const grupo = bloco.agendamento?.grupoId;
      const anteriorDoGrupo =
        anterior?.tipo === "agendamento" && grupo && anterior.agendamento?.grupoId === grupo;
      if (bloco.tipo === "agendamento" && bloco.agendamento && anteriorDoGrupo) {
        const membros = (anterior.agendamento as AtendimentoDoPainel).dupla ?? [anterior.agendamento!];
        resultado[resultado.length - 1] = {
          ...anterior,
          slots: anterior.slots + bloco.slots,
          agendamento: AtendimentoEmDupla.unir([...membros, bloco.agendamento]),
        };
      } else {
        resultado.push(bloco);
      }
    }
    return resultado;
  }

  /** "Maria e Ana" (ou só o nome, quando vem sozinha). */
  public static nomes(atendimento: AtendimentoDoPainel): string {
    return (atendimento.dupla ?? [atendimento]).map((membro) => membro.cliente.nome).join(" e ");
  }

  /** Os ids de todas as pessoas do atendimento (para atualizar a lista depois de uma ação). */
  public static ids(atendimento: AtendimentoDoPainel): number[] {
    return (atendimento.dupla ?? [atendimento]).map((membro) => membro.id);
  }
}
