/**
 * DuracaoDoAtendimento: tempo que vários tratamentos ocupam juntos na agenda.
 *  [C1] nenhum ou um tratamento: a própria duração
 *  [C2] dois tratamentos: o mais demorado
 *  [C3] três ou mais: soma tudo menos o segundo mais demorado
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { DuracaoDoAtendimento } from "../src/module/DuracaoDoAtendimento";

describe("DuracaoDoAtendimento.calcular", () => {
  test("[C1] nenhum ou um tratamento", () => {
    assert.equal(DuracaoDoAtendimento.calcular([]), 0);
    assert.equal(DuracaoDoAtendimento.calcular([60]), 60);
  });

  test("[C2] dois tratamentos duram o tempo do mais demorado", () => {
    assert.equal(DuracaoDoAtendimento.calcular([30, 60]), 60);
    assert.equal(DuracaoDoAtendimento.calcular([30, 30]), 30);
    assert.equal(DuracaoDoAtendimento.calcular([60, 90]), 90);
  });

  test("[C3] a partir do terceiro, os outros somam", () => {
    assert.equal(DuracaoDoAtendimento.calcular([60, 30, 30]), 90);
    assert.equal(DuracaoDoAtendimento.calcular([90, 60, 30]), 120);
    assert.equal(DuracaoDoAtendimento.calcular([60, 30, 30, 30]), 120);
  });
});
