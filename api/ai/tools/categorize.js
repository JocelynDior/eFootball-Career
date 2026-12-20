// api/ai/tools/categorize.js (Phase 14, ONCE)
// Propose tool: "put these transactions in these accounts and categories". It saves a 'transaction_categorize' proposal;
// nothing changes until an accountant or bookkeeper approves it (the applier is api/lib/appliers/transaction_categorize.js).
// The model gives the items, its reason and its own confidence. The CHECKS are computed here by code:
//   company_access, payload_valid, references_exist (every transaction and account is in this company),
//   changes_something (items that would change nothing are dropped; if none are left there is no proposal).
// Payload (must match the applier): { items: [{ transactionId, accountId, category }] }
import { canSeeCompany } from './companySummary.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_ITEMS = 200
const SHOWN_LINES = 10
const BOOKS_ROLES = ['accountant', 'bookkeeper']

const confidenceFrom = (value) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), 0), 100) : 50
}

// the items exactly as the applier wants them, or an error the model can read and fix
export function cleanItems(raw) {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('items must be a list with at least one { transactionId, accountId, category }')
  if (raw.length > MAX_ITEMS) throw new Error(`Too many items. Send at most ${MAX_ITEMS} per proposal and split the rest into more proposals.`)
  const seen = new Set()
  return raw.map((item, n) => {
    const transactionId = item?.transactionId
    const accountId = item?.accountId
    const category = typeof item?.category === 'string' ? item.category.trim().slice(0, 120) : ''
    if (typeof transactionId !== 'string' || !UUID.test(transactionId)) throw new Error(`Item ${n + 1}: transactionId must be an id from get_transactions`)
    if (typeof accountId !== 'string' || !UUID.test(accountId)) throw new Error(`Item ${n + 1}: accountId must be an id from get_accounts`)
    if (!category) throw new Error(`Item ${n + 1}: category is required (a short name such as "Rent" or "Office supplies")`)
    if (seen.has(transactionId)) throw new Error(`Item ${n + 1}: the same transaction is listed twice`)
    seen.add(transactionId)
    return { transactionId, accountId, category }
  })
}

export default {
  name: 'propose_categorization',
  description:
    'Suggest an account and a category for existing transactions. This does NOT change anything: it saves a proposal that an accountant or bookkeeper must approve. ' +
    'Use real transaction ids (get_transactions or search_transactions) and real account ids (get_accounts). Items that would change nothing are left out. ' +
    `Up to ${MAX_ITEMS} items per proposal. Give a plain-language reason and your honest confidence from 0 to 100.`,
  access: 'propose',
  parameters: {
    type: 'object',
    properties: {
      companyId: { type: 'string', description: 'The company id' },
      items: {
        type: 'array',
        description: 'What to change',
        items: {
          type: 'object',
          properties: {
            transactionId: { type: 'string' },
            accountId: { type: 'string', description: 'An account id from get_accounts' },
            category: { type: 'string', description: 'Short category name' },
          },
          required: ['transactionId', 'accountId', 'category'],
        },
      },
      reason: { type: 'string', description: 'Plain language: why these categories fit, and anything unusual' },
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

    const txIds = items.map((i) => i.transactionId)
    const accountIds = [...new Set(items.map((i) => i.accountId))]
    const [txRes, accRes] = await Promise.all([
      ctx.db.from('transactions').select('id, date, description, amount, account_id, category').eq('company_id', companyId).in('id', txIds),
      ctx.db.from('accounts').select('id, code, name').eq('company_id', companyId).in('id', accountIds),
    ])
    if (txRes.error || accRes.error) throw new Error('Could not read the transactions and accounts to check them')
    const txById = new Map((txRes.data ?? []).map((t) => [t.id, t]))
    const accById = new Map((accRes.data ?? []).map((a) => [a.id, a]))
    const missingTx = txIds.filter((id) => !txById.has(id))
    const missingAcc = accountIds.filter((id) => !accById.has(id))
    if (missingTx.length || missingAcc.length) {
      throw new Error(
        `Some ids do not exist in this company (${missingTx.length} transaction${missingTx.length === 1 ? '' : 's'}, ${missingAcc.length} account${missingAcc.length === 1 ? '' : 's'}). Read them again with get_transactions and get_accounts and use only those ids.`,
      )
    }

    const changing = items.filter((i) => {
      const t = txById.get(i.transactionId)
      return (t.account_id ?? null) !== i.accountId || (t.category ?? null) !== i.category
    })
    if (changing.length === 0) throw new Error('Those transactions already have these accounts and categories, so there is nothing to change')

    const lines = changing.slice(0, SHOWN_LINES).map((i) => {
      const t = txById.get(i.transactionId)
      const a = accById.get(i.accountId)
      return `${t.date} ${String(t.description).slice(0, 60)} (${Number(t.amount)}) -> ${a.code ? `${a.code} ` : ''}${a.name}, ${i.category}`
    })
    const more = changing.length > SHOWN_LINES ? `\n...and ${changing.length - SHOWN_LINES} more` : ''

    const proposal = await ctx.propose({
      companyId,
      kind: 'transaction_categorize',
      title: `Categorise ${changing.length} transaction${changing.length === 1 ? '' : 's'} for ${company.name}`.slice(0, 200),
      explanation: `${reason}\n\n${lines.join('\n')}${more}`,
      payload: { items: changing },
      modelConfidence: confidenceFrom(args?.confidence),
      checks: [
        { name: 'company_access', passed: true },
        { name: 'payload_valid', passed: true },
        { name: 'references_exist', passed: true },
        { name: 'changes_something', passed: true },
      ],
      sources: [],
    })
    return {
      proposed: true,
      proposalId: proposal?.id ?? null,
      status: 'pending',
      confidence: proposal?.confidence ?? null,
      items: changing.length,
      skippedUnchanged: items.length - changing.length,
      note: 'An accountant or bookkeeper must approve this before anything changes.',
    }
  },
}
