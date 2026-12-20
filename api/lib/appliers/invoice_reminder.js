// api/lib/appliers/invoice_reminder.js (Phase 14, ONCE)
// Runs AFTER a person approves an 'invoice_reminder' proposal: creates a NOTIFICATION about an unpaid invoice.
// No email is sent in V1. Payload (the AI tool and this file must agree):
//   { invoiceId, message }
// Who is told: the company's clients (its owners) if it has any, otherwise the person who asked for the reminder,
// otherwise the person who approved it. Only invoices that are sent or overdue can be reminded about.
// sendInvoiceReminder() is also used by POST /api/accounting/companies/:companyId/invoices/:id/send-reminder.
// Problems are thrown as errors; the proposal service marks the proposal as failed and keeps the message.
import { z } from 'zod'
import { writeAudit } from '../audit.js'

export const kind = 'invoice_reminder'

const payloadSchema = z.object({ invoiceId: z.string().uuid(), message: z.string().trim().min(1).max(1000) }).strict()

const REMINDABLE = ['sent', 'overdue']
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

// Creates the notification(s). Returns { invoice, notified } or throws.
export async function sendInvoiceReminder(adminDb, { companyId, invoiceId, message, requesterId = null, reviewerId = null }) {
  const { data: invoice, error } = await adminDb.from('invoices').select('id, number, customer, total, due_date, status').eq('id', invoiceId).eq('company_id', companyId).maybeSingle()
  if (error) throw new Error(`Could not read the invoice: ${error.message}`)
  if (!invoice) throw new Error('That invoice no longer exists in this company')
  if (!REMINDABLE.includes(invoice.status)) {
    throw new Error(invoice.status === 'paid' ? `Invoice ${invoice.number} is already paid` : `Invoice ${invoice.number} is still a draft, so it cannot be chased yet`)
  }

  const { data: owners, error: ownersError } = await adminDb.from('company_clients').select('client_id').eq('company_id', companyId)
  if (ownersError) throw new Error(`Could not find who to tell: ${ownersError.message}`)
  let recipients = [...new Set((owners ?? []).map((o) => o.client_id))]
  let link = `/client/company/${companyId}`
  if (!recipients.length) {
    recipients = [requesterId ?? reviewerId].filter(Boolean)
    link = `/company/${companyId}/invoices`
  }
  if (!recipients.length) throw new Error('There is nobody to send the reminder to')

  const title = cut(`Invoice reminder: ${invoice.number} (${invoice.customer})`, 120)
  const body = cut(message, 300)
  const { error: insertError } = await adminDb.from('notifications').insert(recipients.map((user_id) => ({ user_id, kind: 'invoice_reminder', title, body, link, read: false })))
  if (insertError) throw new Error(`Could not create the reminder: ${insertError.message}`)
  return { invoice, notified: recipients.length }
}

export const apply = async (proposal, { adminDb, reviewerId, requesterId }) => {
  const parsed = payloadSchema.safeParse(proposal.payload ?? {})
  if (!parsed.success) {
    const where = parsed.error.issues.map((i) => (i.path.length ? i.path.join('.') : 'payload')).slice(0, 5).join(', ')
    throw new Error(`The reminder is not valid (${where})`)
  }
  const companyId = proposal.company_id
  if (!companyId) throw new Error('The suggestion does not say which company it is for')

  const { invoice, notified } = await sendInvoiceReminder(adminDb, { companyId, invoiceId: parsed.data.invoiceId, message: parsed.data.message, requesterId, reviewerId })
  await writeAudit(reviewerId, 'invoice.reminder', 'invoice', invoice.id, { viaProposal: proposal.id ?? null, companyId, number: invoice.number, notified })
  return { ok: true, result: { invoiceId: invoice.id, number: invoice.number, notified } }
}
