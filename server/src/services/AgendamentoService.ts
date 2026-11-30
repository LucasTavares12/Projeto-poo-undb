import { Pessoa } from "../module/Pessoa";
import { DuracaoDoAtendimento } from "../module/DuracaoDoAtendimento";
import { Agendamento } from "../module/Agendamento";
import { Cliente } from "../module/Cliente";
import { Tratamento } from "../module/Tratamento";
import { Horario } from "../module/Horario";
import { StatusAgendamento } from "../module/StatusAgendamento";
import { RelogioClinica } from "../module/RelogioClinica";
import { TipoMensagem } from "../module/TipoMensagem";
import { ClienteRepository } from "../repositories/ClienteRepository";
import { ProfissionalRepository } from "../repositories/ProfissionalRepository";
import { TratamentoRepository } from "../repositories/TratamentoRepository";
import { AgendamentoRepository } from "../repositories/AgendamentoRepository";
import { TravaDaAgenda } from "../repositories/TravaDaAgenda";
import { DisponibilidadeService } from "./DisponibilidadeService";
import { DataAgenda } from "../module/DataAgenda";
import { AntecedenciaMinima } from "../module/AntecedenciaMinima";
import { Telefone } from "../module/Telefone";
import { ErroNaoEncontrado } from "../erros/ErroNaoEncontrado";
import { Notificacao } from "../module/Notificacao";
import type { Notificador } from "./Notificador";
import { NotificadorNoPainel } from "./NotificadorNoPainel";
import { OrigemDaAcao } from "../module/OrigemDaAcao";
import { PerfilDeAcesso } from "../module/PerfilDeAcesso";
import { ErroDeValidacao } from "../erros/ErroDeValidacao";
import { FormaDePagamento } from "../module/FormaDePagamento";

export interface DadosNovoAgendamento {
  /** Quem vai ser atendido. */
  clienteNome: string;
  /** Contato (WhatsApp) de quem marcou: o da própria pessoa ou o de quem marcou para ela. */
  clienteTelefone: string;
  /** Quem marcou, quando é para outra pessoa (vazio/ausente = a própria pessoa marcou). */
  responsavelNome?: string | null;
  profissionalId: number;
  tratamentoIds: number[];
  data: Date;
  horarioInicio: Horario;
  /** Como o cliente pretende pagar. Obrigatória pela página do cliente; opcional no painel. */
  formaDePagamento?: FormaDePagamento | null;
  /**
   * Segunda pessoa que vem junto (ex: duas amigas). É atendida logo depois da primeira,
   * com os próprios serviços, e fica no mesmo telefone de quem marcou.
   */
  acompanhante?: DadosDoAcompanhante | null;
}

export interface DadosDoAcompanhante {
  nome: string;
  tratamentoIds: number[];
}

/**
 * Orquestra a criação e o andamento dos agendamentos, aplicando as regras
 * de negócio (disponibilidade real, múltiplos tratamentos, Kanban) por
 * cima dos repositórios, que só sabem ler/gravar no banco.
 */
export class AgendamentoService {
  private readonly clienteRepo = new ClienteRepository();
  private readonly profissionalRepo = new ProfissionalRepository();
  private readonly tratamentoRepo = new TratamentoRepository();
  private readonly agendamentoRepo = new AgendamentoRepository();
  private readonly disponibilidadeService = new DisponibilidadeService();
  /** Um agendamento/remarcação por vez na agenda de cada profissional (evita horário duplicado). */
  private readonly trava = new TravaDaAgenda();
  /** Para onde vão os avisos de novo/remarcado/cancelado (hoje: o sino do painel). */
  private readonly notificador: Notificador;

  constructor(notificador: Notificador = new NotificadorNoPainel()) {
    this.notificador = notificador;
  }

  /**
   * Cria um agendamento (pela página do cliente ou pelo "Novo agendamento" do painel):
   * só aceita horários livres na agenda liberada do profissional.
   */
  public async criar(
    dados: DadosNovoAgendamento,
    peloCliente = false,
    autorId: number | null = null
  ): Promise<Agendamento> {
    const novo = await this.montarNovoAgendamento(dados);
    const acompanhante = await this.montarAcompanhante(dados, novo);
    // As duas pessoas são atendidas em sequência: o horário precisa caber as duas.
    const slotsNecessarios =
      novo.getQuantidadeSlots() + (acompanhante?.getQuantidadeSlots() ?? 0);

    if (peloCliente && !novo.getFormaDePagamento()) {
      throw new ErroDeValidacao("Escolha a forma de pagamento.");
    }
    if (peloCliente && !AntecedenciaMinima.permite(dados.data, dados.horarioInicio)) {
      throw new ErroDeValidacao(AntecedenciaMinima.mensagemParaAgendar());
    }

    // Conferir se está livre e gravar acontecem juntos, com a agenda travada: dois pedidos
    // ao mesmo tempo para o mesmo horário não passam os dois.
    const salvo = await this.trava.executar(dados.profissionalId, async () => {
      // Mensagem própria para o dia fechado: "horário ocupado" confundiria o cliente.
      if (await this.disponibilidadeService.estaBloqueado(dados.profissionalId, dados.data)) {
        throw new ErroDeValidacao(
          `${novo.getProfissional().getNome()} não atende nessa data. Escolha outro dia.`
        );
      }

      const horariosDisponiveis = await this.disponibilidadeService.listarHorariosDisponiveis(
        dados.profissionalId,
        dados.data,
        slotsNecessarios,
        { exigirAntecedencia: peloCliente }
      );
      const horarioAindaDisponivel = horariosDisponiveis.some((horario) =>
        horario.equals(dados.horarioInicio)
      );
      if (!horarioAindaDisponivel) {
        throw new ErroDeValidacao(
          acompanhante
            ? "Não há tempo livre para atender as duas pessoas a partir desse horário. Escolha outro horário."
            : "Esse horário não está mais disponível. Escolha outro horário."
        );
      }

      const primeiro = await this.salvarComCliente(novo);
      if (!acompanhante) {
        return [primeiro];
      }
      // Grupo = id do primeiro agendamento. Se o segundo falhar, o primeiro sai também.
      const grupoId = primeiro.getId()!;
      try {
        acompanhante.definirGrupo(grupoId);
        const segundo = await this.salvarComCliente(acompanhante);
        await this.agendamentoRepo.definirGrupo([grupoId], grupoId);
        return [primeiro, segundo];
      } catch (erro) {
        await this.agendamentoRepo.deletar(grupoId);
        throw erro;
      }
    });

    for (const agendamento of salvo) {
      await this.avisar(
        Notificacao.novoAgendamento(agendamento, this.origem(peloCliente), autorId)
      );
    }
    // Relido do banco para já vir com "vem junto com" preenchido.
    return (await this.agendamentoRepo.buscarPorId(salvo[0].getId()!)) ?? salvo[0];
  }

  /**
   * Monta o agendamento da segunda pessoa (null = vem sozinha): começa quando o da primeira
   * termina, no mesmo telefone, marcado por quem fez o agendamento.
   */
  private async montarAcompanhante(
    dados: DadosNovoAgendamento,
    primeiro: Agendamento
  ): Promise<Agendamento | null> {
    if (!dados.acompanhante) {
      return null;
    }
    const nome = String(dados.acompanhante.nome ?? "").trim();
    if (!nome) {
      throw new ErroDeValidacao("Informe o nome da pessoa que vem junto.");
    }
    if (Pessoa.normalizarNome(nome) === Pessoa.normalizarNome(primeiro.getCliente().getNome())) {
      throw new ErroDeValidacao("A pessoa que vem junto precisa ter um nome diferente.");
    }
    if (dados.acompanhante.tratamentoIds.length === 0) {
      throw new ErroDeValidacao(`Escolha os serviços de ${nome}.`);
    }
    const quemMarcou = dados.responsavelNome?.trim() || primeiro.getCliente().getNome();
    return this.montarNovoAgendamento({
      ...dados,
      clienteNome: nome,
      responsavelNome: quemMarcou,
      tratamentoIds: dados.acompanhante.tratamentoIds,
      horarioInicio: dados.horarioInicio.somarSlots(primeiro.getQuantidadeSlots()),
      acompanhante: null,
    });
  }

  /** Valida os dados e monta o agendamento (ainda sem salvar nada no banco). */
  private async montarNovoAgendamento(dados: DadosNovoAgendamento): Promise<Agendamento> {
    // A própria entidade valida nome e telefone (DDD + número).
    const cliente = Cliente.novo(dados.clienteNome, dados.clienteTelefone);
    if (dados.tratamentoIds.length === 0) {
      throw new ErroDeValidacao("Selecione ao menos um tratamento.");
    }
    if (Number.isNaN(dados.data.getTime())) {
      throw new ErroDeValidacao("Data inválida.");
    }

    const profissional = await this.profissionalRepo.buscarPorId(dados.profissionalId);
    if (!profissional) {
      throw new ErroNaoEncontrado("Profissional não encontrado.");
    }

    const tratamentos = await this.buscarTratamentos(dados.tratamentoIds);
    const deOutroProfissional = tratamentos.find(
      (tratamento) => !tratamento.ehRealizadoPor(dados.profissionalId)
    );
    if (deOutroProfissional) {
      throw new ErroDeValidacao(
        `O tratamento "${deOutroProfissional.getNome()}" não é realizado por ${profissional.getNome()}.`
      );
    }

    const agendamento = new Agendamento(
      cliente,
      profissional,
      tratamentos,
      dados.data,
      dados.horarioInicio
    );
    agendamento.definirResponsavel(dados.responsavelNome);
    agendamento.definirFormaDePagamento(dados.formaDePagamento ?? null);
    return agendamento;
  }

  /**
   * Grava o agendamento ligado ao cliente: reaproveita quem já tem o mesmo telefone e nome
   * (a mesma pessoa voltando) ou cadastra a pessoa nova.
   */
  private async salvarComCliente(novo: Agendamento): Promise<Agendamento> {
    const cliente = await this.clienteRepo.buscarOuSalvar(novo.getCliente());
    const agendamento = new Agendamento(
      cliente,
      novo.getProfissional(),
      novo.getTratamentos(),
      novo.getData(),
      novo.getHorarioInicio()
    );
    agendamento.definirResponsavel(novo.getResponsavelNome());
    agendamento.definirFormaDePagamento(novo.getFormaDePagamento());
    agendamento.definirGrupo(novo.getGrupoId());
    return this.agendamentoRepo.salvar(agendamento);
  }

  /**
   * Agendamentos do Kanban (os arquivados ficam de fora).
   * `profissionalId` null = todos (acesso total); com valor, só os daquele profissional.
   */
  public async listarTodos(profissionalId: number | null = null): Promise<Agendamento[]> {
    await this.arrumarQuadro();
    return profissionalId === null
      ? this.agendamentoRepo.listarNoQuadro()
      : this.agendamentoRepo.listarNoQuadroPorProfissional(profissionalId);
  }

  /** Quantas vezes cada cliente já faltou (chave = id do cliente), para os cards do Kanban. */
  public faltasPorCliente(): Promise<Map<number, number>> {
    return this.agendamentoRepo.contarFaltasPorCliente();
  }

  /** Painel: muda a forma de pagamento (ex: o cliente mudou de ideia na hora de pagar). */
  public async alterarFormaDePagamento(
    id: number,
    forma: FormaDePagamento | null,
    profissionalDoUsuario: number | null = null
  ): Promise<Agendamento> {
    const agendamento = await this.buscarVisivel(id, profissionalDoUsuario);
    // Em dupla, o pagamento é um só: vale para as duas pessoas.
    for (const membro of await this.todosDoGrupo(agendamento)) {
      membro.definirFormaDePagamento(forma);
      await this.agendamentoRepo.salvarFormaDePagamento(membro);
    }
    agendamento.definirFormaDePagamento(forma);
    return agendamento;
  }

  /**
   * Finaliza sozinho o que o profissional esqueceu de mover: agendamentos com a data
   * marcada há `Agendamento.DIAS_PARA_FINALIZAR_SOZINHO` dias ou mais. Roda sempre que o
   * Kanban ou um relatório é carregado. Devolve quantos foram finalizados.
   */
  public finalizarAtrasados(): Promise<number> {
    return this.agendamentoRepo.finalizarAtrasados(Agendamento.DIAS_PARA_FINALIZAR_SOZINHO);
  }

  /**
   * Manutenção que roda toda vez que o Kanban carrega: finaliza o que ficou esquecido e
   * tira do quadro os finalizados há `Agendamento.DIAS_PARA_OCULTAR_FINALIZADO` dias ou mais
   * (vão para "Mostrar ocultos" e continuam nos relatórios). Nessa ordem: quem acabou de ser
   * finalizado sozinho ainda aparece em "Finalizados" pelos próximos dias.
   */
  private async arrumarQuadro(): Promise<void> {
    await this.finalizarAtrasados();
    await this.agendamentoRepo.ocultarFinalizadosAntigos(Agendamento.DIAS_PARA_OCULTAR_FINALIZADO);
  }

  /**
   * Botão "Limpar" da coluna "Finalizados": tira do Kanban os atendimentos já finalizados
   * que o usuário enxerga. Eles continuam no banco e nos relatórios. Devolve quantos saíram.
   */
  public async arquivarFinalizados(profissionalDoUsuario: number | null = null): Promise<number> {
    const noQuadro = await this.listarTodos(profissionalDoUsuario);
    const finalizados = noQuadro.filter((agendamento) => agendamento.podeSerArquivado());

    finalizados.forEach((agendamento) => agendamento.arquivar());
    await this.agendamentoRepo.salvarArquivamento(finalizados);
    return finalizados.length;
  }

  /** Quantos agendamentos o usuário tem fora do Kanban (para mostrar o botão de trazer de volta). */
  public async contarArquivados(profissionalDoUsuario: number | null = null): Promise<number> {
    // O Kanban pede a lista e a contagem juntas: a contagem já considera os que saíram sozinhos.
    await this.arrumarQuadro();
    return this.agendamentoRepo.contarArquivados(profissionalDoUsuario);
  }

  /**
   * Botão "Mostrar ocultos" da coluna "Finalizados": devolve ao Kanban tudo o que o
   * usuário tinha limpado da tela. Devolve quantos voltaram.
   */
  public async restaurarArquivados(profissionalDoUsuario: number | null = null): Promise<number> {
    const arquivados = await this.agendamentoRepo.listarArquivados(profissionalDoUsuario);

    arquivados.forEach((agendamento) => agendamento.desarquivar());
    await this.agendamentoRepo.salvarArquivamento(arquivados);
    return arquivados.length;
  }

  /** Usado pela tela do cliente pra saber quais horários mostrar como clicáveis. */
  public async listarHorariosDisponiveis(
    profissionalId: number,
    data: Date,
    tratamentoIds: number[],
    peloCliente = false,
    acompanhanteTratamentoIds: number[] = []
  ): Promise<Horario[]> {
    const quantidadeSlots = await this.slotsDaConsulta(tratamentoIds, acompanhanteTratamentoIds);
    return this.disponibilidadeService.listarHorariosDisponiveis(
      profissionalId,
      data,
      quantidadeSlots,
      { exigirAntecedencia: peloCliente }
    );
  }

  /**
   * Slots seguidos que a consulta de horários precisa: os serviços da pessoa e, se vier
   * mais alguém junto, os dela em seguida. Sem serviço escolhido ("Ver horários"), 30min.
   */
  private async slotsDaConsulta(
    tratamentoIds: number[],
    acompanhanteTratamentoIds: number[]
  ): Promise<number> {
    const [tratamentos, doAcompanhante] = await Promise.all([
      this.buscarTratamentos(tratamentoIds),
      this.buscarTratamentos(acompanhanteTratamentoIds),
    ]);
    return Math.max(1, this.somarSlots(tratamentos)) + this.somarSlots(doAcompanhante);
  }

  /** Até quantos dias à frente a lista de datas do cliente consulta de uma vez. */
  public static readonly MAXIMO_DIAS_CONSULTADOS = 90;

  /**
   * Lista de datas da página do cliente: quantos horários livres cada dia tem, a partir de
   * hoje, para os tratamentos escolhidos. Dia com 0 aparece como "sem horários" (ou fechado).
   */
  public async contarHorariosPorDia(
    profissionalId: number,
    tratamentoIds: number[],
    dias: number,
    peloCliente = false,
    acompanhanteTratamentoIds: number[] = []
  ): Promise<{ data: string; horarios: number }[]> {
    const quantidadeSlots = await this.slotsDaConsulta(tratamentoIds, acompanhanteTratamentoIds);
    const hoje = DataAgenda.ler(RelogioClinica.hoje());
    const total = Math.min(Math.max(1, dias), AgendamentoService.MAXIMO_DIAS_CONSULTADOS);
    const datas = Array.from(
      { length: total },
      (_, indice) => new Date(hoje.getTime() + indice * 24 * 60 * 60 * 1000)
    );
    return Promise.all(
      datas.map(async (data) => ({
        data: DataAgenda.paraTexto(data),
        horarios: (
          await this.disponibilidadeService.listarHorariosDisponiveis(
            profissionalId,
            data,
            quantidadeSlots,
            { exigirAntecedencia: peloCliente }
          )
        ).length,
      }))
    );
  }

  /** Usado pelo painel Kanban do admin ao arrastar um card para outra coluna. */
  public async moverStatus(
    id: number,
    novoStatus: StatusAgendamento,
    profissionalDoUsuario: number | null = null
  ): Promise<Agendamento> {
    const agendamento = await this.buscarVisivel(id, profissionalDoUsuario);

    // Atendimento em dupla anda junto no Kanban: as duas pessoas mudam de etapa.
    for (const membro of await this.todosDoGrupo(agendamento)) {
      membro.moverPara(novoStatus);
      await this.agendamentoRepo.salvarStatus(membro);
    }
    agendamento.moverPara(novoStatus);
    return agendamento;
  }

  /**
   * Cancela (apaga) um agendamento que ainda não foi atendido. Os horários que
   * ele ocupava voltam a aparecer livres, já que a disponibilidade é calculada
   * a partir dos agendamentos existentes.
   */
  public async cancelar(
    id: number,
    profissionalDoUsuario: number | null = null,
    autorId: number | null = null
  ): Promise<void> {
    const agendamento = await this.buscarVisivel(id, profissionalDoUsuario);
    if (!agendamento.podeSerCancelado()) {
      throw new ErroDeValidacao(
        "Só é possível cancelar agendamentos que ainda não começaram a ser atendidos."
      );
    }

    // Atendimento em dupla: cancela as duas pessoas.
    for (const membro of await this.grupoDe(agendamento)) {
      await this.agendamentoRepo.deletar(membro.getId()!);
      await this.avisar(Notificacao.cancelado(membro, OrigemDaAcao.EQUIPE, autorId));
    }
  }

  /**
   * Página do cliente: agendamentos que ainda dá para cancelar, encontrados pelo telefone
   * informado na hora de agendar. Vêm os de todas as pessoas do telefone: quem marcou para
   * outra pessoa (a mãe para a filha) também gerencia esses horários.
   */
  public async listarDoCliente(telefone: string): Promise<Agendamento[]> {
    const agendamentos = await this.agendamentoRepo.listarAgendadosPorTelefone(
      this.lerTelefone(telefone)
    );
    return agendamentos.filter((agendamento) => agendamento.podeSerCancelado());
  }

  /**
   * Cancelamento feito pelo próprio cliente: só vale para um agendamento do telefone
   * informado e que ainda não começou a ser atendido. O horário volta a ficar livre.
   */
  public async cancelarPeloCliente(id: number, telefone: string): Promise<void> {
    const agendamento = await this.buscarDoCliente(id, telefone);
    if (!agendamento.podeSerCancelado()) {
      throw new ErroDeValidacao(
        "Este agendamento já está em atendimento ou foi finalizado e não pode mais ser cancelado."
      );
    }
    // Pessoas que vêm juntas cancelam juntas.
    const grupo = await this.grupoDe(agendamento);
    if (grupo.some((membro) => !membro.podeSerAlteradoPeloCliente())) {
      throw new ErroDeValidacao(AntecedenciaMinima.mensagemParaAlterar());
    }

    for (const membro of grupo) {
      await this.agendamentoRepo.deletar(membro.getId()!);
      await this.avisar(Notificacao.cancelado(membro, OrigemDaAcao.CLIENTE, null));
    }
  }

  /**
   * Botões de WhatsApp do Kanban: anota que o lembrete (agendados) ou o agradecimento
   * (finalizados) foi mandado, para a equipe saber o que já foi feito.
   */
  public async registrarMensagem(
    id: number,
    tipo: TipoMensagem,
    profissionalDoUsuario: number | null = null
  ): Promise<Agendamento> {
    const agendamento = await this.buscarVisivel(id, profissionalDoUsuario);
    agendamento.registrarMensagem(tipo);
    await this.agendamentoRepo.salvarMensagensEnviadas(agendamento);
    return agendamento;
  }

  /** Painel: horários livres para mudar o agendamento para a `data` escolhida. */
  public async horariosParaRemarcar(
    id: number,
    data: Date,
    profissionalDoUsuario: number | null = null
  ): Promise<Horario[]> {
    const agendamento = await this.buscarVisivel(id, profissionalDoUsuario);
    return this.horariosLivresParaRemarcar(await this.grupoDe(agendamento), data, false);
  }

  /** Página do cliente: o mesmo, confirmando pelo telefone usado ao agendar. */
  public async horariosParaRemarcarDoCliente(
    id: number,
    telefone: string,
    data: Date
  ): Promise<Horario[]> {
    const agendamento = await this.buscarDoCliente(id, telefone);
    return this.horariosLivresParaRemarcar(await this.grupoDe(agendamento), data, true);
  }

  /** Painel: muda o dia/horário de um agendamento (botão "Remarcar" do Kanban). */
  public async remarcar(
    id: number,
    data: Date,
    horario: Horario,
    profissionalDoUsuario: number | null = null,
    autorId: number | null = null
  ): Promise<Agendamento> {
    // Atendimento em dupla é remarcado junto, uma pessoa depois da outra.
    const agendamento = await this.buscarVisivel(id, profissionalDoUsuario);
    return this.aplicarRemarcacao(await this.grupoDe(agendamento), data, horario, false, autorId);
  }

  /**
   * Página do cliente: a pessoa remarca o próprio agendamento, confirmando pelo telefone,
   * sem precisar cancelar e agendar de novo (e sem correr o risco de perder a vaga).
   */
  public async remarcarPeloCliente(
    id: number,
    telefone: string,
    data: Date,
    horario: Horario
  ): Promise<Agendamento> {
    // Pelo site, pessoas que vêm juntas são remarcadas juntas, em sequência.
    const agendamento = await this.buscarDoCliente(id, telefone);
    return this.aplicarRemarcacao(await this.grupoDe(agendamento), data, horario, true, null);
  }

  /** Todas as pessoas do grupo (em qualquer etapa); quem vem sozinha = só ela. */
  private async todosDoGrupo(agendamento: Agendamento): Promise<Agendamento[]> {
    const grupoId = agendamento.getGrupoId();
    return grupoId === null ? [agendamento] : this.agendamentoRepo.listarDoGrupo(grupoId);
  }

  /**
   * Pessoas que vêm juntas (mesmo grupo), na ordem de atendimento, que ainda dá para mudar.
   * Quem vem sozinha = só ela.
   */
  private async grupoDe(agendamento: Agendamento): Promise<Agendamento[]> {
    const grupoId = agendamento.getGrupoId();
    if (grupoId === null) {
      return [agendamento];
    }
    const grupo = (await this.agendamentoRepo.listarDoGrupo(grupoId)).filter((membro) =>
      membro.podeSerCancelado()
    );
    return grupo.some((membro) => membro.getId() === agendamento.getId()) ? grupo : [agendamento];
  }

  /**
   * Horários em que o grupo (uma pessoa, ou as que vêm juntas) pode passar a começar na
   * `data`: a agenda liberada do profissional, sem folga/feriado, sem esbarrar em outros
   * agendamentos e com espaço para todos os tratamentos de todas, uma depois da outra.
   * Os horários que elas já ocupam contam como livres para elas mesmas.
   */
  private async horariosLivresParaRemarcar(
    grupo: Agendamento[],
    data: Date,
    peloCliente: boolean
  ): Promise<Horario[]> {
    const primeiro = grupo[0];
    if (grupo.some((membro) => !membro.podeSerRemarcado())) {
      throw new ErroDeValidacao(
        "Este agendamento já está em atendimento ou foi finalizado e não pode mais ser remarcado."
      );
    }
    // Pelo site, o horário atual também precisa estar a mais de 2h para poder mudar.
    if (peloCliente && grupo.some((membro) => !membro.podeSerAlteradoPeloCliente())) {
      throw new ErroDeValidacao(AntecedenciaMinima.mensagemParaAlterar());
    }
    if (DataAgenda.paraTexto(data) < RelogioClinica.hoje()) {
      throw new ErroDeValidacao("Escolha uma data a partir de hoje.");
    }

    const horarios = await this.disponibilidadeService.listarHorariosDisponiveis(
      primeiro.getProfissional().getId()!,
      data,
      grupo.reduce((total, membro) => total + membro.getQuantidadeSlots(), 0),
      {
        ignorarAgendamentoId: grupo.map((membro) => membro.getId()!),
        exigirAntecedencia: peloCliente,
      }
    );
    // O horário atual não é opção: remarcar para ele não mudaria nada.
    return horarios.filter((horario) => !primeiro.estaMarcadoEm(data, horario));
  }

  /**
   * Muda o dia/horário do grupo: a primeira pessoa começa em `horario` e cada uma das
   * seguintes logo que a anterior termina. Devolve o agendamento da primeira.
   */
  private async aplicarRemarcacao(
    grupo: Agendamento[],
    data: Date,
    horario: Horario,
    peloCliente: boolean,
    autorId: number | null
  ): Promise<Agendamento> {
    const primeiro = grupo[0];
    if (primeiro.estaMarcadoEm(data, horario)) {
      throw new ErroDeValidacao("O agendamento já está marcado nesse dia e horário.");
    }
    if (peloCliente && grupo.some((membro) => !membro.podeSerAlteradoPeloCliente())) {
      throw new ErroDeValidacao(AntecedenciaMinima.mensagemParaAlterar());
    }
    if (peloCliente && !AntecedenciaMinima.permite(data, horario)) {
      throw new ErroDeValidacao(AntecedenciaMinima.mensagemParaAgendar());
    }

    const profissional = primeiro.getProfissional();
    const anteriores = grupo.map((membro) => ({
      data: membro.getData(),
      horario: membro.getHorarioInicio(),
    }));

    // Mesma trava do agendamento novo: conferir e gravar sem ninguém ocupar o horário no meio.
    await this.trava.executar(profissional.getId()!, async () => {
      if (await this.disponibilidadeService.estaBloqueado(profissional.getId()!, data)) {
        throw new ErroDeValidacao(
          `${profissional.getNome()} não atende nessa data. Escolha outro dia.`
        );
      }

      const livres = await this.horariosLivresParaRemarcar(grupo, data, peloCliente);
      if (!livres.some((livre) => livre.equals(horario))) {
        throw new ErroDeValidacao("Esse horário não está disponível. Escolha outro horário.");
      }

      // Uma depois da outra: cada pessoa começa quando a anterior termina.
      let inicio = horario;
      for (const membro of grupo) {
        if (!membro.estaMarcadoEm(data, inicio)) {
          membro.remarcar(data, inicio);
          await this.agendamentoRepo.atualizarDataHorario(membro);
        }
        inicio = inicio.somarSlots(membro.getQuantidadeSlots());
      }
    });
    for (const [indice, membro] of grupo.entries()) {
      await this.avisar(
        Notificacao.remarcado(
          membro,
          anteriores[indice].data,
          anteriores[indice].horario,
          this.origem(peloCliente),
          autorId
        )
      );
    }
    return primeiro;
  }

  private origem(peloCliente: boolean): OrigemDaAcao {
    return peloCliente ? OrigemDaAcao.CLIENTE : OrigemDaAcao.EQUIPE;
  }

  /** O aviso nunca atrapalha o agendamento: se falhar, fica só registrado no log. */
  private async avisar(notificacao: Notificacao): Promise<void> {
    try {
      await this.notificador.notificar(notificacao);
    } catch (erro) {
      console.error("Não foi possível registrar a notificação:", erro);
    }
  }

  /**
   * Agendamento procurado pela página do cliente: só vale se foi feito com este telefone
   * (pela própria pessoa ou por quem marcou para ela). De outro telefone = inexistente.
   */
  private async buscarDoCliente(id: number, telefone: string): Promise<Agendamento> {
    const digitos = this.lerTelefone(telefone);
    const agendamento = await this.agendamentoRepo.buscarPorId(id);
    if (!agendamento || !agendamento.pertenceAoTelefone(digitos)) {
      throw new ErroNaoEncontrado("Agendamento não encontrado para este telefone.");
    }
    return agendamento;
  }

  /** Só os números do telefone, com DDD: 10 dígitos (fixo) ou 11 (celular). */
  private lerTelefone(telefone: string): string {
    return new Telefone(telefone).getDigitos();
  }

  /**
   * Busca um agendamento que o usuário logado pode ver: com `profissionalDoUsuario`,
   * agendamentos de outros profissionais são tratados como inexistentes.
   */
  private async buscarVisivel(
    id: number,
    profissionalDoUsuario: number | null
  ): Promise<Agendamento> {
    const agendamento = await this.agendamentoRepo.buscarPorId(id);
    const perfil = new PerfilDeAcesso(profissionalDoUsuario);
    if (!agendamento || !perfil.podeGerenciar(agendamento.getProfissional().getId() ?? null)) {
      throw new ErroNaoEncontrado("Agendamento não encontrado.");
    }
    return agendamento;
  }

  /** Quantos slots de 30min seguidos o conjunto de tratamentos ocupa na agenda. */
  /** Slots que os tratamentos ocupam juntos (regra de DuracaoDoAtendimento). */
  private somarSlots(tratamentos: Tratamento[]): number {
    return DuracaoDoAtendimento.calcular(
      tratamentos.map((tratamento) => tratamento.getQuantidadeSlots())
    );
  }

  private async buscarTratamentos(ids: number[]): Promise<Tratamento[]> {
    const tratamentos = await Promise.all(ids.map((id) => this.tratamentoRepo.buscarPorId(id)));

    const indiceNaoEncontrado = tratamentos.findIndex((tratamento) => tratamento === null);
    if (indiceNaoEncontrado !== -1) {
      throw new ErroNaoEncontrado(`Tratamento com id ${ids[indiceNaoEncontrado]} não encontrado.`);
    }

    return tratamentos as Tratamento[];
  }
}
