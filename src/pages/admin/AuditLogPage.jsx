// src/pages/admin/AuditLogPage.jsx (Phase 13, ONCE)
// Admin only, at /admin/audit. Who did what and when, newest first. Filter by action and dates, search what is loaded,
// show older entries 50 at a time, and download what is on screen as a CSV file.
// Only admins can read audit_logs (database rules), so this reads it directly as the signed-in admin.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../../supabase/client'
import { useI18n } from '../../i18n'
import PageShell from '../../components/layout/PageShell'
import AuditLog, { actionLabel } from '../../components/AuditLog'
import Button from '../../components/shared/Button'
import EmptyState from '../../components/shared/EmptyState'
import FormField from '../../components/shared/FormField'
import Skeleton from '../../components/shared/Skeleton'
import { ui } from '../../styles/ui'

const PAGE = 50
const COLUMNS = 'id, actor_id, action, entity, entity_id, detail, created_at'

// the actions that have words in the translation files
export const KNOWN_ACTIONS = [
  'auth.register_client', 'auth.register_staff', 'auth.staff_login',
  'company.create', 'company.update', 'company.delete', 'company.import', 'company.remove_import', 'company.logo', 'company.clients', 'company.tax_country',
  'connector.connect', 'connector.disconnect', 'connector.sync',
  'proposal.create', 'proposal.approve', 'proposal.edit', 'proposal.reject', 'proposal.apply', 'proposal.fail',
  'settings.ai_update',
  'user.approve', 'user.reject', 'user.delete', 'user.role_change', 'user.suspend', 'user.unsuspend',
]

// the start and end of a chosen calendar day in the admin's own time zone, as ISO times
export const dayStart = (value) => (value ? new Date(`${value}T00:00:00`).toISOString() : null)
export const dayEnd = (value) => (value ? new Date(`${value}T23:59:59.999`).toISOString() : null)

export default function AuditLogPage() {
  const { t } = useI18n()
  const [action, setAction] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [search, setSearch] = useState('')

  const [rows, setRows] = useState([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [names, setNames] = useState({}) // person id -> name

  const latest = useRef(0)
  const known = useRef({}) // names already looked up
  const rangeBad = Boolean(from && to && from > to)

  // add names for people we have not looked up yet
  const lookupNames = useCallback(async (list) => {
    const missing = [...new Set(list.map((r) => r.actor_id).filter((id) => id && !(id in known.current)))]
    if (!missing.length) return
    const { data } = await supabase.from('profiles').select('id, name, username, email').in('id', missing)
    for (const id of missing) known.current[id] = null
    for (const p of data ?? []) known.current[p.id] = p.name || p.username || p.email || null
    setNames({ ...known.current })
  }, [])

  const fetchPage = useCallback(
    async (offset) => {
      let q = supabase.from('audit_logs').select(COLUMNS).order('created_at', { ascending: false }).range(offset, offset + PAGE)
      if (action) q = q.eq('action', action)
      if (from) q = q.gte('created_at', dayStart(from))
      if (to) q = q.lte('created_at', dayEnd(to))
      const { data, error: err } = await q
      if (err) throw new Error(err.message)
      const list = data ?? []
      return { list: list.slice(0, PAGE), more: list.length > PAGE } // one extra row tells us there is more
    },
    [action, from, to],
  )

  const loadFirst = useCallback(async () => {
    if (rangeBad) return
    const run = ++latest.current
    setLoading(true)
    setError('')
    try {
      const { list, more } = await fetchPage(0)
      if (run !== latest.current) return
      setRows(list)
      setHasMore(more)
      lookupNames(list).catch(() => {})
    } catch (err) {
      if (run === latest.current) setError(err.message || t('proposals.load_error'))
    } finally {
      if (run === latest.current) setLoading(false)
    }
  }, [fetchPage, lookupNames, rangeBad]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadFirst()
    return () => {
      latest.current++
    }
  }, [loadFirst])

  const loadMore = async () => {
    const run = ++latest.current
    setLoadingMore(true)
    try {
      const { list, more } = await fetchPage(rows.length)
      if (run !== latest.current) return
      setRows((old) => {
        const seen = new Set(old.map((r) => r.id))
        return [...old, ...list.filter((r) => !seen.has(r.id))]
      })
      setHasMore(more)
      lookupNames(list).catch(() => {})
    } catch (err) {
      if (run === latest.current) setError(err.message || t('proposals.load_error'))
    } finally {
      if (run === latest.current) setLoadingMore(false)
    }
  }

  const entries = useMemo(() => rows.map((r) => ({ ...r, actorName: r.actor_id ? names[r.actor_id] ?? null : null })), [rows, names])

  // the search box looks through what is loaded: the words for the action, the person, the record
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return entries
    return entries.filter((e) =>
      [actionLabel(t, e.action), e.action, e.actorName, e.entity, e.entity_id, e.detail ? JSON.stringify(e.detail) : '']
        .filter(Boolean)
        .some((part) => String(part).toLowerCase().includes(needle)),
    )
  }, [entries, search, t])

  const filtered = Boolean(action || from || to)
  const clear = () => {
    setAction('')
    setFrom('')
    setTo('')
    setSearch('')
  }

  return (
    <PageShell title={t('proposals.audit_title')} backTo="/admin">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-4)' }}>
        <p style={{ margin: 0, color: 'var(--fg-muted)' }}>{t('proposals.audit_subtitle')}</p>

        <div style={{ display: 'grid', gap: 'var(--sp-3)', gridTemplateColumns: 'repeat(auto-fit, minmax(11rem, 1fr))', alignItems: 'end' }}>
          <FormField label={t('proposals.audit_filter_action')}>
            <select value={action} onChange={(e) => setAction(e.target.value)} style={ui.input}>
              <option value="">{t('proposals.audit_all_actions')}</option>
              {KNOWN_ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {actionLabel(t, a)}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label={t('proposals.audit_from')} error={rangeBad ? t('proposals.stats_range_error') : undefined}>
            <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} style={ui.input} />
          </FormField>
          <FormField label={t('proposals.audit_to')}>
            <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} style={ui.input} />
          </FormField>
          <FormField label={t('proposals.audit_search')}>
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} style={ui.input} />
          </FormField>
          {(filtered || search) && (
            <div>
              <Button variant="ghost" onClick={clear}>
                {t('proposals.filter_clear')}
              </Button>
            </div>
          )}
        </div>

        {loading ? (
          <div role="status" aria-label={t('proposals.loading')} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-3)' }}>
            <Skeleton height="3rem" />
            <Skeleton height="3rem" />
            <Skeleton height="3rem" />
          </div>
        ) : error ? (
          <EmptyState icon="audit-log" title={t('proposals.load_error')} text={error}>
            <Button onClick={loadFirst}>{t('proposals.retry')}</Button>
          </EmptyState>
        ) : shown.length === 0 && filtered && !search ? (
          <EmptyState icon="audit-log" title={t('proposals.empty_filtered')}>
            <Button variant="ghost" onClick={clear}>
              {t('proposals.filter_clear')}
            </Button>
          </EmptyState>
        ) : (
          <AuditLog entries={shown} hasMore={hasMore} onLoadMore={loadMore} loadingMore={loadingMore} />
        )}
      </div>
    </PageShell>
  )
}
