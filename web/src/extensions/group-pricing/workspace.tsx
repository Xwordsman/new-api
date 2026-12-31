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
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useMemo, useState } from 'react'
import { useForm, useWatch, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Form } from '@/components/ui/form'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getGroupDisplay } from '@/extensions/group-display/api'
import { LogColorWorkspace } from '@/extensions/group-display/log-color-workspace'
import { GroupDisplayWorkspace } from '@/extensions/group-display/workspace'
import {
  GroupRatioForm,
  type GroupFormValues,
} from '@/features/system-settings/models/group-ratio-form'
import {
  defaultSmartAuto,
  parseSmartAuto,
} from '@/features/system-settings/models/smart-auto-settings-model'
import { formatTimestamp } from '@/lib/format'
import { orderGroupNames } from '@/lib/group-order'

import {
  getGroupKeyCounts,
  getGroupPricing,
  saveGroupPricing,
  type PricingSnapshot,
  type PricingUpdate,
} from './api'
import { GroupActionDialog, type GroupAction } from './group-action-dialog'
import { PromotionFields } from './promotion-fields'
import { PromotionToggle } from './promotion-toggle'
import { promotionsSchema, type PromotionForm } from './schema'
import { UserRatios } from './user-ratios'

function pricingValues(snapshot: PricingSnapshot): GroupFormValues {
  return {
    GroupRatio: snapshot.options.GroupRatio,
    GroupDisplayOrder: snapshot.options.GroupDisplayOrder,
    TopupGroupRatio: snapshot.options.TopupGroupRatio,
    UserUsableGroups: snapshot.options.UserUsableGroups,
    GroupGroupRatio: snapshot.options.GroupGroupRatio,
    AutoGroups: snapshot.options.AutoGroups,
    SmartAuto: snapshot.options.SmartAuto || defaultSmartAuto,
    MaxTokenAutoGroups: Number(snapshot.options.MaxTokenAutoGroups),
    DefaultUseAutoGroup: snapshot.options.DefaultUseAutoGroup === 'true',
    GroupSpecialUsableGroup:
      snapshot.options['group_ratio_setting.group_special_usable_group'],
  }
}
function promotionValues(snapshot: PricingSnapshot): PromotionForm {
  const bases = JSON.parse(snapshot.options.GroupRatio) as Record<
    string,
    number
  >
  return {
    revision: snapshot.promotions.revision,
    user_ratios: snapshot.promotions.user_ratios ?? undefined,
    service_tiers: snapshot.promotions.service_tiers?.map((rule) => ({
      ...rule,
      ultrafast_models: rule.ultrafast_models ?? [],
      standard_models: rule.standard_models ?? [],
    })),
    groups: snapshot.promotions.groups.map((entry) => {
      if (!entry.promotion) return { group: entry.group, promotion: null }
      const rule = entry.promotion
      const ratio = rule.ratio ?? (bases[entry.group] ?? 1) * (rule.factor ?? 1)
      let periods = rule.daily_periods
      if (!periods?.length && rule.daily_start && rule.daily_end) {
        periods = [{ start: rule.daily_start, end: rule.daily_end, ratio }]
      }
      return {
        group: entry.group,
        promotion: {
          ...rule,
          ratio: periods?.length ? undefined : ratio,
          daily_start: periods?.length ? '' : rule.daily_start,
          daily_end: periods?.length ? '' : rule.daily_end,
          ...(periods ? { daily_periods: periods } : {}),
        },
      }
    }),
  }
}

type FreeOffer = {
  group: string
  hours: string
  timezone: string
  startsAt: number
  endsAt: number
}

function freeOffers(snapshot: PricingSnapshot) {
  const configured = JSON.parse(snapshot.options.GroupRatio) as Record<
    string,
    number
  >
  const offers = new Map<string, FreeOffer>()
  for (const { group, promotion } of snapshot.promotions.groups) {
    if (!promotion?.enabled || !Object.hasOwn(configured, group)) continue
    const periods = promotion.daily_periods ?? []
    const hours = periods
      .filter((period) => period.ratio === 0)
      .map((period) => `${period.start}–${period.end}`)
      .sort()
      .join(', ')
    if (periods.length ? !hours : promotion.ratio !== 0) continue
    offers.set(group, {
      group,
      hours,
      timezone: hours ? promotion.timezone || 'Asia/Shanghai' : '',
      startsAt: promotion.starts_at,
      endsAt: promotion.ends_at,
    })
  }
  return offers
}

// A rename is explicit only in the visual editor. Raw JSON delete/add operations
// cannot establish identity and must not silently move another group's offer.
function renameReferences(
  values: GroupFormValues,
  old: string,
  name: string
): Pick<
  GroupFormValues,
  'GroupGroupRatio' | 'GroupSpecialUsableGroup' | 'AutoGroups' | 'SmartAuto'
> {
  const ratios = z
    .record(z.string(), z.record(z.string(), z.number()))
    .parse(JSON.parse(values.GroupGroupRatio))
  const special = z
    .record(z.string(), z.record(z.string(), z.string()))
    .parse(JSON.parse(values.GroupSpecialUsableGroup))
  const auto = z.array(z.string()).parse(JSON.parse(values.AutoGroups))
  const smart = parseSmartAuto(values.SmartAuto)
  if (!smart) throw new Error('Invalid smart Auto settings')
  if (
    (Object.hasOwn(ratios, old) && Object.hasOwn(ratios, name)) ||
    (Object.hasOwn(special, old) && Object.hasOwn(special, name)) ||
    Object.values(ratios).some(
      (inner) => Object.hasOwn(inner, old) && Object.hasOwn(inner, name)
    ) ||
    Object.values(special).some((inner) =>
      ['', '+:', '-:'].some(
        (prefix) =>
          Object.hasOwn(inner, prefix + old) &&
          Object.hasOwn(inner, prefix + name)
      )
    )
  ) {
    throw new Error('Conflicting group references')
  }
  const renamedRatios = Object.fromEntries(
    Object.entries(ratios).map(([outer, inner]) => [
      outer === old ? name : outer,
      Object.fromEntries(
        Object.entries(inner).map(([key, value]) => [
          key === old ? name : key,
          value,
        ])
      ),
    ])
  )
  const renamedSpecial = Object.fromEntries(
    Object.entries(special).map(([outer, inner]) => [
      outer === old ? name : outer,
      Object.fromEntries(
        Object.entries(inner).map(([key, value]) => {
          let next = key
          if (key === old) next = name
          if (key === `+:${old}`) next = `+:${name}`
          if (key === `-:${old}`) next = `-:${name}`
          return [next, value]
        })
      ),
    ])
  )
  return {
    GroupGroupRatio: JSON.stringify(renamedRatios),
    GroupSpecialUsableGroup: JSON.stringify(renamedSpecial),
    SmartAuto: JSON.stringify({
      ...smart,
      groups: smart.groups.map((group) => (group === old ? name : group)),
    }),
    AutoGroups: JSON.stringify(
      auto.map((group) => (group === old ? name : group))
    ),
  }
}

export function GroupPricingWorkspace(props: {
  form: UseFormReturn<GroupFormValues>
}) {
  const query = useQuery({
    queryKey: ['group-pricing', 'settings'],
    queryFn: getGroupPricing,
    refetchOnWindowFocus: false,
  })
  if (query.isPending) return <LoadingState />
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />
  return <PricingEditor form={props.form} initial={query.data} />
}

function PricingEditor(props: {
  form: UseFormReturn<GroupFormValues>
  initial: PricingSnapshot
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [baseline, setBaseline] = useState(props.initial)
  const [userNames, setUserNames] = useState(props.initial.user_names)
  const [renames, setRenames] = useState<Record<string, string>>({})
  const [action, setAction] = useState<GroupAction>()
  const [freeConfirmation, setFreeConfirmation] = useState<{
    update: PricingUpdate
    offers: FreeOffer[]
  }>()
  const [cleanup, setCleanup] = useState<PricingUpdate['display_cleanup']>()
  const counts = useQuery({
    queryKey: ['group-pricing', 'key-counts'],
    queryFn: getGroupKeyCounts,
  })
  const display = useQuery({
    queryKey: ['group-display'],
    queryFn: getGroupDisplay,
    refetchOnWindowFocus: false,
  })
  const [expanded, setExpanded] = useState<string | null>(null)
  const [reveal, setReveal] = useState<{ group: string }>()
  const [section, setSection] = useState('pricing')
  const [appearanceOpened, setAppearanceOpened] = useState(false)
  const [logColorsOpened, setLogColorsOpened] = useState(false)
  const [now, setNow] = useState(Date.now)
  const panelPrefix = useId()
  const offers = useForm<PromotionForm>({
    resolver: zodResolver(promotionsSchema),
    defaultValues: promotionValues(props.initial),
  })
  const groups = useWatch({ control: offers.control, name: 'groups' })
  const userRatios = useWatch({ control: offers.control, name: 'user_ratios' })
  const entries = new Map(
    groups.map((group, index) => [group.group, { ...group, index }])
  )
  const { appearanceOptions, logColorGroups, routingGroups } = useMemo(() => {
    const ratios = JSON.parse(baseline.options.GroupRatio) as Record<
      string,
      number
    >
    const descriptions = JSON.parse(
      baseline.options.UserUsableGroups
    ) as Record<string, string>
    const order = JSON.parse(baseline.options.GroupDisplayOrder) as string[]
    const routingGroups = orderGroupNames(Object.keys(ratios), order)
    return {
      routingGroups,
      appearanceOptions: [
        { value: 'auto', label: 'auto', ratio: 'auto' },
        ...routingGroups.map((name) => ({
          value: name,
          label: name,
          ratio: ratios[name],
          desc: descriptions[name] || name,
        })),
      ],
      logColorGroups: orderGroupNames(
        [
          ...routingGroups,
          ...Object.keys(descriptions),
          ...Object.keys(
            JSON.parse(baseline.options.TopupGroupRatio || '{}') ?? {}
          ),
        ],
        order
      ),
    }
  }, [baseline.options])
  useEffect(() => {
    props.form.reset(pricingValues(baseline))
  }, [props.form, baseline])
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  const save = useMutation({
    mutationFn: saveGroupPricing,
    onSuccess: async (snapshot) => {
      setBaseline(snapshot)
      setUserNames(snapshot.user_names)
      offers.reset(promotionValues(snapshot))
      setRenames({})
      setCleanup(undefined)
      setExpanded((current) =>
        snapshot.promotions.groups.some((entry) => entry.group === current)
          ? current
          : null
      )
      client.setQueryData(['group-pricing', 'settings'], snapshot)
      await Promise.all(
        [
          'system-options',
          'pricing',
          'groups',
          'user-groups',
          'token-auto-groups',
          'playground-groups',
          'channel-monitor',
          'benchmark',
          'model-pricing-config',
          'model-pricing-preview',
          'group-display',
        ].map((key) => client.invalidateQueries({ queryKey: [key] }))
      )
      if (cleanup || Object.keys(renames).length > 0) {
        await client.invalidateQueries({ queryKey: ['logs', 'common'] })
      }
      toast.success(t('Group settings saved'))
    },
  })
  if (display.isPending || counts.isPending) return <LoadingState />
  if (!display.data || !counts.data) {
    return (
      <ErrorState
        onRetry={() => {
          if (!display.data) void display.refetch()
          if (!counts.data) void counts.refetch()
        }}
      />
    )
  }
  const displayRevision = display.data.revision
  const displayNames = new Set([
    ...Object.keys(display.data.groups),
    ...Object.keys(display.data.log_colors ?? {}),
  ])
  displayNames.delete('auto')
  for (const name of cleanup?.groups ?? []) displayNames.delete(name)
  const savedSettings = new Set([
    ...displayNames,
    ...groups.filter((entry) => entry.promotion).map((entry) => entry.group),
  ])
  const reservedNames = new Set([
    ...savedSettings,
    ...Object.keys(counts.data),
    ...routingGroups,
  ])
  const onRename = (
    original: string,
    name: string,
    reuse?: 'saved' | 'fresh'
  ) => {
    const root =
      Object.entries(renames).find(
        ([, current]) => current === original
      )?.[0] ?? original
    const previous = Object.hasOwn(renames, root) ? renames[root] : original
    if (previous === name) return true
    const savedBases = JSON.parse(baseline.options.GroupRatio) as Record<
      string,
      number
    >
    if (
      !reuse &&
      name !== root &&
      (Object.hasOwn(savedBases, name) || savedSettings.has(name))
    ) {
      toast.error(
        t('The target group already has settings. Choose another name.')
      )
      return false
    }
    try {
      const references = renameReferences(
        props.form.getValues(),
        previous,
        name
      )
      for (const key of [
        'GroupGroupRatio',
        'GroupSpecialUsableGroup',
        'AutoGroups',
        'SmartAuto',
      ] as const) {
        props.form.setValue(key, references[key], { shouldDirty: true })
      }
    } catch {
      toast.error(t('Fix invalid or conflicting group JSON before renaming.'))
      return false
    }
    offers.setValue(
      'groups',
      offers
        .getValues('groups')
        .filter(
          (entry) => entry.group !== (reuse === 'saved' ? previous : name)
        )
        .map((group) =>
          group.group === previous ? { ...group, group: name } : group
        ),
      { shouldDirty: true }
    )
    const personal = offers.getValues('user_ratios')
    if (personal?.some((rule) => rule.group === previous)) {
      offers.setValue(
        'user_ratios',
        personal.map((rule) =>
          rule.group === previous ? { ...rule, group: name } : rule
        ),
        { shouldDirty: true }
      )
    }
    const tiers = offers.getValues('service_tiers')
    if (tiers?.some((rule) => rule.group === previous)) {
      offers.setValue(
        'service_tiers',
        tiers.map((rule) =>
          rule.group === previous ? { ...rule, group: name } : rule
        ),
        { shouldDirty: true }
      )
    }
    setExpanded((current) => (current === previous ? name : current))
    if (Object.hasOwn(savedBases, root) && !cleanup?.groups.includes(root)) {
      setRenames((current) => {
        const next = { ...current }
        if (name === root) delete next[root]
        else next[root] = name
        return next
      })
    }
    return true
  }
  const confirmAction = (clear: boolean, ratio: string) => {
    if (!action) return
    setAction(undefined)
    const name = action.name
    if (action.kind === 'reuse') {
      const reuse = !clear && savedSettings.has(name) ? 'saved' : 'fresh'
      if (!onRename(action.original, name, reuse)) return
      action.apply()
    }
    if (action.kind === 'restore') {
      action.restore(name, ratio)
      setReveal({ group: name })
    }
    if (action.kind === 'delete') {
      if (action.current !== name && !onRename(action.current, name)) return
      const smart = parseSmartAuto(props.form.getValues('SmartAuto'))
      if (smart?.groups.includes(name)) {
        const groups = smart.groups.filter((group) => group !== name)
        props.form.setValue(
          'SmartAuto',
          JSON.stringify({
            ...smart,
            groups,
            enabled: smart.enabled && groups.length > 0,
          }),
          { shouldDirty: true, shouldValidate: true }
        )
      }
      const tiers = offers.getValues('service_tiers')
      if (tiers?.length) {
        offers.setValue(
          'service_tiers',
          tiers.filter((rule) => rule.group !== name),
          { shouldDirty: true }
        )
      }
      const personal = offers.getValues('user_ratios')
      if (personal?.length) {
        offers.setValue(
          'user_ratios',
          personal.filter((rule) => rule.group !== name),
          { shouldDirty: true }
        )
      }
      action.remove()
    }
    if (!clear) return
    if (action.kind !== 'reuse') {
      offers.setValue(
        'groups',
        offers.getValues('groups').filter((entry) => entry.group !== name),
        { shouldDirty: true }
      )
      setExpanded((current) => (current === name ? null : current))
    }
    if (displayNames.has(name)) {
      setCleanup({
        revision: cleanup?.revision ?? displayRevision,
        groups: [...(cleanup?.groups ?? []), name],
      })
    }
  }
  const renderToggle = (name: string, baseRatio?: number) => (
    <PromotionToggle
      group={name}
      promotion={entries.get(name)?.promotion}
      baseRatio={baseRatio}
      now={now}
      expanded={expanded === name}
      controls={`${panelPrefix}-${encodeURIComponent(name)}`}
      disabled={save.isPending}
      onToggle={() => {
        if (!entries.has(name)) {
          offers.setValue('groups', [
            ...offers.getValues('groups'),
            { group: name, promotion: null },
          ])
        }
        setNow(Date.now())
        setExpanded((current) => (current === name ? null : name))
      }}
    />
  )
  const renderDetails = (name: string, baseRatio?: number) => {
    const entry = entries.get(name)
    if (expanded !== name || !entry) return null
    return (
      <Form {...offers}>
        <div
          id={`${panelPrefix}-${encodeURIComponent(name)}`}
          role='region'
          aria-label={t('Public discount for {{group}}', { group: name })}
        >
          <PromotionFields
            index={entry.index}
            baseRatio={baseRatio}
            disabled={save.isPending}
          />
        </div>
      </Form>
    )
  }
  return (
    <Tabs
      value={section}
      onValueChange={(value) => {
        setSection(String(value))
        if (value === 'appearance') setAppearanceOpened(true)
        if (value === 'log-colors') setLogColorsOpened(true)
      }}
      className='min-w-0 gap-5'
    >
      <div className='overflow-x-auto'>
        <TabsList aria-label={t('Group configuration')} className='h-10'>
          <TabsTrigger value='pricing' className='px-4'>
            {t('Pricing and access')}
          </TabsTrigger>
          <TabsTrigger value='appearance' className='px-4'>
            {t('API key group appearance')}
          </TabsTrigger>
          <TabsTrigger value='log-colors' className='px-4'>
            {t('Log group colors')}
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value='pricing' keepMounted>
        <GroupRatioForm
          key={baseline.promotions.revision}
          showSaveAction={section === 'pricing'}
          form={props.form}
          isSaving={save.isPending}
          onRename={onRename}
          rowExtension={{
            reservedNames,
            renderUserRatios: (names) => (
              <UserRatios
                groups={names}
                rules={userRatios ?? []}
                userNames={userNames}
                onUserVerified={(id, username) =>
                  setUserNames((current) => ({ ...current, [id]: username }))
                }
                disabled={save.isPending}
                onChange={(rules) =>
                  offers.setValue('user_ratios', rules, { shouldDirty: true })
                }
              />
            ),
            onRemove: (current, remove) => {
              if (save.isPending) return
              const name =
                Object.entries(renames).find(
                  ([, value]) => value === current
                )?.[0] ?? current
              setAction({ kind: 'delete', name, current, remove })
            },
            onReuse: (original, name, apply) => {
              if (
                !reservedNames.has(name) ||
                routingGroups.includes(original) ||
                Object.values(renames).includes(original)
              ) {
                return false
              }
              if (save.isPending) return true
              if (Object.hasOwn(renames, name)) {
                toast.error(
                  t(
                    'The target group already has settings. Choose another name.'
                  )
                )
                return true
              }
              setAction({ kind: 'reuse', name, original, apply })
              return true
            },
            header: t('Public discount'),
            description: (
              <div className='text-muted-foreground space-y-1 text-sm'>
                <p>
                  {t(
                    'Expand a group to configure its public discount. Save group settings to apply pricing and offers together.'
                  )}
                </p>
                <p>
                  {t(
                    'Visual renames update pricing rules, public offers and monitor references. Existing channel, user and API key group assignments must be updated separately.'
                  )}
                </p>
              </div>
            ),
            renderCell: renderToggle,
            renderDetails,
            reveal,
            renderFooter: (configuredGroups, restore) => {
              const configured = new Set(configuredGroups)
              const orphaned = [...savedSettings].filter(
                (group) =>
                  !configured.has(group) && !Object.hasOwn(renames, group)
              )
              if (!orphaned.length) return null
              return (
                <div className='divide-y rounded-md border'>
                  {orphaned.map((group) => (
                    <div key={group}>
                      <div className='flex flex-wrap items-center justify-between gap-3 p-3'>
                        <div className='min-w-0 space-y-1'>
                          <p className='font-mono break-all'>{group}</p>
                          <p className='text-muted-foreground text-xs'>
                            {t('Group no longer configured')}
                          </p>
                        </div>
                        <div className='flex flex-wrap items-center gap-2'>
                          {entries.get(group)?.promotion && renderToggle(group)}
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            disabled={save.isPending}
                            onClick={() =>
                              setAction({
                                kind: 'restore',
                                name: group,
                                restore,
                              })
                            }
                          >
                            {t('Restore group')}
                          </Button>
                          <Button
                            type='button'
                            variant='ghost'
                            size='sm'
                            className='text-destructive'
                            disabled={save.isPending}
                            onClick={() =>
                              setAction({ kind: 'purge', name: group })
                            }
                          >
                            {t('Delete permanently')}
                          </Button>
                        </div>
                      </div>
                      {expanded === group && (
                        <div className='bg-muted/20 border-t p-5'>
                          {renderDetails(group)}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )
            },
          }}
          onSave={async (values) => {
            if (action || freeConfirmation || save.isPending) return
            await offers.handleSubmit(
              async (promotions) => {
                const options: Record<string, string> = { ...baseline.options }
                for (const [key, value] of Object.entries(values)) {
                  options[
                    key === 'GroupSpecialUsableGroup'
                      ? 'group_ratio_setting.group_special_usable_group'
                      : key
                  ] = String(value)
                }
                const configured = JSON.parse(options.GroupRatio) as Record<
                  string,
                  number
                >
                const update: PricingUpdate = {
                  options,
                  baseline: baseline.options,
                  renames,
                  display_cleanup: cleanup,
                  promotions: {
                    ...promotions,
                    service_tiers: promotions.service_tiers?.filter((rule) =>
                      Object.hasOwn(configured, rule.group)
                    ),
                    user_ratios: promotions.user_ratios?.filter((rule) =>
                      Object.hasOwn(configured, rule.group)
                    ),
                    groups: promotions.groups.filter(
                      (group) => group.promotion
                    ),
                  },
                }
                const previous = freeOffers(baseline)
                const changed = [...freeOffers(update).values()].filter(
                  (offer) => {
                    const original = previous.get(offer.group)
                    return (
                      !original ||
                      original.hours !== offer.hours ||
                      original.timezone !== offer.timezone ||
                      original.startsAt !== offer.startsAt ||
                      original.endsAt !== offer.endsAt
                    )
                  }
                )
                if (changed.length) {
                  setFreeConfirmation({ update, offers: changed })
                  return
                }
                await save.mutateAsync(update).catch(() => {})
              },
              (errors) => {
                const invalid = offers
                  .getValues('groups')
                  .find((_, index) => errors.groups?.[index])
                if (!invalid) return
                setExpanded(invalid.group)
                setReveal({ group: invalid.group })
              }
            )()
          }}
        />
        {freeConfirmation && (
          <ConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open) setFreeConfirmation(undefined)
            }}
            title={t('Confirm free group pricing')}
            desc={t(
              'With a multiplier of 0, requests to the groups below are free during the listed offer periods.'
            )}
            confirmText={t('Confirm and save')}
            handleConfirm={() => {
              setFreeConfirmation(undefined)
              save.mutate(freeConfirmation.update)
            }}
          >
            <ul className='max-h-60 space-y-2 overflow-y-auto text-sm'>
              {freeConfirmation.offers.map((offer) => (
                <li
                  key={offer.group}
                  className='flex flex-wrap justify-between gap-2'
                >
                  <span className='font-medium break-all'>{offer.group}</span>
                  <div className='text-muted-foreground flex flex-col text-end tabular-nums'>
                    <span>
                      {offer.hours
                        ? `${offer.hours} · ${offer.timezone}`
                        : t('All day')}
                    </span>
                    {offer.startsAt > 0 && (
                      <span>
                        {t('Offer starts')} {formatTimestamp(offer.startsAt)}
                      </span>
                    )}
                    {offer.endsAt > 0 && (
                      <span>
                        {t('Offer ends')} {formatTimestamp(offer.endsAt)}
                      </span>
                    )}
                    {!offer.startsAt && !offer.endsAt && (
                      <span>{t('No time limit')}</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </ConfirmDialog>
        )}
        {action && (
          <GroupActionDialog
            action={action}
            hasUserRatios={
              action.kind === 'delete' &&
              userRatios?.some((rule) => rule.group === action.current)
            }
            counts={counts.data[action.name]}
            hasSettings={
              savedSettings.has(action.name) ||
              (action.kind === 'delete' && savedSettings.has(action.current))
            }
            onCancel={() => setAction(undefined)}
            onConfirm={confirmAction}
          />
        )}
      </TabsContent>
      <TabsContent value='appearance' keepMounted>
        {appearanceOpened && (
          <GroupDisplayWorkspace options={appearanceOptions} />
        )}
      </TabsContent>
      <TabsContent value='log-colors' keepMounted>
        {logColorsOpened && (
          <LogColorWorkspace
            groups={logColorGroups}
            routingGroups={routingGroups}
          />
        )}
      </TabsContent>
    </Tabs>
  )
}
