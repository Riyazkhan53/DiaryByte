// Dashboard numbers: net worth and what's coming up in the next few days.
// Pure functions over the synced collections, so they're easy to test.

import { addDays, daysBetween, occurrencesFrom, todayKey } from './autopay.js';
import { addMonths, cardBalance, isRecurringBill, loanSummary, monthKeyOf, sectionOf, upcomingDues } from './debts.js';
import { hasSip, sipAmountFor, sipDueDate, upcomingSipMonths } from './sip.js';
import { daysUntil as ticketDaysUntil, sortTickets, ticketType } from './tickets.js';
import { daysUntil as dateDaysUntil, nextOccurrenceKey, sortDates } from './importantDates.js';
import { dematSummary } from './demat.js';
import { EXPIRY_WARN_DAYS, expiringDocs } from './idDocs.js';
import { allottedListings } from './ipoApps.js';

const round2 = (n) => Math.round(n * 100) / 100;
const sumOf = (list) => list.reduce((sum, x) => sum + (Number(x.amount) || 0), 0);

/** Current value of every holding. */
export const investmentsValue = (investments) =>
  round2(investments.reduce((sum, i) => sum + (Number(i.current) || 0), 0));

/**
 * What you still owe: each loan's outstanding principal, each credit card's
 * live outstanding (My Debts → Card Outstanding: last update + card charges
 * − bill payments since), and unpaid one-off
 * other bills. Credit card bills aren't counted (the card's outstanding
 * already includes them), and monthly bills (rent, etc.) aren't debt.
 */
export function debtsOutstanding(debts, ctx = {}) {
  const full = { debts, ...ctx };
  let loans = 0;
  let cards = 0;
  let bills = 0;
  debts.forEach((item) => {
    const section = sectionOf(item);
    if (section === 'emi') loans += loanSummary(item).outstanding;
    else if (section === 'cardout') cards += cardBalance(item, full).outstanding;
    else if (section === 'bill' && !isRecurringBill(item) && !item.paid) bills += Number(item.amount) || 0;
  });
  return { loans: round2(loans), cards: round2(cards), bills: round2(bills), total: round2(loans + cards + bills) };
}

const expenseMonth = (item) => item.month || monthKeyOf(new Date(item.date || item.createdAt));

/**
 * This month's balance after expenses, as My Expenditure shows it: money
 * carried in from earlier months + this month's income − this month's spend.
 */
export function monthBalance(expenses, months, month) {
  const spent = {};
  expenses.forEach((e) => {
    const key = expenseMonth(e);
    spent[key] = (spent[key] || 0) + (Number(e.amount) || 0);
  });
  const docOf = (key) => months.find((m) => m.month === key);
  const first = months
    .filter((m) => (m.incomes || []).length)
    .map((m) => m.month)
    .sort()[0];
  let carry = 0;
  if (first && month > first) {
    for (let m = first; m < month; m = addMonths(m, 1)) {
      const doc = docOf(m);
      carry = Math.max(0, carry + sumOf(doc?.incomes || []) + sumOf(doc?.adjustments || []) - (spent[m] || 0));
    }
  }
  const income = sumOf(docOf(month)?.incomes || []);
  const out = spent[month] || 0;
  return { carried: round2(carry), income: round2(income), spent: round2(out), balance: round2(carry + income - out) };
}

/** Net worth = investments + demat balances + this month's balance − debts. */
export function netWorth({ investments, debts, expenses, months, demat = [], spends = [] }, month) {
  const invested = investmentsValue(investments);
  const owed = debtsOutstanding(debts, { spends, investments, months, expenses });
  const cash = monthBalance(expenses, months, month);
  const trading = dematSummary(demat).total;
  return { investments: invested, demat: trading, debts: owed, cash, total: round2(invested + trading + cash.balance - owed.total) };
}

/**
 * Everything due from today to `days` days ahead, soonest first:
 * [{ key, kind, title, sub, date, daysLeft, amount?, route, params? }].
 */
export function upcomingItems(
  { autopays = [], investments = [], debts = [], tickets = [], dates = [], vouchers = [], iddocs = [], ipoapps = [] },
  days = 5,
  today = todayKey()
) {
  const until = addDays(today, days);
  const out = [];
  const within = (d) => d && d >= today && d <= until;

  autopays.forEach((a) => {
    occurrencesFrom(a, today, 3)
      .filter(within)
      .forEach((d) =>
        out.push({ key: `autopay:${a.id}:${d}`, kind: 'autopay', title: a.name, sub: 'Autopay', date: d, amount: Number(a.amount) || 0, route: '/autopays' })
      );
  });

  investments.filter(hasSip).forEach((item) => {
    upcomingSipMonths(item, today, 2).forEach((month) => {
      const d = sipDueDate(item, month);
      if (within(d)) {
        out.push({ key: `sip:${item.id}:${month}`, kind: 'sip', title: `${item.name} SIP`, sub: item.category, date: d, amount: sipAmountFor(item, month), route: '/investments' });
      }
    });
  });

  // Credit card bills aren't listed: the card's outstanding covers them.
  upcomingDues(debts, today, 1)
    .filter((due) => due.kind !== 'card' && within(due.dueDate))
    .forEach((due) =>
      out.push({
        key: due.key,
        kind: due.kind === 'emi' ? 'emi' : 'bill',
        title: due.title,
        sub: due.kind === 'emi' ? 'EMI' : due.kind === 'card' ? 'Card bill' : 'Bill',
        date: due.dueDate,
        amount: due.amount,
        route: '/debts',
      })
    );

  sortTickets(tickets, today)
    .upcoming.filter((t) => ticketDaysUntil(t, today) <= days)
    .forEach((t) =>
      out.push({
        key: `ticket:${t.id}`,
        kind: 'ticket',
        title: t.title,
        sub: [ticketType(t.type).label, t.time].filter(Boolean).join(' · '),
        date: t.date,
        route: '/tickets',
        params: { open: t.id },
      })
    );

  // Yearly dates (birthdays…) and one-off occasions alike.
  sortDates(dates, today)
    .all.filter((d) => {
      const left = dateDaysUntil(d, today);
      return left >= 0 && left <= days;
    })
    .forEach((d) =>
      out.push({
        key: `date:${d.id}`,
        kind: 'date',
        title: d.title,
        sub: d.section === 'recurring' ? 'Every year' : 'Occasion',
        date: nextOccurrenceKey(d, today),
        route: '/important-dates',
        params: { open: d.id },
      })
    );

  // Unused vouchers and gift cards that run out soon.
  vouchers
    .filter((v) => !v.used && within(v.expiry))
    .forEach((v) =>
      out.push({
        key: `voucher:${v.id}`,
        kind: 'voucher',
        title: `${v.brand} ${v.kind === 'coupon' ? 'coupon' : v.kind === 'voucher' ? 'voucher' : 'gift card'} expires`,
        sub: v.code ? `Code ${v.code}` : 'Use it before it lapses',
        date: v.expiry,
        amount: Number(v.amount) || 0,
        route: '/vouchers',
      })
    );

  // ID documents (passport, licence…) expiring in the next 60 days, or already
  // expired: shown even beyond the window, so there's time to renew.
  expiringDocs(iddocs, today, EXPIRY_WARN_DAYS).forEach((d) =>
    out.push({
      key: `doc:${d.id}`,
      kind: 'doc',
      title: d.daysLeft < 0 ? `${d.label} has expired` : `${d.label} expires`,
      sub: 'Renew it in time',
      date: d.daysLeft < 0 ? today : d.expiry,
      route: '/documents',
    })
  );

  // IPOs you were allotted: their listing day.
  allottedListings(ipoapps, today)
    .filter((a) => within(a.listingDate))
    .forEach((a) =>
      out.push({
        key: `ipo:${a.id}`,
        kind: 'ipo',
        title: `${a.name} lists`,
        sub: 'IPO allotted · listing day',
        date: a.listingDate,
        route: '/ipos',
      })
    );

  return out
    .map((item) => ({ ...item, daysLeft: daysBetween(today, item.date) }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
}

/** Tasks not done yet, oldest first. */
export const pendingTodos = (todos) =>
  todos.filter((t) => !t.done).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));

/** Movies and series you're watching now. */
export const nowWatching = (movies) => movies.filter((m) => m.status === 'watching');
