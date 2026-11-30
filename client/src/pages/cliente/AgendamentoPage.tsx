import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProfissionalService } from "../../services/ProfissionalService";
import { TratamentoService } from "../../services/TratamentoService";
import { AgendamentoService } from "../../services/AgendamentoService";
import { BloqueioAgendaService } from "../../services/BloqueioAgendaService";
import type {
  Agendamento,
  PeriodoBloqueado,
  Profissional,
  Tratamento,
} from "../../services/types";
import { SeletorProfissional } from "../../components/cliente/SeletorProfissional";
import { SeletorTratamentos } from "../../components/cliente/SeletorTratamentos";
import { SeletorHorario } from "../../components/cliente/SeletorHorario";
import { SeletorData } from "../../components/cliente/SeletorData";
import { ResumoAgendamento } from "../../components/cliente/ResumoAgendamento";
import { ConfirmacaoAgendamento } from "../../components/cliente/ConfirmacaoAgendamento";
import { LayoutCliente } from "../../components/cliente/LayoutCliente";
import { MeusAgendamentos } from "../../components/cliente/MeusAgendamentos";
import { SeletorFormaDePagamento } from "../../components/cliente/SeletorFormaDePagamento";
import { InfoDaClinica } from "../../components/cliente/InfoDaClinica";
import { useConfiguracoes } from "../../hooks/useConfiguracoes";
import type { CodigoFormaDePagamento } from "../../services/types";
import { DataAgenda } from "../../models/DataAgenda";
import { FaixaHoraria } from "../../models/FaixaHoraria";
import { Dinheiro } from "../../models/Dinheiro";
import { Duracao } from "../../models/Duracao";
import { Telefone } from "../../models/Telefone";
import {
  IconeCalendario,
  IconeConfirmado,
  IconePessoas,
  IconeRelogio,
  IconeServico,
  IconeSetaDireita,
  IconeSetaEsquerda,
} from "../../components/Icones";
import { DiasSemAtendimento } from "../../models/DiasSemAtendimento";
import { CalendarioDoCliente } from "../../models/CalendarioDoCliente";
import { HorarioDeFuncionamento } from "../../models/HorarioDeFuncionamento";
import { DIAS_NA_LISTA } from "../../components/cliente/SeletorData";
import { SelecaoDeTratamentos } from "../../models/SelecaoDeTratamentos";
import { Clinica } from "../../models/Clinica";
import { QuemAgenda } from "../../models/QuemAgenda";
import { PessoasDoAgendamento } from "../../models/PessoasDoAgendamento";

const profissionalService = new ProfissionalService();
const tratamentoService = new TratamentoService();
const agendamentoService = new AgendamentoService();
const bloqueioService = new BloqueioAgendaService();

type Modo = "inicio" | "ver" | "agendar" | "meus-agendamentos";
type Etapa = "profissional" | "servico" | "data" | "horarios" | "dados";

// "Ver horários" só consulta a agenda; o serviço e os dados do cliente entram ao agendar.
const ETAPAS_POR_MODO: Record<"ver" | "agendar", Etapa[]> = {
  ver: ["profissional", "data", "horarios"],
  agendar: ["profissional", "servico", "data", "horarios", "dados"],
};

interface ResultadoHorarios {
  consulta: string;
  horarios: string[];
}

interface SelecaoHorario {
  consulta: string;
  horario: string;
}

const TITULOS_ETAPA: Record<Etapa, string> = {
  profissional: "Escolha o Profissional",
  servico: "Escolha o Serviço",
  data: "Escolha a Data",
  horarios: "Horários Disponíveis",
  dados: "Confirme seu Agendamento",
};

export function AgendamentoPage() {
  const [profissionais, setProfissionais] = useState<Profissional[]>([]);
  const [tratamentos, setTratamentos] = useState<Tratamento[]>([]);
  const [carregandoCadastros, setCarregandoCadastros] = useState(true);

  const [modo, setModo] = useState<Modo>("inicio");
  // Horário de funcionamento e contatos da clínica (cartão da tela inicial).
  const configuracoes = useConfiguracoes();
  const [etapa, setEtapa] = useState<Etapa>("profissional");

  const [profissionalId, setProfissionalId] = useState<number | null>(null);
  const [tratamentoIds, setTratamentoIds] = useState<number[]>([]);
  const [data, setData] = useState<string>(DataAgenda.hoje().toString());
  // Folgas e feriados do profissional escolhido: esses dias aparecem fechados na escolha da data.
  const [bloqueios, setBloqueios] = useState<{
    profissionalId: number;
    periodos: PeriodoBloqueado[];
  } | null>(null);

  // Resposta da API e horário escolhido ficam marcados com a consulta (profissional + data +
  // serviços) a que pertencem: se a consulta muda, eles deixam de valer sozinhos.
  const [resultadoHorarios, setResultadoHorarios] = useState<ResultadoHorarios | null>(null);
  const [selecaoHorario, setSelecaoHorario] = useState<SelecaoHorario | null>(null);
  // Horário que o cliente escolheu em "Ver horários": volta pré-selecionado ao agendar, se couber.
  const horarioPreferido = useRef<string | null>(null);

  // "Para mim" ou "Para outra pessoa" (ex.: a mãe que marca para a filha com o próprio
  // telefone). clienteNome é sempre quem vai ser atendido; o telefone é de quem está marcando.
  const [paraOutraPessoa, setParaOutraPessoa] = useState(false);
  const [clienteNome, setClienteNome] = useState("");
  const [responsavelNome, setResponsavelNome] = useState("");
  const [clienteTelefone, setClienteTelefone] = useState("");
  const [formaDePagamento, setFormaDePagamento] = useState<CodigoFormaDePagamento | null>(null);
  // Duas pessoas que vêm juntas: a segunda é atendida logo depois, com os próprios serviços.
  const [vemAcompanhante, setVemAcompanhante] = useState(false);
  const [acompanhanteTratamentoIds, setAcompanhanteTratamentoIds] = useState<number[]>([]);
  const [acompanhanteNome, setAcompanhanteNome] = useState("");
  // Serviços da segunda pessoa que contam nas consultas (nenhum quando vem sozinha).
  const idsDoAcompanhante = useMemo(
    () => (vemAcompanhante ? acompanhanteTratamentoIds : []),
    [vemAcompanhante, acompanhanteTratamentoIds]
  );
  // Só mostra os avisos de campo obrigatório depois da primeira tentativa de confirmar.
  const [tentouConfirmar, setTentouConfirmar] = useState(false);

  const [enviando, setEnviando] = useState(false);
  // Janela "Está tudo certo?" aberta antes de gravar o agendamento.
  const [conferindo, setConferindo] = useState(false);
  const fecharConferencia = useCallback(() => setConferindo(false), []);
  const [erro, setErro] = useState<string | null>(null);
  const [agendamentoConfirmado, setAgendamentoConfirmado] = useState<Agendamento | null>(null);

  useEffect(() => {
    async function carregarCadastros() {
      try {
        const [listaProfissionais, listaTratamentos] = await Promise.all([
          profissionalService.listar(),
          tratamentoService.listar(),
        ]);
        setProfissionais(listaProfissionais);
        setTratamentos(listaTratamentos);
        if (listaProfissionais.length === 1) {
          setProfissionalId(listaProfissionais[0].id);
        }
      } catch {
        setErro("Não foi possível carregar os dados da clínica. Tente novamente mais tarde.");
      } finally {
        setCarregandoCadastros(false);
      }
    }
    carregarCadastros();
  }, []);

  useEffect(() => {
    if (profissionalId === null) {
      return;
    }
    let cancelado = false;
    bloqueioService
      .listarDoProfissional(profissionalId)
      .then((periodos) => {
        if (!cancelado) {
          setBloqueios({ profissionalId, periodos });
        }
      })
      // Sem a lista, nenhum dia aparece fechado; o servidor continua recusando os dias bloqueados.
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, [profissionalId]);

  const diasSemAtendimento = new DiasSemAtendimento(
    bloqueios?.profissionalId === profissionalId ? bloqueios.periodos : []
  );

  // Quantos horários livres cada dia tem, para marcar na lista os dias sem horário.
  const consultaDias =
    profissionalId !== null && (modo !== "agendar" || tratamentoIds.length > 0)
      ? `${profissionalId}|${tratamentoIds.join(",")}|${idsDoAcompanhante.join(",")}`
      : null;
  const [horariosPorDia, setHorariosPorDia] = useState<{
    consulta: string;
    dias: { data: string; horarios: number }[];
  } | null>(null);

  useEffect(() => {
    if (consultaDias === null || profissionalId === null || etapa !== "data") {
      return;
    }
    let cancelado = false;
    agendamentoService
      .disponibilidadePorDia(profissionalId, tratamentoIds, DIAS_NA_LISTA, idsDoAcompanhante)
      .then((dias) => {
        if (!cancelado) {
          setHorariosPorDia({ consulta: consultaDias, dias });
        }
      })
      // Sem a contagem, os dias aparecem normais; ao escolher, a lista de horários mostra se há vaga.
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, [consultaDias, profissionalId, tratamentoIds, idsDoAcompanhante, etapa]);

  const calendario = new CalendarioDoCliente(
    HorarioDeFuncionamento.de(configuracoes?.horarioFuncionamento),
    diasSemAtendimento,
    horariosPorDia?.consulta === consultaDias ? horariosPorDia.dias : null
  );

  // No "Agendar" os horários dependem dos serviços escolhidos; no "Ver horários", não.
  const consultaHorarios =
    profissionalId !== null && data !== "" && (modo !== "agendar" || tratamentoIds.length > 0)
      ? `${profissionalId}|${data}|${tratamentoIds.join(",")}|${idsDoAcompanhante.join(",")}`
      : null;

  useEffect(() => {
    if (consultaHorarios === null || profissionalId === null) {
      return;
    }

    let cancelado = false;

    agendamentoService
      .disponibilidade(profissionalId, data, tratamentoIds, idsDoAcompanhante)
      .then((horarios) => {
        if (cancelado) {
          return;
        }
        setResultadoHorarios({ consulta: consultaHorarios, horarios });
        const preferido = horarioPreferido.current;
        if (preferido && horarios.includes(preferido)) {
          setSelecaoHorario({ consulta: consultaHorarios, horario: preferido });
        }
      })
      .catch(() => {
        if (!cancelado) {
          setResultadoHorarios({ consulta: consultaHorarios, horarios: [] });
          setErro("Não foi possível carregar os horários disponíveis.");
        }
      });

    return () => {
      cancelado = true;
    };
  }, [consultaHorarios, profissionalId, data, tratamentoIds, idsDoAcompanhante]);

  const horariosDisponiveis =
    resultadoHorarios?.consulta === consultaHorarios ? resultadoHorarios.horarios : [];
  const carregandoHorarios =
    consultaHorarios !== null && resultadoHorarios?.consulta !== consultaHorarios;
  const horarioInicio =
    selecaoHorario?.consulta === consultaHorarios ? selecaoHorario.horario : null;

  function selecionarHorario(horario: string): void {
    if (consultaHorarios !== null) {
      setSelecaoHorario({ consulta: consultaHorarios, horario });
    }
  }

  // Só os serviços que o profissional escolhido realiza (os sem profissional valem para todos).
  const tratamentosDoProfissional = useMemo(
    () =>
      tratamentos.filter(
        (tratamento) =>
          tratamento.profissionalId === null || tratamento.profissionalId === profissionalId
      ),
    [tratamentos, profissionalId]
  );

  const tratamentosSelecionados = useMemo(
    () =>
      new SelecaoDeTratamentos(
        tratamentos.filter((tratamento) => tratamentoIds.includes(tratamento.id))
      ),
    [tratamentos, tratamentoIds]
  );
  // No cartão de crédito, os tratamentos com valor próprio no crédito mudam o total.
  const tratamentosDoAcompanhante = useMemo(
    () =>
      new SelecaoDeTratamentos(
        tratamentos.filter((tratamento) => idsDoAcompanhante.includes(tratamento.id))
      ),
    [tratamentos, idsDoAcompanhante]
  );

  // Os serviços de cada pessoa (para o resumo do passo "Serviços").
  const valorDoTitular = tratamentosSelecionados.getValorTotal(formaDePagamento);
  const duracaoDoTitular = tratamentosSelecionados.getDuracaoTotalMinutos();
  // Totais do agendamento: com duas pessoas, os valores somam e o tempo é um depois do outro.
  const valorTotal = valorDoTitular + tratamentosDoAcompanhante.getValorTotal(formaDePagamento);
  const valorSemCredito =
    tratamentosSelecionados.getValorTotal(null) + tratamentosDoAcompanhante.getValorTotal(null);
  const valorNoCredito =
    tratamentosSelecionados.getValorTotal("CARTAO_CREDITO") +
    tratamentosDoAcompanhante.getValorTotal("CARTAO_CREDITO");
  const duracaoTotal = duracaoDoTitular + tratamentosDoAcompanhante.getDuracaoTotalMinutos();

  // Campos obrigatórios do agendamento: quem agenda (nomes e telefone), data e horário.
  const quemAgenda = new QuemAgenda(paraOutraPessoa, clienteNome, responsavelNome, clienteTelefone);
  const errosDosDados = {
    ...quemAgenda.erros(),
    dataHorario: data === "" || horarioInicio === null ? "Escolha a data e o horário." : null,
    formaDePagamento: formaDePagamento ? null : "Escolha como você pretende pagar.",
    acompanhante: !vemAcompanhante
      ? null
      : acompanhanteNome.trim() === ""
        ? "Informe o nome da 2ª pessoa."
        : acompanhanteNome.trim().toLowerCase() === clienteNome.trim().toLowerCase()
          ? "Informe um nome diferente do primeiro."
          : null,
  };
  const dadosValidos =
    quemAgenda.ehValido() &&
    !errosDosDados.dataHorario &&
    !errosDosDados.formaDePagamento &&
    !errosDosDados.acompanhante;

  // O que foi escolhido até aqui, no formato do cartão de resumo.
  const resumoEscolhido = {
    profissional:
      profissionais.find((profissional) => profissional.id === profissionalId)?.nome ?? "—",
    tratamentos: tratamentosSelecionados.getNomes(),
    data,
    horario: horarioInicio,
    duracaoMinutos: duracaoTotal,
    valor: valorTotal,
    formaDePagamento,
    valorSemCredito,
    acompanhante: vemAcompanhante
      ? {
          titular: clienteNome,
          nome: acompanhanteNome,
          tratamentos: tratamentosDoAcompanhante.getNomes(),
          horario: horarioInicio ? new FaixaHoraria(horarioInicio, duracaoDoTitular / 30).getFim() : null,
        }
      : null,
  };

  // Com um profissional só, ele já vem escolhido: não faz sentido mostrar a etapa de escolha.
  const temUmProfissional = profissionais.length === 1;
  const etapas = ETAPAS_POR_MODO[modo === "agendar" ? "agendar" : "ver"].filter(
    (etapaDoFluxo) => !(temUmProfissional && etapaDoFluxo === "profissional")
  );
  const indiceEtapa = etapas.indexOf(etapa);

  const podeAvancar =
    (etapa === "profissional" && profissionalId !== null) ||
    (etapa === "servico" &&
      tratamentoIds.length > 0 &&
      (!vemAcompanhante || acompanhanteTratamentoIds.length > 0)) ||
    (etapa === "data" && data !== "" && calendario.podeEscolher(data)) ||
    (etapa === "horarios" && horarioInicio !== null);

  function iniciarFluxo(novoModo: "ver" | "agendar"): void {
    setModo(novoModo);
    setEtapa(ETAPAS_POR_MODO[novoModo].find(
      (etapaDoFluxo) => !(temUmProfissional && etapaDoFluxo === "profissional")
    )!);
    setErro(null);
  }

  function voltarAoInicio(): void {
    setModo("inicio");
    setEtapa("profissional");
    horarioPreferido.current = null;
    setTratamentoIds([]);
    setSelecaoHorario(null);
    setParaOutraPessoa(false);
    setClienteNome("");
    setResponsavelNome("");
    setClienteTelefone("");
    setFormaDePagamento(null);
    setVemAcompanhante(false);
    setAcompanhanteTratamentoIds([]);
    setAcompanhanteNome("");
    setTentouConfirmar(false);
    setAgendamentoConfirmado(null);
    setErro(null);
  }

  function voltarEtapa(): void {
    if (indiceEtapa > 0) {
      setEtapa(etapas[indiceEtapa - 1]);
    }
  }

  function avancarEtapa(): void {
    if (!podeAvancar) {
      return;
    }
    // Quem estava só vendo os horários e escolheu um passa a agendar: falta escolher o serviço.
    if (modo === "ver" && etapa === "horarios") {
      horarioPreferido.current = horarioInicio;
      setModo("agendar");
      setEtapa("servico");
      return;
    }
    if (indiceEtapa < etapas.length - 1) {
      setEtapa(etapas[indiceEtapa + 1]);
    }
  }

  /** Trocar de profissional desmarca os serviços que o novo profissional não realiza. */
  function selecionarProfissional(id: number): void {
    setProfissionalId(id);
    const realizaOsServicos = (atual: number[]) =>
      atual.filter((tratamentoId) => {
        const dono = tratamentos.find((tratamento) => tratamento.id === tratamentoId)?.profissionalId;
        return dono === null || dono === id;
      });
    setTratamentoIds(realizaOsServicos);
    setAcompanhanteTratamentoIds(realizaOsServicos);
  }

  function alternarTratamento(id: number): void {
    setTratamentoIds((atual) =>
      atual.includes(id) ? atual.filter((item) => item !== id) : [...atual, id]
    );
  }

  function alternarTratamentoDoAcompanhante(id: number): void {
    setAcompanhanteTratamentoIds((atual) =>
      atual.includes(id) ? atual.filter((item) => item !== id) : [...atual, id]
    );
  }

  /** Valida os campos e, se estiver tudo preenchido, abre a conferência final. */
  function pedirConfirmacao(): void {
    setTentouConfirmar(true);
    if (!dadosValidos || !profissionalId || !horarioInicio || tratamentoIds.length === 0) {
      return;
    }
    setErro(null);
    setConferindo(true);
  }

  async function confirmarAgendamento(): Promise<void> {
    if (!dadosValidos || !profissionalId || !horarioInicio || tratamentoIds.length === 0) {
      return;
    }

    setEnviando(true);
    setErro(null);
    try {
      const agendamento = await agendamentoService.criar({
        ...quemAgenda.paraEnvio(),
        profissionalId,
        tratamentoIds,
        data,
        horarioInicio,
        formaDePagamento,
        acompanhante: vemAcompanhante
          ? { nome: acompanhanteNome.trim(), tratamentoIds: acompanhanteTratamentoIds }
          : null,
      });
      setConferindo(false);
      setAgendamentoConfirmado(agendamento);
    } catch (erroRequisicao) {
      setErro((erroRequisicao as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  if (carregandoCadastros) {
    return (
      <LayoutCliente>
        <p>Carregando...</p>
      </LayoutCliente>
    );
  }

  if (agendamentoConfirmado) {
    const pessoasConfirmadas = new PessoasDoAgendamento(agendamentoConfirmado);
    return (
      <LayoutCliente>
        <section className="passo passo-sucesso">
          <header className="sucesso-cabecalho">
            <span className="sucesso-icone">
              <IconeConfirmado tamanho={34} />
            </span>
            <h2>Agendamento confirmado!</h2>
            {pessoasConfirmadas.foiMarcadoPorOutraPessoa() ? (
              <p>
                <strong>{pessoasConfirmadas.contato().primeiroNome()}</strong>, o horário de{" "}
                <strong>{pessoasConfirmadas.atendido().toString()}</strong> está marcado.
                Esperamos vocês!
              </p>
            ) : (
              <p>
                <strong>{pessoasConfirmadas.atendido().primeiroNome()}</strong>, seu horário
                está marcado. Te esperamos!
              </p>
            )}
          </header>
          <div className="passo-corpo">
            <ResumoAgendamento
              profissional={agendamentoConfirmado.profissional.nome}
              tratamentos={agendamentoConfirmado.tratamentos.map((tratamento) => tratamento.nome)}
              data={agendamentoConfirmado.data}
              horario={agendamentoConfirmado.horarioInicio}
              duracaoMinutos={
                agendamentoConfirmado.duracaoTotalMinutos +
                (vemAcompanhante ? tratamentosDoAcompanhante.getDuracaoTotalMinutos() : 0)
              }
              valor={agendamentoConfirmado.valorTotal + (vemAcompanhante ? tratamentosDoAcompanhante.getValorTotal(agendamentoConfirmado.formaDePagamento) : 0)}
              formaDePagamento={agendamentoConfirmado.formaDePagamento}
              acompanhante={
                agendamentoConfirmado.vemJuntoCom && agendamentoConfirmado.vemJuntoCom.length > 0
                  ? {
                      titular: agendamentoConfirmado.cliente.nome,
                      nome: agendamentoConfirmado.vemJuntoCom[0].nome,
                      tratamentos: tratamentosDoAcompanhante.getNomes(),
                      horario: agendamentoConfirmado.vemJuntoCom[0].horarioInicio,
                    }
                  : null
              }
            />
            <p className="sucesso-dica">
              Precisa mudar o horário ou cancelar? Use "Meu Agendamento" na página inicial,
              com o telefone informado.
            </p>
          </div>
          <footer className="passo-rodape sucesso-rodape">
            <button type="button" className="botao-primario" onClick={voltarAoInicio}>
              Voltar para o início
            </button>
            <button
              type="button"
              className="botao-link"
              onClick={() => {
                voltarAoInicio();
                iniciarFluxo("agendar");
              }}
            >
              Fazer outro agendamento
            </button>
          </footer>
        </section>
      </LayoutCliente>
    );
  }

  if (modo === "inicio") {
    return (
      <LayoutCliente>
        <section className="inicio">
          <h1>Agende seu Horário</h1>
          <p className="inicio-subtitulo">
            Faça seu agendamento de forma rápida e simples, escolhendo o melhor horário para você.
          </p>
          {erro && <p className="mensagem-erro">{erro}</p>}
          <div className="acoes-inicio">
            <button type="button" className="botao-primario" onClick={() => iniciarFluxo("agendar")}>
              Agendar Agora <IconeSetaDireita />
            </button>
            <button type="button" className="botao-contorno" onClick={() => iniciarFluxo("ver")}>
              Ver Horários <IconeRelogio />
            </button>
          </div>
          <div className="inicio-meu-agendamento">
            <p>Já tem um agendamento? Veja, remarque ou cancele por aqui.</p>
            <div className="acoes-inicio">
              <button
                type="button"
                className="botao-contorno"
                onClick={() => {
                  setErro(null);
                  setModo("meus-agendamentos");
                }}
              >
                Meu Agendamento <IconeCalendario />
              </button>
            </div>
          </div>
          {configuracoes && <InfoDaClinica configuracoes={configuracoes} />}
        </section>

        <section className="como-funciona">
          <h2>Como funciona</h2>
          <div className="como-funciona-cartoes">
            {!temUmProfissional && (
              <article>
                <span className="como-funciona-icone">
                  <IconePessoas tamanho={26} />
                </span>
                <h3>Escolha o Profissional</h3>
                <p>Selecione o profissional que irá te atender.</p>
              </article>
            )}
            <article>
              <span className="como-funciona-icone">
                <IconeServico tamanho={26} />
              </span>
              <h3>Escolha o Serviço</h3>
              <p>Selecione o serviço que deseja agendar.</p>
            </article>
            <article>
              <span className="como-funciona-icone">
                <IconeCalendario tamanho={26} />
              </span>
              <h3>Selecione o Horário</h3>
              <p>Escolha a data e horário que melhor se encaixa na sua agenda.</p>
            </article>
            <article>
              <span className="como-funciona-icone">
                <IconeConfirmado tamanho={26} />
              </span>
              <h3>Confirme seu Agendamento</h3>
              <p>Preencha seus dados e confirme sua reserva.</p>
            </article>
          </div>
        </section>
      </LayoutCliente>
    );
  }

  if (modo === "meus-agendamentos") {
    return (
      <LayoutCliente>
        <MeusAgendamentos onVoltar={voltarAoInicio} />
      </LayoutCliente>
    );
  }

  return (
    <LayoutCliente>
      <section className="passo">
        <header className="passo-cabecalho">
          <h2>{TITULOS_ETAPA[etapa]}</h2>
          <span className="passo-indicador">
            Passo {indiceEtapa + 1}/{etapas.length}
          </span>
        </header>
        <div className="passo-progresso" aria-hidden="true">
          <span style={{ width: `${((indiceEtapa + 1) / etapas.length) * 100}%` }} />
        </div>

        <div className="passo-corpo">
          {erro && <p className="mensagem-erro">{erro}</p>}

          {etapa === "profissional" && (
            <>
              <p className="passo-dica">Com quem você quer ser atendido(a)?</p>
              <SeletorProfissional
                profissionais={profissionais}
                selecionadoId={profissionalId}
                onSelecionar={selecionarProfissional}
              />
            </>
          )}

          {etapa === "servico" && (
            <>
              <p className="passo-dica">Você pode escolher mais de um.</p>
              <SeletorTratamentos
                tratamentos={tratamentosDoProfissional}
                selecionadosIds={tratamentoIds}
                onAlternar={alternarTratamento}
              />
              {tratamentosSelecionados.getQuantidade() > 0 && (
                <p className="selecao-resumo" aria-live="polite">
                  <span>
                    {tratamentosSelecionados.getQuantidade() === 1
                      ? "1 serviço"
                      : `${tratamentosSelecionados.getQuantidade()} serviços`}{" "}
                    · {new Duracao(duracaoDoTitular).formatar()}
                  </span>
                  <strong>{new Dinheiro(valorDoTitular).formatar()}</strong>
                </p>
              )}

              <div className={`vem-junto ${vemAcompanhante ? "ativo" : ""}`}>
                <label className="vem-junto-opcao">
                  <input
                    type="checkbox"
                    checked={vemAcompanhante}
                    onChange={(evento) => {
                      setVemAcompanhante(evento.target.checked);
                      // Em dupla, quem agenda é a 1ª pessoa: "Para outra pessoa" não se aplica.
                      if (evento.target.checked) {
                        setParaOutraPessoa(false);
                      }
                    }}
                  />
                  <span>Agendar para duas pessoas</span>
                </label>
                <p className="vem-junto-dica">
                  {vemAcompanhante
                    ? "Uma é atendida logo depois da outra. Escolha abaixo os serviços da 2ª pessoa."
                    : "Marque só se vierem duas pessoas juntas, no mesmo horário."}
                </p>

                {vemAcompanhante && (
                  <>
                    <h3 className="passo-secao">Serviços da 2ª pessoa</h3>
                    <SeletorTratamentos
                      tratamentos={tratamentosDoProfissional}
                      selecionadosIds={acompanhanteTratamentoIds}
                      onAlternar={alternarTratamentoDoAcompanhante}
                    />
                    {tratamentosDoAcompanhante.getQuantidade() > 0 && (
                      <p className="selecao-resumo" aria-live="polite">
                        <span>
                          Total das duas · {new Duracao(duracaoTotal).formatar()}
                        </span>
                        <strong>{new Dinheiro(valorTotal).formatar()}</strong>
                      </p>
                    )}
                  </>
                )}
              </div>
            </>
          )}

          {etapa === "data" && (
            <>
              <SeletorData data={data} onSelecionar={setData} calendario={calendario} />
            </>
          )}

          {etapa === "horarios" && (
            <>
              <p className="passo-data">{new DataAgenda(data).formatarPorExtenso()}</p>
              <p className="passo-dica">
                {modo === "ver" ? "Horários livres para atendimentos. " : ""}
                Agendamentos pelo site com pelo menos {Clinica.ANTECEDENCIA_MINIMA_HORAS}h de
                antecedência.
              </p>
              <SeletorHorario
                horarios={horariosDisponiveis}
                selecionado={horarioInicio}
                onSelecionar={selecionarHorario}
                carregando={carregandoHorarios}
              />
            </>
          )}

          {etapa === "dados" && (
            <>
              <ResumoAgendamento {...resumoEscolhido} />
              {conferindo && (
                <ConfirmacaoAgendamento
                  resumo={resumoEscolhido}
                  quemAgenda={quemAgenda}
                  enviando={enviando}
                  erro={erro}
                  onRevisar={fecharConferencia}
                  onConfirmar={confirmarAgendamento}
                />
              )}
              <h3 className="passo-secao">Seus dados</h3>
              {tentouConfirmar && errosDosDados.dataHorario && (
                <p className="mensagem-erro">{errosDosDados.dataHorario}</p>
              )}
              <div className="formulario-cliente">
                {!vemAcompanhante && (
                <fieldset className="para-quem">
                  <legend>Para quem é o atendimento?</legend>
                  <div className="para-quem-opcoes" role="radiogroup">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={!paraOutraPessoa}
                      className={`para-quem-opcao ${!paraOutraPessoa ? "selecionada" : ""}`}
                      onClick={() => setParaOutraPessoa(false)}
                    >
                      Para mim
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={paraOutraPessoa}
                      className={`para-quem-opcao ${paraOutraPessoa ? "selecionada" : ""}`}
                      onClick={() => setParaOutraPessoa(true)}
                    >
                      Para outra pessoa
                    </button>
                  </div>
                  {paraOutraPessoa && (
                    <p className="para-quem-dica">
                      Ex.: um filho, a mãe ou uma amiga. Os avisos chegam no seu WhatsApp e você
                      pode remarcar ou cancelar com o seu telefone.
                    </p>
                  )}
                </fieldset>
                )}
                {paraOutraPessoa && (
                  <label className="campo-rotulo">
                    <span>
                      Seu nome <span className="campo-obrigatorio">*</span>
                    </span>
                    <input
                      type="text"
                      className={`campo ${tentouConfirmar && errosDosDados.responsavel ? "invalido" : ""}`}
                      placeholder="Quem está agendando"
                      autoComplete="name"
                      required
                      aria-invalid={tentouConfirmar && Boolean(errosDosDados.responsavel)}
                      value={responsavelNome}
                      onChange={(evento) => setResponsavelNome(evento.target.value)}
                    />
                    {tentouConfirmar && errosDosDados.responsavel && (
                      <span className="campo-erro">{errosDosDados.responsavel}</span>
                    )}
                  </label>
                )}
                <label className="campo-rotulo">
                  <span>
                    {paraOutraPessoa
                      ? "Nome de quem vai ser atendido"
                      : vemAcompanhante
                        ? "Seu nome"
                        : "Nome"}{" "}
                    <span className="campo-obrigatorio">*</span>
                  </span>
                  <input
                    type="text"
                    className={`campo ${tentouConfirmar && errosDosDados.nome ? "invalido" : ""}`}
                    placeholder={paraOutraPessoa ? "Nome completo da pessoa" : "Seu nome completo"}
                    autoComplete={paraOutraPessoa ? "off" : "name"}
                    required
                    aria-invalid={tentouConfirmar && Boolean(errosDosDados.nome)}
                    value={clienteNome}
                    onChange={(evento) => setClienteNome(evento.target.value)}
                  />
                  {tentouConfirmar && errosDosDados.nome && (
                    <span className="campo-erro">{errosDosDados.nome}</span>
                  )}
                </label>
                {vemAcompanhante && (
                  <label className="campo-rotulo">
                    <span>
                      Nome da 2ª pessoa <span className="campo-obrigatorio">*</span>
                    </span>
                    <input
                      type="text"
                      className={`campo ${tentouConfirmar && errosDosDados.acompanhante ? "invalido" : ""}`}
                      placeholder="Nome completo da 2ª pessoa"
                      autoComplete="off"
                      required
                      aria-invalid={tentouConfirmar && Boolean(errosDosDados.acompanhante)}
                      value={acompanhanteNome}
                      onChange={(evento) => setAcompanhanteNome(evento.target.value)}
                    />
                    {tentouConfirmar && errosDosDados.acompanhante && (
                      <span className="campo-erro">{errosDosDados.acompanhante}</span>
                    )}
                  </label>
                )}
                <label className="campo-rotulo">
                  <span>
                    {paraOutraPessoa ? "Seu telefone (WhatsApp)" : "Telefone"}{" "}
                    <span className="campo-obrigatorio">*</span>
                  </span>
                  <input
                    type="tel"
                    className={`campo ${tentouConfirmar && errosDosDados.telefone ? "invalido" : ""}`}
                    placeholder="(00) 00000-0000"
                    autoComplete="tel"
                    inputMode="tel"
                    required
                    aria-invalid={tentouConfirmar && Boolean(errosDosDados.telefone)}
                    value={clienteTelefone}
                    onChange={(evento) =>
                      setClienteTelefone(new Telefone(evento.target.value).formatar())
                    }
                  />
                  {tentouConfirmar && errosDosDados.telefone && (
                    <span className="campo-erro">{errosDosDados.telefone}</span>
                  )}
                </label>
                <SeletorFormaDePagamento
                  valor={formaDePagamento}
                  onEscolher={setFormaDePagamento}
                  erro={tentouConfirmar ? errosDosDados.formaDePagamento : null}
                  totais={{
                    normal: valorSemCredito,
                    credito: valorNoCredito,
                  }}
                />
                <p className="campo-legenda">
                  <span className="campo-obrigatorio">*</span> Campos obrigatórios
                </p>
              </div>
            </>
          )}
        </div>

        <footer className="passo-rodape">
          <button
            type="button"
            className="botao-contorno"
            onClick={indiceEtapa === 0 ? voltarAoInicio : voltarEtapa}
          >
            <IconeSetaEsquerda /> {indiceEtapa === 0 ? "Cancelar" : "Voltar"}
          </button>

          {etapa === "dados" ? (
            <button
              type="button"
              className="botao-primario"
              disabled={enviando}
              onClick={pedirConfirmacao}
            >
              Confirmar agendamento
            </button>
          ) : (
            <button
              type="button"
              className="botao-primario"
              disabled={!podeAvancar}
              onClick={avancarEtapa}
            >
              {etapa === "horarios" && modo === "ver" ? "Agendar este horário" : "Próximo"}{" "}
              <IconeSetaDireita />
            </button>
          )}
        </footer>
      </section>
    </LayoutCliente>
  );
}
