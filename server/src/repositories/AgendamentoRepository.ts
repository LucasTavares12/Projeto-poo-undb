import { RowDataPacket, ResultSetHeader } from "mysql2";
import { Repositorio } from "./Repositorio";
import { Agendamento, PessoaQueVemJunto } from "../module/Agendamento";
import { Cliente } from "../module/Cliente";
import { Responsavel } from "../module/Responsavel";
import { Profissional } from "../module/Profissional";
import { Tratamento } from "../module/Tratamento";
import { TratamentoRepository } from "./TratamentoRepository";
import { Horario } from "../module/Horario";
import { StatusAgendamento } from "../module/StatusAgendamento";
import { DataAgenda } from "../module/DataAgenda";
import { FormaDePagamento } from "../module/FormaDePagamento";

interface LinhaAgendamentoBase extends RowDataPacket {
  id: number;
  data: string;
  hora_inicio: string;
  status: StatusAgendamento;
  arquivado: number; // TINYINT: 0 ou 1
  lembrete_enviado_em: Date | null;
  agradecimento_enviado_em: Date | null;
  finalizado_em: Date | null;
  responsavel_nome: string | null;
  forma_pagamento: string | null;
  grupo_id: number | null;
  cliente_id: number;
  cliente_nome: string;
  cliente_telefone: string;
  profissional_id: number;
  profissional_nome: string;
  profissional_telefone: string;
  especialidade: string;
}

interface LinhaQuemVemJunto extends RowDataPacket {
  id: number;
  nome: string;
  hora_inicio: string;
}

interface LinhaContagem extends RowDataPacket {
  total: number;
}

interface LinhaFaltasDoCliente extends RowDataPacket {
  cliente_id: number;
  faltas: number;
}

interface LinhaTratamento extends RowDataPacket {
  id: number;
  nome: string;
  descricao: string | null;
  valor: string;
  duracao_minutos: number;
  profissional_id?: number | null;
  valor_cartao_credito: string | null;
}

export class AgendamentoRepository extends Repositorio {
  private static readonly SELECT_BASE = `
    SELECT
      a.id, a.data, a.hora_inicio, a.status, a.arquivado,
      a.lembrete_enviado_em, a.agradecimento_enviado_em, a.finalizado_em, a.responsavel_nome,
      a.forma_pagamento, a.grupo_id,
      c.id AS cliente_id, c.nome AS cliente_nome, c.telefone AS cliente_telefone,
      p.id AS profissional_id, p.nome AS profissional_nome, p.telefone AS profissional_telefone, p.especialidade
    FROM agendamentos a
    JOIN clientes c ON c.id = a.cliente_id
    JOIN profissionais p ON p.id = a.profissional_id
`;

  // Telefone do cliente só com os números: "(98) 98877-6655" e "98988776655" são o mesmo.
  private static readonly TELEFONE_SO_DIGITOS =
    "REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(c.telefone, '(', ''), ')', ''), '-', ''), ' ', ''), '+', '')";

  // Sem a foto do tratamento: o agendamento não a usa e ela deixaria as listas pesadas.
  private static readonly SELECT_TRATAMENTOS_DO_AGENDAMENTO = `
    SELECT t.id, t.nome, t.descricao, t.valor, t.duracao_minutos, t.profissional_id,
           t.valor_cartao_credito
    FROM tratamentos t
    JOIN agendamento_tratamentos at ON at.tratamento_id = t.id
    WHERE at.agendamento_id = ?
`;

  // Bancos criados antes de existir o "Limpar finalizados": acrescenta a coluna.
  private static readonly ADICIONAR_ARQUIVADO = `
    ALTER TABLE agendamentos
      ADD COLUMN arquivado TINYINT(1) NOT NULL DEFAULT 0
  `;

  // Lembretes e agradecimentos de WhatsApp: quando cada um foi mandado ao cliente.
  private static readonly ADICIONAR_LEMBRETE = `
    ALTER TABLE agendamentos ADD COLUMN lembrete_enviado_em DATETIME NULL
  `;

  private static readonly ADICIONAR_AGRADECIMENTO = `
    ALTER TABLE agendamentos ADD COLUMN agradecimento_enviado_em DATETIME NULL
  `;

  // Desde quando o atendimento está finalizado no quadro (para sair sozinho depois de uns dias).
  private static readonly ADICIONAR_FINALIZADO_EM = `
    ALTER TABLE agendamentos ADD COLUMN finalizado_em DATETIME NULL
  `;

  // Quem marcou, quando o atendimento é para outra pessoa (null = a própria pessoa marcou).
  private static readonly ADICIONAR_RESPONSAVEL = `
    ALTER TABLE agendamentos ADD COLUMN responsavel_nome VARCHAR(150) NULL
  `;

  // Pessoas que vêm juntas: todos os agendamentos do grupo têm o id do primeiro (null = sozinha).
  private static readonly ADICIONAR_GRUPO = `
    ALTER TABLE agendamentos ADD COLUMN grupo_id INT NULL, ADD INDEX idx_agendamento_grupo (grupo_id)
  `;

  // Como o cliente pretende pagar (null = não informou).
  private static readonly ADICIONAR_FORMA_PAGAMENTO = `
    ALTER TABLE agendamentos ADD COLUMN forma_pagamento VARCHAR(20) NULL
  `;

  /**
   * A coluna `status` é um ENUM: bancos de antes das faltas não aceitam "FALTOU".
   * Redefinir o ENUM com os mesmos valores + o novo é seguro e pode rodar sempre.
   */
  private static readonly ACEITAR_FALTA = `
    ALTER TABLE agendamentos
      MODIFY status ENUM('AGENDADO', 'EM_ATENDIMENTO', 'FINALIZADO', 'FALTOU')
      NOT NULL DEFAULT 'AGENDADO'
  `;

  public async salvar(agendamento: Agendamento): Promise<Agendamento> {
    await this.garantirEstrutura();
    const [resultado] = await this.pool.query<ResultSetHeader>(
      `INSERT INTO agendamentos
         (cliente_id, profissional_id, data, hora_inicio, status, responsavel_nome,
          forma_pagamento, grupo_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        agendamento.getCliente().getId(),
        agendamento.getProfissional().getId(),
        DataAgenda.paraTexto(agendamento.getData()),
        agendamento.getHorarioInicio().toString(),
        agendamento.getStatus(),
        agendamento.getResponsavelNome(),
        agendamento.getFormaDePagamento()?.getCodigo() ?? null,
        agendamento.getGrupoId(),
      ]
    );

    const agendamentoId = resultado.insertId;
    await this.salvarTratamentos(agendamentoId, agendamento.getTratamentos());

    const criado = await this.buscarPorId(agendamentoId);
    if (!criado) {
      throw new Error("Falha ao recuperar o agendamento recém-criado.");
    }
    return criado;
  }

  /** Liga agendamentos já gravados num grupo (pessoas que vêm juntas). */
  public async definirGrupo(ids: number[], grupoId: number): Promise<void> {
    await this.garantirEstrutura();
    await this.pool.query("UPDATE agendamentos SET grupo_id = ? WHERE id IN (?)", [grupoId, ids]);
  }

  /** Todos os agendamentos de um grupo, na ordem em que as pessoas são atendidas. */
  public async listarDoGrupo(grupoId: number): Promise<Agendamento[]> {
    await this.garantirEstrutura();
    const [linhas] = await this.pool.query<LinhaAgendamentoBase[]>(
      `${AgendamentoRepository.SELECT_BASE} WHERE a.grupo_id = ? ORDER BY a.data, a.hora_inicio`,
      [grupoId]
    );
    return Promise.all(linhas.map((linha) => this.montarAgendamento(linha)));
  }

  public async buscarPorId(id: number): Promise<Agendamento | null> {
    await this.garantirEstrutura();
    const [linhas] = await this.pool.query<LinhaAgendamentoBase[]>(
      `${AgendamentoRepository.SELECT_BASE} WHERE a.id = ?`,
      [id]
    );
    return linhas.length > 0 ? await this.montarAgendamento(linhas[0]) : null;
  }

  /**
   * Quantas vezes cada cliente faltou (de todos os profissionais): o card do Kanban avisa
   * quem costuma faltar. Chave = id do cliente.
   */
  public async contarFaltasPorCliente(): Promise<Map<number, number>> {
    await this.garantirEstrutura();
    const [linhas] = await this.pool.query<LinhaFaltasDoCliente[]>(
      "SELECT cliente_id, COUNT(*) AS faltas FROM agendamentos WHERE status = ? GROUP BY cliente_id",
      [StatusAgendamento.FALTOU]
    );
    return new Map(linhas.map((linha) => [linha.cliente_id, Number(linha.faltas)]));
  }

  /** Kanban: tudo o que ainda está no quadro (os arquivados não aparecem). */
  public async listarNoQuadro(): Promise<Agendamento[]> {
    await this.garantirEstrutura();
    const [linhas] = await this.pool.query<LinhaAgendamentoBase[]>(
      `${AgendamentoRepository.SELECT_BASE} WHERE a.arquivado = 0 ORDER BY a.data, a.hora_inicio`
    );
    return Promise.all(linhas.map((linha) => this.montarAgendamento(linha)));
  }

  /** Kanban de um usuário ligado a um profissional: só os agendamentos dele. */
  public async listarNoQuadroPorProfissional(profissionalId: number): Promise<Agendamento[]> {
    await this.garantirEstrutura();
    const [linhas] = await this.pool.query<LinhaAgendamentoBase[]>(
      `${AgendamentoRepository.SELECT_BASE} WHERE a.arquivado = 0 AND a.profissional_id = ?
       ORDER BY a.data, a.hora_inicio`,
      [profissionalId]
    );
    return Promise.all(linhas.map((linha) => this.montarAgendamento(linha)));
  }

  /**
   * Agendamentos que foram limpos do Kanban. `profissionalId` null = de todos os
   * profissionais; com valor, só os daquele profissional.
   */
  public async listarArquivados(profissionalId: number | null): Promise<Agendamento[]> {
    await this.garantirEstrutura();
    const [linhas] = await this.pool.query<LinhaAgendamentoBase[]>(
      `${AgendamentoRepository.SELECT_BASE} WHERE a.arquivado = 1 AND (? IS NULL OR a.profissional_id = ?)
       ORDER BY a.data, a.hora_inicio`,
      [profissionalId, profissionalId]
    );
    return Promise.all(linhas.map((linha) => this.montarAgendamento(linha)));
  }

  /** Quantos agendamentos estão fora do Kanban (mesma regra de `listarArquivados`). */
  public async contarArquivados(profissionalId: number | null): Promise<number> {
    await this.garantirEstrutura();
    const [linhas] = await this.pool.query<LinhaContagem[]>(
      `SELECT COUNT(*) AS total FROM agendamentos
       WHERE arquivado = 1 AND (? IS NULL OR profissional_id = ?)`,
      [profissionalId, profissionalId]
    );
    return Number(linhas[0].total);
  }

  /**
   * Página do cliente ("Cancelar agendamento"): agendamentos ainda não atendidos, de hoje
   * em diante, feitos com este telefone. `digitos` = só os números do telefone; a máscara
   * gravada no banco ("(98) 98877-6655") é ignorada na comparação.
   */
  public async listarAgendadosPorTelefone(digitos: string): Promise<Agendamento[]> {
    await this.garantirEstrutura();
    const [linhas] = await this.pool.query<LinhaAgendamentoBase[]>(
      `${AgendamentoRepository.SELECT_BASE}
       WHERE a.status = ? AND a.arquivado = 0 AND a.data >= CURDATE()
         AND ${AgendamentoRepository.TELEFONE_SO_DIGITOS} = ?
       ORDER BY a.data, a.hora_inicio`,
      [StatusAgendamento.AGENDADO, digitos]
    );
    return Promise.all(linhas.map((linha) => this.montarAgendamento(linha)));
  }

  /**
   * Histórico dos clientes: todos os agendamentos, em qualquer etapa e também os limpos do
   * Kanban. `profissionalId` null = de todos os profissionais; `telefone` (só números) null =
   * de todos os clientes.
   */
  public async listarHistorico(
    profissionalId: number | null,
    telefone: string | null
  ): Promise<Agendamento[]> {
    await this.garantirEstrutura();
    const [linhas] = await this.pool.query<LinhaAgendamentoBase[]>(
      `${AgendamentoRepository.SELECT_BASE}
       WHERE (? IS NULL OR a.profissional_id = ?)
         AND (? IS NULL OR ${AgendamentoRepository.TELEFONE_SO_DIGITOS} = ?)
       ORDER BY a.data DESC, a.hora_inicio DESC`,
      [profissionalId, profissionalId, telefone, telefone]
    );
    return Promise.all(linhas.map((linha) => this.montarAgendamento(linha)));
  }

  /**
   * Visão de agenda: os agendamentos de um profissional entre duas datas ("YYYY-MM-DD",
   * inclusive), em qualquer etapa e também os limpos do Kanban (continuam ocupando o horário).
   */
  public async listarPorProfissionalEPeriodo(
    profissionalId: number,
    inicio: string,
    fim: string
  ): Promise<Agendamento[]> {
    await this.garantirEstrutura();
    const [linhas] = await this.pool.query<LinhaAgendamentoBase[]>(
      `${AgendamentoRepository.SELECT_BASE}
       WHERE a.profissional_id = ? AND a.data BETWEEN ? AND ?
       ORDER BY a.data, a.hora_inicio`,
      [profissionalId, inicio, fim]
    );
    return Promise.all(linhas.map((linha) => this.montarAgendamento(linha)));
  }

  /** Usado para calcular a disponibilidade: todos os agendamentos de um profissional em uma data. */
  public async listarPorProfissionalEData(
    profissionalId: number,
    data: Date
  ): Promise<Agendamento[]> {
    await this.garantirEstrutura();
    const [linhas] = await this.pool.query<LinhaAgendamentoBase[]>(
      `${AgendamentoRepository.SELECT_BASE} WHERE a.profissional_id = ? AND a.data = ? ORDER BY a.hora_inicio`,
      [profissionalId, DataAgenda.paraTexto(data)]
    );
    return Promise.all(linhas.map((linha) => this.montarAgendamento(linha)));
  }

  /**
   * Agendamentos entre duas datas, inclusive ("YYYY-MM-DD"). Usado nos relatórios:
   * inclui os arquivados, que saíram do Kanban mas continuam contando no faturamento.
   */
  public async listarPorPeriodo(inicio: string, fim: string): Promise<Agendamento[]> {
    await this.garantirEstrutura();
    const [linhas] = await this.pool.query<LinhaAgendamentoBase[]>(
      `${AgendamentoRepository.SELECT_BASE} WHERE a.data BETWEEN ? AND ? ORDER BY a.data, a.hora_inicio`,
      [inicio, fim]
    );
    return Promise.all(linhas.map((linha) => this.montarAgendamento(linha)));
  }

  /**
   * Agendamentos ainda não atendidos entre duas datas, inclusive ("YYYY-MM-DD").
   * `profissionalId` null = de todos os profissionais. Usado ao criar um bloqueio de agenda,
   * para avisar quem já estava marcado no período.
   */
  public async listarAgendadosNoPeriodo(
    profissionalId: number | null,
    inicio: string,
    fim: string
  ): Promise<Agendamento[]> {
    await this.garantirEstrutura();
    const [linhas] = await this.pool.query<LinhaAgendamentoBase[]>(
      `${AgendamentoRepository.SELECT_BASE}
       WHERE a.status = ? AND a.data BETWEEN ? AND ? AND (? IS NULL OR a.profissional_id = ?)
       ORDER BY a.data, a.hora_inicio`,
      [StatusAgendamento.AGENDADO, inicio, fim, profissionalId, profissionalId]
    );
    return Promise.all(linhas.map((linha) => this.montarAgendamento(linha)));
  }

  /** Remarcação: grava o novo dia e horário (o resto do agendamento não muda). */
  public async atualizarDataHorario(agendamento: Agendamento): Promise<void> {
    await this.garantirEstrutura();
    await this.pool.query(
      "UPDATE agendamentos SET data = ?, hora_inicio = ?, lembrete_enviado_em = ? WHERE id = ?",
      [
        DataAgenda.paraTexto(agendamento.getData()),
        agendamento.getHorarioInicio().toString(),
        agendamento.getLembreteEnviadoEm(),
        agendamento.getId(),
      ]
    );
  }

  /** Grava a forma de pagamento escolhida. */
  public async salvarFormaDePagamento(agendamento: Agendamento): Promise<void> {
    await this.garantirEstrutura();
    await this.pool.query("UPDATE agendamentos SET forma_pagamento = ? WHERE id = ?", [
      agendamento.getFormaDePagamento()?.getCodigo() ?? null,
      agendamento.getId(),
    ]);
  }

  /** Grava quando o lembrete e o agradecimento de WhatsApp foram mandados. */
  public async salvarMensagensEnviadas(agendamento: Agendamento): Promise<void> {
    await this.garantirEstrutura();
    await this.pool.query(
      "UPDATE agendamentos SET lembrete_enviado_em = ?, agradecimento_enviado_em = ? WHERE id = ?",
      [
        agendamento.getLembreteEnviadoEm(),
        agendamento.getAgradecimentoEnviadoEm(),
        agendamento.getId(),
      ]
    );
  }

  /** Grava a etapa do Kanban e desde quando está finalizado (a entidade cuida dessa data). */
  public async salvarStatus(agendamento: Agendamento): Promise<void> {
    await this.garantirEstrutura();
    await this.pool.query("UPDATE agendamentos SET status = ?, finalizado_em = ? WHERE id = ?", [
      agendamento.getStatus(),
      agendamento.getFinalizadoEm(),
      agendamento.getId(),
    ]);
  }

  /**
   * Passa para "Finalizado" o que ficou em "Agendado" ou "Em atendimento" e cuja data marcada
   * já ficou `dias` dias (ou mais) para trás. Faltas não mudam: o cliente não veio.
   * Devolve quantos foram finalizados.
   */
  public async finalizarAtrasados(dias: number): Promise<number> {
    await this.garantirEstrutura();
    const [resultado] = await this.pool.query<ResultSetHeader>(
      `UPDATE agendamentos SET status = ?, finalizado_em = NOW()
       WHERE status IN (?, ?) AND data <= DATE_SUB(CURDATE(), INTERVAL ? DAY)`,
      [
        StatusAgendamento.FINALIZADO,
        StatusAgendamento.AGENDADO,
        StatusAgendamento.EM_ATENDIMENTO,
        dias,
      ]
    );
    return resultado.affectedRows;
  }

  /**
   * Tira do Kanban, sozinhos, os encerrados (finalizados ou faltas) há `dias` dias ou mais
   * (vão para os ocultos e continuam nos relatórios). Os finalizados antes de existir a coluna
   * `finalizado_em` contam pela data do agendamento. Devolve quantos saíram do quadro.
   */
  public async ocultarFinalizadosAntigos(dias: number): Promise<number> {
    await this.garantirEstrutura();
    const [resultado] = await this.pool.query<ResultSetHeader>(
      `UPDATE agendamentos SET arquivado = 1
       WHERE status IN (?, ?) AND arquivado = 0
         AND (
           (finalizado_em IS NOT NULL AND finalizado_em <= NOW() - INTERVAL ? DAY)
           OR (finalizado_em IS NULL AND data <= DATE_SUB(CURDATE(), INTERVAL ? DAY))
         )`,
      [StatusAgendamento.FINALIZADO, StatusAgendamento.FALTOU, dias, dias]
    );
    return resultado.affectedRows;
  }

  /** Grava se cada um destes agendamentos está dentro ou fora do Kanban (nada é apagado). */
  public async salvarArquivamento(agendamentos: Agendamento[]): Promise<void> {
    await this.garantirEstrutura();
    for (const agendamento of agendamentos) {
      await this.pool.query(
        "UPDATE agendamentos SET arquivado = ?, finalizado_em = ? WHERE id = ?",
        [agendamento.estaArquivado(), agendamento.getFinalizadoEm(), agendamento.getId()]
      );
    }
  }

  /** Apaga o agendamento e seus tratamentos juntos: ou sai tudo, ou nada. */
  public async deletar(id: number): Promise<void> {
    const conexao = await this.pool.getConnection();
    try {
      await conexao.beginTransaction();
      await conexao.query("DELETE FROM agendamento_tratamentos WHERE agendamento_id = ?", [id]);
      await conexao.query("DELETE FROM agendamentos WHERE id = ?", [id]);
      await conexao.commit();
    } catch (erro) {
      await conexao.rollback();
      throw erro;
    } finally {
      conexao.release();
    }
  }

  private async salvarTratamentos(agendamentoId: number, tratamentos: Tratamento[]): Promise<void> {
    const valores = tratamentos.map((tratamento) => [agendamentoId, tratamento.getId()]);
    await this.pool.query(
      "INSERT INTO agendamento_tratamentos (agendamento_id, tratamento_id) VALUES ?",
      [valores]
    );
  }

  private async buscarTratamentosDoAgendamento(agendamentoId: number): Promise<Tratamento[]> {
    const [linhas] = await this.pool.query<LinhaTratamento[]>(
      AgendamentoRepository.SELECT_TRATAMENTOS_DO_AGENDAMENTO,
      [agendamentoId]
    );
    return linhas.map((linha) => {
      const tratamento = new Tratamento(
        linha.nome,
        linha.descricao ?? "",
        Number(linha.valor),
        linha.duracao_minutos,
        linha.id,
        linha.profissional_id ?? null
      );
      // O total do agendamento no cartão de crédito usa este valor.
      tratamento.setValorCartaoCredito(
        linha.valor_cartao_credito === null || linha.valor_cartao_credito === undefined
          ? null
          : Number(linha.valor_cartao_credito)
      );
      return tratamento;
    });
  }

  private async garantirEstrutura(): Promise<void> {
    await Promise.all([
      this.garantirColuna("agendamentos", "arquivado", AgendamentoRepository.ADICIONAR_ARQUIVADO),
      this.garantirColuna(
        "agendamentos",
        "lembrete_enviado_em",
        AgendamentoRepository.ADICIONAR_LEMBRETE
      ),
      this.garantirColuna(
        "agendamentos",
        "agradecimento_enviado_em",
        AgendamentoRepository.ADICIONAR_AGRADECIMENTO
      ),
      this.garantirColuna(
        "agendamentos",
        "finalizado_em",
        AgendamentoRepository.ADICIONAR_FINALIZADO_EM
      ),
      this.garantirColuna(
        "agendamentos",
        "responsavel_nome",
        AgendamentoRepository.ADICIONAR_RESPONSAVEL
      ),
      this.garantirColuna(
        "agendamentos",
        "forma_pagamento",
        AgendamentoRepository.ADICIONAR_FORMA_PAGAMENTO
      ),
      this.garantirColuna("agendamentos", "grupo_id", AgendamentoRepository.ADICIONAR_GRUPO),
      this.garantirTabela(AgendamentoRepository.ACEITAR_FALTA),
      // Os tratamentos do agendamento são lidos com o valor no cartão de crédito.
      this.garantirColuna(
        "tratamentos",
        "valor_cartao_credito",
        TratamentoRepository.ADICIONAR_VALOR_CREDITO
      ),
    ]);
  }

  private async montarAgendamento(linha: LinhaAgendamentoBase): Promise<Agendamento> {
    const cliente = new Cliente(linha.cliente_nome, linha.cliente_telefone, linha.cliente_id);
    const profissional = new Profissional(
      linha.profissional_nome,
      linha.profissional_telefone,
      linha.especialidade,
      linha.profissional_id
    );
    const tratamentos = await this.buscarTratamentosDoAgendamento(linha.id);
    const vemJuntoCom = linha.grupo_id ? await this.buscarQuemVemJunto(linha) : [];

    return new Agendamento(
      cliente,
      profissional,
      tratamentos,
      new Date(linha.data),
      new Horario(linha.hora_inicio.slice(0, 5)),
      linha.status,
      linha.id,
      Boolean(linha.arquivado),
      linha.lembrete_enviado_em,
      linha.agradecimento_enviado_em,
      linha.finalizado_em,
      linha.responsavel_nome ? new Responsavel(linha.responsavel_nome, cliente) : null,
      {
        formaDePagamento: AgendamentoRepository.lerFormaDePagamento(linha.forma_pagamento),
        grupoId: linha.grupo_id,
        vemJuntoCom,
      }
    );
  }

  /** As outras pessoas do grupo deste agendamento (nome e horário de cada uma). */
  private async buscarQuemVemJunto(linha: LinhaAgendamentoBase): Promise<PessoaQueVemJunto[]> {
    const [outras] = await this.pool.query<LinhaQuemVemJunto[]>(
      `SELECT a.id, c.nome, a.hora_inicio
         FROM agendamentos a JOIN clientes c ON c.id = a.cliente_id
        WHERE a.grupo_id = ? AND a.id <> ?
        ORDER BY a.hora_inicio`,
      [linha.grupo_id, linha.id]
    );
    return outras.map((outra) => ({
      agendamentoId: outra.id,
      nome: outra.nome,
      horarioInicio: outra.hora_inicio.slice(0, 5),
    }));
  }

  /** Um código gravado que não exista mais vira "não informada" (nunca derruba a tela). */
  private static lerFormaDePagamento(codigo: string | null): FormaDePagamento | null {
    try {
      return FormaDePagamento.lerOpcional(codigo);
    } catch {
      return null;
    }
  }
}
