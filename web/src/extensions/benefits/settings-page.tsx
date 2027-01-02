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
import { ExternalLink, Ticket } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { StatusBadge, StatusBadgeList } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { SettingsCard } from '@/features/system-settings/components/settings-card'
import {
  SettingsFormGrid,
  SettingsSwitchField,
} from '@/features/system-settings/components/settings-form-layout'
import { formatNumber } from '@/lib/format'
import { getServerErrorMessage } from '@/lib/server-error-message'
import { STATUS_QUERY_KEY } from '@/lib/status-query'

import {
  getSettings,
  kinds,
  save,
  usd,
  type AdminData,
  type Settings,
} from './api'
import { totalInviteHours } from './coupons'
import { Community } from './shared'
import { useRuleLabels } from './use-rule-labels'

export function BenefitsSettingsPage() {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['benefits', 'settings'],
    queryFn: getSettings,
    refetchOnWindowFocus: true,
  })
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title
        icon={Ticket}
        eyebrow={t('Settings')}
        description={t('Coupon rules')}
      >
        {t('Invite and earn time')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Button
          variant='outline'
          render={
            <a href='/benefits' target='_blank' rel='noopener noreferrer' />
          }
        >
          {query.data?.settings.enabled
            ? t('Invite and earn time')
            : t('Preview {{name}}', { name: t('Invite and earn time') })}
          <ExternalLink aria-hidden />
        </Button>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        {query.isPending && <LoadingState />}
        {query.isError && <ErrorState onRetry={() => void query.refetch()} />}
        {query.isSuccess && (
          <Editor key={query.data.settings.version} data={query.data} />
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

type Numeric = {
  [K in keyof Settings]: Settings[K] extends number ? K : never
}[keyof Settings]

function Editor({ data }: { data: AdminData }) {
  const { t } = useTranslation()
  const labels = useRuleLabels()
  const client = useQueryClient()
  const [draft, setDraft] = useState(data.settings)
  const [reading, setReading] = useState(false)
  const { stats, groups, unit } = data
  const selected = groups.find((group) => group.name === draft.group)
  const groupRequired =
    draft.enabled && (!selected || (!draft.paused && !selected.models.length))
  const update = (fields: Partial<Settings>) =>
    setDraft((current) => ({ ...current, ...fields }))
  const mutation = useMutation({
    mutationFn: save,
    onError: (error) => toast.error(getServerErrorMessage(error)),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['benefits'] }),
        client.invalidateQueries({ queryKey: STATUS_QUERY_KEY }),
        client.invalidateQueries({ queryKey: ['user-groups'] }),
        client.invalidateQueries({ queryKey: ['user-models'] }),
        client.invalidateQueries({ queryKey: ['token-auto-groups'] }),
        client.invalidateQueries({ queryKey: ['playground-groups'] }),
        client.invalidateQueries({ queryKey: ['playground-models'] }),
      ])
      toast.success(t('Settings saved'))
    },
  })
  const numeric = (
    field: Numeric,
    label: string,
    step = 1,
    min = step,
    max?: number
  ) => (
    <div className='grid gap-2'>
      <Label htmlFor={field}>{label}</Label>
      <Input
        type='number'
        required
        id={field}
        min={min}
        max={max}
        step={step}
        defaultValue={draft[field]}
        onChange={(e) => update({ [field]: e.target.valueAsNumber })}
      />
    </div>
  )
  const toggle = (
    field:
      | 'enabled'
      | 'paused'
      | 'issuing'
      | 'trial'
      | 'allowTrial'
      | 'invitedOnly',
    label: string
  ) => (
    <SettingsSwitchField
      controlId={`benefit-${field}`}
      label={label}
      checked={draft[field]}
      onCheckedChange={(value) => update({ [field]: value })}
    />
  )
  const upload = (file?: File) => {
    if (!file) return
    const invalid = () =>
      toast.error(t('Use PNG, JPEG or WebP up to 256 KiB and 2048 × 2048.'))
    if (
      !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
      file.size > 256 * 1024
    ) {
      return invalid()
    }
    const reader = new FileReader()
    setReading(true)
    reader.addEventListener('error', () => {
      setReading(false)
      invalid()
    })
    reader.addEventListener('load', async () => {
      const image = new Image()
      image.src = String(reader.result)
      try {
        await image.decode()
        if (image.naturalWidth > 2048 || image.naturalHeight > 2048) {
          return invalid()
        }
        update({ qr: image.src })
      } catch {
        invalid()
      } finally {
        setReading(false)
      }
    })
    reader.readAsDataURL(file)
  }
  const invite = draft.rules.invite
  const invalidTiers = !(
    draft.firstInviteHours >= 1 &&
    draft.secondInviteHours >= draft.firstInviteHours &&
    invite.hours >= draft.secondInviteHours &&
    invite.hours <= 8760
  )
  const fields = {
    ratio: t('Multiplier'),
    cap: `${t('List price cap')} (USD)`,
  }
  const contact = {
    qqName: t('QQ group name'),
    qqNumber: t('QQ group number'),
    qqLink: t('QQ invitation link'),
  }
  const metrics = [
    [t('Invited users'), formatNumber(stats.Invited)],
    [labels.invite, formatNumber(stats.Qualified)],
    [labels.payment, formatNumber(stats.Paid)],
    [t('Active after 7 days'), formatNumber(stats.Retained)],
    [t('Claimed'), formatNumber(stats.Claimed)],
    [t('Activated coupons'), formatNumber(stats.Activated)],
    [t('List price usage'), usd(stats.Original / unit)],
  ]
  return (
    <form
      className='w-full max-w-5xl'
      onSubmit={(event) => {
        event.preventDefault()
        if (reading || groupRequired || invalidTiers || mutation.isPending) {
          return
        }
        mutation.mutate({ ...draft, group: selected?.name ?? '' })
      }}
    >
      <fieldset className='grid min-w-0 gap-5' disabled={mutation.isPending}>
        <SettingsCard
          title={t('Invite and earn time')}
          description={t(
            'When enabled, registration bonuses are replaced by manual trial credit. Pausing freezes coupon timers.'
          )}
        >
          <SettingsFormGrid>
            {toggle('enabled', t('Enable'))}
            {toggle('issuing', t('Issue new rewards'))}
            {toggle('paused', t('Pause and freeze coupons'))}
          </SettingsFormGrid>
          <dl className='bg-muted mt-5 grid grid-cols-2 gap-4 rounded-xl p-4 sm:grid-cols-4'>
            {metrics.map(([title, value]) => (
              <div key={title}>
                <dt className='text-muted-foreground text-xs'>{title}</dt>
                <dd className='mt-1 font-semibold'>{value}</dd>
              </div>
            ))}
          </dl>
        </SettingsCard>
        <SettingsCard
          title={t('Trial credit')}
          description={t(
            'Verify your email and pass review to claim once. Valid for {{days}} days.',
            { days: draft.days }
          )}
        >
          <SettingsFormGrid>
            {toggle('trial', t('Claim trial credit'))}
            {toggle('invitedOnly', t('Invited newcomers only.'))}
            {numeric('amount', `${t('Amount')} (USD)`, 0.000001)}
            {numeric('days', t('Days'))}
            {numeric('budget', `${t('Daily trial budget')} (USD)`, 0.000001)}
            {toggle('allowTrial', t('Allow trial credit in the coupon group'))}
          </SettingsFormGrid>
        </SettingsCard>
        <SettingsCard
          title={t('Coupon rules')}
          description={t('Changes apply to new coupons only.')}
        >
          <div className='divide-y'>
            {kinds.map((kind) => {
              const rule = draft.rules[kind]
              const setRule = (fields: Partial<typeof rule>) =>
                update({
                  rules: { ...draft.rules, [kind]: { ...rule, ...fields } },
                })
              const hoursInput = (
                <div className='grid min-w-0 gap-2'>
                  <Label htmlFor={`${kind}hours`}>
                    {kind === 'invite'
                      ? t('Third and later referrals (hours each)')
                      : t('hours')}
                  </Label>
                  <Input
                    type='number'
                    id={`${kind}hours`}
                    required
                    defaultValue={rule.hours}
                    min={1}
                    max={8760}
                    step={1}
                    onChange={(e) => setRule({ hours: e.target.valueAsNumber })}
                  />
                </div>
              )
              return (
                <div
                  key={kind}
                  className='grid items-end gap-4 py-4 sm:grid-cols-4'
                >
                  <SettingsSwitchField
                    controlId={kind}
                    className={kind === 'invite' ? 'sm:col-span-2' : undefined}
                    label={labels[kind]}
                    checked={rule.enabled}
                    onCheckedChange={(enabled) => setRule({ enabled })}
                  />
                  {kind !== 'invite' && hoursInput}
                  {(['ratio', 'cap'] as const).map((field) => (
                    <div key={field} className='grid min-w-0 gap-2'>
                      <Label htmlFor={kind + field}>{fields[field]}</Label>
                      <Input
                        type='number'
                        id={kind + field}
                        required
                        defaultValue={rule[field]}
                        min={0.000001}
                        max={field === 'ratio' ? 0.999999 : undefined}
                        step={0.000001}
                        onChange={(e) =>
                          setRule({ [field]: e.target.valueAsNumber })
                        }
                      />
                    </div>
                  ))}
                  {kind === 'invite' && (
                    <div className='bg-muted/40 grid items-end gap-3 rounded-xl p-3 sm:col-span-full sm:grid-cols-3'>
                      {numeric(
                        'firstInviteHours',
                        t('First referral (hours)'),
                        1,
                        1,
                        8760
                      )}
                      {numeric(
                        'secondInviteHours',
                        t('Second referral (hours)'),
                        1,
                        1,
                        8760
                      )}
                      {hoursInput}
                      <small
                        className={
                          invalidTiers
                            ? 'text-destructive sm:col-span-full'
                            : 'text-muted-foreground sm:col-span-full'
                        }
                      >
                        {t(
                          'Hours must stay the same or increase at each tier. Tiers reset daily at midnight Beijing time.'
                        )}
                      </small>
                    </div>
                  )}
                  {rule.enabled && (
                    <small className='text-muted-foreground sm:col-span-full'>
                      {kind === 'invite' ? (
                        t('Up to {{hours}}h per day', {
                          hours: formatNumber(
                            totalInviteHours(draft, draft.maxInvites)
                          ),
                        })
                      ) : (
                        <>
                          {t('Preview')} · {formatNumber(rule.hours)}{' '}
                          {t('hours')}
                        </>
                      )}{' '}
                      · {String(rule.ratio)}× · {usd(rule.cap)} →{' '}
                      {usd(rule.cap * rule.ratio)}
                    </small>
                  )}
                </div>
              )
            })}
          </div>
        </SettingsCard>
        <SettingsCard
          title={t('Coupon group')}
          description={t(
            'Only an active pass unlocks this group, including a check-in pass. Models follow channel settings. Pausing keeps the group reserved. Disabling the plugin restores normal group permissions.'
          )}
        >
          <SettingsFormGrid>
            <div className='grid min-w-0 gap-2'>
              <Label htmlFor='benefit-group'>{t('Group name')}</Label>
              <NativeSelect
                id='benefit-group'
                className='w-full min-w-0'
                required={draft.enabled}
                value={selected?.name ?? ''}
                onChange={(e) => update({ group: e.target.value })}
              >
                <NativeSelectOption value='' disabled={draft.enabled}>
                  {groups.length ? t('Select a group') : t('No group found.')}
                </NativeSelectOption>
                {groups.map(({ name }) => (
                  <NativeSelectOption key={name} value={name}>
                    {name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
            {numeric('claimDays', t('Days to claim and activate'))}
            {selected && (
              <div
                className='col-span-full grid min-w-0 gap-2'
                aria-live='polite'
              >
                <span className='text-sm font-medium'>
                  {t('Available models')} (
                  {formatNumber(selected.models.length)})
                </span>
                <StatusBadgeList
                  className='max-h-36 flex-wrap overflow-y-auto'
                  items={selected.models}
                  max={selected.models.length}
                  empty={
                    <span className='text-muted-foreground text-sm'>
                      {t('No models available')}
                    </span>
                  }
                  renderItem={(name) => (
                    <StatusBadge
                      label={name}
                      variant='neutral'
                      copyable={false}
                    />
                  )}
                />
              </div>
            )}
            {numeric('concurrency', t('Concurrency'))}
            {numeric('rpm', 'RPM')}
            {numeric('dailyCap', `${t('Daily limit')} (USD)`, 0.000001)}
          </SettingsFormGrid>
        </SettingsCard>
        <SettingsCard
          title={labels.invite}
          description={t(
            'New friends must register with your link, verify email and pass review.'
          )}
        >
          <SettingsFormGrid>
            <div className='grid gap-2'>
              <Label htmlFor='qualification'>{t('Qualification')}</Label>
              <NativeSelect
                id='qualification'
                value={draft.qualification}
                onChange={(e) =>
                  update({
                    qualification: e.target.value as Settings['qualification'],
                  })
                }
              >
                <NativeSelectOption value='usage'>
                  {t(
                    'First successful paid request in a regular group, including trial credit.'
                  )}
                </NativeSelectOption>
                <NativeSelectOption value='either'>
                  {t(
                    'First billed request in a regular group or a cleared first top-up.'
                  )}
                </NativeSelectOption>
                <NativeSelectOption value='payment'>
                  {t('First top-up after the cooling-off period.')}
                </NativeSelectOption>
              </NativeSelect>
            </div>
            {numeric('maxInvites', t('Daily referrals per user'), 1, 1, 10000)}
            {numeric('firstPayment', `${labels.payment} (CNY)`, 0.01)}
            {numeric('spend', `${labels.spend} (USD)`, 0.000001)}
            {numeric(
              'inviteBudget',
              `${t('Daily referral budget at list price')} (USD)`,
              0.000001
            )}
            {numeric('costRatio', t('Upstream cost multiplier'), 0.000001, 0)}
          </SettingsFormGrid>
          {invite.enabled && (
            <div className='bg-muted mt-4 flex flex-wrap gap-5 rounded-xl p-4 text-sm'>
              <span>
                {t('Daily limit')} ·{' '}
                {formatNumber(
                  invite.cap > 0
                    ? Math.floor(draft.inviteBudget / invite.cap)
                    : 0
                )}{' '}
                {labels.invite}
              </span>
              <span>
                {t('Estimated cost per referral')} ·{' '}
                {draft.costRatio ? usd(invite.cap * draft.costRatio) : '—'}
              </span>
            </div>
          )}
          <Estimator settings={draft} />
        </SettingsCard>
        <SettingsCard
          title={t('QQ group')}
          description={t('Update the invitation link when changing groups.')}
        >
          <div className='grid gap-5'>
            <SettingsFormGrid>
              {(['qqName', 'qqNumber', 'qqLink'] as const).map((key) => (
                <div className='grid gap-2' key={key}>
                  <Label htmlFor={key}>{contact[key]}</Label>
                  <Input
                    id={key}
                    type={key === 'qqLink' ? 'url' : 'text'}
                    value={draft[key]}
                    required
                    maxLength={key === 'qqNumber' ? 12 : 512}
                    onChange={(e) => update({ [key]: e.target.value })}
                  />
                </div>
              ))}
              <div className='grid gap-2'>
                <Label htmlFor='qr'>{t('Upload QR code')}</Label>
                <Input
                  id='qr'
                  type='file'
                  accept='image/png,image/jpeg,image/webp'
                  disabled={reading}
                  onChange={(e) => {
                    upload(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
              </div>
            </SettingsFormGrid>
            <Button
              className='w-fit'
              type='button'
              disabled={reading || !draft.qr}
              variant='outline'
              onClick={() => update({ qr: '' })}
            >
              {t('Generate from link')}
            </Button>
            <Community settings={draft} />
          </div>
        </SettingsCard>
        <div className='bg-card/95 sticky bottom-2 z-10 flex justify-end rounded-xl border p-3 shadow-sm'>
          <Button
            type='submit'
            disabled={
              reading || groupRequired || invalidTiers || mutation.isPending
            }
          >
            {t('Save changes')}
          </Button>
        </div>
      </fieldset>
    </form>
  )
}

function Estimator({ settings }: { settings: Settings }) {
  const { t } = useTranslation()
  const labels = useRuleLabels()
  const [counts, setCounts] = useState({ invite: 1, payment: 0, spend: 0 })
  const milestones = ['invite', 'payment', 'spend'] as const
  let hours = 0,
    cap = 0
  for (const kind of milestones) {
    const rule = settings.rules[kind]
    if (!rule.enabled) continue
    const n =
      kind === 'invite'
        ? Math.min(counts.invite, settings.maxInvites)
        : Math.min(counts[kind], counts.invite)
    hours += kind === 'invite' ? totalInviteHours(settings, n) : rule.hours * n
    cap += rule.cap * n
  }
  return (
    <div className='mt-4 grid gap-3 sm:grid-cols-3'>
      {milestones.map((kind) => (
        <div key={kind} className='grid gap-2'>
          <Label htmlFor={`estimate-${kind}`}>{labels[kind]}</Label>
          <Input
            id={`estimate-${kind}`}
            type='number'
            min={0}
            value={counts[kind]}
            onChange={(e) =>
              setCounts({
                ...counts,
                [kind]: Math.max(0, Math.floor(Number(e.target.value))),
              })
            }
          />
        </div>
      ))}
      <p className='sm:col-span-full'>
        {t('Preview')} · {formatNumber(hours)} {t('hours')} ·{' '}
        {t('List price cap')} {usd(cap)}
      </p>
    </div>
  )
}
