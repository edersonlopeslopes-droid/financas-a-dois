// Testes dos cálculos. Rode com: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCalendar, easter, parseBRDate, addMonths } from '../js/dates.js';
import { buildContext, computeMonth } from '../js/finance.js';

const cal = makeCalendar({ saturday_business: true });
const calSemSabado = makeCalendar({ saturday_business: false });

test('Páscoa', () => {
  assert.equal(easter(2026), '2026-04-05');
  assert.equal(easter(2027), '2027-03-28');
});

test('5º dia útil com sábado contando', () => {
  // Jan/2027: 1 (sex) é feriado; 2 sáb, 4 seg, 5 ter, 6 qua, 7 qui
  assert.equal(cal.nthBusinessDay('2027-01'), '2027-01-07');
  // Dez/2026: 1 ter, 2 qua, 3 qui, 4 sex, 5 sáb
  assert.equal(cal.nthBusinessDay('2026-12'), '2026-12-05');
});

test('5º dia útil sem sábado', () => {
  assert.equal(calSemSabado.nthBusinessDay('2026-12'), '2026-12-07');
  assert.equal(calSemSabado.nthBusinessDay('2027-01'), '2027-01-08');
});

test('feriado personalizado afeta o cálculo', () => {
  const c = makeCalendar({ saturday_business: false }, [{ date: '2026-12-03', name: 'Municipal', yearly: true }]);
  assert.equal(c.nthBusinessDay('2026-12'), '2026-12-08');
  assert.equal(c.isBusinessDay('2027-12-03'), false);
});

test('datas BR', () => {
  assert.equal(parseBRDate('05/12/2026'), '2026-12-05');
  assert.equal(parseBRDate('31/02/2026'), null);
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
});

function baseState(extra = {}) {
  return {
    workspace: { settings: { saturday_business: false, carry_balance: true } },
    sources: [{ id: 's1', name: 'Salário', payday_rule: '5du' }],
    salaryBases: [{ source_id: 's1', start_month: '2026-12', amount: 3000 }],
    valeConfigs: [{ source_id: 's1', start_month: '2026-12', amount: 1000, day: 20, recurring: true, is_advance: true }],
    incomeMonths: [],
    monthBalances: [],
    billSeries: [],
    billEntries: [],
    holidays: [],
    ...extra,
  };
}

test('vale como adiantamento: R$ 1.000 no vale e R$ 2.000 no pagamento', () => {
  const ctx = buildContext(baseState());
  const m = computeMonth(ctx, '2027-01', '2027-01-01');
  const vale = m.incomes.find((i) => i.kind === 'vale');
  const sal = m.incomes.find((i) => i.kind === 'salario');
  assert.equal(vale.forecast, 1000);
  assert.equal(vale.date, '2027-01-20');
  assert.equal(sal.forecast, 2000);
  assert.equal(sal.date, '2027-01-08');
  assert.equal(m.totals.incomeForecast, 3000);
});

test('vale como receita adicional soma ao salário', () => {
  const s = baseState();
  s.valeConfigs[0].is_advance = false;
  const m = computeMonth(buildContext(s), '2027-01', '2027-01-01');
  assert.equal(m.totals.incomeForecast, 4000);
});

test('salário vira previsão dos meses seguintes e ajuste de um mês não afeta os outros', () => {
  const s = baseState({
    incomeMonths: [{ source_id: 's1', month: '2027-02', salary_amount: 3500 }],
    salaryBases: [
      { source_id: 's1', start_month: '2026-12', amount: 3000 },
      { source_id: 's1', start_month: '2027-04', amount: 3200 },
    ],
  });
  const ctx = buildContext(s);
  const gross = (mo) => computeMonth(ctx, mo, '2026-12-01').incomes.find((i) => i.kind === 'salario').gross;
  assert.equal(gross('2027-01'), 3000);
  assert.equal(gross('2027-02'), 3500);
  assert.equal(gross('2027-03'), 3000);
  assert.equal(gross('2027-05'), 3200);
});

test('parcelamento em andamento: 3 de 10 e termina no mês certo', () => {
  const s = baseState({
    billSeries: [{
      id: 'b1', kind: 'parcelada', start_month: '2026-12', start_installment: 3, installments_total: 10,
      versions: [{ from: '2026-12', name: 'Geladeira', amount: 250, due_rule: 'outra', due_day: 10 }],
    }],
  });
  const ctx = buildContext(s);
  const dez = computeMonth(ctx, '2026-12', '2026-12-01');
  assert.equal(dez.bills[0].installment.n, 3);
  const jul = computeMonth(ctx, '2027-07', '2026-12-01');
  assert.equal(jul.bills[0].installment.n, 10);
  assert.equal(jul.endingInstallments.length, 1);
  const ago = computeMonth(ctx, '2027-08', '2026-12-01');
  assert.equal(ago.bills.length, 0);
});

test('saldo cai abaixo de zero antes do pagamento mesmo com mês positivo', () => {
  const s = baseState({
    valeConfigs: [],
    billSeries: [{
      id: 'b1', kind: 'recorrente', start_month: '2026-12',
      versions: [{ from: '2026-12', name: 'Aluguel', amount: 1200, due_rule: 'outra', due_day: 2 }],
    }],
    monthBalances: [{ month: '2027-01', opening_balance: 500 }],
  });
  const m = computeMonth(buildContext(s), '2027-01', '2027-01-01');
  assert.equal(m.totals.projectedEnd, 2300);
  assert.equal(m.firstNegative.date, '2027-01-02');
  assert.equal(m.firstNegative.value, -700);
});

test('versões: alterar a partir de um mês preserva os anteriores', () => {
  const s = baseState({
    billSeries: [{
      id: 'b1', kind: 'recorrente', start_month: '2026-12',
      versions: [
        { from: '2026-12', name: 'Internet', amount: 100, due_rule: 'dia20' },
        { from: '2027-03', name: 'Internet', amount: 130, due_rule: 'dia20' },
      ],
    }],
    billEntries: [{ series_id: 'b1', month: '2027-01', override: { amount: 90 } }],
  });
  const ctx = buildContext(s);
  const amt = (mo) => computeMonth(ctx, mo, '2026-12-01').bills[0].amount;
  assert.equal(amt('2026-12'), 100);
  assert.equal(amt('2027-01'), 90);
  assert.equal(amt('2027-02'), 100);
  assert.equal(amt('2027-03'), 130);
});

test('saldo transportado do mês anterior', () => {
  const s = baseState({ valeConfigs: [], monthBalances: [{ month: '2026-12', opening_balance: 100 }] });
  const ctx = buildContext(s);
  const jan = computeMonth(ctx, '2027-01', '2026-12-01');
  assert.equal(jan.totals.opening, 3100);
  assert.equal(jan.totals.openingOrigin, 'transportado');
});
