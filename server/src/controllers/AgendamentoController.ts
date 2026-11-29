import { Request, Response } from "express";
import { Controlador } from "./Controlador";
import { AgendamentoService } from "../services/AgendamentoService";
import type { DadosNovoAgendamento } from "../services/AgendamentoService";
import { Horario } from "../module/Horario";
import { StatusAgendamento } from "../module/StatusAgendamento";
import { TipoMensagem } from "../module/TipoMensagem";
import { SessaoDaRequisicao } from "../middlewares/SessaoDaRequisicao";
import { DataAgenda } from "../module/DataAgenda";
import { ErroDeValidacao } from "../erros/ErroDeValidacao";
import { FormaDePagamento } from "../module/FormaDePagamento";

export class AgendamentoController extends Controlador {
  private readonly servico = new AgendamentoService();

  /**
   * Kanban: todos os agendamentos, ou só os do profissional ligado ao usuário logado.
   * Cada um vem com quantas vezes o cliente já faltou (`faltasDoCliente`).
   */
  public async listar(req: Request, res: Response): Promise<void> {
    const [agendamentos, faltas] = await Promise.all([
      this.servico.listarTodos(SessaoDaRequisicao.profissionalId(res)),
      this.servico.faltasPorCliente(),
    ]);
    res.json(
      agendamentos.map((agendamento) => ({
        ...agendamento.toJSON(),
        faltasDoCliente: faltas.get(agendamento.getCliente().getId() ?? 0) ?? 0,
      }))
    );
  }

  /** Painel: muda a forma de pagamento ({ formaDePagamento: "PIX" | ... | null }). */
  public async alterarFormaDePagamento(req: Request, res: Response): Promise<void> {
    try {
      const agendamento = await this.servico.alterarFormaDePagamento(
        this.lerId(req.params.id),
        FormaDePagamento.lerOpcional(req.body?.formaDePagamento),
        SessaoDaRequisicao.profissionalId(res)
      );
      res.json(agendamento);
    } catch (erro) {
      this.responderErro(res, erro);
    }
  }

  /** Tela do cliente: quais horários aparecem como clicáveis para a data/tratamentos escolhidos. */
  public async disponibilidade(req: Request, res: Response): Promise<void> {
    try {
      const { profissionalId, data, tratamentoIds } = this.lerConsultaDeHorarios(req);
      const horarios = await this.servico.listarHorariosDisponiveis(
        profissionalId,
        data,
        tratamentoIds,
        !SessaoDaRequisicao.ehDaEquipe(res),
        this.lerTratamentosDoAcompanhante(req)
      );
      res.json(horarios);
    } catch (erro) {
      this.responderErro(res, erro);
    }
  }

  /** Quantos horários livres cada um dos próximos dias tem (?profissionalId&tratamentoIds&dias). */
  public async disponibilidadePorDia(req: Request, res: Response): Promise<void> {
    try {
      const profissionalId = this.lerId(req.query.profissionalId, "Escolha um profissional.");
      const tratamentoIds = this.lerIds(
        String(req.query.tratamentoIds || "")
          .split(",")
          .filter((valor) => valor.length > 0),
        "Tratamento inválido."
      );
      const dias = Number(req.query.dias) || 60;
      res.json(
        await this.servico.contarHorariosPorDia(
          profissionalId,
          tratamentoIds,
          dias,
          !SessaoDaRequisicao.ehDaEquipe(res),
          this.lerTratamentosDoAcompanhante(req)
        )
      );
    } catch (erro) {
      this.responderErro(res, erro);
    }
  }

  private lerConsultaDeHorarios(req: Request) {
    return {
      profissionalId: this.lerId(req.query.profissionalId, "Escolha um profissional."),
      data: DataAgenda.ler(req.query.data),
      tratamentoIds: this.lerIds(
        String(req.query.tratamentoIds || "")
          .split(",")
          .filter((valor) => valor.length > 0),
        "Tratamento inválido."
      ),
    };
  }

  /** Cliente finaliza o agendamento (escolheu profissional, tratamentos, data, horário, nome e telefone). */
  public async criar(req: Request, res: Response): Promise<void> {
    try {
      const agendamento = await this.servico.criar(
        this.lerDadosNovoAgendamento(req),
        !SessaoDaRequisicao.ehDaEquipe(res),
        SessaoDaRequisicao.autor(res)
      );
      res.status(201).json(agendamento);
    } catch (erro) {
      this.responderErro(res, erro);
    }
  }

  private lerDadosNovoAgendamento(req: Request): DadosNovoAgendamento {
    const {
      clienteNome,
      clienteTelefone,
      responsavelNome,
      profissionalId,
      tratamentoIds,
      data,
      horarioInicio,
      formaDePagamento,
      acompanhante,
    } = req.body ?? {};

    if (!data) {
      throw new ErroDeValidacao("Informe a data do agendamento.");
    }
    if (!horarioInicio) {
      throw new ErroDeValidacao("Informe o horário do agendamento.");
    }

    return {
      clienteNome,
      clienteTelefone,
      responsavelNome: typeof responsavelNome === "string" ? responsavelNome : null,
      profissionalId: this.lerId(profissionalId, "Escolha um profissional."),
      tratamentoIds: this.lerIds(tratamentoIds, "Tratamento inválido."),
      data: DataAgenda.ler(data),
      horarioInicio: new Horario(String(horarioInicio ?? "")),
      formaDePagamento: FormaDePagamento.lerOpcional(formaDePagamento),
      acompanhante:
        acompanhante && typeof acompanhante === "object"
          ? {
              nome: String(acompanhante.nome ?? ""),
              tratamentoIds: this.lerIds(acompanhante.tratamentoIds ?? [], "Tratamento inválido."),
            }
          : null,
    };
  }

  /** ?acompanhanteTratamentoIds=1,2: serviços de quem vem junto (vazio = vem sozinha). */
  private lerTratamentosDoAcompanhante(req: Request): number[] {
    return this.lerIds(
      String(req.query.acompanhanteTratamentoIds || "")
        .split(",")
        .filter((valor) => valor.length > 0),
      "Tratamento inválido."
    );
  }

  /** Página do cliente: agendamentos em aberto do telefone informado (?telefone=...). */
  public async listarDoCliente(req: Request, res: Response): Promise<void> {
    try {
      const agendamentos = await this.servico.listarDoCliente(String(req.query.telefone ?? ""));
      // Avisa a página se ainda dá para remarcar/cancelar pelo site (antecedência mínima).
      res.json(
        agendamentos.map((agendamento) => ({
          ...agendamento.toJSON(),
          podeAlterarPeloSite: agendamento.podeSerAlteradoPeloCliente(),
        }))
      );
    } catch (erro) {
      this.responderErro(res, erro);
    }
  }

  /** Página do cliente: a pessoa cancela o próprio agendamento, confirmando pelo telefone. */
  public async cancelarDoCliente(req: Request, res: Response): Promise<void> {
    try {
      await this.servico.cancelarPeloCliente(
        this.lerId(req.params.id),
        String(req.query.telefone ?? "")
      );
      res.status(204).send();
    } catch (erro) {
      this.responderErro(res, erro);
    }
  }

  /** Kanban: anota que o lembrete ou o agradecimento foi mandado pelo WhatsApp ({ tipo }). */
  public async registrarMensagem(req: Request, res: Response): Promise<void> {
    try {
      const agendamento = await this.servico.registrarMensagem(
        this.lerId(req.params.id),
        req.body?.tipo as TipoMensagem,
        SessaoDaRequisicao.profissionalId(res)
      );
      res.json(agendamento);
    } catch (erro) {
      this.responderErro(res, erro);
    }
  }

  /** Painel, janela "Remarcar": horários livres para o agendamento na data (?data=YYYY-MM-DD). */
  public async horariosParaRemarcar(req: Request, res: Response): Promise<void> {
    try {
      const horarios = await this.servico.horariosParaRemarcar(
        this.lerId(req.params.id),
        DataAgenda.ler(req.query.data, "Escolha uma data válida."),
        SessaoDaRequisicao.profissionalId(res)
      );
      res.json(horarios);
    } catch (erro) {
      this.responderErro(res, erro);
    }
  }

  /** Painel: grava o novo dia e horário ({ data, horarioInicio }). */
  public async remarcar(req: Request, res: Response): Promise<void> {
    try {
      const { data, horarioInicio } = this.lerNovoHorario(req);
      const agendamento = await this.servico.remarcar(
        this.lerId(req.params.id),
        data,
        horarioInicio,
        SessaoDaRequisicao.profissionalId(res),
        SessaoDaRequisicao.autor(res)
      );
      res.json(agendamento);
    } catch (erro) {
      this.responderErro(res, erro);
    }
  }

  /** Página do cliente: horários livres para remarcar (?telefone=...&data=YYYY-MM-DD). */
  public async horariosParaRemarcarDoCliente(req: Request, res: Response): Promise<void> {
    try {
      const horarios = await this.servico.horariosParaRemarcarDoCliente(
        this.lerId(req.params.id),
        String(req.query.telefone ?? ""),
        DataAgenda.ler(req.query.data, "Escolha uma data válida.")
      );
      res.json(horarios);
    } catch (erro) {
      this.responderErro(res, erro);
    }
  }

  /** Página do cliente: remarca o próprio agendamento, confirmando pelo telefone (?telefone=...). */
  public async remarcarDoCliente(req: Request, res: Response): Promise<void> {
    try {
      const { data, horarioInicio } = this.lerNovoHorario(req);
      const agendamento = await this.servico.remarcarPeloCliente(
        this.lerId(req.params.id),
        String(req.query.telefone ?? ""),
        data,
        horarioInicio
      );
      res.json(agendamento);
    } catch (erro) {
      this.responderErro(res, erro);
    }
  }

  private lerNovoHorario(req: Request) {
    const { data, horarioInicio } = req.body ?? {};
    if (!horarioInicio) {
      throw new ErroDeValidacao("Escolha o novo horário.");
    }
    return {
      data: DataAgenda.ler(data, "Escolha uma data válida."),
      horarioInicio: new Horario(String(horarioInicio)),
    };
  }

  /** Botão "Cancelar" dos cards da coluna "Agendados" no Kanban. */
  public async cancelar(req: Request, res: Response): Promise<void> {
    try {
      const id = this.lerId(req.params.id);
      await this.servico.cancelar(
        id,
        SessaoDaRequisicao.profissionalId(res),
        SessaoDaRequisicao.autor(res)
      );
      res.status(204).send();
    } catch (erro) {
      this.responderErro(res, erro);
    }
  }

  /** Botão "Limpar" da coluna "Finalizados": some do Kanban, mas continua nos relatórios. */
  public async arquivarFinalizados(req: Request, res: Response): Promise<void> {
    const arquivados = await this.servico.arquivarFinalizados(
      SessaoDaRequisicao.profissionalId(res)
    );
    res.json({ arquivados });
  }

  /** Quantos finalizados estão ocultos: o Kanban usa para mostrar o botão "Mostrar ocultos". */
  public async contarArquivados(req: Request, res: Response): Promise<void> {
    const quantidade = await this.servico.contarArquivados(SessaoDaRequisicao.profissionalId(res));
    res.json({ quantidade });
  }

  /** Botão "Mostrar ocultos" da coluna "Finalizados": traz de volta o que foi limpo. */
  public async restaurarArquivados(req: Request, res: Response): Promise<void> {
    const restaurados = await this.servico.restaurarArquivados(
      SessaoDaRequisicao.profissionalId(res)
    );
    res.json({ restaurados });
  }

  /** Admin arrasta o card no Kanban para outra coluna. */
  public async atualizarStatus(req: Request, res: Response): Promise<void> {
    try {
      const id = this.lerId(req.params.id);
      const status = req.body?.status as StatusAgendamento;
      const agendamento = await this.servico.moverStatus(
        id,
        status,
        SessaoDaRequisicao.profissionalId(res)
      );
      res.json(agendamento);
    } catch (erro) {
      this.responderErro(res, erro);
    }
  }
}
