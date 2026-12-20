// api/lib/appliers/invoice_draft.js (Phase 14, ONCE)
// Runs AFTER a person approves an 'invoice_draft' proposal: creates the invoice as a DRAFT. Nothing is sent to anyone.
// Payload (the AI tool and this file must agree):
//   { number, customer, issue_date: 'YYYY-MM-DD', due_date: 'YYYY-MM-DD', lines: [{ description, qty, unitPrice }], total }
// The invoices table keeps the header and the total, not the lines, so the lines are used here to CHECK the total
// (qty x unitPrice added up must equal total, to the cent). The invoice number must be new for this company.
// Problems are thrown as errors; the proposal service marks the proposal as failed and keeps the message.
import { z } from 'zod'
import { writeAudit } from '../audit.js'

export const kind = 'invoice_draft'

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'Not a real date')

const payloadSchema = z
  .object({
    number: z.string().trim().min(1).max(50),
    customer: z.string().trim().min(1).max(200),
    issue_date: date,
    due_date: date,
    lines: z
      .array(
        z
          .object({
            description: z.string().trim().min(1).max(500),
            qty: z.number().finite().positive().max(1e9),
            unitPrice: z.number().finite().min(0).max(1e9),
          })
          .strict(),
      )
      .min(1)
      .max(100),
    total: z.number().finite().min(0).max(1e12),
  })
  .strict()

const round2 = (n) => Math.round(n * 100) / 100

export const apply = async (proposal, { adminDb, reviewerId }) => {
  const parsed = payloadSchema.safeParse(proposal.payload ?? {})
  if (!parsed.success) {
    const where = parsed.error.issues.map((i) => (i.path.length ? i.path.join('.') : 'payload')).slice(0, 5).join(', ')
    throw new Error(`The invoice is not valid (${where})`)
  }
  const companyId = proposal.company_id
  if (!companyId) throw new Error('The suggestion does not say which company it is for')
  const p = parsed.data

  if (p.due_date < p.issue_date) throw new Error('The due date is before the issue date')
  const sum = round2(p.lines.reduce((s, l) => s + l.qty * l.unitPrice, 0))
  if (Math.abs(sum - p.total) > 0.005) throw new Error(`The total (${p.total}) does not match the lines (${sum})`)

  const { data: company, error: companyError } = await adminDb.from('companies').select('id').eq('id', companyId).maybeSingle()
  if (companyError) throw new Error(`Could not read the company: ${companyError.message}`)
  if (!company) throw new Error('That company no longer exists')

  const { data: same, error: sameError } = await adminDb.from('invoices').select('id').eq('company_id', companyId).eq('number', p.number)
  if (sameError) throw new Error(`Could not check the invoice number: ${sameError.message}`)
  if ((same ?? []).length) throw new Error(`Invoice number ${p.number} is already used in this company`)

  const { data: created, error } = await adminDb
    .from('invoices')
    .insert({ company_id: companyId, number: p.number, customer: p.customer, issue_date: p.issue_date, due_date: p.due_date, total: sum, status: 'draft' })
    .select('id')
  if (error) throw new Error(`Could not create the invoice: ${error.message}`)
  const id = created?.[0]?.id ?? null

  await writeAudit(reviewerId, 'invoice.create', 'invoice', id, { viaProposal: proposal.id ?? null, companyId, number: p.number, customer: p.customer, total: sum, lines: p.lines.length })
  return { ok: true, result: { invoiceId: id, number: p.number, total: sum } }
}
