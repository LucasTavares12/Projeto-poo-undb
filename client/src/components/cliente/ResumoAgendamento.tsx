import { DataAgenda } from "../../models/DataAgenda";
import { Dinheiro } from "../../models/Dinheiro";
import { Duracao } from "../../models/Duracao";
import { IconeBrilho, IconeCalendario, IconeDinheiro, IconePessoas, IconeRelogio } from "../Icones";
import { FormaDePagamento } from "../../models/FormaDePagamento";
import type { CodigoFormaDePagamento } from "../../services/types";

/** Segunda pessoa que vem junto: atendida logo depois da primeira. */
export interface AcompanhanteNoResumo {
  /** Nome de quem é atendida primeiro (vazio = ainda não digitou). */
  titular: string;
  nome: string;
  tratamentos: string[];
  /** Horário em que a segunda pessoa começa (null = horário ainda não escolhido). */
  horario: string | null;
}

interface Props {
  profissional: string;
  tratamentos: string[];
  data: string;
  horario: string | null;
  duracaoMinutos: number;
  valor: number;
  /** Como o cliente vai pagar (ausente = não mostra a linha; null = ainda não escolheu). */
  formaDePagamento?: CodigoFormaDePagamento | null;
  /** Total nas outras formas de pagamento: no crédito, se for diferente, aparece para comparar. */
  valorSemCredito?: number;
  /** Quando vêm duas pessoas: os serviços de cada uma, com o horário de cada uma. */
  acompanhante?: AcompanhanteNoResumo | null;
}

/** Cartão com tudo o que foi escolhido: usado antes de confirmar e na tela de sucesso. */
export function ResumoAgendamento({
  profissional,
  tratamentos,
  data,
  horario,
  duracaoMinutos,
  valor,
  formaDePagamento,
  valorSemCredito,
  acompanhante,
}: Props) {
  const valorMudouNoCredito =
    formaDePagamento === "CARTAO_CREDITO" &&
    valorSemCredito !== undefined &&
    Math.abs(valorSemCredito - valor) >= 0.005;
  return (
    <div className="resumo">
      <ul className="resumo-itens">
        <li>
          <IconeCalendario tamanho={18} />
          <span>
            <small>Data e horário</small>
            <strong>
              {new DataAgenda(data).formatarPorExtenso()}
              {horario && ` às ${horario}`}
            </strong>
          </span>
        </li>
        <li>
          <IconePessoas tamanho={18} />
          <span>
            <small>Profissional</small>
            <strong>{profissional}</strong>
          </span>
        </li>
        {acompanhante ? (
          <>
            <li>
              <IconeBrilho tamanho={18} />
              <span>
                <small>
                  {acompanhante.titular.trim() || "1ª pessoa"}
                  {horario && ` · às ${horario}`}
                </small>
                <strong>{tratamentos.join(", ")}</strong>
              </span>
            </li>
            <li>
              <IconeBrilho tamanho={18} />
              <span>
                <small>
                  {acompanhante.nome.trim() || "2ª pessoa"}
                  {acompanhante.horario && ` · às ${acompanhante.horario}`}
                </small>
                <strong>{acompanhante.tratamentos.join(", ")}</strong>
              </span>
            </li>
          </>
        ) : (
          <li>
            <IconeBrilho tamanho={18} />
            <span>
              <small>{tratamentos.length === 1 ? "Serviço" : "Serviços"}</small>
              <strong>{tratamentos.join(", ")}</strong>
            </span>
          </li>
        )}
        <li>
          <IconeRelogio tamanho={18} />
          <span>
            <small>{acompanhante ? "Duração (as duas, uma depois da outra)" : "Duração"}</small>
            <strong>{new Duracao(duracaoMinutos).formatar()}</strong>
          </span>
        </li>
        {formaDePagamento !== undefined && (
          <li>
            <IconeDinheiro tamanho={18} />
            <span>
              <small>Forma de pagamento</small>
              <strong>{FormaDePagamento.de(formaDePagamento)?.getNome() ?? "A escolher"}</strong>
            </span>
          </li>
        )}
      </ul>
      <div className="resumo-total">
        <span>
          Valor total
          {valorMudouNoCredito && <small>no cartão de crédito</small>}
        </span>
        <strong>{new Dinheiro(valor).formatar()}</strong>
      </div>
      {valorMudouNoCredito && (
        <p className="resumo-aviso-credito">
          No Pix, débito ou dinheiro: {new Dinheiro(valorSemCredito).formatar()}
        </p>
      )}
    </div>
  );
}
