/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Archive,
  CalendarDays,
  Copy,
  ExternalLink,
  Gift,
  Pencil,
  Plus,
  Undo2,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { handleServerError } from '@/lib/handle-server-error'

import {
  getSettings,
  saveSettings,
  type AdminData,
  type EventSettings,
} from './api'
import { EventEditor } from './event-editor'
import { eventTime } from './format'
import { NewYearView } from './new-year-view'
import { newCampaign, type Campaign } from './schema'

const settingsKey = ['events', 'settings']

export function EventSettingsPage() {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: settingsKey,
    queryFn: getSettings,
    refetchInterval: 30000,
  })
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title
        icon={CalendarDays}
        eyebrow='EVENTS'
        description={t('Manage event pages and top-up bonuses.')}
      >
        {t('Event center')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Content>
        {query.isPending && <LoadingState />}
        {query.isError && !query.data && (
          <ErrorState onRetry={() => void query.refetch()} />
        )}
        {query.data && (
          <EventManager data={query.data} receivedAt={query.dataUpdatedAt} />
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

function EventManager(props: { data: AdminData; receivedAt: number }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const client = useQueryClient()
  const settings = props.data.settings
  const holiday = props.data.new_year_event
  const [preview, setPreview] = useState(false)
  const now = props.data.now
  function handleCreate(double: boolean, clickedAt: number) {
    const serverTime = now * 1000 + clickedAt - props.receivedAt
    open(newCampaign(t, double, serverTime))
  }
  const [edit, setEdit] = useState<{
    initial: Campaign
    index: number
    snapshot: EventSettings
  } | null>(null)
  const [confirm, setConfirm] = useState<{
    title: string
    settings: EventSettings
    event: Campaign
  } | null>(null)
  const save = useMutation({
    mutationFn: saveSettings,
    onSuccess: (data) => {
      client.setQueryData(settingsKey, data)
      void client.invalidateQueries({ queryKey: ['events', 'navigation'] })
      void client.invalidateQueries({ queryKey: ['events', 'page'] })
      setEdit(null)
      toast.success(t('Saved successfully'))
    },
    onError: (err) => {
      handleServerError(err)
      void client.invalidateQueries({ queryKey: settingsKey })
    },
    onSettled: () => setConfirm(null),
  })
  function open(initial: Campaign, index = settings.events.length) {
    setEdit({ initial, index, snapshot: settings })
  }
  function change(event: Campaign, index: number, title?: string) {
    const snapshot = edit?.snapshot ?? settings
    const events = [...snapshot.events]
    events[index] = event
    const next = { ...snapshot, events }
    if (title) setConfirm({ title, settings: next, event })
    else save.mutate(next)
  }
  function status(event: Campaign) {
    if (event.state === 'archived') return t('Archived')
    if (event.state === 'offline') return t('Offline')
    if (event.state === 'draft') return t('Draft')
    if (event.starts_at > now) return t('Scheduled')
    if (event.ends_at <= now) return t('Event ended')
    return t('In Progress')
  }
  return (
    <div className='w-full space-y-5 pb-8'>
      {edit ? (
        <EventEditor
          data={props.data}
          receivedAt={props.receivedAt}
          initial={edit.initial}
          index={edit.index}
          busy={save.isPending}
          stale={edit.snapshot.revision !== settings.revision}
          onCancel={() => setEdit(null)}
          onSave={(event) =>
            change(
              event,
              edit.index,
              event.state === 'published' ? t('Publish event') : undefined
            )
          }
        />
      ) : (
        <>
          <div className='flex flex-wrap gap-2'>
            <Button onClick={() => handleCreate(false, Date.now())}>
              <Plus />
              {t('New event')}
            </Button>
            <Button
              variant='outline'
              onClick={() => handleCreate(true, Date.now())}
            >
              <Gift />
              {t('Double 12 template')}
            </Button>
          </div>
          {holiday && (
            <section className='overflow-hidden rounded-xl border'>
              <div className='flex flex-wrap items-center justify-between gap-4 p-4'>
                <div className='space-y-1 text-sm'>
                  <div className='flex items-center gap-2'>
                    <Gift className='size-5 text-red-600' />
                    <strong>{t('New Year 2027')}</strong>
                    <Badge variant='secondary'>
                      {settings.new_year ? status(holiday) : t('Offline')}
                    </Badge>
                  </div>
                  <p className='text-muted-foreground text-xs'>
                    {t('January 1–3, 2027 · Beijing time')}
                  </p>
                  {settings.new_year && (
                    <a
                      href={`/events/${holiday.slug}`}
                      target='_blank'
                      rel='noopener noreferrer'
                      className='inline-flex items-center gap-1 underline'
                    >
                      /events/{holiday.slug}
                      <ExternalLink className='size-3' />
                    </a>
                  )}
                </div>
                <div className='flex flex-wrap gap-2'>
                  <Button
                    size='sm'
                    variant='outline'
                    aria-expanded={preview}
                    onClick={() => setPreview(!preview)}
                  >
                    {preview ? t('Close') : t('Preview')}
                  </Button>
                  <Button
                    size='sm'
                    variant={settings.new_year ? 'outline' : 'default'}
                    disabled={save.isPending}
                    onClick={() =>
                      setConfirm({
                        event: { ...holiday, title: t('New Year 2027') },
                        title: settings.new_year
                          ? t('Take offline')
                          : t('Publish event'),
                        settings: { ...settings, new_year: !settings.new_year },
                      })
                    }
                  >
                    {settings.new_year ? t('Take offline') : t('Publish event')}
                  </Button>
                </div>
              </div>
              {preview && (
                <NewYearView
                  preview
                  receivedAt={props.receivedAt}
                  data={{
                    event: holiday,
                    revision: settings.revision,
                    store_enabled: props.data.store_enabled,
                    groups: [],
                    now: holiday.starts_at,
                  }}
                />
              )}
            </section>
          )}
          {!holiday && !settings.events.length && (
            <EmptyState title={t('No event available')} icon={CalendarDays} />
          )}
          <div className='divide-y'>
            {settings.events.map((event, i) => {
              const published = event.state === 'published'
              const archived = event.state === 'archived'
              return (
                <div
                  key={event.slug}
                  className='flex flex-wrap items-center justify-between gap-3 py-4'
                >
                  <div className='min-w-0 space-y-1 text-sm'>
                    <div className='flex items-center gap-2'>
                      <span
                        className='size-3 shrink-0 rounded-sm'
                        style={{ backgroundColor: event.color }}
                      />
                      <strong className='break-all'>{event.title}</strong>
                      <Badge variant='secondary'>{status(event)}</Badge>
                    </div>
                    <p className='text-muted-foreground text-xs'>
                      {eventTime(event.starts_at, locale)} –{' '}
                      {eventTime(event.ends_at, locale)} · {t('Beijing time')}
                    </p>
                    {published && event.starts_at <= now && (
                      <a
                        className='inline-flex items-center gap-1 break-all underline'
                        target='_blank'
                        rel='noopener noreferrer'
                        href={`/events/${event.slug}`}
                      >
                        /events/{event.slug} <ExternalLink className='size-3' />
                      </a>
                    )}
                  </div>
                  <div className='flex flex-wrap gap-2'>
                    {!archived && (
                      <Button
                        size='sm'
                        variant='outline'
                        onClick={() => open(event, i)}
                      >
                        <Pencil />
                        {t('Edit')}
                      </Button>
                    )}
                    <Button
                      size='sm'
                      variant='outline'
                      onClick={() =>
                        open({ ...event, state: 'draft', slug: '' })
                      }
                    >
                      <Copy />
                      {t('Duplicate event')}
                    </Button>
                    {published && (
                      <Button
                        size='sm'
                        variant='outline'
                        onClick={() =>
                          change(
                            { ...event, state: 'offline' },
                            i,
                            t('Take offline')
                          )
                        }
                      >
                        <Undo2 />
                        {t('Take offline')}
                      </Button>
                    )}
                    {!published && !archived && (
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() =>
                          change(
                            { ...event, state: 'archived' },
                            i,
                            t('Archive')
                          )
                        }
                      >
                        <Archive />
                        {t('Archive')}
                      </Button>
                    )}
                    {archived && (
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() =>
                          change({ ...event, state: 'draft' }, i, t('Restore'))
                        }
                      >
                        <Undo2 />
                        {t('Restore')}
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(open) => {
          if (!open && !save.isPending) setConfirm(null)
        }}
        title={confirm?.title}
        isLoading={save.isPending}
        confirmText={confirm?.title}
        desc={
          <span className='break-all'>
            {confirm?.event.title} · /events/{confirm?.event.slug}
          </span>
        }
        handleConfirm={() => {
          if (confirm) save.mutate(confirm.settings)
        }}
      />
    </div>
  )
}
