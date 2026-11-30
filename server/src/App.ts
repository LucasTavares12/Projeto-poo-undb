import express, { Express } from "express";
import cors from "cors";
import { HealthController } from "./controllers/HealthController";
import { ProfissionalController } from "./controllers/ProfissionalController";
import { TratamentoController } from "./controllers/TratamentoController";
import { HorarioDisponivelController } from "./controllers/HorarioDisponivelController";
import { AgendamentoController } from "./controllers/AgendamentoController";
import { AutenticacaoController } from "./controllers/AutenticacaoController";
import { ConfiguracaoController } from "./controllers/ConfiguracaoController";
import { RelatorioController } from "./controllers/RelatorioController";
import { LucroController } from "./controllers/LucroController";
import { UsuarioController } from "./controllers/UsuarioController";
import { BloqueioAgendaController } from "./controllers/BloqueioAgendaController";
import { ClienteController } from "./controllers/ClienteController";
import { AgendaController } from "./controllers/AgendaController";
import { NotificacaoController } from "./controllers/NotificacaoController";
import { ErrorHandlerMiddleware } from "./middlewares/ErrorHandlerMiddleware";
import { AutenticacaoMiddleware } from "./middlewares/AutenticacaoMiddleware";
import { AutenticacaoService } from "./services/AutenticacaoService";

/**
 * Classe responsável por montar a aplicação Express: middlewares, rotas
 * e o próprio servidor HTTP. Novos controllers serão registrados em
 * `configurarRotas()` à medida que forem criados.
 */
export class App {
  private static readonly PORTA_PADRAO = 3000;

  private readonly app: Express;
  private readonly healthController = new HealthController();
  private readonly profissionalController = new ProfissionalController();
  private readonly tratamentoController = new TratamentoController();
  private readonly horarioDisponivelController = new HorarioDisponivelController();
  private readonly agendamentoController = new AgendamentoController();
  private readonly configuracaoController = new ConfiguracaoController();
  private readonly relatorioController = new RelatorioController();
  private readonly lucroController = new LucroController();
  private readonly usuarioController = new UsuarioController();
  private readonly bloqueioAgendaController = new BloqueioAgendaController();
  private readonly clienteController = new ClienteController();
  private readonly agendaController = new AgendaController();
  private readonly notificacaoController = new NotificacaoController();
  private readonly errorHandlerMiddleware = new ErrorHandlerMiddleware();

  // Controller de login e middleware compartilham o mesmo serviço (mesmo segredo de assinatura).
  private readonly autenticacaoService = new AutenticacaoService();
  private readonly autenticacaoController = new AutenticacaoController(this.autenticacaoService);
  private readonly autenticacaoMiddleware = new AutenticacaoMiddleware(this.autenticacaoService);

  /** Colocado antes do handler nas rotas que só o administrador pode usar. */
  private readonly exigirAdmin: express.RequestHandler = (req, res, next) =>
    this.autenticacaoMiddleware.verificar(req, res, next);

  /** Rotas públicas que o painel também usa: anota se é a equipe, mas não barra o cliente. */
  private readonly identificarEquipe: express.RequestHandler = (req, res, next) =>
    this.autenticacaoMiddleware.identificar(req, res, next);

  /**
   * Depois de `exigirAdmin`, nas áreas da clínica inteira (usuários, configurações,
   * personalização, tratamentos, cadastro e exclusão de profissionais): só quem administra
   * a clínica (acesso total ou profissional administrador).
   */
  private readonly soAdministracao: express.RequestHandler = (req, res, next) =>
    this.autenticacaoMiddleware.exigirAdministracao(req, res, next);

  constructor() {
    this.app = express();

    this.configurarMiddlewares();
    this.configurarRotas();
    this.configurarTratamentoDeErros();
  }

  private configurarMiddlewares(): void {
    this.app.use(cors());
    // A logo da clínica (personalização) vai no corpo como imagem em base64.
    this.app.use(express.json({ limit: "3mb" }));
  }

  /** Precisa ser registrado DEPOIS das rotas: só assim o Express sabe que é um error handler. */
  private configurarTratamentoDeErros(): void {
    this.app.use((erro: Error, req: express.Request, res: express.Response, next: express.NextFunction) =>
      this.errorHandlerMiddleware.tratar(erro, req, res, next)
    );
  }

  private configurarRotas(): void {
    this.app.get("/health", (req, res) => this.healthController.check(req, res));
    this.app.get("/health/db", (req, res) => this.healthController.checkDatabase(req, res));

    this.app.post("/login", (req, res) => this.autenticacaoController.entrar(req, res));
    this.app.post("/cadastro", (req, res) => this.autenticacaoController.cadastrar(req, res));
    this.app.get("/sessao", this.exigirAdmin, (req, res) =>
      this.autenticacaoController.sessao(req, res)
    );

    this.configurarRotasDeProfissionais();
    this.configurarRotasDeTratamentos();
    this.configurarRotasDeHorariosDisponiveis();
    this.configurarRotasDeBloqueios();
    this.configurarRotasDeClientes();
    this.app.get("/agenda", this.exigirAdmin, (req, res) => this.agendaController.semana(req, res));
    this.configurarRotasDeNotificacoes();
    this.configurarRotasDeAgendamentos();
    this.configurarRotasDeConfiguracoes();
    this.configurarRotasDeRelatorios();
    this.configurarRotasDeUsuarios();
  }

  private configurarRotasDeProfissionais(): void {
    this.app.get("/profissionais", (req, res) => this.profissionalController.listar(req, res));
    this.app.post("/profissionais", this.exigirAdmin, this.soAdministracao, (req, res) =>
      this.profissionalController.criar(req, res)
    );
    this.app.put("/profissionais/:id", this.exigirAdmin, (req, res) =>
      this.profissionalController.atualizar(req, res)
    );
    this.app.delete("/profissionais/:id", this.exigirAdmin, this.soAdministracao, (req, res) =>
      this.profissionalController.deletar(req, res)
    );
  }

  private configurarRotasDeTratamentos(): void {
    this.app.get("/tratamentos", (req, res) => this.tratamentoController.listar(req, res));
    this.app.post("/tratamentos", this.exigirAdmin, this.soAdministracao, (req, res) =>
      this.tratamentoController.criar(req, res)
    );
    // Antes de "/tratamentos/:id", senão "ordem" seria lido como o id de um tratamento.
    this.app.put("/tratamentos/ordem", this.exigirAdmin, this.soAdministracao, (req, res) =>
      this.tratamentoController.reordenar(req, res)
    );
    this.app.put("/tratamentos/:id", this.exigirAdmin, this.soAdministracao, (req, res) =>
      this.tratamentoController.atualizar(req, res)
    );
    this.app.delete("/tratamentos/:id", this.exigirAdmin, this.soAdministracao, (req, res) =>
      this.tratamentoController.deletar(req, res)
    );
  }

  private configurarRotasDeHorariosDisponiveis(): void {
    this.app.get("/profissionais/:profissionalId/horarios", this.exigirAdmin, (req, res) =>
      this.horarioDisponivelController.listarPorProfissional(req, res)
    );
    this.app.post("/horarios", this.exigirAdmin, (req, res) =>
      this.horarioDisponivelController.criar(req, res)
    );
    this.app.delete("/horarios/:id", this.exigirAdmin, (req, res) =>
      this.horarioDisponivelController.deletar(req, res)
    );
  }

  private configurarRotasDeBloqueios(): void {
    // Pública: a página do cliente marca os dias fechados (sem mostrar o motivo).
    this.app.get("/bloqueios/publicos", (req, res) =>
      this.bloqueioAgendaController.listarPublico(req, res)
    );
    this.app.get("/bloqueios", this.exigirAdmin, (req, res) =>
      this.bloqueioAgendaController.listar(req, res)
    );
    this.app.post("/bloqueios", this.exigirAdmin, (req, res) =>
      this.bloqueioAgendaController.criar(req, res)
    );
    this.app.delete("/bloqueios/:id", this.exigirAdmin, (req, res) =>
      this.bloqueioAgendaController.deletar(req, res)
    );
  }

  private configurarRotasDeClientes(): void {
    this.app.get("/clientes", this.exigirAdmin, (req, res) =>
      this.clienteController.listar(req, res)
    );
    this.app.get("/clientes/:telefone", this.exigirAdmin, (req, res) =>
      this.clienteController.ficha(req, res)
    );
  }

  private configurarRotasDeNotificacoes(): void {
    this.app.get("/notificacoes", this.exigirAdmin, (req, res) =>
      this.notificacaoController.listar(req, res)
    );
    this.app.post("/notificacoes/lidas", this.exigirAdmin, (req, res) =>
      this.notificacaoController.marcarLidas(req, res)
    );
  }

  private configurarRotasDeAgendamentos(): void {
    this.app.get("/disponibilidade", this.identificarEquipe, (req, res) =>
      this.agendamentoController.disponibilidade(req, res)
    );
    this.app.get("/disponibilidade/dias", this.identificarEquipe, (req, res) =>
      this.agendamentoController.disponibilidadePorDia(req, res)
    );
    // Públicas: o cliente acha e cancela o próprio agendamento pelo telefone.
    this.app.get("/meus-agendamentos", (req, res) =>
      this.agendamentoController.listarDoCliente(req, res)
    );
    this.app.delete("/meus-agendamentos/:id", (req, res) =>
      this.agendamentoController.cancelarDoCliente(req, res)
    );
    this.app.get("/meus-agendamentos/:id/horarios-remarcacao", (req, res) =>
      this.agendamentoController.horariosParaRemarcarDoCliente(req, res)
    );
    this.app.patch("/meus-agendamentos/:id/remarcar", (req, res) =>
      this.agendamentoController.remarcarDoCliente(req, res)
    );
    this.app.get("/agendamentos", this.exigirAdmin, (req, res) =>
      this.agendamentoController.listar(req, res)
    );
    this.app.post("/agendamentos", this.identificarEquipe, (req, res) =>
      this.agendamentoController.criar(req, res)
    );
    this.app.post("/agendamentos/finalizados/arquivar", this.exigirAdmin, (req, res) =>
      this.agendamentoController.arquivarFinalizados(req, res)
    );
    this.app.get("/agendamentos/arquivados/quantidade", this.exigirAdmin, (req, res) =>
      this.agendamentoController.contarArquivados(req, res)
    );
    this.app.post("/agendamentos/arquivados/restaurar", this.exigirAdmin, (req, res) =>
      this.agendamentoController.restaurarArquivados(req, res)
    );
    this.app.delete("/agendamentos/:id", this.exigirAdmin, (req, res) =>
      this.agendamentoController.cancelar(req, res)
    );
    this.app.patch("/agendamentos/:id/status", this.exigirAdmin, (req, res) =>
      this.agendamentoController.atualizarStatus(req, res)
    );
    this.app.post("/agendamentos/:id/mensagens", this.exigirAdmin, (req, res) =>
      this.agendamentoController.registrarMensagem(req, res)
    );
    this.app.get("/agendamentos/:id/horarios-remarcacao", this.exigirAdmin, (req, res) =>
      this.agendamentoController.horariosParaRemarcar(req, res)
    );
    this.app.patch("/agendamentos/:id/remarcar", this.exigirAdmin, (req, res) =>
      this.agendamentoController.remarcar(req, res)
    );
    this.app.patch("/agendamentos/:id/pagamento", this.exigirAdmin, (req, res) =>
      this.agendamentoController.alterarFormaDePagamento(req, res)
    );
  }

  private configurarRotasDeConfiguracoes(): void {
    this.app.get("/configuracoes", (req, res) => this.configuracaoController.obter(req, res));
    this.app.put("/configuracoes", this.exigirAdmin, this.soAdministracao, (req, res) =>
      this.configuracaoController.atualizar(req, res)
    );
    this.app.post(
      "/configuracoes/visual/restaurar",
      this.exigirAdmin,
      this.soAdministracao,
      (req, res) => this.configuracaoController.restaurarVisual(req, res)
    );
  }

  private configurarRotasDeRelatorios(): void {
    this.app.get("/relatorios/mensal", this.exigirAdmin, (req, res) =>
      this.relatorioController.mensal(req, res)
    );
    // Lucro e gasto do mês: da clínica (acesso total) ou de um profissional. Conta ligada a
    // um profissional só vê e altera o dela (o serviço garante).
    this.app.get("/relatorios/lucro", this.exigirAdmin, (req, res) =>
      this.lucroController.mensal(req, res)
    );
    this.app.put("/relatorios/gastos/:mes", this.exigirAdmin, (req, res) =>
      this.lucroController.informarGasto(req, res)
    );
    this.app.delete("/relatorios/gastos/:mes", this.exigirAdmin, (req, res) =>
      this.lucroController.apagarGasto(req, res)
    );
  }

  private configurarRotasDeUsuarios(): void {
    this.app.get("/usuarios", this.exigirAdmin, this.soAdministracao, (req, res) =>
      this.usuarioController.listar(req, res)
    );
    this.app.post("/usuarios", this.exigirAdmin, this.soAdministracao, (req, res) =>
      this.usuarioController.criar(req, res)
    );
    this.app.put("/usuarios/:id/email", this.exigirAdmin, this.soAdministracao, (req, res) =>
      this.usuarioController.alterarEmail(req, res)
    );
    this.app.put("/usuarios/:id/senha", this.exigirAdmin, this.soAdministracao, (req, res) =>
      this.usuarioController.alterarSenha(req, res)
    );
    this.app.put("/usuarios/:id/profissional", this.exigirAdmin, this.soAdministracao, (req, res) =>
      this.usuarioController.vincularProfissional(req, res)
    );
    this.app.delete("/usuarios/:id", this.exigirAdmin, this.soAdministracao, (req, res) =>
      this.usuarioController.excluir(req, res)
    );
  }

  /** Porta do .env (PORT); sem ela, a 3000. */
  public static portaConfigurada(): number {
    return Number(process.env.PORT) || App.PORTA_PADRAO;
  }

  public getExpressApp(): Express {
    return this.app;
  }

  public iniciar(porta: number): void {
    this.app.listen(porta, () => {
      console.log(`Servidor rodando em http://localhost:${porta}`);
    });
  }
}
