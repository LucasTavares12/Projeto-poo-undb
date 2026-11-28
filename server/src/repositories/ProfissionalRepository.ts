import { RowDataPacket, ResultSetHeader } from "mysql2";
import { Repositorio } from "./Repositorio";
import { Profissional } from "../module/Profissional";

interface LinhaProfissional extends RowDataPacket {
  id: number;
  nome: string;
  telefone: string;
  especialidade: string;
}

export class ProfissionalRepository extends Repositorio {
  public async salvar(profissional: Profissional): Promise<Profissional> {
    const [resultado] = await this.pool.query<ResultSetHeader>(
      "INSERT INTO profissionais (nome, telefone, especialidade) VALUES (?, ?, ?)",
      [profissional.getNome(), profissional.getTelefone(), profissional.getEspecialidade()]
    );
    return new Profissional(
      profissional.getNome(),
      profissional.getTelefone(),
      profissional.getEspecialidade(),
      resultado.insertId
    );
  }

  public async buscarPorId(id: number): Promise<Profissional | null> {
    const [linhas] = await this.pool.query<LinhaProfissional[]>(
      "SELECT * FROM profissionais WHERE id = ?",
      [id]
    );
    return linhas.length > 0 ? this.paraProfissional(linhas[0]) : null;
  }

  public async listarTodos(): Promise<Profissional[]> {
    const [linhas] = await this.pool.query<LinhaProfissional[]>(
      "SELECT * FROM profissionais ORDER BY nome"
    );
    return linhas.map((linha) => this.paraProfissional(linha));
  }

  public async atualizar(profissional: Profissional): Promise<void> {
    await this.pool.query(
      "UPDATE profissionais SET nome = ?, telefone = ?, especialidade = ? WHERE id = ?",
      [
        profissional.getNome(),
        profissional.getTelefone(),
        profissional.getEspecialidade(),
        profissional.getId(),
      ]
    );
  }

  /**
   * Apaga o profissional e tudo o que é dele, numa transação só (ou sai tudo, ou nada):
   * agendamentos (com os tratamentos de cada um), tratamentos, grade de horários, folgas,
   * avisos, gastos do mês e a conta de acesso ligada a ele. Os clientes continuam cadastrados.
   *
   * A conta de um profissional que também administra a clínica não é apagada: ela só deixa
   * de estar ligada a ele e continua com acesso total, para ninguém perder a administração.
   */
  public async deletar(id: number): Promise<void> {
    const conexao = await this.pool.getConnection();
    try {
      await conexao.beginTransaction();
      const tratamentosDele = "SELECT id FROM tratamentos WHERE profissional_id = ?";
      await conexao.query(
        `DELETE FROM agendamento_tratamentos
          WHERE agendamento_id IN (SELECT id FROM agendamentos WHERE profissional_id = ?)
             OR tratamento_id IN (SELECT id FROM (${tratamentosDele}) AS t)`,
        [id, id]
      );
      await conexao.query("DELETE FROM agendamentos WHERE profissional_id = ?", [id]);
      await conexao.query("DELETE FROM tratamentos WHERE profissional_id = ?", [id]);
      await conexao.query("DELETE FROM horarios_disponiveis WHERE profissional_id = ?", [id]);
      await conexao.query("DELETE FROM bloqueios_agenda WHERE profissional_id = ?", [id]);
      await conexao.query("DELETE FROM notificacoes WHERE profissional_id = ?", [id]);
      await conexao.query("DELETE FROM gastos_mensais WHERE profissional_id = ?", [id]);
      await conexao.query(
        "UPDATE administradores SET profissional_id = NULL, administrador = 0 WHERE profissional_id = ? AND administrador = 1",
        [id]
      );
      await conexao.query("DELETE FROM administradores WHERE profissional_id = ?", [id]);
      await conexao.query("DELETE FROM profissionais WHERE id = ?", [id]);
      await conexao.commit();
    } catch (erro) {
      await conexao.rollback();
      throw erro;
    } finally {
      conexao.release();
    }
  }

  private paraProfissional(linha: LinhaProfissional): Profissional {
    return new Profissional(linha.nome, linha.telefone, linha.especialidade, linha.id);
  }
}
