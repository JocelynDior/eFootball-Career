// api/ai/tools/reconcile.js (Phase 14, ONCE)
// Bank reconciliation for the assistant:
//   get_bank_lines      (read)     the company's bank lines, with whether each is matched yet
//   propose_matches     (propose)  "this bank line is that ledger transaction"
// propose_matches saves a 'reconciliation_match' proposal; nothing is linked until an accountant or bookkeeper approves it
// (the applier is api/lib/appliers/reconciliation_match.js). The CHECKS are computed here by code, not taken from the model:
//   company_access, payload_valid
//   references_exist        every bank line and transaction is in this company
//   lines_unmatched, transactions_unmatched   matches that already exist are LEFT OUT (and counted), so the proposal
//                           only holds matches that can really be made
//   amounts_match           each bank line and its transaction have the same amount (a mismatch lowers confidence)
// Payload (must match the applier): { items: [{ bankLineId, transactionId }] }
// Amounts: positive = money in, negative = money out.
import { canSeeCompany } from './companySummary.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE = /^\d{4}-\d{2}-\d{2}$/
const MAX_ITEMS = 200
const DEFAULT_LIMIT = 25
const MAX_LIMIT = 50
const SHOWN_LINES = 10
const BOOKS_ROLES = ['accountant', 'bookkeeper']

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100
const confidenceFrom = (value) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), 0), 100) : 50
}

export function cleanItems(raw) {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('items must be a list with at least one { bankLineId, transactionId }')
  if (raw.length > MAX_ITEMS) throw new Error(`Too many items. Send at most ${MAX_ITEMS} per proposal and split the rest into more proposals.`)
  const lines = new Set()
  const txs = new Set()
  return raw.map((item, n) => {
    const { bankLineId, transactionId } = item ?? {}
    if (typeof bankLineId !== 'string' || !UUID.test(bankLineId)) throw new Error(`Item ${n + 1}: bankLineId must be an id from get_bank_lines`)
    if (typeof transactionId !== 'string' || !UUID.test(transactionId)) throw new Error(`Item ${n + 1}: transactionId must be an id from get_transactions`)
    if (lines.has(bankLineId)) throw new Error(`Item ${n + 1}: that bank line is listed twice`)
    if (txs.has(transactionId)) throw new Error(`Item ${n + 1}: that transaction is listed twice (a transaction matches one bank line)`)
    lines.add(bankLineId)
    txs.add(transactionId)
    return { bankLineId, transactionId }
  })
}

const getBankLines = {
  name: 'get_bank_lines',
  description:
    "List a company's bank lines, newest first: id, date, description, amount, and matchedTransactionId (null = not matched yet). " +
    'Optionally only unmatched ones and/or a date range. Returns at most 50 and says how many matched in total. Read only. Positive amounts are money in, negative are money out.',
  access: 'read',
  parameters: {
    type: 'object',
    properties: {
      companyId: { type: 'string', description: 'The company id' },
      unmatchedOnly: { type: 'boolean', description: 'Optional: true = only bank lines not matched yet' },
      from: { type: 'string', description: 'Optional first date, YYYY-MM-DD' },
      to: { type: 'string', description: 'Optional last date, YYYY-MM-DD' },
      limit: { type: 'number', description: `Optional: how many to return, up to ${MAX_LIMIT} (default ${DEFAULT_LIMIT})` },
    },
    required: ['companyId'],
  },
  run: async (args, ctx) => {
    const { companyId, from, to } = args ?? {}
    if (typeof companyId !== 'string' || !UUID.test(companyId)) throw new Error('companyId must be an id of one of the companies you can see')
    if (!canSeeCompany(ctx, companyId)) throw new Error('You do not have access to that company')
    if ((from && !DATE.test(from)) || (to && !DATE.test(to))) throw new Error('Dates must look like 2026-01-31')
    const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(args.limit) || DEFAULT_LIMIT)))

    let q = ctx.db.from('bank_lines').select('id, date, description, amount, matched_transaction_id', { count: 'exact' }).eq('company_id', companyId)
    if (args.unmatchedOnly === true) q = q.is('matched_transaction_id', null)
    if (from) q = q.gte('date', from)
    if (to) q = q.lte('date', to)
    const { data, error, count } = await q.order('date', { ascending: false }).order('id', { ascending: true }).limit(limit)
    if (error) throw new Error('Could not read the bank lines for this company')
    const rows = (data ?? []).map((l) => ({ id: l.id, date: l.date, description: l.description, amount: round2(l.amount), matchedTransactionId: l.matched_transaction_id ?? null }))
    return { total: count ?? rows.length, returned: rows.length, truncated: (count ?? rows.length) > rows.length, bankLines: rows }
  },
}

const proposeMatches = {
  name: 'propose_matches',
  description:
    'Suggest which bank lines match which ledger transactions. This does NOT change anything: it saves a proposal that an accountant or bookkeeper must approve. ' +
    'Use real ids from get_bank_lines (unmatched ones) and get_transactions. A match normally has the same amount and a nearby date. One transaction matches one bank line. ' +
    `Up to ${MAX_ITEMS} matches per proposal. Give a plain-language reason and your honest confidence from 0 to 100.`,
  access: 'propose',
  parameters: {
    type: 'object',
    properties: {
      companyId: { type: 'string', description: 'The company id' },
      items: {
        type: 'array',
        description: 'The matches',
        items: { type: 'object', properties: { bankLineId: { type: 'string' }, transactionId: { type: 'string' } }, required: ['bankLineId', 'transactionId'] },
      },
      reason: { type: 'string', description: 'Plain language: why these match, and anything unusual' },
      confidence: { type: 'number', description: 'Your own confidence, 0 to 100' },
    },
    required: ['companyId', 'items', 'reason', 'confidence'],
  },
  run: async (args, ctx) => {
    if (!BOOKS_ROLES.includes(ctx.role)) throw new Error("Only an accountant or bookkeeper can ask for changes to a company's books")
    const companyId = args?.companyId
    if (typeof companyId !== 'string' || !UUID.test(companyId)) throw new Error('companyId must be an id of one of the companies you can see')
    if (!canSeeCompany(ctx, companyId)) throw new Error('You do not have access to that company')
    const reason = String(args?.reason ?? '').trim().slice(0, 1500)
    if (!reason) throw new Error('reason is required')
    const items = cleanItems(args?.items)

    const { data: company, error: companyError } = await ctx.db.from('companies').select('id, name').eq('id', companyId).maybeSingle()
    if (companyError || !company) throw new Error('Company not found')

    const lineIds = items.map((i) => i.bankLineId)
    const txIds = items.map((i) => i.transactionId)
    const [lineRes, txRes, takenRes] = await Promise.all([
      ctx.db.from('bank_lines').select('id, date, description, amount, matched_transaction_id').eq('company_id', companyId).in('id', lineIds),
      ctx.db.from('transactions').select('id, date, description, amount').eq('company_id', companyId).in('id', txIds),
      ctx.db.from('bank_lines').select('id, matched_transaction_id').eq('company_id', companyId).in('matched_transaction_id', txIds),
    ])
    if (lineRes.error || txRes.error || takenRes.error) throw new Error('Could not read the bank lines and transactions to check them')
    const lineById = new Map((lineRes.data ?? []).map((l) => [l.id, l]))
    const txById = new Map((txRes.data ?? []).map((t) => [t.id, t]))
    const missingLines = lineIds.filter((id) => !lineById.has(id))
    const missingTx = txIds.filter((id) => !txById.has(id))
    if (missingLines.length || missingTx.length) {
      throw new Error(
        `Some ids do not exist in this company (${missingLines.length} bank line${missingLines.length === 1 ? '' : 's'}, ${missingTx.length} transaction${missingTx.length === 1 ? '' : 's'}). Read them again with get_bank_lines and get_transactions and use only those ids.`,
      )
    }

    // matches that cannot be applied are left out (and counted), so the proposal only holds what can really happen
    const takenTx = new Set((takenRes.data ?? []).map((r) => r.matched_transaction_id))
    const open = items.filter((i) => !lineById.get(i.bankLineId).matched_transaction_id && !takenTx.has(i.transactionId))
    const skipped = items.length - open.length
    if (open.length === 0) throw new Error('Those bank lines or transactions are already matched, so there is nothing to propose')
    const mismatched = open.filter((i) => Math.abs(round2(lineById.get(i.bankLineId).amount) - round2(txById.get(i.transactionId).amount)) > 0.005)

    const lines = open.slice(0, SHOWN_LINES).map((i) => {
      const l = lineById.get(i.bankLineId)
      const t = txById.get(i.transactionId)
      return `${l.date} ${String(l.description).slice(0, 40)} (${round2(l.amount)}) = ${t.date} ${String(t.description).slice(0, 40)} (${round2(t.amount)})`
    })
    const more = open.length > SHOWN_LINES ? `\n...and ${open.length - SHOWN_LINES} more` : ''

    const proposal = await ctx.propose({
      companyId,
      kind: 'reconciliation_match',
      title: `Match ${open.length} bank line${open.length === 1 ? '' : 's'} for ${company.name}`.slice(0, 200),
      explanation: `${reason}\n\n${lines.join('\n')}${more}${mismatched.length ? `\n\nNote: ${mismatched.length} match${mismatched.length === 1 ? ' has' : 'es have'} different amounts.` : ''}`,
      payload: { items: open },
      modelConfidence: confidenceFrom(args?.confidence),
      checks: [
        { name: 'company_access', passed: true },
        { name: 'payload_valid', passed: true },
        { name: 'references_exist', passed: true },
        { name: 'lines_unmatched', passed: true },
        { name: 'transactions_unmatched', passed: true },
        { name: 'amounts_match', passed: mismatched.length === 0, cap: 55 },
      ],
      sources: [],
    })
    return {
      proposed: true,
      proposalId: proposal?.id ?? null,
      status: 'pending',
      confidence: proposal?.confidence ?? null,
      items: open.length,
      skippedAlreadyMatched: skipped,
      amountMismatches: mismatched.length,
      note: 'An accountant or bookkeeper must approve this before anything is matched.',
    }
  },
}

export default [getBankLines, proposeMatches]
