// src/pages/admin/PlatformStats.jsx (Phase 13, ONCE)
// Admin only, at /admin/stats. How much of the assistant's work people approved as written, changed, or rejected,
// and how long review takes. Numbers only, no personal details. Counts the suggestions CREATED in the chosen dates
// (default: the last 30 days, at most 366). The server adds it up: GET /api/stats/ai-work.
import React, { useMemo, useState } from 'react'
import { useApiData } from '../../hooks/useApiData'
import { useI18n } from '../../i18n'
import PageShell from '../../components/layout/PageShell'
import Button from '../../components/shared/Button'
import Card from '../../components/shared/Card'
import EmptyState from '../../components/shared/EmptyState'
import FormField from '../../components/shared/FormField'
import Skeleton from '../../components/shared/Skeleton'
import { kindLabel } from '../../components/proposals/ProposalCard'
import { ui } from '../../styles/ui'

const DAY = 86_400_000
const MAX_DAYS = 366

// local calendar day as YYYY-MM-DD
export const dayString = (date) => {
  const p = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`
}
export const defaultRange = (now = new Date()) => ({ from: dayString(new Date(now.getTime() - 29 * DAY)), to: dayString(now) })

// null when the range is fine, otherwise true
export function rangeInvalid(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '')) return true
  const a = Date.parse(`${from}T00:00:00Z`)
  const b = Date.parse(`${to}T00:00:00Z`)
  if (Number.isNaN(a) || Number.isNaN(b) || a > b) return true
  return Math.round((b - a) / DAY) + 1 > MAX_DAYS
}

export function duration(t, seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return t('proposals.stats_no_time')
  const s = Number(seconds)
  if (s < 60) return t('proposals.duration_s', { n: Math.round(s) })
  if (s < 3600) return t('proposals.duration_m', { n: Math.round(s / 60) })
  return t('proposals.duration_h', { n: Math.round((s / 3600) * 10) / 10 })
}

const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0)

const CSS = `
.acc-ps-table { width: 100%; border-collapse: collapse; }
.acc-ps-table th { text-align: start; padding: var(--sp-2) var(--sp-3); color: var(--fg-muted); font-size: var(--fs-sm); font-weight: 600; border-bottom: 1px solid var(--border-strong); }
.acc-ps-table td { padding: var(--sp-3); border-bottom: 1px solid var(--border); overflow-wrap: anywhere; }
@media (max-width: 48rem) {
  .acc-ps-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  .acc-ps-table, .acc-ps-table tbody, .acc-ps-table tr, .acc-ps-table td { display: block; }
  .acc-ps-table tr { margin-bottom: var(--sp-3); padding: var(--sp-2) var(--sp-3); border: 1px solid var(--border); border-radius: var(--radius-lg); }
  .acc-ps-table td { display: flex; justify-content: space-between; gap: var(--sp-3); padding: var(--sp-1) 0; border-bottom: none; text-align: end; }
  .acc-ps-table td::before { content: attr(data-label); color: var(--fg-muted); font-size: var(--fs-sm); text-align: start; }
}
`

// Each outcome has its own word, glyph and fill, so it never depends on colour alone.
const PARTS = [
  { key: 'approvedUnedited', label: 'stats_approved', glyph: '✓', fill: 'var(--grad)', border: 'none' },
  { key: 'edited', label: 'stats_edited', glyph: '✎', fill: 'var(--purple)', border: 'none' },
  { key: 'rejected', label: 'stats_rejected', glyph: '✕', fill: 'transparent', border: '2px dashed var(--pink)' },
]

function Stat({ glyph, label, value, note }) {
  return (
    <Card as="div" padding="sm" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-1)' }}>
      <span style={{ color: 'var(--fg-muted)', fontSize: 'var(--fs-sm)' }}>
        {glyph && <span aria-hidden="true">{glyph} </span>}
        {label}
      </span>
      <strong style={{ fontSize: 'var(--fs-xl)' }}>{value}</strong>
      {note && <span style={{ color: 'var(--fg-muted)', fontSize: 'var(--fs-xs)' }}>{note}</span>}
    </Card>
  )
}

export default function PlatformStats() {
  const { t, lang } = useI18n()
  const initial = useMemo(() => defaultRange(), [])
  const [from, setFrom] = useState(initial.from)
  const [to, setTo] = useState(initial.to)
  const [applied, setApplied] = useState(initial)
  const invalid = rangeInvalid(from, to)

  const { data, loading, error, reload } = useApiData(`/api/stats/ai-work?from=${applied.from}&to=${applied.to}`)
  const number = (n) => new Intl.NumberFormat(lang).format(Number(n) || 0)

  const submit = (e) => {
    e.preventDefault()
    if (!invalid) setApplied({ from, to })
  }

  const decided = data ? data.approvedUnedited + data.edited + data.rejected : 0

  return (
    <PageShell title={t('proposals.stats_title')} backTo="/admin">
      <style>{CSS}</style>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-4)' }}>
        <p style={{ margin: 0, color: 'var(--fg-muted)' }}>{t('proposals.stats_subtitle')}</p>

        <form onSubmit={submit} style={{ display: 'flex', gap: 'var(--sp-3)', flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <FormField label={t('proposals.stats_from')} error={invalid ? t('proposals.stats_range_error') : undefined} style={{ flex: '1 1 10rem' }}>
            <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} style={ui.input} />
          </FormField>
          <FormField label={t('proposals.stats_to')} style={{ flex: '1 1 10rem' }}>
            <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} style={ui.input} />
          </FormField>
          <Button type="submit" disabled={invalid}>
            {t('proposals.stats_apply')}
          </Button>
        </form>

        {loading ? (
          <div role="status" aria-label={t('proposals.loading')} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-3)' }}>
            <Skeleton height="2rem" />
            <Skeleton height="6rem" />
            <Skeleton height="6rem" />
          </div>
        ) : error ? (
          <EmptyState icon="platform-stats" title={t('proposals.load_error')} text={error}>
            <Button onClick={reload}>{t('proposals.retry')}</Button>
          </EmptyState>
        ) : !data || data.total === 0 ? (
          <>
            <EmptyState icon="platform-stats" title={t('proposals.stats_none')} />
            {data?.runs?.total > 0 && <RunsPanel t={t} runs={data.runs} number={number} />}
          </>
        ) : (
          <>
            {data.truncated && (
              <div role="status" style={{ padding: 'var(--sp-3)', border: '1.5px dashed var(--pink)', borderRadius: 'var(--radius-md)' }}>
                <span aria-hidden="true">! </span>
                {t('proposals.stats_truncated')}
              </div>
            )}

            <div style={{ display: 'grid', gap: 'var(--sp-3)', gridTemplateColumns: 'repeat(auto-fit, minmax(11rem, 1fr))' }}>
              <Stat label={t('proposals.stats_total')} value={number(data.total)} />
              <Stat label={t('proposals.stats_pending')} value={number(data.pending)} glyph="○" />
              {PARTS.map((p) => (
                <Stat key={p.key} glyph={p.glyph} label={t(`proposals.${p.label}`)} value={number(data[p.key])} note={decided > 0 ? t('proposals.stats_decided', { pct: percent(data[p.key], decided) }) : undefined} />
              ))}
              <Stat label={t('proposals.stats_review_time')} value={duration(t, data.avgReviewSeconds)} />
              <Stat label={t('proposals.stats_median')} value={duration(t, data.medianReviewSeconds)} />
            </div>

            {decided > 0 && (
              <Card>
                <div
                  role="img"
                  aria-label={PARTS.map((p) => `${t(`proposals.${p.label}`)}: ${percent(data[p.key], decided)}%`).join(', ')}
                  style={{ display: 'flex', height: '1.25rem', borderRadius: 'var(--radius-md)', overflow: 'hidden', border: '1px solid var(--border)' }}
                >
                  {PARTS.map((p) =>
                    data[p.key] > 0 ? <span key={p.key} style={{ flex: `${data[p.key]} 0 0`, background: p.fill, borderInlineStart: p.border }} /> : null,
                  )}
                </div>
                <ul style={{ listStyle: 'none', margin: 'var(--sp-3) 0 0', padding: 0, display: 'flex', gap: 'var(--sp-4)', flexWrap: 'wrap', fontSize: 'var(--fs-sm)' }}>
                  {PARTS.map((p) => (
                    <li key={p.key}>
                      <span aria-hidden="true">{p.glyph} </span>
                      {t(`proposals.${p.label}`)}: {percent(data[p.key], decided)}%
                    </li>
                  ))}
                </ul>
              </Card>
            )}

            {data.byKind?.length > 0 && (
              <Card>
                <h2 style={{ margin: '0 0 var(--sp-2)', fontSize: 'var(--fs-lg)' }}>{t('proposals.stats_by_kind')}</h2>
                <table className="acc-ps-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('proposals.kind')}</th>
                      <th scope="col">{t('proposals.stats_total')}</th>
                      <th scope="col">✓ {t('proposals.stats_approved')}</th>
                      <th scope="col">✎ {t('proposals.stats_edited')}</th>
                      <th scope="col">✕ {t('proposals.stats_rejected')}</th>
                      <th scope="col">{t('proposals.stats_review_time')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byKind.map((k) => (
                      <tr key={k.kind}>
                        <td data-label={t('proposals.kind')}>
                          <strong>{kindLabel(t, k.kind)}</strong>
                        </td>
                        <td data-label={t('proposals.stats_total')}>{number(k.total)}</td>
                        <td data-label={t('proposals.stats_approved')}>{number(k.approvedUnedited)}</td>
                        <td data-label={t('proposals.stats_edited')}>{number(k.edited)}</td>
                        <td data-label={t('proposals.stats_rejected')}>{number(k.rejected)}</td>
                        <td data-label={t('proposals.stats_review_time')}>{duration(t, k.avgReviewSeconds)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            )}

            {data.runs && <RunsPanel t={t} runs={data.runs} number={number} />}
          </>
        )}
      </div>
    </PageShell>
  )
}

function RunsPanel({ t, runs, number }) {
  return (
    <div style={{ display: 'grid', gap: 'var(--sp-3)', gridTemplateColumns: 'repeat(auto-fit, minmax(11rem, 1fr))' }}>
      <Stat label={t('proposals.stats_runs')} value={number(runs.total)} />
      <Stat label={t('proposals.stats_runs_failed')} value={number(runs.failed)} glyph={runs.failed > 0 ? '!' : undefined} />
      <Stat label={t('proposals.stats_tokens_in')} value={number(runs.tokensIn)} />
      <Stat label={t('proposals.stats_tokens_out')} value={number(runs.tokensOut)} />
    </div>
  )
}
