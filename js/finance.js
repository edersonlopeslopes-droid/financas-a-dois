// Cálculos do mês: receitas, contas, saldos, linha do tempo e projeções.
// Funções puras: recebem o estado carregado do banco e devolvem números prontos para a tela.
import { addMonths, monthDiff, dayInMonth, makeCalendar, monthOf } from './dates.js';

export const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const byStart = (a, b) => (a.start_month < b.start_month ? -1 : a.start_month > b.start_month ? 1 : 0);

export function buildContext(state) {
  const settings = state.workspace?.settings || {};
  const cal = makeCalendar(settings, state.holidays || []);
  const idx = (rows, keyFn) => {
    const m = new Map();
    for (const r of rows || []) m.set(keyFn(r), r);
    return m;
  };
  return {
    state,
    settings,
    cal,
    incomeMonth: idx(state.incomeMonths, (r) => `${r.source_id}|${r.month}`),
    entry: idx(state.billEntries, (r) => `${r.series_id}|${r.month}`),
    balance: idx(state.monthBalances, (r) => r.month),
    salaryBases: groupSorted(state.salaryBases),
    valeConfigs: groupSorted(state.valeConfigs),
    cache: new Map(),
  };
}

function groupSorted(rows) {
  const m = new Map();
  for (const r of rows || []) {
    if (!m.has(r.source_id)) m.set(r.source_id, []);
    m.get(r.source_id).push(r);
  }
  for (const list of m.values()) list.sort(byStart);
  return m;
}

function latestUpTo(list, month) {
  let found = null;
  for (const r of list || []) if (r.start_month <= month) found = r;
  return found;
}

// ---------------------------------------------------------------- Receitas

export function paydayAuto(ctx, source, month) {
  if (source.payday_rule === 'dia' && source.payday_day) return dayInMonth(month, source.payday_day);
  return ctx.cal.nthBusinessDay(month, 5);
}

/** Salário previsto do mês: ajuste do mês > última previsão vigente. */
export function salaryFor(ctx, sourceId, month) {
  const im = ctx.incomeMonth.get(`${sourceId}|${month}`);
  if (im && num(im.salary_amount) !== null) return { amount: num(im.salary_amount), origin: 'mes' };
  const base = latestUpTo(ctx.salaryBases.get(sourceId), month);
  if (base) return { amount: num(base.amount) || 0, origin: base.start_month === month ? 'novo' : 'previsao', base };
  return null;
}

/** Vale do mês (ou null). */
export function valeFor(ctx, sourceId, month) {
  const im = ctx.incomeMonth.get(`${sourceId}|${month}`);
  if (im?.vale_skip) return null;
  const cfg = latestUpTo(ctx.valeConfigs.get(sourceId), month);
  if (!cfg) return null;
  if (!cfg.recurring && cfg.start_month !== month) return null;
  const amount = im && num(im.vale_amount) !== null ? num(im.vale_amount) : num(cfg.amount) || 0;
  if (!amount) return null;
  const date = im?.vale_date || dayInMonth(month, cfg.day || 20);
  return {
    amount,
    date,
    isAdvance: cfg.is_advance !== false,
    recurring: !!cfg.recurring,
    config: cfg,
    adjusted: !!(im && (num(im.vale_amount) !== null || im.vale_date)),
  };
}

export function incomesFor(ctx, month) {
  const items = [];
  for (const source of ctx.state.sources || []) {
    if (source.active === false) continue;
    const im = ctx.incomeMonth.get(`${source.id}|${month}`) || null;
    const sal = salaryFor(ctx, source.id, month);
    const vale = valeFor(ctx, source.id, month);
    const autoDate = paydayAuto(ctx, source, month);
    let valeEffective = 0;

    if (vale) {
      const received = num(im?.vale_received_amount) !== null;
      valeEffective = received ? num(im.vale_received_amount) : vale.amount;
      items.push({
        key: `${source.id}|vale`,
        kind: 'vale',
        sourceId: source.id,
        sourceName: source.name,
        label: vale.isAdvance ? 'Vale (adiantamento)' : 'Vale (receita adicional)',
        date: vale.date,
        forecast: vale.amount,
        received,
        receivedAmount: received ? num(im.vale_received_amount) : null,
        receivedDate: received ? im.vale_received_date : null,
        effective: valeEffective,
        effectiveDate: received ? (im.vale_received_date || vale.date) : vale.date,
        isAdvance: vale.isAdvance,
        recurring: vale.recurring,
        adjusted: vale.adjusted,
      });
    }

    if (sal) {
      const advance = vale && vale.isAdvance;
      const forecast = round2(sal.amount - (advance ? vale.amount : 0));
      const expectedNow = round2(sal.amount - (advance ? valeEffective : 0));
      const received = num(im?.salary_received_amount) !== null;
      const date = im?.payday_date || autoDate;
      items.push({
        key: `${source.id}|salario`,
        kind: 'salario',
        sourceId: source.id,
        sourceName: source.name,
        label: advance ? 'Salário (restante após o vale)' : 'Salário',
        date,
        dateIsManual: !!im?.payday_date,
        autoDate,
        gross: sal.amount,
        salaryOrigin: sal.origin,
        advanceDiscount: advance ? valeEffective : 0,
        forecast,
        expectedNow,
        received,
        receivedAmount: received ? num(im.salary_received_amount) : null,
        receivedDate: received ? im.salary_received_date : null,
        effective: received ? num(im.salary_received_amount) : expectedNow,
        effectiveDate: received ? (im.salary_received_date || date) : date,
      });
    }
  }
  return items;
}

// ---------------------------------------------------------------- Contas

export function currentVersion(series, month) {
  const versions = [...(series.versions || [])].sort((a, b) => (a.from < b.from ? -1 : 1));
  let v = versions[0] || {};
  for (const x of versions) if (x.from <= month) v = x;
  return v;
}

export function seriesEndMonth(series) {
  let end = series.end_month || null;
  if (series.kind === 'avulsa') end = series.start_month;
  if (series.kind === 'parcelada') {
    const last = addMonths(series.start_month, (series.installments_total || 1) - (series.start_installment || 1));
    end = end && end < last ? end : last;
  }
  return end;
}

export function seriesActive(series, month) {
  if (month < series.start_month) return false;
  const end = seriesEndMonth(series);
  return !end || month <= end;
}

export function dueDateFor(ctx, rule, day, month) {
  if (rule === '5du') return ctx.cal.nthBusinessDay(month, 5);
  if (rule === 'dia20') return dayInMonth(month, 20);
  return dayInMonth(month, day || 1);
}

export function billsFor(ctx, month, today) {
  const out = [];
  for (const s of ctx.state.billSeries || []) {
    if (!seriesActive(s, month)) continue;
    const entry = ctx.entry.get(`${s.id}|${month}`) || null;
    if (entry?.skipped && !entry?.paid) continue;
    const v = currentVersion(s, month);
    const ov = entry?.override || {};
    const name = ov.name ?? v.name ?? 'Conta';
    const amount = num(ov.amount) ?? num(v.amount) ?? 0;
    const rule = ov.due_rule ?? v.due_rule ?? 'outra';
    const dueDate = ov.due_date || dueDateFor(ctx, rule, v.due_day, month);
    let installment = null;
    if (s.kind === 'parcelada') {
      const n = (s.start_installment || 1) + monthDiff(s.start_month, month);
      installment = { n, total: s.installments_total, isLast: n === s.installments_total, endMonth: seriesEndMonth(s) };
    }
    const paid = !!entry?.paid;
    const paidAmount = paid ? (num(entry.paid_amount) ?? amount) : null;
    const paidDate = paid ? (entry.paid_date || dueDate) : null;
    const status = paid ? 'paga' : (dueDate < today ? 'atrasada' : 'a_pagar');
    out.push({
      key: `${s.id}|${month}`,
      seriesId: s.id,
      entryId: entry?.id || null,
      kind: s.kind,
      name,
      amount,
      rule: ov.due_date && !ov.due_rule ? 'outra' : rule,
      dueDate,
      installment,
      paid,
      paidAmount,
      paidDate,
      status,
      effective: paid ? paidAmount : amount,
      effectiveDate: paid ? paidDate : dueDate,
      hasOverride: !!(entry?.override && Object.keys(entry.override).length),
      notes: s.notes || '',
      series: s,
    });
  }
  out.sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : a.name.localeCompare(b.name, 'pt-BR')));
  return out;
}

// ---------------------------------------------------------------- Mês

function earliestDataMonth(ctx) {
  const s = ctx.state;
  const months = [
    ...(s.salaryBases || []).map((r) => r.start_month),
    ...(s.valeConfigs || []).map((r) => r.start_month),
    ...(s.billSeries || []).map((r) => r.start_month),
    ...(s.incomeMonths || []).map((r) => r.month),
    ...(s.monthBalances || []).map((r) => r.month),
  ].filter(Boolean).sort();
  return months[0] || null;
}

/** Saldo inicial: informado no mês, ou transportado do fim do mês anterior. */
export function openingFor(ctx, month, today) {
  const manual = ctx.balance.get(month);
  if (manual && num(manual.opening_balance) !== null) return { value: num(manual.opening_balance), origin: 'informado' };
  if (ctx.settings.carry_balance === false) return { value: 0, origin: 'nenhum' };
  const first = earliestDataMonth(ctx);
  if (!first || month <= first || monthDiff(first, month) > 120) return { value: 0, origin: 'nenhum' };
  const prev = computeMonth(ctx, addMonths(month, -1), today);
  return { value: prev.totals.projectedEnd, origin: 'transportado' };
}

export function computeMonth(ctx, month, today) {
  const ck = `${month}|${today}`;
  if (ctx.cache.has(ck)) return ctx.cache.get(ck);

  const opening = openingFor(ctx, month, today);
  const incomes = incomesFor(ctx, month);
  const bills = billsFor(ctx, month, today);

  const sum = (arr, f) => round2(arr.reduce((t, x) => t + (Number(f(x)) || 0), 0));
  const incomeForecast = sum(incomes, (i) => i.forecast);
  const incomeReceived = sum(incomes.filter((i) => i.received), (i) => i.receivedAmount);
  const incomeEffective = sum(incomes, (i) => i.effective);
  const expenseForecast = sum(bills, (b) => b.amount);
  const expensePaid = sum(bills.filter((b) => b.paid), (b) => b.paidAmount);
  const expenseEffective = sum(bills, (b) => b.effective);
  const expenseOpen = sum(bills.filter((b) => !b.paid), (b) => b.amount);
  const overdue = bills.filter((b) => b.status === 'atrasada');

  const totals = {
    opening: opening.value,
    openingOrigin: opening.origin,
    incomeForecast,
    incomeReceived,
    incomePending: round2(incomeEffective - incomeReceived),
    expenseForecast,
    expensePaid,
    expenseOpen,
    overdueAmount: sum(overdue, (b) => b.amount),
    overdueCount: overdue.length,
    currentBalance: round2(opening.value + incomeReceived - expensePaid),
    projectedEnd: round2(opening.value + incomeEffective - expenseEffective),
    monthNet: round2(incomeEffective - expenseEffective),
  };

  // Linha do tempo: entradas e saídas agrupadas por data.
  const days = new Map();
  const dayOf = (date) => {
    if (!days.has(date)) days.set(date, { date, inflow: 0, outflow: 0, incomes: [], bills: [] });
    return days.get(date);
  };
  for (const i of incomes) {
    const d = dayOf(i.effectiveDate);
    d.inflow = round2(d.inflow + i.effective);
    d.incomes.push(i);
  }
  for (const b of bills) {
    const d = dayOf(b.effectiveDate);
    d.outflow = round2(d.outflow + b.effective);
    d.bills.push(b);
  }
  const timeline = [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  let running = opening.value;
  let min = { value: opening.value, date: null };
  let firstNegative = null;
  for (const d of timeline) {
    // No mesmo dia, considera primeiro as entradas e depois os vencimentos.
    const afterIn = round2(running + d.inflow);
    running = round2(afterIn - d.outflow);
    d.balanceAfter = running;
    d.monthOf = monthOf(d.date);
    if (running < min.value) min = { value: running, date: d.date };
    if (running < 0 && !firstNegative) firstNegative = { value: running, date: d.date };
  }

  const endingInstallments = bills.filter((b) => b.installment?.isLast);

  const result = { month, incomes, bills, totals, timeline, minBalance: min, firstNegative, endingInstallments };
  ctx.cache.set(ck, result);
  return result;
}

export function projectMonths(ctx, fromMonth, count, today) {
  const list = [];
  for (let i = 0; i < count; i++) list.push(computeMonth(ctx, addMonths(fromMonth, i), today));
  return list;
}
