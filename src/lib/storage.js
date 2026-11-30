import { createClient } from '@supabase/supabase-js';

export const APP_PASSWORD = 'adil123';
export const SESSION_KEY = 'ft_logged_in';
export const LS_KEYS = {
  tx: 'ft_transactions',
  cat: 'ft_categories',
  sub: 'ft_subcategories',
};

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function fmt(n) {
  return (
    'Rs ' +
    Number(n).toLocaleString('en-PK', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

export function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

export function thisMonth() {
  return new Date().toISOString().slice(0, 7);
}

const DEFAULTS = [
  { name: 'Food & Dining', type: 'expense', subs: ['Groceries', 'Restaurants', 'Snacks'] },
  { name: 'Transport', type: 'expense', subs: ['Fuel', 'Public Transport', 'Maintenance'] },
  { name: 'Bills & Utilities', type: 'expense', subs: ['Electricity', 'Water', 'Internet', 'Phone'] },
  { name: 'Shopping', type: 'expense', subs: ['Clothing', 'Electronics', 'Other'] },
  { name: 'Salary', type: 'income', subs: ['Base Pay', 'Bonus'] },
  { name: 'Business', type: 'income', subs: ['Sales', 'Consulting'] },
];

export function loadState() {
  const transactions = JSON.parse(localStorage.getItem(LS_KEYS.tx) || '[]');
  let categories = JSON.parse(localStorage.getItem(LS_KEYS.cat) || '[]');
  let subcategories = JSON.parse(localStorage.getItem(LS_KEYS.sub) || '[]');

  if (categories.length === 0) {
    DEFAULTS.forEach((d) => {
      const c = { id: uid(), name: d.name, type: d.type };
      categories.push(c);
      d.subs.forEach((s) => subcategories.push({ id: uid(), categoryId: c.id, name: s }));
    });
    writeLocal({ transactions, categories, subcategories });
  }

  return { transactions, categories, subcategories };
}

function writeLocal({ transactions, categories, subcategories }) {
  localStorage.setItem(LS_KEYS.tx, JSON.stringify(transactions));
  localStorage.setItem(LS_KEYS.cat, JSON.stringify(categories));
  localStorage.setItem(LS_KEYS.sub, JSON.stringify(subcategories));
}

export function persist(state) {
  writeLocal(state);
  pushRemote(state);
}

let sb;
let lastPushed = '';

function client() {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  if (!sb) sb = createClient(url, key);
  return sb;
}

function payloadOf(state) {
  return {
    transactions: state.transactions,
    categories: state.categories,
    subcategories: state.subcategories,
  };
}

export async function pullRemote() {
  const c = client();
  if (!c) return null;
  const { data, error } = await c.from('ledger').select('payload').eq('id', 'main').maybeSingle();
  if (error || !data?.payload?.categories) return null;
  return data.payload;
}

export async function pushRemote(state) {
  const c = client();
  if (!c) return;
  const payload = payloadOf(state);
  lastPushed = JSON.stringify(payload);
  const { error } = await c.from('ledger').upsert({
    id: 'main',
    payload,
    updated_at: new Date().toISOString(),
  });
  if (error) console.warn('sync', error.message);
}

export function subscribeRemote(onChange) {
  const c = client();
  if (!c) return () => {};
  const channel = c
    .channel('ledger')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'ledger' }, (msg) => {
      const payload = msg.new?.payload;
      if (!payload?.categories) return;
      const raw = JSON.stringify(payloadOf(payload));
      if (raw === lastPushed) return;
      lastPushed = raw;
      writeLocal(payload);
      onChange(payload);
    })
    .subscribe();
  return () => c.removeChannel(channel);
}

export function sortTransactions(list) {
  return [...list].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.createdAt - b.createdAt;
  });
}

export function computeBalances(transactions) {
  let cash = 0;
  let bank = 0;
  transactions.forEach((t) => {
    const amt = Number(t.amount);
    if (t.type === 'income') {
      if (t.method === 'cash') cash += amt;
      else bank += amt;
    } else if (t.type === 'expense') {
      if (t.method === 'cash') cash -= amt;
      else bank -= amt;
    } else if (t.type === 'transfer') {
      if (t.transferDir === 'cash_to_bank') {
        cash -= amt;
        bank += amt;
      } else {
        bank -= amt;
        cash += amt;
      }
    }
  });
  return { cash, bank, total: cash + bank };
}

export function withRunningBalances(list) {
  const sorted = sortTransactions(list);
  let running = 0;
  return sorted.map((t) => {
    const amt = Number(t.amount);
    if (t.type === 'income') running += amt;
    else if (t.type === 'expense') running -= amt;
    return { ...t, runningBalance: running };
  });
}

export function newestFirst(list) {
  return [...list].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.createdAt - a.createdAt;
  });
}

export function catName(categories, id) {
  return categories.find((c) => c.id === id)?.name || '';
}

export function subName(subcategories, id) {
  return subcategories.find((s) => s.id === id)?.name || '';
}

export function categoryLabel(t, categories, subcategories) {
  if (t.type === 'transfer') return '—';
  const c = catName(categories, t.categoryId);
  const s = subName(subcategories, t.subcategoryId);
  if (c && s) return `${c} › ${s}`;
  return c || '—';
}

export function exportCsv(rows, filename) {
  const csv = rows
    .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\r\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
