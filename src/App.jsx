import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  APP_PASSWORD,
  SESSION_KEY,
  catName,
  categoryLabel,
  computeBalances,
  exportCsv,
  fmt,
  keepLocal,
  loadState,
  newestFirst,
  persist,
  pullRemote,
  pushRemote,
  subscribeRemote,
  subName,
  thisMonth,
  todayISO,
  uid,
  withRunningBalances,
} from './lib/storage.js';

const EMPTY_FILTERS = { from: '', to: '', type: '', method: '', category: '' };
const EMPTY_FORM = {
  id: '',
  date: todayISO(),
  type: 'income',
  method: 'cash',
  transferDir: 'cash_to_bank',
  amount: '',
  categoryId: '',
  subcategoryId: '',
  description: '',
};

export default function App() {
  const [loggedIn, setLoggedIn] = useState(() => sessionStorage.getItem(SESSION_KEY) === '1');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [tab, setTab] = useState('transactions');
  const [toast, setToast] = useState('');
  const [data, setData] = useState(() => loadState());
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [form, setForm] = useState(EMPTY_FORM);
  const [reportMonth, setReportMonth] = useState(thisMonth);
  const [subDrafts, setSubDrafts] = useState({});
  const [newCat, setNewCat] = useState({ name: '', type: 'expense' });

  const showToast = useCallback((msg) => setToast(msg), []);

  const commit = useCallback((next) => {
    setData(next);
    persist(next).then((saved) => setData(saved));
  }, []);

  useEffect(() => {
    let stop = () => {};
    (async () => {
      const remote = await pullRemote();
      if (remote.status === 'ok') {
        setData(remote.payload);
        keepLocal(remote.payload);
      } else if (remote.status === 'empty') {
        pushRemote(loadState());
      }
      stop = subscribeRemote(setData);
    })();
    const refresh = async () => {
      if (document.visibilityState === 'hidden') return;
      const remote = await pullRemote();
      if (remote.status === 'ok') {
        setData(remote.payload);
        keepLocal(remote.payload);
      }
    };
    document.addEventListener('visibilitychange', refresh);
    const timer = window.setInterval(refresh, 12000);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const id = window.setTimeout(() => setToast(''), 2200);
    return () => window.clearTimeout(id);
  }, [toast]);

  function attemptLogin() {
    if (password === APP_PASSWORD) {
      sessionStorage.setItem(SESSION_KEY, '1');
      setLoginError('');
      setLoggedIn(true);
    } else {
      setLoginError('Incorrect password. Try again.');
      setPassword('');
    }
  }

  function logout() {
    sessionStorage.removeItem(SESSION_KEY);
    setLoggedIn(false);
    setPassword('');
    setLoginError('');
  }

  const balances = useMemo(() => computeBalances(data.transactions), [data.transactions]);

  const visibleTx = useMemo(() => {
    const filtered = data.transactions.filter((t) => {
      if (filters.from && t.date < filters.from) return false;
      if (filters.to && t.date > filters.to) return false;
      if (filters.type && t.type !== filters.type) return false;
      if (filters.method && t.method !== filters.method) return false;
      if (filters.category && t.categoryId !== filters.category) return false;
      return true;
    });
    return newestFirst(withRunningBalances(filtered));
  }, [data.transactions, filters]);

  function resetForm() {
    setForm({ ...EMPTY_FORM, date: todayISO() });
  }

  function onTypeChange(type) {
    setForm((f) => ({
      ...f,
      type,
      categoryId: '',
      subcategoryId: '',
    }));
  }

  function saveTransaction(e) {
    e.preventDefault();
    const amount = parseFloat(form.amount);
    if (!form.date || Number.isNaN(amount) || amount <= 0) {
      showToast('Please fill date and a valid amount.');
      return;
    }
    const payload = {
      date: form.date,
      type: form.type,
      method: form.type === 'transfer' ? null : form.method,
      amount,
      description: form.description.trim(),
      categoryId: form.type === 'transfer' ? null : form.categoryId || null,
      subcategoryId: form.type === 'transfer' ? null : form.subcategoryId || null,
      transferDir: form.type === 'transfer' ? form.transferDir : null,
      createdAt: Date.now(),
    };
    let transactions;
    if (form.id) {
      transactions = data.transactions.map((t) =>
        t.id === form.id ? { ...payload, id: form.id, createdAt: t.createdAt } : t
      );
      showToast('Transaction updated.');
    } else {
      transactions = [...data.transactions, { ...payload, id: uid() }];
      showToast('Transaction added.');
    }
    commit({ ...data, transactions });
    resetForm();
    setTab('transactions');
  }

  function editTransaction(id) {
    const t = data.transactions.find((row) => row.id === id);
    if (!t) return;
    setForm({
      id: t.id,
      date: t.date,
      type: t.type,
      method: t.method || 'cash',
      transferDir: t.transferDir || 'cash_to_bank',
      amount: String(t.amount),
      categoryId: t.categoryId || '',
      subcategoryId: t.subcategoryId || '',
      description: t.description || '',
    });
    setTab('add');
  }

  function deleteTransaction(id) {
    if (!window.confirm('Delete this transaction?')) return;
    commit({ ...data, transactions: data.transactions.filter((t) => t.id !== id) });
    showToast('Transaction deleted.');
  }

  function clearAll() {
    if (data.transactions.length === 0) {
      showToast('No transactions to clear.');
      return;
    }
    const count = data.transactions.length;
    if (!window.confirm(`Are you sure you want to delete ALL ${count} transaction(s)?\n\nThis action cannot be undone.`)) return;
    if (!window.confirm('Final confirmation: permanently erase all transactions?')) return;
    commit({ ...data, transactions: [] });
    showToast('All transactions cleared.');
  }

  function exportExcel() {
    if (visibleTx.length === 0) {
      showToast('No transactions to export.');
      return;
    }
    const headers = ['Date', 'Type', 'Payment Method', 'Category', 'Subcategory', 'Description', 'Amount (Rs)', 'Running Balance (Rs)'];
    const rows = [
      headers,
      ...visibleTx.map((t) => [
        t.date,
        t.type,
        t.method || (t.transferDir === 'cash_to_bank' ? 'Cash → Bank' : 'Bank → Cash'),
        catName(data.categories, t.categoryId),
        subName(data.subcategories, t.subcategoryId),
        t.description || '',
        Number(t.amount).toFixed(2),
        Number(t.runningBalance).toFixed(2),
      ]),
    ];
    exportCsv(rows, `transactions_${todayISO()}.csv`);
    showToast('Exported as CSV (opens in Excel).');
  }

  function addCategory() {
    const name = newCat.name.trim();
    if (!name) {
      showToast('Enter a category name.');
      return;
    }
    if (data.categories.some((c) => c.name.toLowerCase() === name.toLowerCase() && c.type === newCat.type)) {
      showToast('Category already exists for this type.');
      return;
    }
    commit({ ...data, categories: [...data.categories, { id: uid(), name, type: newCat.type }] });
    setNewCat({ name: '', type: newCat.type });
    showToast('Category added.');
  }

  function renameCategory(id) {
    const c = data.categories.find((row) => row.id === id);
    const name = window.prompt('New category name:', c.name);
    if (!name || !name.trim()) return;
    commit({
      ...data,
      categories: data.categories.map((row) => (row.id === id ? { ...row, name: name.trim() } : row)),
    });
    showToast('Category renamed.');
  }

  function deleteCategory(id) {
    const linked = data.transactions.filter((t) => t.categoryId === id).length;
    if (linked > 0) {
      if (!window.confirm(`This category has ${linked} transaction(s). Deleting will remove the category but keep transactions (category will show as blank). Continue?`)) return;
    } else if (!window.confirm('Delete this category and all its subcategories?')) {
      return;
    }
    commit({
      transactions: data.transactions.map((t) => (t.categoryId === id ? { ...t, categoryId: null } : t)),
      categories: data.categories.filter((c) => c.id !== id),
      subcategories: data.subcategories.filter((s) => s.categoryId !== id),
    });
    showToast('Category deleted.');
  }

  function addSubcategory(categoryId) {
    const name = (subDrafts[categoryId] || '').trim();
    if (!name) {
      showToast('Enter a subcategory name.');
      return;
    }
    if (data.subcategories.some((s) => s.categoryId === categoryId && s.name.toLowerCase() === name.toLowerCase())) {
      showToast('Subcategory already exists.');
      return;
    }
    commit({
      ...data,
      subcategories: [...data.subcategories, { id: uid(), categoryId, name }],
    });
    setSubDrafts((d) => ({ ...d, [categoryId]: '' }));
    showToast('Subcategory added.');
  }

  function renameSubcategory(id) {
    const s = data.subcategories.find((row) => row.id === id);
    const name = window.prompt('New subcategory name:', s.name);
    if (!name || !name.trim()) return;
    commit({
      ...data,
      subcategories: data.subcategories.map((row) => (row.id === id ? { ...row, name: name.trim() } : row)),
    });
    showToast('Subcategory renamed.');
  }

  function deleteSubcategory(id) {
    const linked = data.transactions.filter((t) => t.subcategoryId === id).length;
    if (linked > 0) {
      if (!window.confirm(`This subcategory is used by ${linked} transaction(s). Deleting will clear it from those transactions. Continue?`)) return;
    } else if (!window.confirm('Delete this subcategory?')) {
      return;
    }
    commit({
      ...data,
      transactions: data.transactions.map((t) => (t.subcategoryId === id ? { ...t, subcategoryId: null } : t)),
      subcategories: data.subcategories.filter((s) => s.id !== id),
    });
    showToast('Subcategory deleted.');
  }

  const formCategories = data.categories.filter((c) => c.type === form.type);
  const formSubs = data.subcategories.filter((s) => s.categoryId === form.categoryId);

  const report = useMemo(() => {
    const monthTx = data.transactions.filter((t) => t.date.startsWith(reportMonth));
    let income = 0;
    let expense = 0;
    const expenseByCat = {};
    const incomeByCat = {};
    const daysInMonth = new Date(Number(reportMonth.slice(0, 4)), Number(reportMonth.slice(5, 7)), 0).getDate();
    const daily = Array.from({ length: daysInMonth }, (_, i) => ({ day: i + 1, income: 0, expense: 0 }));
    monthTx.forEach((t) => {
      const amt = Number(t.amount);
      const day = Number(t.date.slice(8, 10));
      if (t.type === 'income') {
        income += amt;
        const key = catName(data.categories, t.categoryId) || 'Uncategorized';
        incomeByCat[key] = (incomeByCat[key] || 0) + amt;
        if (daily[day - 1]) daily[day - 1].income += amt;
      } else if (t.type === 'expense') {
        expense += amt;
        const key = catName(data.categories, t.categoryId) || 'Uncategorized';
        expenseByCat[key] = (expenseByCat[key] || 0) + amt;
        if (daily[day - 1]) daily[day - 1].expense += amt;
      }
    });
    return { income, expense, net: income - expense, count: monthTx.length, expenseByCat, incomeByCat, daily };
  }, [data, reportMonth]);

  if (!loggedIn) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <div className="lock-icon">🔒</div>
          <h2>Finance Tracker</h2>
          <p>Enter password to continue</p>
          <div className="login-error">{loginError}</div>
          <input
            type="password"
            placeholder="Password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') attemptLogin();
            }}
          />
          <button type="button" onClick={attemptLogin}>Unlock</button>
        </div>
      </div>
    );
  }

  return (
    <div className="container">
      <div className="app-header">
        <h1>💰 Personal Finance Tracker</h1>
        <button className="btn-secondary btn-sm" type="button" onClick={logout}>🚪 Logout</button>
      </div>

      <div className="balances">
        <div className="balance-card cash">
          <div className="balance-label">Cash Balance</div>
          <div className="balance-value">{fmt(balances.cash)}</div>
        </div>
        <div className="balance-card bank">
          <div className="balance-label">Bank Balance</div>
          <div className="balance-value">{fmt(balances.bank)}</div>
        </div>
        <div className="balance-card total">
          <div className="balance-label">Total Available</div>
          <div className="balance-value">{fmt(balances.total)}</div>
        </div>
      </div>

      <div className="tabs">
        {[
          ['transactions', 'Transactions'],
          ['add', form.id ? 'Edit Transaction' : 'Add Transaction'],
          ['categories', 'Categories'],
          ['reports', 'Monthly Reports'],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`tab${tab === id ? ' active' : ''}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'transactions' && (
        <div className="card">
          <div className="toolbar">
            <h2>All Transactions</h2>
            <div className="toolbar-actions">
              <button className="btn-secondary btn-sm" type="button" onClick={exportExcel}>⬇ Export to Excel</button>
              <button className="btn-danger btn-sm" type="button" onClick={clearAll}>🗑 Clear All Transactions</button>
            </div>
          </div>
          <div className="filters">
            <div className="form-group">
              <label>From Date</label>
              <input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
            </div>
            <div className="form-group">
              <label>To Date</label>
              <input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Type</label>
              <select value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })}>
                <option value="">All Types</option>
                <option value="income">Income</option>
                <option value="expense">Expense</option>
                <option value="transfer">Transfer</option>
              </select>
            </div>
            <div className="form-group">
              <label>Payment Method</label>
              <select value={filters.method} onChange={(e) => setFilters({ ...filters, method: e.target.value })}>
                <option value="">All Methods</option>
                <option value="cash">Cash</option>
                <option value="bank">Bank</option>
              </select>
            </div>
            <div className="form-group">
              <label>Category</label>
              <select value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })}>
                <option value="">All Categories</option>
                {data.categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name} ({c.type})</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label>&nbsp;</label>
              <button className="btn-secondary" type="button" onClick={() => setFilters(EMPTY_FILTERS)}>Clear Filters</button>
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Type</th>
                  <th>Method</th>
                  <th>Category</th>
                  <th>Description</th>
                  <th className="text-right">Amount</th>
                  <th className="text-right">Running Balance</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleTx.map((t) => {
                  const amtClass = t.type === 'income' ? 'amount-income' : t.type === 'expense' ? 'amount-expense' : 'amount-transfer';
                  const sign = t.type === 'income' ? '+' : t.type === 'expense' ? '−' : '↔';
                  const desc = t.type === 'transfer'
                    ? `Transfer: ${t.transferDir === 'cash_to_bank' ? 'Cash → Bank' : 'Bank → Cash'}${t.description ? ` · ${t.description}` : ''}`
                    : (t.description || '—');
                  return (
                    <tr key={t.id}>
                      <td data-label="Date">{t.date}</td>
                      <td data-label="Type"><span className={`badge badge-${t.type}`}>{t.type}</span></td>
                      <td data-label="Method">{t.method ? <span className={`badge badge-${t.method}`}>{t.method}</span> : <span className="text-muted">—</span>}</td>
                      <td data-label="Category">{categoryLabel(t, data.categories, data.subcategories)}</td>
                      <td data-label="Description">{desc}</td>
                      <td data-label="Amount" className={`text-right ${amtClass}`}>{sign} {fmt(t.amount)}</td>
                      <td data-label="Balance" className="text-right">{fmt(t.runningBalance)}</td>
                      <td data-label="" className="text-right row-actions">
                        <button className="btn-secondary btn-sm" type="button" onClick={() => editTransaction(t.id)}>Edit</button>
                        <button className="btn-danger btn-sm" type="button" onClick={() => deleteTransaction(t.id)}>Del</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {visibleTx.length === 0 && <div className="empty-state">No transactions found.</div>}
        </div>
      )}

      {tab === 'add' && (
        <div className="card">
          <h2>{form.id ? 'Edit Transaction' : 'Add Transaction'}</h2>
          <form onSubmit={saveTransaction}>
            <div className="form-grid">
              <div className="form-group">
                <label>Date *</label>
                <input type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
              </div>
              <div className="form-group">
                <label>Transaction Type *</label>
                <select required value={form.type} onChange={(e) => onTypeChange(e.target.value)}>
                  <option value="income">Income</option>
                  <option value="expense">Expense</option>
                  <option value="transfer">Transfer</option>
                </select>
              </div>
              {form.type !== 'transfer' && (
                <div className="form-group">
                  <label>Payment Method *</label>
                  <select required value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
                    <option value="cash">Cash</option>
                    <option value="bank">Bank</option>
                  </select>
                </div>
              )}
              {form.type === 'transfer' && (
                <div className="form-group">
                  <label>Transfer Direction *</label>
                  <select value={form.transferDir} onChange={(e) => setForm({ ...form, transferDir: e.target.value })}>
                    <option value="cash_to_bank">Cash → Bank</option>
                    <option value="bank_to_cash">Bank → Cash</option>
                  </select>
                </div>
              )}
              <div className="form-group">
                <label>Amount (Rs) *</label>
                <input type="number" step="0.01" min="0.01" required placeholder="0.00" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
              </div>
              {form.type !== 'transfer' && (
                <>
                  <div className="form-group">
                    <label>Category</label>
                    <select
                      value={form.categoryId}
                      onChange={(e) => setForm({ ...form, categoryId: e.target.value, subcategoryId: '' })}
                    >
                      <option value="">— Select —</option>
                      {formCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Subcategory</label>
                    <select value={form.subcategoryId} onChange={(e) => setForm({ ...form, subcategoryId: e.target.value })}>
                      <option value="">— Select —</option>
                      {formSubs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </div>
                </>
              )}
              <div className="form-group form-group-span-2">
                <label>Description</label>
                <input type="text" placeholder="Optional note" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
            </div>
            <div className="form-actions">
              <button type="submit" className="btn-primary">{form.id ? 'Update Transaction' : 'Save Transaction'}</button>
              {form.id && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    resetForm();
                    setTab('transactions');
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {tab === 'categories' && (
        <div className="card">
          <h2>Manage Categories</h2>
          <div className="form-grid section-gap">
            <div className="form-group">
              <label>Category Name</label>
              <input
                type="text"
                placeholder="e.g. Food, Salary"
                value={newCat.name}
                onChange={(e) => setNewCat({ ...newCat, name: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label>Type</label>
              <select value={newCat.type} onChange={(e) => setNewCat({ ...newCat, type: e.target.value })}>
                <option value="expense">Expense</option>
                <option value="income">Income</option>
              </select>
            </div>
            <div className="form-group">
              <label>&nbsp;</label>
              <button className="btn-primary" type="button" onClick={addCategory}>Add Category</button>
            </div>
          </div>
          {data.categories.length === 0 && <div className="empty-state">No categories yet. Add one above.</div>}
          {['expense', 'income'].map((type) => {
            const group = data.categories.filter((c) => c.type === type);
            if (group.length === 0) return null;
            return (
              <div key={type}>
                <h3 className="group-title">{type === 'expense' ? 'Expense Categories' : 'Income Categories'}</h3>
                {group.map((c) => {
                  const subs = data.subcategories.filter((s) => s.categoryId === c.id);
                  return (
                    <div className="category-item" key={c.id}>
                      <div className="category-header">
                        <div className="category-name">
                          {c.name}
                          <span className={`badge badge-${c.type}`}>{c.type}</span>
                          <span className="text-muted">({subs.length} sub)</span>
                        </div>
                        <div>
                          <button className="btn-secondary btn-sm" type="button" onClick={() => renameCategory(c.id)}>Rename</button>{' '}
                          <button className="btn-danger btn-sm" type="button" onClick={() => deleteCategory(c.id)}>Delete</button>
                        </div>
                      </div>
                      <div className="subcategory-list">
                        {subs.map((s) => (
                          <div className="subcategory-item" key={s.id}>
                            <span>↳ {s.name}</span>
                            <span>
                              <button className="btn-secondary btn-sm" type="button" onClick={() => renameSubcategory(s.id)}>Rename</button>{' '}
                              <button className="btn-danger btn-sm" type="button" onClick={() => deleteSubcategory(s.id)}>Delete</button>
                            </span>
                          </div>
                        ))}
                        <div className="sub-add-row">
                          <input
                            type="text"
                            placeholder="New subcategory name"
                            value={subDrafts[c.id] || ''}
                            onChange={(e) => setSubDrafts({ ...subDrafts, [c.id]: e.target.value })}
                          />
                          <button className="btn-success btn-sm" type="button" onClick={() => addSubcategory(c.id)}>+ Add</button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      {tab === 'reports' && (
        <div className="card">
          <div className="toolbar">
            <h2>Monthly Report</h2>
            <input className="month-input" type="month" value={reportMonth} onChange={(e) => setReportMonth(e.target.value)} />
          </div>
          <div className="report-summary">
            <div className="report-box">
              <div className="label">Total Income</div>
              <div className="value amount-income">{fmt(report.income)}</div>
            </div>
            <div className="report-box">
              <div className="label">Total Expense</div>
              <div className="value amount-expense">{fmt(report.expense)}</div>
            </div>
            <div className="report-box">
              <div className="label">Net Balance</div>
              <div className={`value ${report.net >= 0 ? 'amount-net-positive' : 'amount-net-negative'}`}>
                {report.net >= 0 ? '+' : ''}{fmt(report.net)}
              </div>
            </div>
            <div className="report-box">
              <div className="label">Transactions</div>
              <div className="value">{report.count}</div>
            </div>
          </div>
          <SplitChart income={report.income} expense={report.expense} />
          <h3>Daily activity</h3>
          <DailyChart daily={report.daily} />
          <h3>Expense Breakdown by Category</h3>
          <Breakdown map={report.expenseByCat} cls="exp" />
          <h3 className="group-title">Income Breakdown by Category</h3>
          <Breakdown map={report.incomeByCat} cls="inc" />
        </div>
      )}

      <div className={`toast${toast ? ' show' : ''}`}>{toast}</div>
    </div>
  );
}

function SplitChart({ income, expense }) {
  const total = income + expense;
  if (!total) return <div className="empty-state">No income or expenses this month.</div>;
  const expenseShare = expense / total;
  const radius = 42;
  const circ = 2 * Math.PI * radius;
  const expenseLen = circ * expenseShare;
  return (
    <div className="split-chart">
      <svg viewBox="0 0 120 120" className="donut" aria-hidden="true">
        <circle cx="60" cy="60" r={radius} fill="none" stroke="#38a169" strokeWidth="14" />
        <circle
          cx="60"
          cy="60"
          r={radius}
          fill="none"
          stroke="#e53e3e"
          strokeWidth="14"
          strokeDasharray={`${expenseLen} ${circ - expenseLen}`}
          strokeLinecap="butt"
          transform="rotate(-90 60 60)"
        />
      </svg>
      <div>
        <div className="legend-row"><span className="swatch inc" /> Income {Math.round((income / total) * 100)}%</div>
        <div className="legend-row"><span className="swatch exp" /> Expense {Math.round((expense / total) * 100)}%</div>
      </div>
    </div>
  );
}

function DailyChart({ daily }) {
  const max = Math.max(1, ...daily.map((d) => d.income + d.expense));
  if (!daily.some((d) => d.income || d.expense)) return null;
  return (
    <div className="daily-chart" aria-label="Daily income and expenses">
      {daily.map((d) => (
        <div className="day-col" key={d.day} title={`${d.day}: income ${d.income}, expense ${d.expense}`}>
          <div className="day-stack">
            <div className="day-income" style={{ height: `${(d.income / max) * 100}%` }} />
            <div className="day-expense" style={{ height: `${(d.expense / max) * 100}%` }} />
          </div>
          {d.day % 5 === 1 && <span>{d.day}</span>}
        </div>
      ))}
    </div>
  );
}

function Breakdown({ map, cls }) {
  const entries = Object.entries(map).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return <div className="empty-state">No data for this month.</div>;
  const max = Math.max(...entries.map((e) => e[1]));
  return (
    <div className="section-gap">
      {entries.map(([name, amount]) => (
        <div className="bar-row" key={name}>
          <div className="bar-label">{name}</div>
          <div className="bar-track">
            <div className={`bar-fill ${cls}`} style={{ width: `${max > 0 ? (amount / max) * 100 : 0}%` }}>{fmt(amount)}</div>
          </div>
        </div>
      ))}
    </div>
  );
}
