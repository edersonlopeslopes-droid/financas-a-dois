// Camada de dados. Duas implementações com a mesma interface:
//  - SupabaseStore: banco compartilhado, login e sincronização em tempo real.
//  - DemoStore: dados só neste navegador (localStorage), para testar sem configurar nada.

const TABLES = ['income_sources', 'salary_bases', 'vale_configs', 'income_months',
  'month_balances', 'bill_series', 'bill_entries', 'holidays'];

const STATE_KEYS = {
  income_sources: 'sources',
  salary_bases: 'salaryBases',
  vale_configs: 'valeConfigs',
  income_months: 'incomeMonths',
  month_balances: 'monthBalances',
  bill_series: 'billSeries',
  bill_entries: 'billEntries',
  holidays: 'holidays',
};

function toState(workspace, tables) {
  const st = { workspace };
  for (const t of TABLES) st[STATE_KEYS[t]] = tables[t] || [];
  st.sources.sort((a, b) => (a.position - b.position) || String(a.created_at).localeCompare(String(b.created_at)));
  return st;
}

function translateError(error) {
  const msg = error?.message || String(error);
  const map = [
    [/Invalid login credentials/i, 'E-mail ou senha incorretos.'],
    [/Email not confirmed/i, 'Confirme seu e-mail pelo link que enviamos antes de entrar.'],
    [/User already registered/i, 'Já existe uma conta com este e-mail. Use "Entrar".'],
    [/Password should be at least/i, 'A senha precisa ter pelo menos 6 caracteres.'],
    [/rate limit/i, 'Muitas tentativas. Aguarde alguns minutos e tente de novo.'],
    [/row-level security/i, 'Sem permissão para alterar este espaço.'],
    [/Failed to fetch|NetworkError/i, 'Sem conexão com o servidor. Verifique a internet.'],
    [/duplicate key.*invites/i, 'Este e-mail já foi convidado.'],
  ];
  for (const [re, pt] of map) if (re.test(msg)) return new Error(pt);
  return new Error(msg);
}

function applyFilters(q, filters) {
  for (const [col, op, val] of filters) {
    if (op === 'eq') q = q.eq(col, val);
    else if (op === 'gt') q = q.gt(col, val);
    else if (op === 'gte') q = q.gte(col, val);
    else if (op === 'lt') q = q.lt(col, val);
    else if (op === 'is') q = q.is(col, val);
  }
  return q;
}

// ======================================================================
export class SupabaseStore {
  constructor(createClient, url, key) {
    this.mode = 'supabase';
    this.sb = createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  }

  async run(promise) {
    const { data, error } = await promise;
    if (error) throw translateError(error);
    return data;
  }

  // --- autenticação
  async getUser() {
    const { data } = await this.sb.auth.getSession();
    return data.session?.user || null;
  }
  onAuthChange(cb) {
    this.sb.auth.onAuthStateChange((event, session) => cb(event, session?.user || null));
  }
  signIn(email, password) { return this.run(this.sb.auth.signInWithPassword({ email, password })); }
  signUp(email, password) {
    return this.run(this.sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } }));
  }
  signOut() { return this.sb.auth.signOut(); }
  resetPassword(email) {
    return this.run(this.sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }));
  }
  updatePassword(password) { return this.run(this.sb.auth.updateUser({ password })); }

  // --- espaços
  acceptInvites() { return this.run(this.sb.rpc('accept_invites')); }
  createWorkspace(name) { return this.run(this.sb.rpc('create_workspace', { p_name: name })); }
  async listWorkspaces() {
    return this.run(this.sb.from('workspaces').select('id,name,settings,created_at').order('created_at'));
  }
  updateWorkspace(id, patch) { return this.run(this.sb.from('workspaces').update(patch).eq('id', id)); }
  members(wsId) {
    return this.run(this.sb.from('workspace_members').select('*').eq('workspace_id', wsId).order('created_at'));
  }
  invites(wsId) {
    return this.run(this.sb.from('invites').select('*').eq('workspace_id', wsId).order('created_at'));
  }
  removeMember(wsId, userId) {
    return this.run(this.sb.from('workspace_members').delete().eq('workspace_id', wsId).eq('user_id', userId));
  }

  async loadAll(wsId) {
    const [ws, ...rows] = await Promise.all([
      this.run(this.sb.from('workspaces').select('id,name,settings').eq('id', wsId).single()),
      ...TABLES.map((t) => this.run(this.sb.from(t).select('*').eq('workspace_id', wsId))),
    ]);
    const tables = {};
    TABLES.forEach((t, i) => { tables[t] = rows[i]; });
    return toState(ws, tables);
  }

  // --- escrita genérica
  insert(table, row) { return this.run(this.sb.from(table).insert(row).select().single()); }
  update(table, id, patch) { return this.run(this.sb.from(table).update(patch).eq('id', id)); }
  upsert(table, row, onConflict) {
    return this.run(this.sb.from(table).upsert(row, { onConflict }).select().single());
  }
  remove(table, id) { return this.run(this.sb.from(table).delete().eq('id', id)); }
  removeWhere(table, filters) { return this.run(applyFilters(this.sb.from(table).delete(), filters)); }
  updateWhere(table, filters, patch) { return this.run(applyFilters(this.sb.from(table).update(patch), filters)); }

  // --- tempo real: escuta a revisão do espaço (muda a cada alteração de qualquer membro)
  subscribe(wsId, onChange, onStatus) {
    const channel = this.sb
      .channel(`ws-${wsId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'workspaces', filter: `id=eq.${wsId}` }, onChange)
      .subscribe((status) => onStatus?.(status));
    return () => this.sb.removeChannel(channel);
  }
}

// ======================================================================
const DEMO_KEY = 'financas-a-dois-demo-v1';
const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));

function matches(row, filters) {
  return filters.every(([col, op, val]) => {
    const v = row[col];
    if (op === 'eq') return v === val;
    if (op === 'gt') return v > val;
    if (op === 'gte') return v >= val;
    if (op === 'lt') return v < val;
    if (op === 'is') return v === val || (val === null && v == null);
    return true;
  });
}

export class DemoStore {
  constructor() {
    this.mode = 'demo';
    this.listeners = [];
    this.db = this.read();
    window.addEventListener('storage', (e) => {
      if (e.key === DEMO_KEY) { this.db = this.read(); this.listeners.forEach((fn) => fn()); }
    });
  }
  read() {
    try { return JSON.parse(localStorage.getItem(DEMO_KEY)) || null; } catch { return null; }
  }
  save() {
    localStorage.setItem(DEMO_KEY, JSON.stringify(this.db));
  }
  ensure() {
    if (this.db) return;
    const wsId = uuid();
    this.db = {
      user: { id: 'demo-user', email: 'demonstracao@exemplo.com' },
      workspace: { id: wsId, name: 'Demonstração', settings: { saturday_business: true, carnaval: false, corpus_christi: false, carry_balance: true } },
      tables: Object.fromEntries(TABLES.map((t) => [t, []])),
    };
    this.db.tables.income_sources.push({ id: uuid(), workspace_id: wsId, name: 'Salário', payday_rule: '5du', payday_day: null, active: true, position: 0, created_at: new Date().toISOString() });
    this.save();
  }

  async getUser() { return this.db?.loggedIn ? this.db.user : null; }
  onAuthChange() {}
  async signIn() { this.ensure(); this.db.loggedIn = true; this.save(); }
  async signUp() { return this.signIn(); }
  async signOut() { if (this.db) { this.db.loggedIn = false; this.save(); } }
  async resetPassword() {}
  async updatePassword() {}

  async acceptInvites() { return 0; }
  async createWorkspace() { this.ensure(); return this.db.workspace.id; }
  async listWorkspaces() { this.ensure(); return [this.db.workspace]; }
  async updateWorkspace(id, patch) { Object.assign(this.db.workspace, patch); this.save(); }
  async members() { return [{ user_id: this.db.user.id, email: this.db.user.email, role: 'owner' }]; }
  async invites() { return this.db.invites || []; }
  async removeMember() {}

  async loadAll() {
    this.ensure();
    return toState(structuredClone(this.db.workspace), structuredClone(this.db.tables));
  }

  table(t) {
    if (t === 'invites') { this.db.invites ||= []; return this.db.invites; }
    return this.db.tables[t];
  }
  async insert(table, row) {
    const r = { id: uuid(), created_at: new Date().toISOString(), ...row };
    this.table(table).push(r);
    this.save();
    return r;
  }
  async update(table, id, patch) {
    const r = this.table(table).find((x) => x.id === id);
    if (r) Object.assign(r, patch);
    this.save();
  }
  async upsert(table, row, onConflict) {
    const cols = onConflict.split(',');
    const r = this.table(table).find((x) => cols.every((c) => x[c] === row[c]));
    if (r) { Object.assign(r, row); this.save(); return r; }
    return this.insert(table, row);
  }
  async remove(table, id) {
    if (table === 'invites') { this.db.invites = this.table(table).filter((x) => x.id !== id); this.save(); return; }
    this.db.tables[table] = this.table(table).filter((x) => x.id !== id);
    if (table === 'bill_series') this.db.tables.bill_entries = this.db.tables.bill_entries.filter((e) => e.series_id !== id);
    if (table === 'income_sources') {
      for (const t of ['salary_bases', 'vale_configs', 'income_months']) this.db.tables[t] = this.db.tables[t].filter((e) => e.source_id !== id);
    }
    this.save();
  }
  async removeWhere(table, filters) {
    this.db.tables[table] = this.table(table).filter((x) => !matches(x, filters));
    this.save();
  }
  async updateWhere(table, filters, patch) {
    for (const r of this.table(table)) if (matches(r, filters)) Object.assign(r, patch);
    this.save();
  }
  subscribe(wsId, onChange, onStatus) {
    this.listeners.push(onChange);
    onStatus?.('SUBSCRIBED');
    return () => { this.listeners = this.listeners.filter((f) => f !== onChange); };
  }
  reset() { localStorage.removeItem(DEMO_KEY); this.db = null; }
}
