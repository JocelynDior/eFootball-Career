// api/lib/appliers/transaction_categorize.js (Phase 14, ONCE)
// Runs AFTER a person approves a 'transaction_categorize' proposal: puts each transaction in the suggested account
// and category.
// Payload (the AI tool and this file must agree):
//   { items: [{ transactionId, accountId, category }] }
// Every transaction and account must belong to the proposal's company. All items are checked before anything changes.
// If a change fails part-way, the ones already changed are put back, so a failed proposal leaves the books as they were.
// Problems are thrown as errors; the proposal service marks the proposal as failed and keeps the message.
import { z } from 'zod'
import { writeAudit } from '../audit.js'

export const kind = 'transaction_categorize'

const MAX_ITEMS = 200

const payloadSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            transactionId: z.string().uuid(),
            accountId: z.string().uuid(),
            category: z.string().trim().min(1).max(120),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_ITEMS),
  })
  .strict()

export const apply = async (proposal, { adminDb, reviewerId }) => {
  const parsed = payloadSchema.safeParse(proposal.payload ?? {})
  if (!parsed.success) {
    const where = parsed.error.issues.map((i) => (i.path.length ? i.path.join('.') : 'payload')).slice(0, 5).join(', ')
    throw new Error(`The categories are not valid (${where})`)
  }
  const companyId = proposal.company_id
  if (!companyId) throw new Error('The suggestion does not say which company it is for')
  const items = parsed.data.items

  const ids = items.map((i) => i.transactionId)
  if (new Set(ids).size !== ids.length) throw new Error('The same transaction appears more than once, so nothing was changed')

  const { data: existing, error: readError } = await adminDb.from('transactions').select('id, account_id, category').eq('company_id', companyId).in('id', ids)
  if (readError) throw new Error(`Could not read the transactions: ${readError.message}`)
  const before = new Map((existing ?? []).map((r) => [r.id, r]))
  const gone = ids.filter((id) => !before.has(id))
  if (gone.length) throw new Error(`${gone.length === 1 ? 'A transaction' : `${gone.length} transactions`} no longer exist in this company, so nothing was changed`)

  const accountIds = [...new Set(items.map((i) => i.accountId))]
  const { data: accounts, error: accountError } = await adminDb.from('accounts').select('id').eq('company_id', companyId).in('id', accountIds)
  if (accountError) throw new Error(`Could not read the accounts: ${accountError.message}`)
  const known = new Set((accounts ?? []).map((a) => a.id))
  if (accountIds.some((id) => !known.has(id))) throw new Error('An account in this suggestion no longer exists in this company, so nothing was changed')

  const done = []
  for (const i of items) {
    const { error } = await adminDb.from('transactions').update({ account_id: i.accountId, category: i.category }).eq('id', i.transactionId).eq('company_id', companyId)
    if (error) {
      // put back what was already changed
      for (const d of done) {
        const old = before.get(d)
        await adminDb.from('transactions').update({ account_id: old.account_id ?? null, category: old.category ?? null }).eq('id', d).eq('company_id', companyId)
      }
      throw new Error(`Could not change a transaction (${error.message}). Nothing was changed.`)
    }
    done.push(i.transactionId)
  }

  await writeAudit(reviewerId, 'transaction.categorize', 'company', companyId, {
    viaProposal: proposal.id ?? null,
    count: done.length,
    changes: items.slice(0, 50).map((i) => ({ id: i.transactionId, from: { account: before.get(i.transactionId).account_id ?? null, category: before.get(i.transactionId).category ?? null }, to: { account: i.accountId, category: i.category } })),
  })
  return { ok: true, result: { updated: done.length } }
}
