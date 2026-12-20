// api/ai/tools/transactions.js (Phase 14, ONCE)
// Read tools for the books: list and search transactions, and list the chart of accounts.
// They read through ctx.db, which acts AS the signed-in person, so the database rules decide what is visible.
// Amounts: positive = money in, negative = money out. They return at most 50 rows a time and say how many matched.
import { canSeeCompany } from './companySummary.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE = /^\d{4}-\d{2}-\d{2}$/
const DEFAULT_LIMIT = 25
const MAX_LIMIT = 50
const COLUMNS = 'id, date, description, amount, currency, account_id, category, foreign_country, status, source'

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100
const asRow = (r) => ({
  id: r.id,
  date: r.date,
  description: r.description,
  amount: round2(r.amount),
  currency: r.currency ?? null,
  accountId: r.account_id ?? null,
  category: r.category ?? null,
  foreignCountry: r.foreign_country ?? null,
  status: r.status,
  source: r.source,
})

function check(args, ctx) {
  const { companyId, from, to } = args
  if (typeof companyId !== 'string' || !UUID.test(companyId)) throw new Error('companyId must be an id of one of the companies you can see')
  if (!canSeeCompany(ctx, companyId)) throw new Error('You do not have access to that company')
  if ((from && !DATE.test(from)) || (to && !DATE.test(to))) throw new Error('Dates must look like 2026-01-31')
  if (args.accountId && !UUID.test(args.accountId)) throw new Error('accountId must be an account id from get_accounts')
  if (args.status && !['posted', 'draft'].includes(args.status)) throw new Error("status must be 'posted' or 'draft'")
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(args.limit) || DEFAULT_LIMIT)))
  return { limit }
}

// text for ilike: % _ and \ in the person's words are matched literally
export const likePattern = (text) => `%${String(text).replace(/[\\%_]/g, (c) => `\\${c}`)}%`

function filtered(q, args) {
  q = q.eq('company_id', args.companyId)
  if (args.from) q = q.gte('date', args.from)
  if (args.to) q = q.lte('date', args.to)
  if (args.accountId) q = q.eq('account_id', args.accountId)
  if (args.status) q = q.eq('status', args.status)
  if (args.uncategorised === true) q = q.is('category', null)
  if (args.foreignOnly === true) q = q.not('foreign_country', 'is', null)
  if (Number.isFinite(args.minAmount)) q = q.gte('amount', args.minAmount)
  if (Number.isFinite(args.maxAmount)) q = q.lte('amount', args.maxAmount)
  return q
}

async function list(args, ctx, text) {
  const { limit } = check(args, ctx)
  let q = filtered(ctx.db.from('transactions').select(COLUMNS, { count: 'exact' }), args)
  if (text) q = q.ilike('description', likePattern(text))
  const { data, error, count } = await q.order('date', { ascending: false }).order('id', { ascending: true }).limit(limit)
  if (error) throw new Error('Could not read the transactions for this company')
  const rows = (data ?? []).map(asRow)
  return { total: count ?? rows.length, returned: rows.length, truncated: (count ?? rows.length) > rows.length, transactions: rows }
}

const filterProps = {
  companyId: { type: 'string', description: 'The company id' },
  from: { type: 'string', description: 'Optional first date, YYYY-MM-DD' },
  to: { type: 'string', description: 'Optional last date, YYYY-MM-DD' },
  accountId: { type: 'string', description: 'Optional: only this account (an id from get_accounts)' },
  status: { type: 'string', enum: ['posted', 'draft'], description: 'Optional: only posted or only draft transactions' },
  uncategorised: { type: 'boolean', description: 'Optional: true = only transactions with no category yet' },
  foreignOnly: { type: 'boolean', description: 'Optional: true = only transactions taxed in another country' },
  minAmount: { type: 'number', description: 'Optional: smallest amount (money out is negative)' },
  maxAmount: { type: 'number', description: 'Optional: largest amount (money out is negative)' },
  limit: { type: 'number', description: `Optional: how many to return, up to ${MAX_LIMIT} (default ${DEFAULT_LIMIT})` },
}

export default [
  {
    name: 'get_transactions',
    description:
      'List a company\'s transactions, newest first, with optional filters (dates, account, status, uncategorised only, foreign-tax only, amount range). ' +
      'Returns id, date, description, amount, currency, accountId, category, foreignCountry, status and source, plus how many matched in total. Read only. Positive amounts are money in, negative are money out.',
    access: 'read',
    parameters: { type: 'object', properties: filterProps, required: ['companyId'] },
    run: async (args, ctx) => list(args, ctx, null),
  },
  {
    name: 'search_transactions',
    description:
      'Search a company\'s transactions by words in the description (for example "rent" or "Acme"), newest first. Accepts the same filters as get_transactions. Read only.',
    access: 'read',
    parameters: { type: 'object', properties: { ...filterProps, query: { type: 'string', description: 'Words to look for in the description' } }, required: ['companyId', 'query'] },
    run: async (args, ctx) => {
      const text = typeof args.query === 'string' ? args.query.trim() : ''
      if (!text) throw new Error('query cannot be empty')
      if (text.length > 100) throw new Error('query is too long')
      return list(args, ctx, text)
    },
  },
  {
    name: 'get_accounts',
    description: "List a company's chart of accounts: id, code, name, type and parent. Use the ids when suggesting where a transaction belongs. Read only.",
    access: 'read',
    parameters: { type: 'object', properties: { companyId: { type: 'string', description: 'The company id' } }, required: ['companyId'] },
    run: async (args, ctx) => {
      check(args, ctx)
      const { data, error } = await ctx.db.from('accounts').select('id, code, name, type, parent_id').eq('company_id', args.companyId).order('code', { ascending: true }).limit(500)
      if (error) throw new Error('Could not read the accounts for this company')
      return { accounts: (data ?? []).map((a) => ({ id: a.id, code: a.code, name: a.name, type: a.type, parentId: a.parent_id ?? null })) }
    },
  },
]
