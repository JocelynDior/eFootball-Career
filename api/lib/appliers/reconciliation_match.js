// api/lib/appliers/reconciliation_match.js (Phase 14, ONCE)
// Runs AFTER a person approves a 'reconciliation_match' proposal: links each bank line to the ledger transaction it pays.
// Payload (the AI tool and this file must agree):
//   { items: [{ bankLineId, transactionId }] }
// Every bank line and transaction must belong to the proposal's company, a bank line must still be unmatched, and a
// transaction can be matched to only one bank line. Everything is checked first; if a change fails part-way, the ones
// already made are undone. Problems are thrown as errors; the proposal service marks the proposal as failed.
import { z } from 'zod'
import { writeAudit } from '../audit.js'

export const kind = 'reconciliation_match'

const MAX_ITEMS = 200

const payloadSchema = z
  .object({
    items: z.array(z.object({ bankLineId: z.string().uuid(), transactionId: z.string().uuid() }).strict()).min(1).max(MAX_ITEMS),
  })
  .strict()

export const apply = async (proposal, { adminDb, reviewerId }) => {
  const parsed = payloadSchema.safeParse(proposal.payload ?? {})
  if (!parsed.success) {
    const where = parsed.error.issues.map((i) => (i.path.length ? i.path.join('.') : 'payload')).slice(0, 5).join(', ')
    throw new Error(`The matches are not valid (${where})`)
  }
  const companyId = proposal.company_id
  if (!companyId) throw new Error('The suggestion does not say which company it is for')
  const items = parsed.data.items

  const lineIds = items.map((i) => i.bankLineId)
  const txIds = items.map((i) => i.transactionId)
  if (new Set(lineIds).size !== lineIds.length) throw new Error('A bank line appears more than once, so nothing was matched')
  if (new Set(txIds).size !== txIds.length) throw new Error('A transaction appears more than once, so nothing was matched')

  const { data: lines, error: lineError } = await adminDb.from('bank_lines').select('id, matched_transaction_id').eq('company_id', companyId).in('id', lineIds)
  if (lineError) throw new Error(`Could not read the bank lines: ${lineError.message}`)
  const found = new Map((lines ?? []).map((l) => [l.id, l]))
  if (lineIds.some((id) => !found.has(id))) throw new Error('A bank line in this suggestion no longer exists in this company, so nothing was matched')
  if (lineIds.some((id) => found.get(id).matched_transaction_id)) throw new Error('A bank line in this suggestion has already been matched, so nothing was matched')

  const { data: txs, error: txError } = await adminDb.from('transactions').select('id').eq('company_id', companyId).in('id', txIds)
  if (txError) throw new Error(`Could not read the transactions: ${txError.message}`)
  const haveTx = new Set((txs ?? []).map((r) => r.id))
  if (txIds.some((id) => !haveTx.has(id))) throw new Error('A transaction in this suggestion no longer exists in this company, so nothing was matched')

  const { data: taken, error: takenError } = await adminDb.from('bank_lines').select('id').eq('company_id', companyId).in('matched_transaction_id', txIds)
  if (takenError) throw new Error(`Could not check the transactions: ${takenError.message}`)
  if ((taken ?? []).length) throw new Error('A transaction in this suggestion is already matched to another bank line, so nothing was matched')

  const done = []
  const undo = async () => {
    for (const id of done) await adminDb.from('bank_lines').update({ matched_transaction_id: null }).eq('id', id).eq('company_id', companyId)
  }
  for (const i of items) {
    // only an unmatched line is changed, so two people approving at once cannot overwrite each other
    const { data, error } = await adminDb
      .from('bank_lines')
      .update({ matched_transaction_id: i.transactionId })
      .eq('id', i.bankLineId)
      .eq('company_id', companyId)
      .is('matched_transaction_id', null)
      .select('id')
    if (error || !(data ?? []).length) {
      await undo()
      throw new Error(error ? `Could not match a bank line (${error.message}). Nothing was matched.` : 'A bank line was matched by someone else in the meantime. Nothing was matched.')
    }
    done.push(i.bankLineId)
  }

  await writeAudit(reviewerId, 'reconciliation.match', 'company', companyId, { viaProposal: proposal.id ?? null, count: done.length, matches: items.slice(0, 50) })
  return { ok: true, result: { matched: done.length } }
}
