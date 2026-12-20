// api/lib/appliers/transaction_create.js (Phase 14, ONCE)
// Runs AFTER a person approves a 'transaction_create' proposal: adds the suggested transactions to the company's books.
// Payload (the AI tool api/ai/tools and this file must agree):
//   { items: [{ date: 'YYYY-MM-DD', description, amount, currency?, accountId, foreign_country? }] }
// amount is positive for money in and negative for money out. currency defaults to the company's currency.
// foreign_country is a 2-letter code when that one transaction is taxed in another country, otherwise left out or null.
// Everything is checked first and added in ONE insert, so either all of them are added or none. Rows get source 'ai'.
// Problems are thrown as errors; the proposal service marks the proposal as failed and keeps the message.
import { z } from 'zod'
import { writeAudit } from '../audit.js'

export const kind = 'transaction_create'

const MAX_ITEMS = 200

const country = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .refine((v) => v === '' || /^[A-Z]{2}$/.test(v), 'Use a 2-letter country code')
  .transform((v) => v || null)
  .nullish()

const item = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'Not a real date'),
    description: z.string().trim().min(1).max(500),
    amount: z.number().finite().refine((v) => v !== 0, 'The amount cannot be zero').refine((v) => Math.abs(v) < 1e12, 'The amount is too large'),
    currency: z
      .string()
      .trim()
      .length(3)
      .transform((v) => v.toUpperCase())
      .optional(),
    accountId: z.string().uuid(),
    foreign_country: country,
  })
  .strict()

const payloadSchema = z.object({ items: z.array(item).min(1).max(MAX_ITEMS) }).strict()

const round2 = (n) => Math.round(n * 100) / 100

export const apply = async (proposal, { adminDb, reviewerId }) => {
  const parsed = payloadSchema.safeParse(proposal.payload ?? {})
  if (!parsed.success) {
    const where = parsed.error.issues.map((i) => (i.path.length ? i.path.join('.') : 'payload')).slice(0, 5).join(', ')
    throw new Error(`The transactions are not valid (${where})`)
  }
  const companyId = proposal.company_id
  if (!companyId) throw new Error('The suggestion does not say which company it is for')
  const items = parsed.data.items

  const { data: company, error: companyError } = await adminDb.from('companies').select('id, currency').eq('id', companyId).maybeSingle()
  if (companyError) throw new Error(`Could not read the company: ${companyError.message}`)
  if (!company) throw new Error('That company no longer exists')

  const accountIds = [...new Set(items.map((i) => i.accountId))]
  const { data: accounts, error: accountError } = await adminDb.from('accounts').select('id').eq('company_id', companyId).in('id', accountIds)
  if (accountError) throw new Error(`Could not read the accounts: ${accountError.message}`)
  const known = new Set((accounts ?? []).map((a) => a.id))
  const missing = accountIds.filter((id) => !known.has(id))
  if (missing.length) throw new Error(`${missing.length === 1 ? 'An account' : `${missing.length} accounts`} no longer exist in this company, so nothing was added`)

  const rows = items.map((i) => ({
    company_id: companyId,
    date: i.date,
    description: i.description,
    amount: round2(i.amount),
    currency: i.currency ?? company.currency ?? 'USD',
    account_id: i.accountId,
    category: null,
    foreign_country: i.foreign_country ?? null,
    source: 'ai',
    status: 'posted',
  }))

  const { data: created, error } = await adminDb.from('transactions').insert(rows).select('id')
  if (error) throw new Error(`Could not add the transactions: ${error.message}`)
  const ids = (created ?? []).map((r) => r.id)

  await writeAudit(reviewerId, 'transaction.create', 'company', companyId, { viaProposal: proposal.id ?? null, count: ids.length, ids: ids.slice(0, 50) })
  return { ok: true, result: { created: ids.length, ids } }
}
