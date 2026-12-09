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

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Form } from '@/components/ui/form'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { LogColorWorkspace } from '@/extensions/group-display/log-color-workspace'
import { GroupDisplayWorkspace } from '@/extensions/group-display/workspace'
import {
  GroupRatioForm,
  type GroupFormValues,
} from '@/features/system-settings/models/group-ratio-form'
import { orderGroupNames } from '@/lib/group-order'

import { getGroupPricing, saveGroupPricing, type PricingSnapshot } from './api'
import { PromotionFields } from './promotion-fields'
import { PromotionToggle } from './promotion-toggle'
import { promotionsSchema, type PromotionForm } from './schema'

function pricingValues(snapshot: PricingSnapshot): GroupFormValues {
  return {
    GroupRatio: snapshot.options.GroupRatio,
    GroupDisplayOrder: snapshot.options.GroupDisplayOrder,
    TopupGroupRatio: snapshot.options.TopupGroupRatio,
    UserUsableGroups: snapshot.options.UserUsableGroups,
    GroupGroupRatio: snapshot.options.GroupGroupRatio,
    AutoGroups: snapshot.options.AutoGroups,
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

// A rename is explicit only in the visual editor. Raw JSON delete/add operations
// cannot establish identity and must not silently move another group's offer.
function renameReferences(
  values: GroupFormValues,
  old: string,
  name: string
): Pick<
  GroupFormValues,
  'GroupGroupRatio' | 'GroupSpecialUsableGroup' | 'AutoGroups'
> {
  const ratios = z
    .record(z.string(), z.record(z.string(), z.number()))
    .parse(JSON.parse(values.GroupGroupRatio))
  const special = z
    .record(z.string(), z.record(z.string(), z.string()))
    .parse(JSON.parse(values.GroupSpecialUsableGroup))
  const auto = z.array(z.string()).parse(JSON.parse(values.AutoGroups))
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
  const [renames, setRenames] = useState<Record<string, string>>({})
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
      offers.reset(promotionValues(snapshot))
      setRenames({})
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
          'model-pricing-config',
          'model-pricing-preview',
          'group-display',
        ].map((key) => client.invalidateQueries({ queryKey: [key] }))
      )
      if (Object.keys(renames).length > 0) {
        await client.invalidateQueries({ queryKey: ['logs', 'common'] })
      }
      toast.success(t('Group settings saved'))
    },
  })
  const onRename = (original: string, name: string) => {
    const root =
      Object.entries(renames).find(
        ([, current]) => current === original
      )?.[0] ?? original
    const previous = renames[root] ?? original
    if (previous === name) return true
    const savedBases = JSON.parse(baseline.options.GroupRatio) as Record<
      string,
      number
    >
    if (
      (name !== root && Object.hasOwn(savedBases, name)) ||
      offers
        .getValues('groups')
        .some((group) => group.group === name && group.promotion)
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
        .map((group) =>
          group.group === previous ? { ...group, group: name } : group
        ),
      { shouldDirty: true }
    )
    setExpanded((current) => (current === previous ? name : current))
    if (Object.hasOwn(savedBases, root)) {
      setRenames((current) => {
        const next = { ...current }
        if (name === root) delete next[root]
        else next[root] = name
        return next
      })
    }
    return true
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
            renderFooter: (configuredGroups) => {
              const configured = new Set(configuredGroups)
              const orphaned = groups.filter(
                (group) => group.promotion && !configured.has(group.group)
              )
              if (!orphaned.length) return null
              return (
                <div className='divide-y rounded-md border'>
                  {orphaned.map(({ group }) => (
                    <div key={group}>
                      <div className='flex flex-wrap items-center justify-between gap-3 p-3'>
                        <div className='min-w-0 space-y-1'>
                          <p className='font-mono break-all'>{group}</p>
                          <p className='text-muted-foreground text-xs'>
                            {t('Group no longer configured')}
                          </p>
                        </div>
                        {renderToggle(group)}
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
                await save
                  .mutateAsync({
                    options,
                    baseline: baseline.options,
                    renames,
                    promotions: {
                      ...promotions,
                      groups: promotions.groups.filter(
                        (group) => group.promotion
                      ),
                    },
                  })
                  .catch(() => {})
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
