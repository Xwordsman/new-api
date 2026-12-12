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
import {
  ArrowLeft,
  Monitor,
  Plus,
  Save,
  Send,
  Smartphone,
  Trash2,
} from 'lucide-react'
import { useState } from 'react'
import { useFieldArray, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { DateTimePicker } from '@/components/datetime-picker'
import { MultiSelect } from '@/components/multi-select'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'

import type { AdminData } from './api'
import { EventView } from './event-view'
import { campaignSchema, doubleImage, type Campaign } from './schema'

// The shared picker uses local civil time. Keep its fields on Beijing time.
function beijingDate(epoch: number) {
  if (!epoch) return undefined
  const civil = new Date((epoch + 28800) * 1000)
  return new Date(
    civil.getUTCFullYear(),
    civil.getUTCMonth(),
    civil.getUTCDate(),
    civil.getUTCHours(),
    civil.getUTCMinutes(),
    civil.getUTCSeconds()
  )
}

function beijingEpoch(date?: Date) {
  if (!date) return 0
  return (
    Date.UTC(
      date.getFullYear(),
      date.getMonth(),
      date.getDate(),
      date.getHours() - 8,
      date.getMinutes(),
      date.getSeconds()
    ) / 1000
  )
}

export function EventEditor(props: {
  initial: Campaign
  index: number
  data: AdminData
  receivedAt: number
  busy: boolean
  stale: boolean
  onCancel: () => void
  onSave: (event: Campaign) => void
}) {
  const { t } = useTranslation()
  const form = useForm<Campaign>({ defaultValues: props.initial })
  const { register, setValue } = form
  const tiers = useFieldArray({ control: form.control, name: 'tiers' })
  const event = form.watch()
  const [error, setError] = useState('')
  const [mobile, setMobile] = useState(false)
  const published = props.initial.state === 'published'
  const options = [
    ...new Set([...props.data.groups.map((g) => g.name), ...event.groups]),
  ].map((name) => ({ value: name, label: name }))
  function submit(publish: boolean) {
    const parsed = campaignSchema.safeParse(form.getValues(), {
      error: () => t('Check this value and the permitted limits'),
    })
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      setError(
        [issue.path.join('.'), t(issue.message)].filter(Boolean).join(' · ')
      )
      return
    }
    if (
      props.data.settings.events.some(
        (e, i) => i !== props.index && e.slug === parsed.data.slug
      )
    ) {
      setError(t('This event URL is already in use'))
      return
    }
    setError('')
    props.onSave({
      ...parsed.data,
      state: publish ? 'published' : props.initial.state,
    })
  }
  return (
    <div className='space-y-5'>
      <div className='flex flex-wrap items-center gap-2'>
        <Button variant='ghost' disabled={props.busy} onClick={props.onCancel}>
          <ArrowLeft />
          {t('Back')}
        </Button>
        <div className='flex-1' />
        {!published && (
          <Button
            variant='outline'
            disabled={props.busy || props.stale}
            onClick={() => submit(false)}
          >
            <Save />
            {t('Save')}
          </Button>
        )}
        <Button
          disabled={props.busy || props.stale}
          onClick={() => submit(true)}
        >
          <Send />
          {t('Publish event')}
        </Button>
      </div>
      {(error || props.stale) && (
        <Alert variant='destructive'>
          <AlertDescription>
            {props.stale ? t('Events changed. Reload before saving.') : error}
          </AlertDescription>
        </Alert>
      )}
      <fieldset
        disabled={props.busy}
        className='min-w-0 text-sm [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5'
      >
        <Tabs defaultValue='details'>
          <TabsList className='h-auto max-w-full flex-wrap'>
            <TabsTrigger value='details'>{t('Event details')}</TabsTrigger>
            <TabsTrigger value='tiers'>{t('Top-up bonuses')}</TabsTrigger>
            <TabsTrigger value='more'>
              {t('Group offers')} / {t('FAQ')}
            </TabsTrigger>
          </TabsList>
          <TabsContent
            value='details'
            className='grid gap-4 py-3 sm:grid-cols-2 lg:grid-cols-3'
          >
            <label>
              {t('Title')}
              <Input {...register('title')} maxLength={80} />
            </label>
            <label>
              /events/
              <Input
                {...register('slug')}
                maxLength={64}
                placeholder='1212-2026'
                readOnly={published}
              />
            </label>
            <label>
              {t('Navigation label')}
              <Input
                {...register('nav_label')}
                maxLength={16}
                placeholder={t('Leave blank to hide')}
              />
            </label>
            {(['starts_at', 'ends_at'] as const).map((key) => {
              const label = `${key === 'starts_at' ? t('Offer starts') : t('Offer ends')} · ${t('Beijing time')}`
              return (
                <div key={key} className='grid gap-1.5'>
                  <span>{label}</span>
                  <DateTimePicker
                    aria-label={label}
                    value={beijingDate(event[key])}
                    onChange={(date) => setValue(key, beijingEpoch(date))}
                  />
                </div>
              )
            })}
            <label>
              {t('Navigation icon')}
              <NativeSelect className='w-full' {...register('icon')}>
                <NativeSelectOption value='gift'>
                  {t('Gift')}
                </NativeSelectOption>
                <NativeSelectOption value='sparkles'>
                  {t('Sparkles')}
                </NativeSelectOption>
                <NativeSelectOption value='zap'>
                  {t('Lightning')}
                </NativeSelectOption>
              </NativeSelect>
            </label>
            <label>
              {t('Theme color')}
              <Input
                type='color'
                className='cursor-pointer p-1'
                {...register('color')}
              />
            </label>
            <label>
              {t('Purchase button')}
              <Input {...register('cta')} maxLength={32} />
            </label>
            <div className='flex items-center gap-3'>
              <Switch
                id='event-countdown'
                checked={event.countdown}
                onCheckedChange={(checked) => setValue('countdown', checked)}
              />
              <label htmlFor='event-countdown'>{t('Countdown')}</label>
            </div>
            <label className='col-span-full'>
              {t('Subtitle')}
              <Input {...register('subtitle')} maxLength={300} />
            </label>
            <div className='col-span-full flex flex-wrap items-end gap-2'>
              <label className='flex-1'>
                {t('Cover image URL')}
                <Input {...register('image')} placeholder='https://' />
              </label>
              <Button
                variant='outline'
                onClick={() => setValue('image', doubleImage)}
              >
                12.12
              </Button>
            </div>
          </TabsContent>
          <TabsContent value='tiers' className='space-y-3 py-3'>
            <p className='text-muted-foreground'>
              {props.data.store_enabled
                ? t(
                    'Blank product links use the first enabled redemption store.'
                  )
                : t('Store unavailable')}
            </p>
            {tiers.fields.map((tier, i) => (
              <div
                key={tier.id}
                className='flex flex-wrap items-end gap-2 border-b pb-3'
              >
                <label className='w-24'>
                  {t('Price')} (¥)
                  <Input
                    type='number'
                    min={1}
                    {...register(`tiers.${i}.amount`, { valueAsNumber: true })}
                  />
                </label>
                <label className='w-24'>
                  {t('Bonus')} ($)
                  <Input
                    type='number'
                    min={0}
                    {...register(`tiers.${i}.bonus`, { valueAsNumber: true })}
                  />
                </label>
                <label className='min-w-36 flex-1'>
                  {t('Product URL')}
                  <Input
                    placeholder='https://'
                    {...register(`tiers.${i}.url`)}
                  />
                </label>
                <Button
                  variant='ghost'
                  size='icon'
                  title={t('Remove')}
                  aria-label={t('Remove')}
                  disabled={tiers.fields.length === 1}
                  onClick={() => tiers.remove(i)}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            <div className='flex flex-wrap items-end gap-4'>
              <Button
                variant='outline'
                disabled={tiers.fields.length >= 24}
                onClick={() =>
                  tiers.append({
                    amount: (event.tiers.at(-1)?.amount || 0) + 50,
                    bonus: 0,
                  })
                }
              >
                <Plus />
                {t('Add tier')}
              </Button>
              <label>
                {t('Recommended')}
                <NativeSelect
                  value={
                    event.tiers.some(
                      (tier) => tier.amount === event.recommended
                    )
                      ? event.recommended
                      : ''
                  }
                  onChange={(e) =>
                    setValue('recommended', Number(e.target.value))
                  }
                >
                  <NativeSelectOption value=''>
                    {t('Select a recommended tier')}
                  </NativeSelectOption>
                  {tiers.fields.map((field, i) => {
                    const amount = event.tiers[i]?.amount
                    if (!(amount > 0)) return null
                    return (
                      <NativeSelectOption key={field.id} value={amount}>
                        ¥{amount}
                      </NativeSelectOption>
                    )
                  })}
                </NativeSelect>
              </label>
            </div>
          </TabsContent>
          <TabsContent value='more' className='space-y-4 py-3'>
            <div className='grid gap-1.5'>
              <span>{t('Groups to display')}</span>
              <MultiSelect
                aria-label={t('Groups to display')}
                options={options}
                selected={event.groups}
                onChange={(groups) => setValue('groups', groups)}
                allowCreate={false}
                placeholder={t('Select groups')}
              />
            </div>
            <div className='grid gap-4 sm:grid-cols-2'>
              <label>
                {t('Event rules')} · Markdown
                <Textarea rows={6} maxLength={8000} {...register('rules')} />
              </label>
              <label>
                {t('FAQ')} · Markdown
                <Textarea rows={6} maxLength={8000} {...register('faq')} />
              </label>
            </div>
          </TabsContent>
        </Tabs>
      </fieldset>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <strong>{t('Preview')}</strong>
        <Tabs
          value={mobile ? 'mobile' : 'desktop'}
          onValueChange={(value) => setMobile(value === 'mobile')}
        >
          <TabsList>
            <TabsTrigger value='desktop'>
              <Monitor />
              {t('Desktop')}
            </TabsTrigger>
            <TabsTrigger value='mobile'>
              <Smartphone />
              {t('Mobile')}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className='bg-muted/30 overflow-x-auto rounded-lg border'>
        <div
          className='mx-auto'
          style={{
            width: mobile ? 390 : '100%',
            minWidth: mobile ? undefined : 1024,
          }}
        >
          <EventView
            key={event.recommended}
            preview
            receivedAt={props.receivedAt}
            data={{
              event,
              revision: props.data.settings.revision,
              now: props.data.now,
              store_enabled: props.data.store_enabled,
              groups: props.data.groups.filter((g) =>
                event.groups.includes(g.name)
              ),
            }}
          />
        </div>
      </div>
    </div>
  )
}
