import * as D from './dates.js';
import * as F from './finance.js';
import { SupabaseStore, DemoStore } from './store.js';

// ====================================================================== utilidades
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const root = $('#app');
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = (v) => BRL.format(Number(v) || 0);
const signed = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + BRL.format(Math.abs(Number(v) || 0));
const moneyInput = (v) => (v === null || v === undefined || v === '' ? ''
  : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function parseMoney(str) {
  let s = String(str ?? '').replace(/[R$\s]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if ((s.match(/\./g) || []).length > 1 || /^\d{1,3}\.\d{3}$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

const RULE_LABEL = { dia20: 'Dia 20', '5du': '5º dia útil', outra: 'Data fixa' };
const KIND_LABEL = { avulsa: 'Avulsa', recorrente: 'Recorrente', parcelada: 'Parcelada' };
const STATUS_LABEL = { paga: 'Paga', atrasada: 'Atrasada', a_pagar: 'A pagar' };

// ====================================================================== estado
const S = {
  store: null,
  user: null,
  workspaces: [],
  wsId: null,
  data: null,
  ctx: null,
  month: D.currentMonth(),
  tab: 'mes',
  sync: 'ok',
  unsub: null,
  members: [],
  invites: [],
  lastInvite: null,
};

const today = () => D.todayISO();
const ws = () => S.data?.workspace || {};
const settings = () => ws().settings || {};

// ====================================================================== início
async function boot() {
  const cfg = window.APP_CONFIG || {};
  if (cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY) {
    try {
      const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
      S.store = new SupabaseStore((u, k, o) => createClient(u, k, { ...o, auth: { ...o.auth, flowType: 'implicit' } }),
        cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
    } catch (e) {
      renderMessage('Não foi possível carregar o sistema', 'Verifique sua conexão com a internet e recarregue a página.');
      return;
    }
    S.store.onAuthChange((event, user) => {
      if (event === 'PASSWORD_RECOVERY') { S.user = user; openNewPassword(); }
      if (event === 'SIGNED_OUT') { S.user = null; S.unsub?.(); renderAuth(); }
    });
  } else {
    S.store = new DemoStore();
  }
  S.user = await S.store.getUser();
  if (!S.user) return renderAuth();
  await afterLogin();
}

async function afterLogin() {
  renderMessage('Carregando…', '');
  try {
    await S.store.acceptInvites().catch(() => 0);
    S.workspaces = await S.store.listWorkspaces();
  } catch (e) {
    renderMessage('Erro ao carregar', e.message, true);
    return;
  }
  if (!S.workspaces.length) return renderOnboarding();
  const saved = localStorage.getItem('financas-ws');
  await openWorkspace(S.workspaces.find((w) => w.id === saved)?.id || S.workspaces[0].id);
}

async function openWorkspace(id) {
  S.wsId = id;
  localStorage.setItem('financas-ws', id);
  S.unsub?.();
  await reload();
  S.unsub = S.store.subscribe(id, scheduleReload, (status) => {
    if (status === 'SUBSCRIBED') setSync('ok');
    else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setSync('offline');
  });
}

let reloadTimer = null;
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => reload().catch(() => setSync('offline')), 350);
}

async function reload() {
  S.data = await S.store.loadAll(S.wsId);
  S.ctx = F.buildContext(S.data);
  if (S.tab === 'ajustes' && S.store.mode === 'supabase') {
    [S.members, S.invites] = await Promise.all([S.store.members(S.wsId), S.store.invites(S.wsId)]);
  }
  render();
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.wsId) scheduleReload();
});
setInterval(() => { if (S.wsId && document.visibilityState === 'visible') scheduleReload(); }, 60000);
window.addEventListener('online', () => S.wsId && scheduleReload());
window.addEventListener('offline', () => setSync('offline'));

function setSync(state) {
  S.sync = state;
  const el = $('#sync');
  if (!el) return;
  el.className = `sync ${state}`;
  el.title = { ok: 'Sincronizado', saving: 'Salvando…', offline: 'Sem conexão — as alterações podem não ter sido salvas' }[state] || '';
  el.querySelector('span').textContent = { ok: 'Sincronizado', saving: 'Salvando…', offline: 'Offline' }[state] || '';
}

/** Executa uma gravação, recarrega os dados e mostra uma mensagem. */
async function save(fn, msg) {
  setSync('saving');
  try {
    await fn();
    await reload();
    setSync('ok');
    if (msg) toast(msg);
    return true;
  } catch (e) {
    console.error(e);
    setSync(navigator.onLine ? 'ok' : 'offline');
    toast(e.message || 'Não foi possível salvar.', true);
    return false;
  }
}

// ====================================================================== telas fora do app
function renderMessage(title, text, retry) {
  root.innerHTML = `<div class="center-screen"><div class="card narrow">
    <div class="logo">R$</div><h1>${esc(title)}</h1>${text ? `<p class="muted">${esc(text)}</p>` : '<div class="spinner"></div>'}
    ${retry ? '<button class="btn primary" onclick="location.reload()">Tentar de novo</button>' : ''}</div></div>`;
}

function renderAuth(mode = 'entrar', notice = '') {
  const demo = S.store.mode === 'demo';
  root.innerHTML = `<div class="center-screen"><form class="card narrow auth" id="auth-form" novalidate>
    <div class="logo">R$</div>
    <h1>Finanças a Dois</h1>
    <p class="muted">Controle mensal compartilhado: contas, salário, vale e projeções.</p>
    ${demo ? `<div class="notice">O banco de dados ainda não foi configurado, então este é o <b>modo demonstração</b>: os dados ficam só neste navegador. Veja o README para ligar o Supabase.</div>
      <button class="btn primary block" type="submit">Entrar na demonstração</button>` : `
    <div class="seg full" role="tablist">
      <button type="button" class="${mode === 'entrar' ? 'on' : ''}" data-mode="entrar">Entrar</button>
      <button type="button" class="${mode === 'criar' ? 'on' : ''}" data-mode="criar">Criar conta</button>
    </div>
    ${notice ? `<div class="notice">${notice}</div>` : ''}
    <label>E-mail<input name="email" type="email" autocomplete="email" required inputmode="email"></label>
    ${mode !== 'recuperar' ? `<label>Senha<input name="password" type="password" minlength="6" required autocomplete="${mode === 'criar' ? 'new-password' : 'current-password'}"></label>` : ''}
    <button class="btn primary block" type="submit">${mode === 'criar' ? 'Criar conta' : mode === 'recuperar' ? 'Enviar link de nova senha' : 'Entrar'}</button>
    ${mode === 'entrar' ? '<button type="button" class="link" data-mode="recuperar">Esqueci minha senha</button>' : ''}
    ${mode === 'recuperar' ? '<button type="button" class="link" data-mode="entrar">Voltar</button>' : ''}
    ${mode === 'criar' ? '<p class="hint">Foi convidado(a)? Crie a conta com o mesmo e-mail do convite. Depois de confirmar o e-mail, você entra direto no espaço compartilhado.</p>' : ''}
    <p class="error" id="auth-error" hidden></p>`}
  </form></div>`;
  const form = $('#auth-form');
  $$('[data-mode]', form).forEach((b) => b.addEventListener('click', () => renderAuth(b.dataset.mode)));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#auth-error');
    const btn = $('button[type=submit]', form);
    btn.disabled = true;
    try {
      if (demo) {
        await S.store.signIn();
      } else {
        const email = form.email.value.trim().toLowerCase();
        if (!email) throw new Error('Informe o e-mail.');
        if (mode === 'recuperar') {
          await S.store.resetPassword(email);
          return renderAuth('entrar', `Se existir uma conta com <b>${esc(email)}</b>, enviamos um link para criar uma nova senha.`);
        }
        const password = form.password.value;
        if (mode === 'criar') {
          const res = await S.store.signUp(email, password);
          if (!res?.session) {
            return renderAuth('entrar', `Conta criada! Enviamos um link de confirmação para <b>${esc(email)}</b>. Abra o e-mail, confirme e depois entre aqui.`);
          }
        } else {
          await S.store.signIn(email, password);
        }
      }
      S.user = await S.store.getUser();
      await afterLogin();
    } catch (ex) {
      if (err) { err.textContent = ex.message; err.hidden = false; }
      btn.disabled = false;
    }
  });
}

function renderOnboarding() {
  root.innerHTML = `<div class="center-screen"><form class="card narrow" id="onb">
    <div class="logo">R$</div>
    <h1>Bem-vindo(a)!</h1>
    <p class="muted">Você entrou como <b>${esc(S.user?.email)}</b>.</p>
    <h2>Recebeu um convite?</h2>
    <p class="muted small">Peça para a outra pessoa confirmar que o convite foi enviado exatamente para este e-mail e toque em verificar.</p>
    <button type="button" class="btn block" id="check-inv">Verificar convites</button>
    <div class="divider"><span>ou</span></div>
    <h2>Começar um novo espaço</h2>
    <label>Nome do espaço<input name="name" value="Nossas finanças" maxlength="60"></label>
    <button class="btn primary block" type="submit">Criar espaço financeiro</button>
    <button type="button" class="link" id="logout">Sair</button>
  </form></div>`;
  $('#check-inv').onclick = async () => {
    await afterLogin();
    if (!S.workspaces.length) toast('Nenhum convite encontrado para este e-mail ainda.', true);
  };
  $('#logout').onclick = () => logout();
  $('#onb').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await S.store.createWorkspace(e.target.name.value.trim());
      await afterLogin();
    } catch (ex) { toast(ex.message, true); }
  };
}

async function logout() {
  S.unsub?.();
  S.wsId = null;
  await S.store.signOut();
  S.user = null;
  renderAuth();
}

function openNewPassword() {
  openSheet('Criar nova senha', `<form id="np">
    <label>Nova senha<input name="password" type="password" minlength="6" required autocomplete="new-password"></label>
    <button class="btn primary block">Salvar nova senha</button></form>`, (el) => {
    $('#np', el).onsubmit = async (e) => {
      e.preventDefault();
      try {
        await S.store.updatePassword(e.target.password.value);
        closeSheet();
        toast('Senha alterada.');
        if (!S.wsId) await afterLogin();
      } catch (ex) { toast(ex.message, true); }
    };
  });
}

// ====================================================================== app
function render() {
  if (!S.data) return;
  const showMonthNav = S.tab !== 'ajustes';
  const scrollY = window.scrollY;
  root.innerHTML = `
  <header class="topbar">
    <div class="topbar-row">
      <div class="brand"><span class="logo sm">R$</span><span class="ws-name">${esc(ws().name)}</span></div>
      <div id="sync" class="sync ${S.sync}"><i></i><span></span></div>
    </div>
    ${showMonthNav ? `<nav class="monthnav" aria-label="Navegar entre meses">
      <button class="icon-btn" data-action="month" data-delta="-1" aria-label="Mês anterior">‹</button>
      <button class="month-label" data-action="month-today" title="Voltar ao mês atual">
        <strong>${D.monthLabel(S.month)}</strong>
        <small>${S.month === D.currentMonth() ? 'mês atual' : S.month < D.currentMonth() ? 'mês anterior · toque para voltar a hoje' : 'previsão · toque para voltar a hoje'}</small>
      </button>
      <button class="icon-btn" data-action="month" data-delta="1" aria-label="Próximo mês">›</button>
    </nav>` : ''}
  </header>
  <main class="content">${S.tab === 'mes' ? viewMonth() : S.tab === 'contas' ? viewBills() : S.tab === 'projecao' ? viewProjection() : viewSettings()}</main>
  ${S.tab === 'mes' || S.tab === 'contas' ? '<button class="fab" data-action="new-bill" aria-label="Adicionar conta">＋<span>Conta</span></button>' : ''}
  <nav class="tabbar">
    ${[['mes', 'Mês', '◷'], ['contas', 'Contas', '☰'], ['projecao', 'Projeção', '↗'], ['ajustes', 'Ajustes', '⚙']].map(([id, label, ic]) =>
      `<button class="${S.tab === id ? 'on' : ''}" data-action="tab" data-tab="${id}"><i>${ic}</i>${label}</button>`).join('')}
  </nav>`;
  setSync(S.sync);
  window.scrollTo(0, scrollY);
}

// ---------------------------------------------------------------- aba Mês
function viewMonth() {
  const m = F.computeMonth(S.ctx, S.month, today());
  const t = m.totals;
  const { y, m: mo } = D.parseYM(S.month);
  const lastDay = D.iso(y, mo, D.daysInMonth(y, mo));
  const sobra = t.projectedEnd >= 0;
  const du5 = S.ctx.cal.nthBusinessDay(S.month, 5);
  const hasData = m.incomes.length || m.bills.length;

  let alert = '';
  if (m.firstNegative) {
    const next = m.timeline.find((d) => d.date > m.firstNegative.date && d.inflow > 0);
    alert = `<div class="alert"><b>⚠ Pode faltar dinheiro em ${D.fmtDate(m.firstNegative.date)}.</b>
      O saldo previsto nesse dia é de ${signed(m.firstNegative.value)}${next ? `, antes da entrada de ${D.fmtDayMonth(next.date)}` : ''}.
      ${m.minBalance.date && m.minBalance.date !== m.firstNegative.date ? `Ponto mais baixo: ${signed(m.minBalance.value)} em ${D.fmtDayMonth(m.minBalance.date)}.` : ''}</div>`;
  } else if (t.overdueCount) {
    alert = `<div class="alert warn"><b>${t.overdueCount} conta${t.overdueCount > 1 ? 's' : ''} atrasada${t.overdueCount > 1 ? 's' : ''}</b> somando ${money(t.overdueAmount)}.</div>`;
  }

  const pct = (a, b) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);
  const openingLabel = { informado: 'informado por vocês', transportado: `transportado de ${D.monthShort(D.addMonths(S.month, -1))}`, nenhum: 'não informado' }[t.openingOrigin];

  return `
  <section class="hero ${sobra ? 'pos' : 'neg'}">
    <div class="hero-label">${sobra ? 'Vai sobrar no fim do mês' : 'Vai faltar no fim do mês'}</div>
    <div class="hero-value">${money(Math.abs(t.projectedEnd))}</div>
    <div class="hero-sub">Saldo projetado em ${D.fmtDate(lastDay)} · resultado do mês ${signed(t.monthNet)}</div>
    ${alert}
  </section>

  <section class="quick">
    <button data-action="new-bill"><i>＋</i>Conta</button>
    <button data-action="salary"><i>💼</i>Salário</button>
    <button data-action="vale"><i>🎟</i>Vale</button>
    <button data-action="opening"><i>🏦</i>Saldo inicial</button>
  </section>

  <section class="grid">
    <div class="stat in">
      <h3>Receitas</h3>
      <div class="big">${money(t.incomeForecast)}</div><small>previstas</small>
      <div class="bar"><i style="width:${pct(t.incomeReceived, t.incomeForecast)}%"></i></div>
      <div class="line"><span>Recebidas</span><b>${money(t.incomeReceived)}</b></div>
    </div>
    <div class="stat out">
      <h3>Despesas</h3>
      <div class="big">${money(t.expenseForecast)}</div><small>previstas</small>
      <div class="bar"><i style="width:${pct(t.expensePaid, t.expenseForecast)}%"></i></div>
      <div class="line"><span>Pagas</span><b>${money(t.expensePaid)}</b></div>
    </div>
    <div class="stat">
      <h3>Saldo atualizado</h3>
      <div class="big ${t.currentBalance < 0 ? 'neg' : ''}">${money(t.currentBalance)}</div>
      <small>saldo inicial + recebido − pago</small>
    </div>
    <button class="stat clickable" data-action="opening">
      <h3>Saldo inicial</h3>
      <div class="big">${money(t.opening)}</div>
      <small>${openingLabel} · editar</small>
    </button>
  </section>

  <section class="panel">
    <div class="panel-head">
      <h2>Agenda do mês</h2>
      <span class="legend"><span class="tag du">5º dia útil ${D.fmtDayMonth(du5)}</span><span class="tag d20">Dia 20</span></span>
    </div>
    <p class="muted small">Cada data mostra o que entra, o que vence e o saldo previsto depois desses movimentos (entradas do dia contam antes dos vencimentos).</p>
    <div class="day opening"><div class="day-head"><div class="day-date"><strong>Início do mês</strong></div></div>
      <div class="day-foot"><span></span><span></span><span>Saldo inicial <b>${money(t.opening)}</b></span></div></div>
    ${hasData ? m.timeline.map((d) => viewDay(d, du5)).join('') : `
      <div class="empty">
        <p><b>Nada lançado em ${D.monthLabel(S.month).toLowerCase()}.</b></p>
        <p class="muted">Registre o salário e adicione as contas para ver quanto sobra ou falta.</p>
        <div class="row-btns"><button class="btn primary" data-action="salary">Registrar salário</button><button class="btn" data-action="new-bill">Adicionar conta</button></div>
      </div>`}
  </section>

  <section class="panel">
    <div class="panel-head"><h2>Próximos meses</h2><button class="link" data-action="tab" data-tab="projecao">Ver projeção completa</button></div>
    <div class="hscroll">${F.projectMonths(S.ctx, D.addMonths(S.month, 1), 4, today()).map(miniMonth).join('')}</div>
  </section>`;
}

function viewDay(d, du5) {
  const isDu5 = d.date === du5 || d.bills.some((b) => b.rule === '5du');
  const isD20 = d.date.endsWith('-20') || d.bills.some((b) => b.rule === 'dia20');
  const neg = d.balanceAfter < 0;
  return `<div class="day ${neg ? 'neg' : ''} ${d.date === today() ? 'today' : ''} ${isDu5 ? 'is-du' : ''} ${isD20 ? 'is-20' : ''}">
    <div class="day-head">
      <div class="day-date"><strong>${D.fmtDate(d.date)}</strong><span>${D.DIAS_SEMANA[D.weekday(d.date)]}${d.date === today() ? ' · hoje' : ''}</span></div>
      <div class="tags">${isDu5 ? '<span class="tag du">5º dia útil</span>' : ''}${isD20 ? '<span class="tag d20">Dia 20</span>' : ''}</div>
    </div>
    ${d.incomes.map(viewIncomeRow).join('')}
    ${d.bills.map(viewBillRow).join('')}
    <div class="day-foot">
      <span>Entra <b class="pos">${d.inflow ? '+' + money(d.inflow) : '—'}</b></span>
      <span>Vence <b class="negc">${d.outflow ? '−' + money(d.outflow) : '—'}</b></span>
      <span>Saldo após <b class="${neg ? 'negc' : ''}">${money(d.balanceAfter)}</b></span>
    </div>
  </div>`;
}

function viewIncomeRow(i) {
  const multi = (S.data.sources || []).filter((s) => s.active !== false).length > 1;
  let sub = i.received
    ? `Recebido em ${D.fmtDate(i.receivedDate)}${i.receivedAmount !== i.forecast ? ` · previsto ${money(i.forecast)}` : ''}`
    : 'Previsto';
  if (i.kind === 'salario' && i.advanceDiscount) sub += ` · salário ${money(i.gross)} − vale ${money(i.advanceDiscount)}`;
  if (i.kind === 'salario' && i.dateIsManual) sub += ' · data ajustada';
  return `<div class="row income ${i.received ? 'done' : ''}">
    <button class="check ${i.received ? 'on' : ''}" data-action="confirm-income" data-key="${i.key}" aria-label="${i.received ? 'Editar recebimento' : 'Confirmar recebimento'}">${i.received ? '✓' : ''}</button>
    <button class="row-main" data-action="${i.kind === 'vale' ? 'vale' : 'salary'}" data-source="${i.sourceId}">
      <span class="row-title">${esc(i.label)}${multi ? ` · ${esc(i.sourceName)}` : ''}</span>
      <span class="row-sub">${sub}</span>
    </button>
    <div class="row-amt pos">+${money(i.received ? i.receivedAmount : i.kind === 'salario' ? i.expectedNow : i.forecast)}</div>
  </div>`;
}

function viewBillRow(b) {
  const parts = [];
  if (b.installment) parts.push(`${b.installment.n} de ${b.installment.total}${b.installment.isLast ? ' · última' : ` · termina ${D.monthShort(b.installment.endMonth)}`}`);
  else parts.push(KIND_LABEL[b.kind]);
  if (b.paid) parts.push(`paga em ${D.fmtDate(b.paidDate)}${b.paidAmount !== b.amount ? ` (${money(b.paidAmount)})` : ''}`);
  return `<div class="row bill st-${b.status}">
    <button class="check ${b.paid ? 'on' : ''}" data-action="${b.paid ? 'bill' : 'pay'}" data-key="${b.key}" aria-label="${b.paid ? 'Ver pagamento' : 'Marcar como paga'}">${b.paid ? '✓' : ''}</button>
    <button class="row-main" data-action="bill" data-key="${b.key}">
      <span class="row-title">${esc(b.name)} <span class="badge ${b.status}">${STATUS_LABEL[b.status]}</span></span>
      <span class="row-sub">${parts.join(' · ')}</span>
    </button>
    <div class="row-amt negc">−${money(b.paid ? b.paidAmount : b.amount)}</div>
  </div>`;
}

function miniMonth(p) {
  const t = p.totals;
  return `<button class="mini ${t.projectedEnd < 0 ? 'neg' : ''}" data-action="goto" data-month="${p.month}">
    <strong>${D.monthShort(p.month)}</strong>
    <span>Receitas <b>${money(t.incomeForecast)}</b></span>
    <span>Despesas <b>${money(t.expenseForecast)}</b></span>
    <span class="end">Saldo <b>${money(t.projectedEnd)}</b></span>
    ${p.firstNegative ? `<em>falta em ${D.fmtDayMonth(p.firstNegative.date)}</em>` : ''}
    ${p.endingInstallments.length ? `<em class="ok">${p.endingInstallments.length} parcela${p.endingInstallments.length > 1 ? 's' : ''} termina${p.endingInstallments.length > 1 ? 'm' : ''}</em>` : ''}
  </button>`;
}

// ---------------------------------------------------------------- aba Contas
function seriesStatus(s, month) {
  const end = F.seriesEndMonth(s);
  if (month < s.start_month) return { group: 'futuras', month: s.start_month };
  if (end && month > end) return { group: 'encerradas', month: end };
  return { group: 'ativas', month };
}

function viewBills() {
  const groups = { ativas: [], futuras: [], encerradas: [] };
  for (const s of S.data.billSeries || []) {
    const st = seriesStatus(s, S.month);
    if (s.kind === 'avulsa' && st.group === 'encerradas' && D.monthDiff(st.month, S.month) > 2) continue;
    groups[st.group].push({ s, st });
  }
  const m = F.computeMonth(S.ctx, S.month, today());
  const occ = new Map(m.bills.map((b) => [b.seriesId, b]));
  const card = ({ s, st }) => {
    const v = F.currentVersion(s, st.month);
    const b = occ.get(s.id);
    const end = F.seriesEndMonth(s);
    let info = '';
    if (s.kind === 'parcelada') {
      const n = (s.start_installment || 1) + D.monthDiff(s.start_month, st.month);
      const pctDone = Math.round(((n - (st.group === 'futuras' ? 1 : 0)) / s.installments_total) * 100);
      info = `<div class="bar thin"><i style="width:${pctDone}%"></i></div>
        <span>${st.group === 'futuras' ? `Começa em ${D.monthShort(s.start_month)}` : `Parcela ${n} de ${s.installments_total}`} · termina em ${D.monthShort(end)}</span>`;
    } else if (s.kind === 'recorrente') {
      info = `<span>Todo mês desde ${D.monthShort(s.start_month)}${end ? ` até ${D.monthShort(end)}` : ''}</span>`;
    } else {
      info = `<span>Mês: ${D.monthShort(s.start_month)}</span>`;
    }
    const due = b ? D.fmtDate(b.dueDate) : RULE_LABEL[v.due_rule] + (v.due_rule === 'outra' ? ` (dia ${v.due_day})` : '');
    return `<button class="series" data-action="series" data-id="${s.id}" data-month="${st.month}">
      <div class="series-top"><span class="row-title">${esc(b?.name || v.name)}</span><b>${money(b?.amount ?? v.amount)}</b></div>
      <div class="series-meta">
        <span class="kind k-${s.kind}">${KIND_LABEL[s.kind]}</span>
        <span>Vence: ${due}</span>
        ${b ? `<span class="badge ${b.status}">${STATUS_LABEL[b.status]}</span>` : ''}
      </div>
      <div class="series-info">${info}</div>
    </button>`;
  };
  const section = (title, list, note) => (list.length ? `<section class="panel"><div class="panel-head"><h2>${title}</h2><span class="muted small">${list.length}</span></div>
    ${note ? `<p class="muted small">${note}</p>` : ''}${list.map(card).join('')}</section>` : '');
  const order = { recorrente: 0, parcelada: 1, avulsa: 2 };
  const sort = (a, b) => (order[a.s.kind] - order[b.s.kind]) || F.currentVersion(a.s, a.st.month).name.localeCompare(F.currentVersion(b.s, b.st.month).name, 'pt-BR');
  Object.values(groups).forEach((g) => g.sort(sort));
  if (!(S.data.billSeries || []).length) {
    return `<section class="panel empty"><p><b>Nenhuma conta cadastrada ainda.</b></p>
      <p class="muted">Cadastre contas avulsas, recorrentes (todo mês) ou parceladas.</p>
      <button class="btn primary" data-action="new-bill">Adicionar conta</button></section>`;
  }
  return section(`Contas em ${D.monthShort(S.month)}`, groups.ativas, 'Toque em uma conta para ver, pagar, editar ou excluir.')
    + section('Começam depois', groups.futuras)
    + section('Encerradas', groups.encerradas, 'Parcelamentos concluídos e contas que já terminaram. O histórico de pagamentos fica guardado.');
}

// ---------------------------------------------------------------- aba Projeção
function viewProjection() {
  const list = F.projectMonths(S.ctx, S.month, 12, today());
  const maxAbs = Math.max(1, ...list.map((p) => Math.abs(p.totals.projectedEnd)));
  return `<section class="panel">
    <div class="panel-head"><h2>Próximos 12 meses</h2></div>
    <p class="muted small">Calculado automaticamente com as previsões de salário, vale e contas. ${settings().carry_balance !== false ? 'O saldo de cada mês passa para o seguinte, a não ser que vocês informem um saldo inicial.' : 'Cada mês começa do saldo inicial informado (ou zero).'}</p>
    <div class="proj">
    ${list.map((p) => {
      const t = p.totals;
      const w = Math.round((Math.abs(t.projectedEnd) / maxAbs) * 100);
      return `<button class="proj-row ${t.projectedEnd < 0 ? 'neg' : ''}" data-action="goto" data-month="${p.month}">
        <div class="proj-head"><strong>${D.monthLabel(p.month)}</strong><b class="${t.projectedEnd < 0 ? 'negc' : 'pos'}">${t.projectedEnd < 0 ? 'Falta' : 'Sobra'} ${money(Math.abs(t.projectedEnd))}</b></div>
        <div class="bar ${t.projectedEnd < 0 ? 'neg' : ''}"><i style="width:${w}%"></i></div>
        <div class="proj-nums">
          <span>Receitas<b>${money(t.incomeForecast)}</b></span>
          <span>Despesas<b>${money(t.expenseForecast)}</b></span>
          <span>Resultado<b>${signed(t.monthNet)}</b></span>
        </div>
        ${p.firstNegative ? `<div class="proj-warn">⚠ Saldo negativo a partir de ${D.fmtDate(p.firstNegative.date)} (${signed(p.firstNegative.value)})</div>` : ''}
        ${p.endingInstallments.length ? `<div class="proj-end">✓ Terminam: ${p.endingInstallments.map((b) => `${esc(b.name)} (${b.installment.n}/${b.installment.total}, ${money(b.amount)})`).join(', ')}</div>` : ''}
      </button>`;
    }).join('')}
    </div></section>`;
}

// ---------------------------------------------------------------- aba Ajustes
function viewSettings() {
  const st = settings();
  const demo = S.store.mode === 'demo';
  const year = +S.month.slice(0, 4);
  const hol = [...S.ctx.cal.holidays(year).entries()].sort();
  const customIds = new Map((S.data.holidays || []).map((h) => [h.yearly ? `${year}-${h.date.slice(5)}` : h.date, h]));
  const sources = S.data.sources || [];
  const next5 = Array.from({ length: 6 }, (_, i) => D.addMonths(D.currentMonth(), i));

  return `
  <section class="panel">
    <h2>Espaço financeiro</h2>
    <form class="inline" data-form="ws-name"><input name="name" value="${esc(ws().name)}" maxlength="60" aria-label="Nome do espaço"><button class="btn">Salvar</button></form>
    ${S.workspaces.length > 1 ? `<label>Trocar de espaço<select data-change="switch-ws">${S.workspaces.map((w) => `<option value="${w.id}" ${w.id === S.wsId ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></label>` : ''}
  </section>

  <section class="panel">
    <h2>Pessoas com acesso</h2>
    ${demo ? '<p class="muted">No modo demonstração não há convites. Configure o Supabase (veja o README) para que cada pessoa tenha seu login.</p>' : `
    <ul class="list">${S.members.map((m) => `<li><span>${esc(m.email || 'membro')}${m.user_id === S.user?.id ? ' <em>(você)</em>' : ''}</span><span class="muted small">${m.role === 'owner' ? 'dono(a)' : 'membro'}</span></li>`).join('')}</ul>
    ${S.invites.filter((i) => !i.accepted_at).length ? `<h3>Convites pendentes</h3><ul class="list">${S.invites.filter((i) => !i.accepted_at).map((i) => `<li><span>${esc(i.email)}</span><button class="link danger" data-action="del-invite" data-id="${i.id}">Cancelar</button></li>`).join('')}</ul>` : ''}
    <form class="inline" data-form="invite"><input name="email" type="email" placeholder="e-mail da outra pessoa" required inputmode="email" aria-label="E-mail para convite"><button class="btn primary">Convidar</button></form>
    ${S.lastInvite ? `<div class="notice">Convite criado para <b>${esc(S.lastInvite)}</b>. Envie esta mensagem:<br>
      <textarea readonly rows="4" id="invite-msg">Criei nosso controle financeiro. Acesse ${esc(appLink())}, toque em "Criar conta" e use o e-mail ${esc(S.lastInvite)}. Depois de confirmar o e-mail, você já entra no nosso espaço.</textarea>
      <button class="btn" data-action="copy-invite">Copiar mensagem</button></div>` : ''}
    <p class="hint">A pessoa convidada cria a própria conta com o mesmo e-mail do convite e, após confirmar o e-mail, passa a ver e editar tudo pelo mesmo link.</p>`}
  </section>

  <section class="panel">
    <h2>Fontes de renda</h2>
    <p class="muted small">Cada fonte tem o próprio salário, vale e data de pagamento. Útil para registrar o salário de cada pessoa.</p>
    ${sources.map((s) => `<form class="source" data-form="source" data-id="${s.id}">
      <input name="name" value="${esc(s.name)}" maxlength="40" aria-label="Nome da fonte">
      <select name="payday_rule" aria-label="Dia do pagamento"><option value="5du" ${s.payday_rule !== 'dia' ? 'selected' : ''}>5º dia útil</option><option value="dia" ${s.payday_rule === 'dia' ? 'selected' : ''}>Dia fixo</option></select>
      <input name="payday_day" type="number" min="1" max="31" value="${s.payday_day || ''}" placeholder="dia" aria-label="Dia fixo" ${s.payday_rule === 'dia' ? '' : 'hidden'}>
      <label class="check-label"><input type="checkbox" name="active" ${s.active !== false ? 'checked' : ''}> ativa</label>
      <button class="btn">Salvar</button>
      ${sources.length > 1 ? `<button type="button" class="link danger" data-action="del-source" data-id="${s.id}">Excluir</button>` : ''}
    </form>`).join('')}
    <button class="btn" data-action="add-source">＋ Adicionar fonte de renda</button>
  </section>

  <section class="panel">
    <h2>Dias úteis e 5º dia útil</h2>
    <p class="muted small">Contam como dias úteis: <b>segunda a sexta${st.saturday_business !== false ? ' e sábado' : ''}</b>, exceto domingos e os feriados abaixo. Para o pagamento de salário, a regra trabalhista inclui o sábado como dia útil; desmarque se no seu caso o pagamento considera só segunda a sexta.</p>
    <label class="switch"><input type="checkbox" data-setting="saturday_business" ${st.saturday_business !== false ? 'checked' : ''}><span>Contar sábado como dia útil</span></label>
    <label class="switch"><input type="checkbox" data-setting="carnaval" ${st.carnaval ? 'checked' : ''}><span>Considerar Carnaval (segunda e terça) como feriado</span></label>
    <label class="switch"><input type="checkbox" data-setting="corpus_christi" ${st.corpus_christi ? 'checked' : ''}><span>Considerar Corpus Christi como feriado</span></label>
    <h3>5º dia útil dos próximos meses</h3>
    <ul class="chips">${next5.map((mm) => `<li><b>${D.monthShort(mm)}</b> ${D.fmtDate(S.ctx.cal.nthBusinessDay(mm, 5))} (${D.DIAS_SEMANA[D.weekday(S.ctx.cal.nthBusinessDay(mm, 5))]})</li>`).join('')}</ul>
    <p class="hint">A data calculada pode ser ajustada mês a mês no registro do salário.</p>
    <h3>Feriados em ${year}</h3>
    <ul class="list compact">${hol.map(([date, name]) => {
      const c = customIds.get(date);
      return `<li><span><b>${D.fmtDate(date)}</b> ${esc(name)} <span class="muted small">${D.DIAS_SEMANA[D.weekday(date)]}</span></span>${c ? `<button class="link danger" data-action="del-holiday" data-id="${c.id}">Remover</button>` : '<span class="muted small">nacional</span>'}</li>`;
    }).join('')}</ul>
    <form class="holiday-form" data-form="holiday">
      <input name="date" data-date placeholder="DD/MM/AAAA" inputmode="numeric" maxlength="10" required aria-label="Data do feriado">
      <input name="name" placeholder="Nome (ex.: aniversário da cidade)" maxlength="60" aria-label="Nome do feriado">
      <label class="check-label"><input type="checkbox" name="yearly" checked> repete todo ano</label>
      <button class="btn">Adicionar feriado</button>
    </form>
  </section>

  <section class="panel">
    <h2>Saldo entre meses</h2>
    <label class="switch"><input type="checkbox" data-setting="carry_balance" ${st.carry_balance !== false ? 'checked' : ''}><span>Levar o saldo projetado de um mês para o começo do mês seguinte</span></label>
    <p class="hint">Quando vocês informam um saldo inicial em um mês, ele substitui o valor transportado.</p>
  </section>

  <section class="panel">
    <h2>Sua conta</h2>
    <p>${esc(S.user?.email || '')}</p>
    <div class="row-btns">
      ${demo ? '<button class="btn danger" data-action="reset-demo">Apagar dados da demonstração</button>' : '<button class="btn" data-action="change-password">Trocar senha</button>'}
      <button class="btn" data-action="logout">Sair</button>
    </div>
  </section>`;
}

function appLink() {
  return location.origin + location.pathname.replace(/index\.html$/, '');
}

// ====================================================================== folhas (modais)
function openSheet(title, html, setup) {
  closeSheet();
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet-backdrop" data-close></div>
    <div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="sheet-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Fechar">✕</button></div>
      <div class="sheet-body">${html}</div>
    </div>`;
  document.body.appendChild(wrap);
  document.body.classList.add('noscroll');
  wrap.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheet(); });
  const sheet = $('.sheet', wrap);
  setup?.(sheet);
  requestAnimationFrame(() => wrap.classList.add('open'));
  return sheet;
}

function closeSheet() {
  $$('.sheet-wrap').forEach((w) => w.remove());
  document.body.classList.remove('noscroll');
}

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

function seg(name, options, value) {
  return `<div class="seg" role="radiogroup">${options.map(([v, label]) =>
    `<label><input type="radio" name="${name}" value="${v}" ${String(v) === String(value) ? 'checked' : ''}><span>${label}</span></label>`).join('')}</div>`;
}

function monthOptions(selected) {
  const out = [];
  for (let i = -12; i <= 36; i++) {
    const mm = D.addMonths(D.currentMonth(), i);
    out.push(`<option value="${mm}" ${mm === selected ? 'selected' : ''}>${D.monthLabel(mm)}</option>`);
  }
  return out.join('');
}

function fail(form, msg) {
  const el = $('.error', form);
  if (el) { el.textContent = msg; el.hidden = false; } else toast(msg, true);
  return false;
}

function sourcePicker(sourceId) {
  const sources = (S.data.sources || []).filter((s) => s.active !== false || s.id === sourceId);
  if (sources.length <= 1) return '';
  return `<label>Fonte de renda<select name="source" data-repick>${sources.map((s) => `<option value="${s.id}" ${s.id === sourceId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>`;
}

function defaultSource(sourceId) {
  const list = S.data.sources || [];
  return list.find((s) => s.id === sourceId) || list.find((s) => s.active !== false) || list[0];
}

// ---------------------------------------------------------------- salário
function openSalary(sourceId) {
  const src = defaultSource(sourceId);
  if (!src) return toast('Cadastre uma fonte de renda em Ajustes.', true);
  const M = S.month;
  const sal = F.salaryFor(S.ctx, src.id, M);
  const im = S.ctx.incomeMonth.get(`${src.id}|${M}`);
  const auto = F.paydayAuto(S.ctx, src, M);
  const manual = im?.payday_date || '';
  const vale = F.valeFor(S.ctx, src.id, M);
  const html = `<form id="f">
    ${sourcePicker(src.id)}
    <label>Salário de ${D.monthLabel(M).toLowerCase()}<input name="amount" data-money inputmode="decimal" placeholder="0,00" value="${moneyInput(sal?.amount)}" required></label>
    ${sal ? `<p class="hint">${sal.origin === 'mes' ? 'Valor ajustado só para este mês.' : sal.origin === 'novo' ? 'Este mês começa uma nova previsão de salário.' : 'Valor vindo da previsão dos meses anteriores.'}</p>` : ''}
    <fieldset><legend>Aplicar este valor</legend>
      ${seg('scope', [['futuro', `A partir de ${D.monthShort(M)} (nova previsão)`], ['mes', `Só em ${D.monthShort(M)}`]], sal?.origin === 'mes' ? 'mes' : 'futuro')}
    </fieldset>
    <fieldset><legend>Data do pagamento</legend>
      <p class="hint">Automática: <b>${D.fmtDate(auto)}</b> (${src.payday_rule === 'dia' ? `dia ${src.payday_day}` : '5º dia útil'}, ${D.DIAS_SEMANA[D.weekday(auto)]}).</p>
      <label class="check-label"><input type="checkbox" name="manual" ${manual ? 'checked' : ''}> Ajustar a data neste mês</label>
      <input name="payday" data-date placeholder="DD/MM/AAAA" inputmode="numeric" maxlength="10" value="${D.fmtDate(manual || auto)}" ${manual ? '' : 'hidden'} aria-label="Data do pagamento">
    </fieldset>
    ${vale?.isAdvance ? `<p class="hint">Há vale de ${money(vale.amount)} como adiantamento: no pagamento entra o salário menos o vale.</p>` : ''}
    <p class="error" hidden></p>
    <button class="btn primary block">Salvar salário</button>
  </form>`;
  openSheet('Salário', html, (el) => {
    const f = $('#f', el);
    $('[data-repick]', f)?.addEventListener('change', (e) => openSalary(e.target.value));
    f.manual.addEventListener('change', () => { f.payday.hidden = !f.manual.checked; });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const amount = parseMoney(f.amount.value);
      if (amount === null || Number.isNaN(amount) || amount < 0) return fail(f, 'Informe um valor válido, como 3.000,00.');
      let payday = null;
      if (f.manual.checked) {
        payday = D.parseBRDate(f.payday.value);
        if (!payday) return fail(f, 'Data do pagamento inválida. Use DD/MM/AAAA.');
      }
      const scope = f.scope.value;
      const base = { workspace_id: S.wsId, source_id: src.id, month: M };
      const ok = await save(async () => {
        if (scope === 'futuro') {
          await S.store.upsert('salary_bases', { workspace_id: S.wsId, source_id: src.id, start_month: M, amount }, 'source_id,start_month');
          await S.store.removeWhere('salary_bases', [['source_id', 'eq', src.id], ['start_month', 'gt', M]]);
          await S.store.updateWhere('income_months', [['source_id', 'eq', src.id], ['month', 'gt', M]], { salary_amount: null });
          await S.store.upsert('income_months', { ...base, salary_amount: null, payday_date: payday }, 'source_id,month');
        } else {
          await S.store.upsert('income_months', { ...base, salary_amount: amount, payday_date: payday }, 'source_id,month');
        }
      }, scope === 'futuro' ? `Salário de ${money(amount)} previsto a partir de ${D.monthShort(M)}.` : 'Salário do mês ajustado.');
      if (ok) closeSheet();
    };
  });
}

// ---------------------------------------------------------------- vale
function valeConfigInEffect(sourceId, M) {
  const list = S.ctx.valeConfigs.get(sourceId) || [];
  let cfg = null;
  for (const c of list) if (c.start_month <= M) cfg = c;
  if (!cfg || !Number(cfg.amount)) return null;
  if (!cfg.recurring && cfg.start_month !== M) return null;
  return cfg;
}

function openVale(sourceId) {
  const src = defaultSource(sourceId);
  if (!src) return toast('Cadastre uma fonte de renda em Ajustes.', true);
  const M = S.month;
  const im = S.ctx.incomeMonth.get(`${src.id}|${M}`);
  const cfg = valeConfigInEffect(src.id, M);
  const vale = F.valeFor(S.ctx, src.id, M);
  const base = { workspace_id: S.wsId, source_id: src.id, month: M };

  if (cfg && im?.vale_skip) {
    openSheet('Vale', `${sourcePicker(src.id) ? `<form>${sourcePicker(src.id)}</form>` : ''}
      <p>O vale está <b>desativado em ${D.monthLabel(M).toLowerCase()}</b>.</p>
      <button class="btn primary block" id="reativar">Reativar o vale neste mês</button>`, (el) => {
      $('[data-repick]', el)?.addEventListener('change', (e) => openVale(e.target.value));
      $('#reativar', el).onclick = async () => {
        if (await save(() => S.store.upsert('income_months', { ...base, vale_skip: false }, 'source_id,month'), 'Vale reativado.')) closeSheet();
      };
    });
    return;
  }

  const day = vale?.date || D.dayInMonth(M, cfg?.day || 20);
  const html = `<form id="f">
    ${sourcePicker(src.id)}
    ${cfg ? `<fieldset><legend>O que alterar</legend>${seg('scope', [['mes', `Só ${D.monthShort(M)}`], ['futuro', `${D.monthShort(M)} e próximos`]], 'mes')}</fieldset>` : ''}
    <label>Valor do vale<input name="amount" data-money inputmode="decimal" placeholder="0,00" value="${moneyInput(vale?.amount ?? cfg?.amount)}" required></label>
    <label>Data do vale em ${D.monthShort(M)}<input name="date" data-date placeholder="DD/MM/AAAA" inputmode="numeric" maxlength="10" value="${D.fmtDate(day)}" required></label>
    <div data-future ${cfg ? 'hidden' : ''}>
      <fieldset><legend>Tipo</legend>
        ${seg('advance', [['1', 'Adiantamento do salário'], ['0', 'Receita adicional']], cfg ? (cfg.is_advance ? '1' : '0') : '1')}
        <p class="hint" data-adv-hint></p>
      </fieldset>
      <fieldset><legend>Repetir</legend>
        ${seg('recurring', [['1', 'Todo mês, no mesmo dia'], ['0', 'Só neste mês']], cfg ? (cfg.recurring ? '1' : '0') : '1')}
      </fieldset>
    </div>
    <p class="error" hidden></p>
    <button class="btn primary block">Salvar vale</button>
    ${cfg ? `<div class="row-btns spread">
      <button type="button" class="link danger" data-skip>Sem vale neste mês</button>
      <button type="button" class="link danger" data-stop>Encerrar vale a partir de ${D.monthShort(M)}</button></div>` : ''}
  </form>`;
  openSheet(cfg ? 'Vale' : 'Registrar vale', html, (el) => {
    const f = $('#f', el);
    $('[data-repick]', f)?.addEventListener('change', (e) => openVale(e.target.value));
    const refresh = () => {
      const fut = !cfg || f.scope?.value === 'futuro';
      $('[data-future]', f).hidden = !fut;
      const amount = parseMoney(f.amount.value) || 0;
      const sal = F.salaryFor(S.ctx, src.id, M)?.amount;
      $('[data-adv-hint]', f).textContent = f.advance.value === '1'
        ? `O vale é descontado do que entra no dia do pagamento.${sal ? ` Ex.: salário ${money(sal)} → entra ${money(amount)} no vale e ${money(sal - amount)} no pagamento.` : ''}`
        : 'O vale soma ao salário como uma receita extra.';
    };
    f.addEventListener('input', refresh);
    f.addEventListener('change', refresh);
    refresh();
    $('[data-skip]', f)?.addEventListener('click', async () => {
      if (await save(() => S.store.upsert('income_months', { ...base, vale_skip: true }, 'source_id,month'), `Sem vale em ${D.monthShort(M)}.`)) closeSheet();
    });
    $('[data-stop]', f)?.addEventListener('click', async () => {
      if (!confirm(`Encerrar o vale a partir de ${D.monthLabel(M).toLowerCase()}? Os meses anteriores não mudam.`)) return;
      const ok = await save(async () => {
        await S.store.upsert('vale_configs', { workspace_id: S.wsId, source_id: src.id, start_month: M, amount: 0, day: cfg.day, recurring: true, is_advance: cfg.is_advance }, 'source_id,start_month');
        await S.store.removeWhere('vale_configs', [['source_id', 'eq', src.id], ['start_month', 'gt', M]]);
      }, 'Vale encerrado.');
      if (ok) closeSheet();
    });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const amount = parseMoney(f.amount.value);
      if (!amount || Number.isNaN(amount) || amount < 0) return fail(f, 'Informe o valor do vale, como 1.000,00.');
      const date = D.parseBRDate(f.date.value);
      if (!date) return fail(f, 'Data inválida. Use DD/MM/AAAA.');
      if (D.monthOf(date) !== M) return fail(f, `A data precisa ser em ${D.monthLabel(M).toLowerCase()}.`);
      const onlyMonth = cfg && f.scope.value === 'mes';
      const ok = await save(async () => {
        if (onlyMonth) {
          await S.store.upsert('income_months', { ...base, vale_amount: amount, vale_date: date, vale_skip: false }, 'source_id,month');
          return;
        }
        const recurring = f.recurring.value === '1';
        await S.store.upsert('vale_configs', {
          workspace_id: S.wsId, source_id: src.id, start_month: M, amount, day: +date.slice(8),
          recurring, is_advance: f.advance.value === '1',
        }, 'source_id,start_month');
        if (recurring) {
          await S.store.removeWhere('vale_configs', [['source_id', 'eq', src.id], ['start_month', 'gt', M]]);
          await S.store.updateWhere('income_months', [['source_id', 'eq', src.id], ['month', 'gt', M]], { vale_amount: null, vale_date: null });
        }
        await S.store.upsert('income_months', { ...base, vale_amount: null, vale_date: null, vale_skip: false }, 'source_id,month');
      }, 'Vale salvo.');
      if (ok) closeSheet();
    };
  });
}

// ---------------------------------------------------------------- confirmar recebimento
function openConfirmIncome(key) {
  const m = F.computeMonth(S.ctx, S.month, today());
  const i = m.incomes.find((x) => x.key === key);
  if (!i) return;
  const expected = i.kind === 'salario' ? i.expectedNow : i.forecast;
  const defDate = i.received ? i.receivedDate : (today() < i.date && D.monthOf(today()) === S.month ? today() : i.date);
  const prefix = i.kind === 'salario' ? 'salary' : 'vale';
  openSheet(i.received ? 'Recebimento confirmado' : 'Confirmar recebimento', `<form id="f">
    <p><b>${esc(i.label)}</b>${(S.data.sources || []).length > 1 ? ` · ${esc(i.sourceName)}` : ''}<br><span class="muted">Previsto: ${money(expected)} em ${D.fmtDate(i.date)}</span></p>
    <label>Valor que entrou<input name="amount" data-money inputmode="decimal" value="${moneyInput(i.received ? i.receivedAmount : expected)}" required></label>
    <label>Data em que entrou<input name="date" data-date inputmode="numeric" maxlength="10" placeholder="DD/MM/AAAA" value="${D.fmtDate(defDate)}" required></label>
    <p class="error" hidden></p>
    <button class="btn primary block">${i.received ? 'Atualizar' : 'Confirmar recebimento'}</button>
    ${i.received ? '<button type="button" class="btn block" data-undo>Voltar para previsto</button>' : ''}
  </form>`, (el) => {
    const f = $('#f', el);
    const base = { workspace_id: S.wsId, source_id: i.sourceId, month: S.month };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const amount = parseMoney(f.amount.value);
      if (amount === null || Number.isNaN(amount)) return fail(f, 'Informe o valor recebido.');
      const date = D.parseBRDate(f.date.value);
      if (!date) return fail(f, 'Data inválida. Use DD/MM/AAAA.');
      if (await save(() => S.store.upsert('income_months', { ...base, [`${prefix}_received_amount`]: amount, [`${prefix}_received_date`]: date }, 'source_id,month'), 'Recebimento confirmado.')) closeSheet();
    };
    $('[data-undo]', f)?.addEventListener('click', async () => {
      if (await save(() => S.store.upsert('income_months', { ...base, [`${prefix}_received_amount`]: null, [`${prefix}_received_date`]: null }, 'source_id,month'), 'Voltou para previsto.')) closeSheet();
    });
  });
}

// ---------------------------------------------------------------- saldo inicial
function openOpening() {
  const M = S.month;
  const row = S.ctx.balance.get(M);
  const t = F.computeMonth(S.ctx, M, today()).totals;
  openSheet('Saldo inicial do mês', `<form id="f">
    <p class="muted">Dinheiro que já estava disponível no começo de ${D.monthLabel(M).toLowerCase()}. Opcional.</p>
    <label>Saldo inicial<input name="amount" data-money inputmode="decimal" placeholder="0,00" value="${row ? moneyInput(row.opening_balance) : ''}"></label>
    ${!row && t.openingOrigin === 'transportado' ? `<p class="hint">Sem valor informado, o sistema usa ${money(t.opening)}, o saldo projetado no fim do mês anterior.</p>` : ''}
    <p class="hint">Para saldo negativo, use o sinal de menos (ex.: -150,00).</p>
    <p class="error" hidden></p>
    <button class="btn primary block">Salvar</button>
    ${row ? '<button type="button" class="btn block" data-clear>Remover valor informado</button>' : ''}
  </form>`, (el) => {
    const f = $('#f', el);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const v = parseMoney(f.amount.value);
      if (v === null) return fail(f, 'Informe um valor ou use "Remover valor informado".');
      if (Number.isNaN(v)) return fail(f, 'Valor inválido.');
      if (await save(() => S.store.upsert('month_balances', { workspace_id: S.wsId, month: M, opening_balance: v }, 'workspace_id,month'), 'Saldo inicial salvo.')) closeSheet();
    };
    $('[data-clear]', f)?.addEventListener('click', async () => {
      if (await save(() => S.store.remove('month_balances', row.id), 'Saldo inicial removido.')) closeSheet();
    });
  });
}

// ---------------------------------------------------------------- contas
function findBill(key, month = S.month) {
  return F.computeMonth(S.ctx, month, today()).bills.find((b) => b.key === key);
}

function openBillForm(bill) {
  const editing = !!bill;
  const M = editing ? bill.key.split('|')[1] : S.month;
  const series = bill?.series;
  const kind = series?.kind || 'avulsa';
  const v = editing ? { name: bill.name, amount: bill.amount, rule: bill.rule, date: bill.dueDate } : { rule: 'dia20' };
  const html = `<form id="f" novalidate>
    <label>Nome da conta<input name="name" maxlength="60" required value="${esc(v.name || '')}" placeholder="Ex.: Aluguel, Internet, Cartão"></label>
    ${editing ? `<p class="hint">${KIND_LABEL[kind]}${bill.installment ? ` · parcela ${bill.installment.n} de ${bill.installment.total}` : ''} · ${D.monthLabel(M)}</p>`
      : `<fieldset><legend>Tipo</legend>${seg('kind', [['avulsa', 'Avulsa'], ['recorrente', 'Recorrente'], ['parcelada', 'Parcelada']], 'avulsa')}<p class="hint" data-kind-hint></p></fieldset>`}
    <label><span data-amount-label>Valor</span><input name="amount" data-money inputmode="decimal" placeholder="0,00" required value="${moneyInput(v.amount)}"></label>
    <div data-parc ${kind === 'parcelada' || !editing ? '' : 'hidden'}>
      <div class="two">
        <label>Total de parcelas<input name="total" type="number" min="1" max="600" inputmode="numeric" value="${series?.installments_total || ''}"></label>
        ${editing ? '' : '<label>Parcela atual<input name="current" type="number" min="1" max="600" inputmode="numeric" value="1"></label>'}
      </div>
    </div>
    <fieldset><legend>Vencimento</legend>
      ${seg('rule', [['dia20', 'Dia 20'], ['5du', '5º dia útil'], ['outra', 'Outra data']], v.rule)}
      <label data-when-outra><span data-date-label>Data do vencimento</span><input name="date" data-date placeholder="DD/MM/AAAA" inputmode="numeric" maxlength="10" value="${v.date ? D.fmtDate(v.date) : ''}"></label>
      ${editing ? '' : `<label data-when-month><span data-month-label>Mês do vencimento</span><select name="month">${monthOptions(M)}</select></label>`}
      <p class="hint" data-due-preview></p>
    </fieldset>
    ${editing && kind !== 'avulsa' ? `<fieldset><legend>Aplicar alteração</legend>
      ${seg('scope', [['mes', `Só em ${D.monthShort(M)}`], ['futuro', `${D.monthShort(M)} e próximos`]], 'mes')}
      <p class="hint">Meses anteriores e contas já pagas não mudam.</p></fieldset>` : ''}
    ${editing ? '' : '<label class="check-label"><input type="checkbox" name="paid"> Já está paga</label>'}
    <label>Observação (opcional)<input name="notes" maxlength="200" value="${esc(series?.notes || '')}"></label>
    <p class="error" hidden></p>
    <button class="btn primary block">${editing ? 'Salvar alterações' : 'Adicionar conta'}</button>
  </form>`;

  openSheet(editing ? 'Editar conta' : 'Nova conta', html, (el) => {
    const f = $('#f', el);
    const getKind = () => (editing ? kind : f.kind.value);
    const computeDue = () => {
      const rule = f.rule.value;
      if (rule === 'outra') return D.parseBRDate(f.date.value);
      const month = editing ? M : f.month.value;
      return F.dueDateFor(S.ctx, rule, null, month);
    };
    const refresh = () => {
      const k = getKind();
      const rule = f.rule.value;
      $('[data-parc]', f).hidden = k !== 'parcelada';
      $('[data-amount-label]', f).textContent = k === 'parcelada' ? 'Valor da parcela' : 'Valor';
      $('[data-when-outra]', f).hidden = rule !== 'outra';
      const wm = $('[data-when-month]', f);
      if (wm) wm.hidden = rule === 'outra';
      if (!editing) {
        const first = k === 'parcelada' ? 'Vencimento da parcela atual' : k === 'recorrente' ? 'Primeiro vencimento' : 'Data do vencimento';
        $('[data-date-label]', f).textContent = first;
        $('[data-month-label]', f).textContent = k === 'parcelada' ? 'Mês da parcela atual' : k === 'recorrente' ? 'Mês do primeiro vencimento' : 'Mês do vencimento';
        $('[data-kind-hint]', f).textContent = { avulsa: 'Aparece só uma vez.', recorrente: 'Repete todo mês até ser encerrada.', parcelada: 'Gera as parcelas restantes nos meses seguintes.' }[k];
      } else if (editing && rule === 'outra' && !f.date.value) {
        f.date.value = D.fmtDate(bill.dueDate);
      }
      const due = computeDue();
      let txt = due ? `Vence em ${D.fmtDate(due)} (${D.DIAS_SEMANA[D.weekday(due)]}).` : '';
      if (!editing && due && k === 'parcelada') {
        const tot = +f.total.value; const cur = +f.current.value || 1;
        if (tot >= cur) {
          const end = D.addMonths(D.monthOf(due), tot - cur);
          txt += ` Parcela ${cur} de ${tot}; termina em ${D.monthLabel(end).toLowerCase()} (${tot - cur + 1} parcela${tot - cur ? 's' : ''} a pagar).`;
        }
      }
      if (!editing && due && k === 'recorrente') txt += ` Depois, todo mês ${rule === 'dia20' ? 'no dia 20' : rule === '5du' ? 'no 5º dia útil' : `no dia ${+due.slice(8)}`}.`;
      $('[data-due-preview]', f).textContent = txt;
    };
    f.addEventListener('input', refresh);
    f.addEventListener('change', refresh);
    refresh();

    f.onsubmit = async (e) => {
      e.preventDefault();
      const k = getKind();
      const name = f.name.value.trim();
      if (!name) return fail(f, 'Informe o nome da conta.');
      const amount = parseMoney(f.amount.value);
      if (amount === null || Number.isNaN(amount) || amount < 0) return fail(f, 'Informe um valor válido, como 150,00.');
      const rule = f.rule.value;
      let date = null;
      if (rule === 'outra') {
        date = D.parseBRDate(f.date.value);
        if (!date) return fail(f, 'Data de vencimento inválida. Use DD/MM/AAAA.');
      }
      const notes = f.notes.value.trim() || null;
      const dueDay = date ? +date.slice(8) : null;

      if (!editing) {
        const start = date ? D.monthOf(date) : f.month.value;
        let total = null; let current = 1;
        if (k === 'parcelada') {
          total = +f.total.value; current = +f.current.value || 1;
          if (!total || total < 1) return fail(f, 'Informe o total de parcelas.');
          if (current > total) return fail(f, 'A parcela atual não pode ser maior que o total.');
        }
        const row = {
          workspace_id: S.wsId, kind: k, start_month: start, notes,
          installments_total: k === 'parcelada' ? total : k === 'avulsa' ? 1 : null,
          start_installment: current,
          versions: [{ from: start, name, amount, due_rule: rule, due_day: dueDay }],
        };
        const paid = f.paid.checked;
        const ok = await save(async () => {
          const s = await S.store.insert('bill_series', row);
          if (paid) {
            await S.store.upsert('bill_entries', { workspace_id: S.wsId, series_id: s.id, month: start, paid: true, paid_amount: amount, paid_date: today(), paid_by: S.user?.id && S.store.mode === 'supabase' ? S.user.id : null }, 'series_id,month');
          }
        }, `Conta "${name}" adicionada${start !== S.month ? ` em ${D.monthShort(start)}` : ''}.`);
        if (ok) closeSheet();
        return;
      }

      // edição
      if (rule === 'outra' && D.monthOf(date) !== M && kind !== 'avulsa') return fail(f, `A data precisa ser em ${D.monthLabel(M).toLowerCase()}.`);
      const scope = kind === 'avulsa' ? 'futuro' : f.scope.value;
      let total = series.installments_total;
      if (kind === 'parcelada') {
        total = +f.total.value;
        if (!total || total < (series.start_installment || 1)) return fail(f, `O total precisa ser pelo menos ${series.start_installment || 1}.`);
      }
      const ok = await save(async () => {
        if (kind === 'avulsa') {
          const start = date ? D.monthOf(date) : series.start_month;
          await S.store.update('bill_series', series.id, { start_month: start, notes, versions: [{ from: start, name, amount, due_rule: rule, due_day: dueDay }] });
          await S.store.updateWhere('bill_entries', [['series_id', 'eq', series.id]], { override: null, month: start });
          return;
        }
        const patch = { notes };
        if (kind === 'parcelada') patch.installments_total = total;
        if (scope === 'mes') {
          const due = rule === 'outra' ? date : F.dueDateFor(S.ctx, rule, null, M);
          await S.store.upsert('bill_entries', { workspace_id: S.wsId, series_id: series.id, month: M, override: { name, amount, due_rule: rule, due_date: due } }, 'series_id,month');
        } else {
          const versions = (series.versions || []).filter((x) => x.from < M);
          const prev = F.currentVersion(series, M);
          versions.push({ from: M, name, amount, due_rule: rule, due_day: rule === 'outra' ? dueDay : prev.due_day ?? null });
          patch.versions = versions;
          await S.store.updateWhere('bill_entries', [['series_id', 'eq', series.id], ['month', 'gt', M], ['paid', 'eq', false]], { override: null });
          await S.store.updateWhere('bill_entries', [['series_id', 'eq', series.id], ['month', 'eq', M]], { override: null });
        }
        await S.store.update('bill_series', series.id, patch);
      }, scope === 'mes' ? `Alterado só em ${D.monthShort(M)}.` : kind === 'avulsa' ? 'Conta atualizada.' : `Alterado a partir de ${D.monthShort(M)}.`);
      if (ok) closeSheet();
    };
  });
}

function openBill(key, month = S.month) {
  const b = findBill(key, month);
  if (!b) return;
  const M = key.split('|')[1];
  const ruleText = b.rule === '5du' ? '5º dia útil' : b.rule === 'dia20' ? 'dia 20' : 'data fixa';
  openSheet(b.name, `<div class="detail">
    <div class="detail-amount negc">${money(b.paid ? b.paidAmount : b.amount)}</div>
    <span class="badge ${b.status}">${STATUS_LABEL[b.status]}</span>
    <dl>
      <dt>Vencimento</dt><dd>${D.fmtDate(b.dueDate)} (${ruleText})</dd>
      <dt>Tipo</dt><dd>${KIND_LABEL[b.kind]}${b.installment ? ` · parcela ${b.installment.n} de ${b.installment.total} · termina em ${D.monthLabel(b.installment.endMonth).toLowerCase()}` : ''}</dd>
      ${b.paid ? `<dt>Pagamento</dt><dd>${money(b.paidAmount)} em ${D.fmtDate(b.paidDate)}${b.paidAmount !== b.amount ? ` (previsto ${money(b.amount)})` : ''}</dd>` : ''}
      ${b.hasOverride ? '<dt>Ajuste</dt><dd>Valores alterados só neste mês</dd>' : ''}
      ${b.notes ? `<dt>Observação</dt><dd>${esc(b.notes)}</dd>` : ''}
    </dl>
    <div class="stack">
      ${b.paid ? '<button class="btn block" data-unpay>Desfazer pagamento</button><button class="btn block" data-pay>Editar pagamento</button>' : '<button class="btn primary block" data-pay>✓ Marcar como paga</button>'}
      <button class="btn block" data-edit>Editar conta</button>
      <button class="btn block danger" data-del>Excluir</button>
    </div>
  </div>`, (el) => {
    $('[data-pay]', el).onclick = () => openPay(key, month);
    $('[data-edit]', el).onclick = () => openBillForm(b);
    $('[data-del]', el).onclick = () => openDelete(b, M);
    $('[data-unpay]', el)?.addEventListener('click', async () => {
      if (await save(() => S.store.upsert('bill_entries', { workspace_id: S.wsId, series_id: b.seriesId, month: M, paid: false, paid_amount: null, paid_date: null, paid_by: null }, 'series_id,month'), 'Pagamento desfeito.')) closeSheet();
    });
  });
}

function openPay(key, month = S.month) {
  const b = findBill(key, month);
  if (!b) return;
  const M = key.split('|')[1];
  const t = today();
  const defDate = b.paid ? b.paidDate : (D.monthOf(t) === M ? t : b.dueDate);
  openSheet('Marcar como paga', `<form id="f">
    <p><b>${esc(b.name)}</b>${b.installment ? ` · ${b.installment.n} de ${b.installment.total}` : ''}<br><span class="muted">Vence em ${D.fmtDate(b.dueDate)} · previsto ${money(b.amount)}</span></p>
    <label>Valor pago<input name="amount" data-money inputmode="decimal" value="${moneyInput(b.paid ? b.paidAmount : b.amount)}" required></label>
    <label>Data do pagamento<input name="date" data-date inputmode="numeric" maxlength="10" placeholder="DD/MM/AAAA" value="${D.fmtDate(defDate)}" required></label>
    <p class="error" hidden></p>
    <button class="btn primary block">✓ Confirmar pagamento</button>
  </form>`, (el) => {
    const f = $('#f', el);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const amount = parseMoney(f.amount.value);
      if (amount === null || Number.isNaN(amount)) return fail(f, 'Informe o valor pago.');
      const date = D.parseBRDate(f.date.value);
      if (!date) return fail(f, 'Data inválida. Use DD/MM/AAAA.');
      const row = { workspace_id: S.wsId, series_id: b.seriesId, month: M, paid: true, paid_amount: amount, paid_date: date, skipped: false };
      if (S.store.mode === 'supabase') row.paid_by = S.user.id;
      if (await save(() => S.store.upsert('bill_entries', row, 'series_id,month'), `"${b.name}" marcada como paga.`)) closeSheet();
    };
  });
}

function openDelete(b, M) {
  const s = b.series;
  if (s.kind === 'avulsa') {
    openSheet('Excluir conta', `<p>Excluir <b>${esc(b.name)}</b>${b.paid ? ' e o registro do pagamento' : ''}? Esta ação não pode ser desfeita.</p>
      <button class="btn danger block" data-yes>Excluir conta</button><button class="btn block" data-close>Cancelar</button>`, (el) => {
      $('[data-yes]', el).onclick = async () => { if (await save(() => S.store.remove('bill_series', s.id), 'Conta excluída.')) closeSheet(); };
    });
    return;
  }
  const fromStart = M <= s.start_month;
  openSheet('Excluir conta', `<p>Como excluir <b>${esc(b.name)}</b>?</p>
    <div class="stack">
      <button class="btn block" data-one>Só em ${D.monthLabel(M).toLowerCase()}</button>
      <button class="btn danger block" data-future>${fromStart ? 'A conta inteira (todos os meses)' : `De ${D.monthLabel(M).toLowerCase()} em diante`}</button>
      <button class="btn block" data-close>Cancelar</button>
    </div>
    <p class="hint">${fromStart ? 'Excluir a conta inteira apaga também os pagamentos registrados nela.' : 'Os meses anteriores e os pagamentos já registrados continuam no histórico.'}</p>`, (el) => {
    $('[data-one]', el).onclick = async () => {
      if (await save(() => S.store.upsert('bill_entries', { workspace_id: S.wsId, series_id: s.id, month: M, skipped: true, paid: false, paid_amount: null, paid_date: null }, 'series_id,month'), `Removida de ${D.monthShort(M)}.`)) closeSheet();
    };
    $('[data-future]', el).onclick = async () => {
      const ok = await save(async () => {
        if (fromStart) return S.store.remove('bill_series', s.id);
        await S.store.update('bill_series', s.id, { end_month: D.addMonths(M, -1) });
        await S.store.removeWhere('bill_entries', [['series_id', 'eq', s.id], ['month', 'gte', M], ['paid', 'eq', false]]);
      }, fromStart ? 'Conta excluída.' : `Conta encerrada a partir de ${D.monthShort(M)}.`);
      if (ok) closeSheet();
    };
  });
}

// ====================================================================== eventos
root.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  switch (a) {
    case 'tab':
      S.tab = el.dataset.tab;
      if (S.tab === 'ajustes' && S.store.mode === 'supabase') {
        render();
        [S.members, S.invites] = await Promise.all([S.store.members(S.wsId), S.store.invites(S.wsId)]).catch(() => [[], []]);
      }
      render();
      window.scrollTo(0, 0);
      break;
    case 'month': S.month = D.addMonths(S.month, +el.dataset.delta); render(); break;
    case 'month-today': S.month = D.currentMonth(); render(); break;
    case 'goto': S.month = el.dataset.month; S.tab = 'mes'; render(); window.scrollTo(0, 0); break;
    case 'new-bill': openBillForm(null); break;
    case 'salary': openSalary(el.dataset.source); break;
    case 'vale': openVale(el.dataset.source); break;
    case 'opening': openOpening(); break;
    case 'confirm-income': openConfirmIncome(el.dataset.key); break;
    case 'bill': openBill(el.dataset.key); break;
    case 'pay': openPay(el.dataset.key); break;
    case 'series': {
      const month = el.dataset.month;
      openBill(`${el.dataset.id}|${month}`, month);
      break;
    }
    case 'logout': logout(); break;
    case 'change-password': openNewPassword(); break;
    case 'reset-demo':
      if (confirm('Apagar todos os dados da demonstração?')) { S.store.reset(); location.reload(); }
      break;
    case 'copy-invite': {
      const ta = $('#invite-msg');
      try { await navigator.clipboard.writeText(ta.value); toast('Mensagem copiada.'); } catch { ta.select(); document.execCommand('copy'); toast('Mensagem copiada.'); }
      break;
    }
    case 'del-invite':
      await save(async () => { await S.store.remove('invites', el.dataset.id); S.invites = await S.store.invites(S.wsId); }, 'Convite cancelado.');
      break;
    case 'add-source':
      await save(() => S.store.insert('income_sources', { workspace_id: S.wsId, name: `Salário ${(S.data.sources || []).length + 1}`, payday_rule: '5du', position: (S.data.sources || []).length }), 'Fonte de renda adicionada. Ajuste o nome e registre o salário no mês.');
      break;
    case 'del-source':
      if (confirm('Excluir esta fonte de renda e todo o histórico de salário e vale dela?')) {
        await save(() => S.store.remove('income_sources', el.dataset.id), 'Fonte excluída.');
      }
      break;
    case 'del-holiday':
      await save(() => S.store.remove('holidays', el.dataset.id), 'Feriado removido.');
      break;
    default: break;
  }
});

root.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.dataset.setting) {
    const next = { ...settings(), [el.dataset.setting]: el.checked };
    await save(() => S.store.updateWorkspace(S.wsId, { settings: next }), 'Configuração salva.');
  } else if (el.dataset.change === 'switch-ws') {
    await openWorkspace(el.value);
  } else if (el.name === 'payday_rule') {
    const day = el.form.payday_day;
    day.hidden = el.value !== 'dia';
    if (!day.hidden) day.focus();
  }
});

root.addEventListener('submit', async (e) => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  const kind = form.dataset.form;
  if (kind === 'ws-name') {
    const name = form.name.value.trim();
    if (name) await save(() => S.store.updateWorkspace(S.wsId, { name }), 'Nome salvo.');
  } else if (kind === 'invite') {
    const email = form.email.value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('Informe um e-mail válido.', true);
    const ok = await save(async () => {
      await S.store.insert('invites', { workspace_id: S.wsId, email });
      S.invites = await S.store.invites(S.wsId);
    }, 'Convite criado.');
    if (ok) { S.lastInvite = email; render(); }
  } else if (kind === 'source') {
    const rule = form.payday_rule.value;
    const day = +form.payday_day.value || null;
    if (rule === 'dia' && (!day || day < 1 || day > 31)) return toast('Informe o dia do pagamento (1 a 31).', true);
    await save(() => S.store.update('income_sources', form.dataset.id, {
      name: form.name.value.trim() || 'Salário', payday_rule: rule, payday_day: rule === 'dia' ? day : null, active: form.active.checked,
    }), 'Fonte de renda salva.');
  } else if (kind === 'holiday') {
    const date = D.parseBRDate(form.date.value);
    if (!date) return toast('Data inválida. Use DD/MM/AAAA.', true);
    await save(() => S.store.insert('holidays', { workspace_id: S.wsId, date, name: form.name.value.trim() || 'Feriado', yearly: form.yearly.checked }), 'Feriado adicionado.');
  }
});

// Máscara DD/MM/AAAA em qualquer campo de data.
document.addEventListener('input', (e) => {
  const el = e.target;
  if (!el.matches?.('input[data-date]')) return;
  const digits = el.value.replace(/\D/g, '').slice(0, 8);
  let out = digits;
  if (digits.length > 4) out = `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
  else if (digits.length > 2) out = `${digits.slice(0, 2)}/${digits.slice(2)}`;
  if (e.inputType?.startsWith('delete')) return;
  el.value = out;
});

// ====================================================================== avisos
let toastTimer = null;
function toast(msg, isError = false) {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.className = `toast show ${isError ? 'error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, isError ? 5000 : 2600);
}

boot();
