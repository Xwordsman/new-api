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
import { QueryClientProvider } from '@tanstack/react-query'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { afterEach, expect, it, vi } from 'vitest'

import { emptyAppearance } from '@/extensions/group-display/types'
import { SettingsPageProvider } from '@/features/system-settings/components/settings-page-context'
import type { GroupFormValues } from '@/features/system-settings/models/group-ratio-form'
import { api } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'

import type { PricingSnapshot, PricingUpdate } from '../api'
import { PromotionToggle } from '../promotion-toggle'
import { promotionSchema } from '../schema'
import { GroupPricingWorkspace } from '../workspace'

const settings: PricingSnapshot = {
  options: {
    GroupRatio: '{"public":0.3,"vip":0.5}',
    GroupDisplayOrder: '["vip","public"]',
    TopupGroupRatio: '{"public":1.1}',
    UserUsableGroups: '{"public":"Public","vip":"VIP"}',
    GroupGroupRatio: '{"public":{"vip":0.4},"member":{"public":0.2}}',
    AutoGroups: '["public","vip"]',
    SmartAuto:
      '{"enabled":true,"groups":["public"],"strategy":"cost","refresh_minutes":5,"window_hours":24,"attempts":5,"allow_fallback":true,"sticky":true,"log_routes":true}',
    MaxTokenAutoGroups: '5',
    DefaultUseAutoGroup: 'false',
    'group_ratio_setting.group_special_usable_group':
      '{"public":{"+:vip":"VIP"},"member":{"+:public":"Public","-:public":"Hidden"}}',
  },
  promotions: { revision: 1, groups: [] },
}
const rule = {
  enabled: true,
  ratio: 0.24,
  label: '',
  starts_at: 0,
  ends_at: 0,
  daily_start: '',
  daily_end: '',
  timezone: 'Asia/Shanghai',
}
afterEach(() => vi.restoreAllMocks())

function Fixture() {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  const form = useForm<GroupFormValues>()
  return (
    <SettingsPageProvider actionsContainer={actions}>
      <div ref={setActions} />
      <GroupPricingWorkspace form={form} />
    </SettingsPageProvider>
  )
}
function renderPricing(data = settings, retired = '') {
  const client = createAppQueryClient()
  client.setDefaultOptions({
    queries: { retry: false, gcTime: 0 },
    mutations: { retry: false },
  })
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path.startsWith('/api/user/')) {
      if (path === '/api/user/23') {
        return {
          data: { success: true, data: { id: 23, username: 'customer' } },
        }
      }
      return { data: { success: false, message: 'User does not exist' } }
    }
    if (path.endsWith('/key-counts')) {
      return {
        data: {
          success: true,
          data: retired ? { [retired]: { total: 8, enabled: 7 } } : {},
        },
      }
    }
    if (path.includes('/group-display/')) {
      return {
        data: {
          success: true,
          data: {
            revision: 17,
            groups: {},
            categories: [],
            log_colors: retired ? { [retired]: '#1a9900' } : {},
          },
        },
      }
    }
    return { data: { success: true, data } }
  })
  const put = vi.spyOn(api, 'put').mockImplementation(async (_path, update) => {
    const payload = update as PricingUpdate
    return {
      data: {
        success: true,
        data: {
          options: payload.options,
          user_names: { 23: 'customer' },
          promotions: {
            ...payload.promotions,
            revision: payload.promotions.revision + 1,
          },
        },
      },
    }
  })
  render(
    <QueryClientProvider client={client}>
      <Fixture />
    </QueryClientProvider>
  )
  return { client, put }
}

it('verifies accounts and saves independent personal ratios alongside group overrides', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing()
  await user.click(
    await screen.findByRole('tab', { name: 'Special ratio rules' })
  )
  const add = screen.getByRole('button', { name: 'Add User' })
  expect(add).toBeDisabled()
  expect(screen.queryByRole('tablist', { name: 'Billing group' })).toBeNull()
  await user.click(screen.getByRole('combobox', { name: 'Add group' }))
  await user.click(await screen.findByRole('option', { name: 'public' }))
  expect(
    screen.getByRole('tab', { name: 'public', selected: true })
  ).toBeVisible()
  expect(screen.getByText('No personal ratios configured')).toBeVisible()
  await user.click(add)
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByText('Billing group · public')).toBeVisible()
  const id = dialog.getByLabelText('User ID')
  const ratio = dialog.getByLabelText('Personal ratio')
  const apply = dialog.getByRole('button', { name: 'Add' })
  fireEvent.change(id, { target: { value: '999' } })
  fireEvent.change(ratio, { target: { value: '0.08' } })
  expect(
    await dialog.findByText('Failed to fetch user information')
  ).toBeVisible()
  expect(apply).toBeDisabled()
  fireEvent.change(id, { target: { value: '23' } })
  fireEvent.change(ratio, { target: { value: '0' } })
  expect(await dialog.findByText('customer')).toBeVisible()
  expect(apply).toBeDisabled()
  fireEvent.change(ratio, { target: { value: '0.08' } })
  await user.click(apply)
  const table = within(screen.getByRole('table', { name: 'Personal ratios' }))
  expect(table.getByText('0.08')).toBeVisible()
  await user.click(add)
  const repeated = within(screen.getByRole('dialog'))
  fireEvent.change(repeated.getByLabelText('User ID'), {
    target: { value: '23' },
  })
  expect(
    repeated.getByText('This user already has a personal ratio for this group.')
  ).toBeVisible()
  await user.click(repeated.getByRole('button', { name: 'Cancel' }))
  await user.click(screen.getByRole('combobox', { name: 'Add group' }))
  expect(screen.queryByRole('option', { name: 'public' })).toBeNull()
  await user.click(await screen.findByRole('option', { name: 'vip' }))
  expect(screen.getByRole('tab', { name: 'vip', selected: true })).toBeVisible()
  expect(screen.queryByRole('combobox', { name: 'Add group' })).toBeNull()
  await user.click(add)
  const vip = within(screen.getByRole('dialog'))
  expect(vip.getByText('Billing group · vip')).toBeVisible()
  fireEvent.change(vip.getByLabelText('User ID'), { target: { value: '23' } })
  fireEvent.change(vip.getByLabelText('Personal ratio'), {
    target: { value: '0.16' },
  })
  expect(await vip.findByText('customer')).toBeVisible()
  await user.click(vip.getByRole('button', { name: 'Add' }))
  expect(screen.getByText('0.16')).toBeVisible()
  await user.click(screen.getByRole('tab', { name: 'public' }))
  const current = within(screen.getByRole('tabpanel', { name: 'public' }))
  await user.click(current.getByRole('button', { name: 'Edit' }))
  const edit = within(screen.getByRole('dialog'))
  expect(edit.getByLabelText('User ID')).toBeDisabled()
  fireEvent.change(edit.getByLabelText('Personal ratio'), {
    target: { value: '0.09' },
  })
  await user.click(edit.getByRole('button', { name: 'Apply' }))
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  const update = put.mock.calls[0][1] as PricingUpdate
  expect(update.promotions.user_ratios).toEqual([
    { user_id: 23, group: 'public', ratio: 0.09 },
    { user_id: 23, group: 'vip', ratio: 0.16 },
  ])
  expect(update.options.GroupGroupRatio).toBe(settings.options.GroupGroupRatio)
  client.clear()
})

it('shows only the selected billing group and deletes only its copy of a shared user', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing({
    ...settings,
    user_names: { 23: 'customer', 8: 'partner' },
    promotions: {
      ...settings.promotions,
      user_ratios: [
        { user_id: 8, group: 'public', ratio: 0.16 },
        { user_id: 23, group: 'vip', ratio: 0.1 },
        { user_id: 8, group: 'vip', ratio: 0.11 },
      ],
    },
  })
  await user.click(
    await screen.findByRole('tab', { name: 'Special ratio rules' })
  )
  const tabs = within(screen.getByRole('tablist', { name: 'Billing group' }))
  const vip = tabs.getByRole('tab', { name: 'vip', selected: true })
  const first = within(screen.getByRole('tabpanel', { name: 'vip' }))
  expect(first.getByText('customer')).toBeVisible()
  expect(first.getByText('0.11')).toBeVisible()
  expect(first.queryByText('0.16')).toBeNull()
  expect(
    first.queryByRole('columnheader', { name: 'Billing group' })
  ).toBeNull()
  await user.click(vip)
  await user.keyboard('{ArrowRight}')
  expect(
    tabs.getByRole('tab', { name: 'public', selected: true })
  ).toHaveFocus()
  const second = within(screen.getByRole('tabpanel', { name: 'public' }))
  expect(second.getByText('0.16')).toBeVisible()
  expect(second.queryByText('customer')).toBeNull()
  await user.click(second.getByRole('button', { name: 'Open menu' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
  expect(vip).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByText('0.11')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  expect(
    (put.mock.calls[0][1] as PricingUpdate).promotions.user_ratios
  ).toEqual([
    { user_id: 23, group: 'vip', ratio: 0.1 },
    { user_id: 8, group: 'vip', ratio: 0.11 },
  ])
  client.clear()
})

it('keeps saved GPT model exceptions and fees when changing another group', async () => {
  const user = userEvent.setup()
  const legacy = {
    group: 'vip',
    mode: 'ultrafast' as const,
    free_fast: true,
    free_ultrafast: false,
    ultrafast_models: ['gpt-6.2-astra'],
    standard_models: ['gpt-old'],
  }
  const { client, put } = renderPricing({
    ...settings,
    promotions: { ...settings.promotions, service_tiers: [legacy] },
  })
  await screen.findByRole('tab', { name: 'Pricing groups' })
  expect(screen.queryByRole('tab', { name: 'GPT acceleration' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  expect(
    (put.mock.calls[0][1] as PricingUpdate).promotions.service_tiers
  ).toEqual([legacy])
  client.clear()
})

it('clears the last personal ratio explicitly', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing({
    ...settings,
    user_names: { 23: 'customer' },
    promotions: {
      ...settings.promotions,
      user_ratios: [{ user_id: 23, group: 'vip', ratio: 0.2 }],
    },
  })
  await user.click(
    await screen.findByRole('tab', { name: 'Special ratio rules' })
  )
  const table = within(screen.getByRole('table', { name: 'Personal ratios' }))
  expect(table.getByText('customer')).toBeVisible()
  await user.click(table.getByRole('button', { name: 'Open menu' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  expect(
    (put.mock.calls[0][1] as PricingUpdate).promotions.user_ratios
  ).toEqual([])
  client.clear()
})

it('opens a full-width offer panel immediately below its pricing row', async () => {
  const user = userEvent.setup()
  const { client } = renderPricing()
  const toggle = await screen.findByRole('button', {
    name: 'Public discount for vip',
  })
  const table = screen.getByRole('table', { name: 'Pricing groups' })
  const row = toggle.closest('tr')
  if (!row) throw new Error('Expected discount control in its pricing row')
  expect(within(row).getByRole('textbox', { name: 'Group name' })).toHaveValue(
    'vip'
  )
  expect(
    screen.queryByRole('region', { name: 'Public discount for vip' })
  ).toBeNull()
  await user.click(toggle)
  const panel = screen.getByRole('region', { name: 'Public discount for vip' })
  expect(row.nextElementSibling).toContainElement(panel)
  expect(panel.closest('td')).toHaveAttribute(
    'colspan',
    String(within(table).getAllByRole('columnheader').length)
  )
  expect(
    screen.queryByRole('heading', { name: 'Public group discounts' })
  ).toBeNull()
  client.clear()
})

it('opens appearance from a visible tab and preserves drafts in both tabs', async () => {
  const user = userEvent.setup()
  const { client } = renderPricing()
  const tab = await screen.findByRole('tab', {
    name: 'API key group appearance',
  })
  const pricingName = screen.getAllByRole('textbox', { name: 'Group name' })[0]
  fireEvent.change(screen.getAllByRole('spinbutton', { name: 'Ratio' })[0], {
    target: { value: '0.7' },
  })
  expect(pricingName).toHaveValue('vip')
  vi.mocked(api.get).mockResolvedValue({
    data: {
      success: true,
      data: {
        revision: 0,
        categories: [
          { id: 'test', name: 'Test category', icon: '', color: '#16a34a' },
        ],
        groups: { vip: { ...emptyAppearance, category: 'test' } },
      },
    },
  })
  await user.click(tab)
  await user.click(
    await screen.findByRole('button', { name: 'Configure group vip' })
  )
  const name = screen.getByRole('textbox', { name: 'Display name' })
  fireEvent.change(name, { target: { value: 'Appearance draft' } })
  expect(
    screen.queryByRole('button', { name: 'Save group settings' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'Pricing and access' }))
  expect(tab).toHaveAttribute('aria-selected', 'false')
  expect(screen.getAllByRole('spinbutton', { name: 'Ratio' })[0]).toHaveValue(
    0.7
  )
  expect(
    screen.getByRole('button', { name: 'Save group settings' })
  ).toBeVisible()
  await user.click(tab)
  expect(name).toHaveValue('Appearance draft')
  expect(tab).toHaveAttribute('aria-selected', 'true')
  client.clear()
})

it('lists configured groups and previews, saves and restores log colors', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing({
    ...settings,
    options: { ...settings.options, TopupGroupRatio: '{"recharge":1.1}' },
  })
  const tab = await screen.findByRole('tab', { name: 'Log group colors' })
  const appearance = {
    revision: 1,
    groups: { vip: { ...emptyAppearance, color: '#334455' } },
    categories: [],
    log_colors: { vip: '#225588', retired: '#778899' },
  }
  vi.mocked(api.get).mockResolvedValue({
    data: { success: true, data: appearance },
  })
  put.mockImplementation(async (_path, data) => ({
    data: { success: true, data: { ...(data as object), revision: 2 } },
  }))
  await user.click(tab)
  const panel = screen.getByRole('tabpanel', { name: 'Log group colors' })
  const inputs = within(panel).getByRole.bind(within(panel))
  const field = await within(panel).findByRole('textbox', {
    name: 'Hex color for vip',
  })
  expect(inputs('textbox', { name: 'Hex color for public' })).toBeVisible()
  expect(inputs('textbox', { name: 'Hex color for recharge' })).toBeVisible()
  const preview = within(panel)
    .getByText('vip')
    .closest<HTMLElement>('[data-slot="status-badge"]')
  expect(preview).toHaveStyle({ color: '#225588' })

  fireEvent.change(field, { target: { value: '#12' } })
  expect(inputs('button', { name: 'Save changes' })).toBeDisabled()
  fireEvent.change(field, { target: { value: '#a23abb' } })
  expect(preview).toHaveStyle({ color: '#a23abb' })
  expect(put).not.toHaveBeenCalled()
  await user.click(inputs('button', { name: 'Save changes' }))
  expect(put).toHaveBeenLastCalledWith(
    '/api/extensions/group-display/admin/settings',
    {
      ...appearance,
      log_colors: { vip: '#a23abb', retired: '#778899' },
    }
  )
  await waitFor(() =>
    expect(inputs('button', { name: 'Save changes' })).toBeDisabled()
  )
  expect(preview).toHaveStyle({ color: '#a23abb' })

  await user.click(inputs('button', { name: 'Restore default color for vip' }))
  expect(field).toHaveValue('')
  expect(preview?.style.color).toBe('')
  expect(preview?.style.getPropertyValue('--log-group-hue')).not.toBe('')
  await user.click(inputs('button', { name: 'Save changes' }))
  expect(put).toHaveBeenLastCalledWith(
    '/api/extensions/group-display/admin/settings',
    {
      ...appearance,
      revision: 2,
      log_colors: { retired: '#778899' },
    }
  )
  await waitFor(() =>
    expect(inputs('button', { name: 'Save changes' })).toBeDisabled()
  )
  client.clear()
})

it('expands only one group and preserves drafts when switching groups or sorting', async () => {
  const user = userEvent.setup()
  const { client } = renderPricing()
  const publicToggle = await screen.findByRole('button', {
    name: 'Public discount for public',
  })
  const vipToggle = screen.getByRole('button', {
    name: 'Public discount for vip',
  })
  await user.click(publicToggle)
  await user.click(
    screen.getByRole('switch', { name: 'Enable public discount' })
  )
  fireEvent.change(
    screen.getByRole('spinbutton', { name: 'Discounted multiplier' }),
    {
      target: { value: '0.18' },
    }
  )
  await user.type(
    screen.getByRole('textbox', { name: 'Offer label' }),
    'Public sale'
  )
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Offer schedule' }),
    'daily'
  )
  await user.click(screen.getByRole('button', { name: 'Add daily period' }))
  fireEvent.change(
    within(
      screen.getByRole('group', { name: 'Daily period 2' })
    ).getByLabelText('Daily start time'),
    { target: { value: '17:00' } }
  )
  fireEvent.change(
    within(
      screen.getByRole('group', { name: 'Daily period 2' })
    ).getByLabelText('Daily end time'),
    { target: { value: '18:00' } }
  )
  await user.click(vipToggle)
  expect(publicToggle).toHaveAttribute('aria-expanded', 'false')
  expect(vipToggle).toHaveAttribute('aria-expanded', 'true')
  expect(
    screen.queryByRole('region', { name: 'Public discount for public' })
  ).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Move public up' }))
  expect(vipToggle).toHaveAttribute('aria-expanded', 'true')
  await user.click(publicToggle)
  expect(vipToggle).toHaveAttribute('aria-expanded', 'false')
  expect(
    within(screen.getByRole('group', { name: 'Daily period 1' })).getByRole(
      'spinbutton',
      { name: 'Discounted multiplier' }
    )
  ).toHaveValue(0.18)
  expect(
    within(
      screen.getByRole('group', { name: 'Daily period 2' })
    ).getByLabelText('Daily start time')
  ).toHaveValue('17:00')
  expect(screen.getByRole('textbox', { name: 'Offer label' })).toHaveValue(
    'Public sale'
  )
  await user.click(screen.getAllByRole('spinbutton', { name: 'Ratio' })[0])
  expect(publicToggle).toHaveAttribute('aria-expanded', 'true')
  client.clear()
})

it('reveals and focuses a filtered invalid offer when saving from the JSON editor', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing({
    ...settings,
    promotions: { revision: 1, groups: [{ group: 'public', promotion: rule }] },
  })
  await user.click(
    await screen.findByRole('button', { name: 'Public discount for public' })
  )
  fireEvent.change(
    screen.getByRole('spinbutton', { name: 'Discounted multiplier' }),
    {
      target: { value: '-1' },
    }
  )
  await user.click(
    screen.getByRole('button', { name: 'Public discount for public' })
  )
  await user.type(
    screen.getByRole('textbox', {
      name: 'Search groups by name or description',
    }),
    'vip'
  )
  await user.click(screen.getByRole('button', { name: 'Switch to JSON' }))
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  const invalidInput = await screen.findByRole('spinbutton', {
    name: 'Discounted multiplier',
  })
  expect(invalidInput).toBeVisible()
  expect(invalidInput).toHaveAttribute('aria-invalid', 'true')
  await waitFor(() => expect(invalidInput).toHaveFocus())
  expect(
    screen.getByRole('textbox', {
      name: 'Search groups by name or description',
    })
  ).toHaveValue('')
  expect(put).not.toHaveBeenCalled()
  client.clear()
})

it('keeps an unconfigured group offer editable without recreating its base price', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing({
    ...settings,
    promotions: {
      revision: 1,
      groups: [{ group: 'retired', promotion: rule }],
    },
  })
  await user.click(
    await screen.findByRole('button', { name: 'Public discount for retired' })
  )
  expect(screen.getByText('Group no longer configured')).toBeVisible()
  await user.click(
    screen.getByRole('switch', { name: 'Enable public discount' })
  )
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  const update = put.mock.calls[0][1] as PricingUpdate
  expect(JSON.parse(update.options.GroupRatio)).toEqual({
    public: 0.3,
    vip: 0.5,
  })
  expect(update.promotions.groups).toEqual([
    { group: 'retired', promotion: { ...rule, enabled: false } },
  ])
  client.clear()
})

it.each([true, false])(
  'lets a new row reuse an old name when the offer is enabled = %s',
  async (enabled) => {
    const user = userEvent.setup()
    const name = '【GPT】Pro速享'
    const { client, put } = renderPricing(
      {
        ...settings,
        promotions: {
          revision: 1,
          groups: [
            { group: name, promotion: { ...rule, enabled } },
            { group: 'vip', promotion: rule },
          ],
        },
      },
      name
    )
    await user.click(await screen.findByRole('button', { name: 'Add group' }))
    const input = screen.getByDisplayValue('group_1')
    await user.clear(input)
    await user.type(input, name)
    await user.tab()
    const dialog = within(await screen.findByRole('alertdialog'))
    expect(dialog.getByText(/8 linked API keys.*7 enabled/)).toBeVisible()
    const keep = dialog.getByRole('checkbox', {
      name: 'Reuse the saved discount, appearance and log color',
    })
    expect(keep).not.toBeChecked()
    if (enabled) await user.click(keep)
    await user.click(dialog.getByRole('button', { name: 'Add group' }))
    expect(screen.getByDisplayValue(name)).toBeVisible()
    expect(screen.queryByText('Group no longer configured')).toBeNull()
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(put).toHaveBeenCalledOnce())
    const update = put.mock.calls[0][1] as PricingUpdate
    expect(update.renames).toEqual({})
    expect(JSON.parse(update.options.GroupRatio)[name]).toBe(1)
    expect(JSON.parse(update.options.UserUsableGroups)).not.toHaveProperty(name)
    expect(update.promotions.groups).toEqual(
      enabled
        ? [
            { group: name, promotion: rule },
            { group: 'vip', promotion: rule },
          ]
        : [{ group: 'vip', promotion: rule }]
    )
    expect(update.display_cleanup).toEqual(
      enabled ? undefined : { revision: 17, groups: [name] }
    )
    client.clear()
  }
)

it('requires an explicit base ratio to restore a group with an old discount', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing(
    {
      ...settings,
      promotions: {
        revision: 1,
        groups: [{ group: 'retired', promotion: rule }],
      },
    },
    'retired'
  )
  await user.click(await screen.findByRole('button', { name: 'Restore group' }))
  const dialog = within(screen.getByRole('alertdialog'))
  const restore = dialog.getByRole('button', { name: 'Restore group' })
  expect(restore).toBeDisabled()
  const ratio = dialog.getByRole('spinbutton', { name: 'Base multiplier' })
  fireEvent.change(ratio, { target: { value: '-1' } })
  expect(restore).toBeDisabled()
  fireEvent.change(ratio, { target: { value: '0.42' } })
  await user.click(restore)
  expect(screen.getByDisplayValue('retired')).toBeVisible()
  expect(put).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  const update = put.mock.calls[0][1] as PricingUpdate
  expect(JSON.parse(update.options.GroupRatio).retired).toBe(0.42)
  expect(JSON.parse(update.options.UserUsableGroups)).not.toHaveProperty(
    'retired'
  )
  expect(update.promotions.groups).toEqual([
    { group: 'retired', promotion: rule },
  ])
  expect(update.display_cleanup).toBeUndefined()
  client.clear()
})

it('allows cancelling and then clearing a leftover log color without creating a group', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing(settings, 'retired')
  await user.click(
    await screen.findByRole('button', { name: 'Delete permanently' })
  )
  await user.keyboard('{Escape}')
  expect(screen.getByText('retired')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Delete permanently' }))
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Delete permanently',
    })
  )
  expect(screen.queryByText('retired')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  const update = put.mock.calls[0][1] as PricingUpdate
  expect(update.options.GroupRatio).toBe(settings.options.GroupRatio)
  expect(update.display_cleanup).toEqual({ revision: 17, groups: ['retired'] })
  client.clear()
})

it.each([true, false])(
  'deletes a pricing row with related cleanup = %s',
  async (cleanup) => {
    const user = userEvent.setup()
    const { client, put } = renderPricing(
      {
        ...settings,
        promotions: {
          revision: 1,
          user_ratios: [{ user_id: 23, group: 'public', ratio: 0.09 }],
          groups: [{ group: 'public', promotion: rule }],
        },
      },
      'public'
    )
    const row = (
      await screen.findByRole('button', { name: 'Public discount for public' })
    ).closest('tr')
    if (!row) throw new Error('Expected a pricing row for public')
    await user.click(within(row).getByRole('button', { name: 'Delete' }))
    const dialog = within(screen.getByRole('alertdialog'))
    expect(dialog.getByText(/8 linked API keys.*7 enabled/)).toBeVisible()
    const clear = dialog.getByRole('checkbox', {
      name: 'Also remove the public discount, appearance and log color',
    })
    expect(clear).toBeChecked()
    if (!cleanup) await user.click(clear)
    await user.click(dialog.getByRole('button', { name: 'Delete group' }))
    expect(Boolean(screen.queryByText('Group no longer configured'))).toBe(
      !cleanup
    )
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(put).toHaveBeenCalledOnce())
    const update = put.mock.calls[0][1] as PricingUpdate
    expect(JSON.parse(update.options.GroupRatio)).toEqual({ vip: 0.5 })
    expect(update.promotions.user_ratios).toEqual([])
    expect(update.promotions.groups).toEqual(
      cleanup ? [] : [{ group: 'public', promotion: rule }]
    )
    expect(update.display_cleanup).toEqual(
      cleanup ? { revision: 17, groups: ['public'] } : undefined
    )
    client.clear()
  }
)

it('keeps a fresh discount when deleting and rebuilding before a failed save and retry', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing(
    {
      ...settings,
      promotions: {
        revision: 1,
        groups: [{ group: 'public', promotion: rule }],
      },
    },
    'public'
  )
  const row = (
    await screen.findByRole('button', { name: 'Public discount for public' })
  ).closest('tr')
  if (!row) throw new Error('Expected a pricing row for public')
  await user.click(within(row).getByRole('button', { name: 'Delete' }))
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Delete group',
    })
  )
  await user.click(screen.getByRole('button', { name: 'Add group' }))
  await user.click(
    screen.getByRole('button', { name: 'Public discount for group_1' })
  )
  await user.click(
    screen.getByRole('switch', { name: 'Enable public discount' })
  )
  fireEvent.change(
    screen.getByRole('spinbutton', { name: 'Discounted multiplier' }),
    { target: { value: '0.13' } }
  )
  const input = screen.getByDisplayValue('group_1')
  await user.clear(input)
  await user.type(input, 'public')
  await user.tab()
  const dialog = within(screen.getByRole('alertdialog'))
  expect(dialog.getByText(/8 linked API keys.*7 enabled/)).toBeVisible()
  expect(dialog.queryByRole('checkbox')).toBeNull()
  await user.click(dialog.getByRole('button', { name: 'Add group' }))
  put.mockResolvedValueOnce({
    data: { success: false, message: 'Save failed.' },
  })
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  await user.click(
    await screen.findByRole('button', { name: 'Save group settings' })
  )
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
  const update = put.mock.calls[1][1] as PricingUpdate
  expect(update).toEqual(put.mock.calls[0][1])
  expect(JSON.parse(update.options.GroupRatio)).toEqual({ vip: 0.5, public: 1 })
  expect(JSON.parse(update.options.UserUsableGroups)).toEqual({ vip: 'VIP' })
  expect(update.display_cleanup).toEqual({ revision: 17, groups: ['public'] })
  expect(update.promotions.groups).toMatchObject([
    { group: 'public', promotion: { enabled: true, ratio: 0.13 } },
  ])
  client.clear()
})

it('disables offer editing during save and collapses an empty panel after success', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing()
  const defaultSave = put.getMockImplementation()
  if (!defaultSave) throw new Error('Expected save fixture')
  let finishSave = () => {}
  const pending = new Promise<void>((resolve) => {
    finishSave = resolve
  })
  put.mockImplementationOnce(async (...args) => {
    await pending
    return defaultSave(...args)
  })
  await user.click(
    await screen.findByRole('button', { name: 'Public discount for public' })
  )
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  expect(
    screen.getByRole('button', { name: 'Public discount for public' })
  ).toBeDisabled()
  expect(
    screen.getByRole('switch', { name: 'Enable public discount' })
  ).toHaveAttribute('aria-disabled', 'true')
  finishSave()
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Save group settings' })
    ).toBeEnabled()
  )
  expect(
    screen.getByRole('button', { name: 'Public discount for public' })
  ).toHaveAttribute('aria-expanded', 'false')
  expect(
    screen.queryByRole('region', { name: 'Public discount for public' })
  ).toBeNull()
  client.clear()
})

it.each([
  { patch: { enabled: false }, status: 'Offer disabled' },
  { patch: {}, status: 'Offer active' },
  { patch: { ratio: 0 }, status: 'Offer active' },
  { patch: { ratio: -1 }, status: 'Invalid offer' },
  {
    patch: { starts_at: Date.parse('2026-11-15T00:00:01Z') / 1000 },
    status: 'Offer scheduled',
  },
  {
    patch: { ends_at: Date.parse('2026-11-15T00:00:00Z') / 1000 },
    status: 'Offer ended',
  },
  {
    patch: { daily_start: '18:00', daily_end: '22:00' },
    status: 'Outside daily hours',
  },
  {
    patch: { daily_start: '22:00', daily_end: '10:00' },
    status: 'Offer active',
  },
  {
    patch: { daily_start: '22:00', daily_end: '08:00' },
    status: 'Outside daily hours',
  },
])('shows $status for the collapsed offer with $patch', ({ patch, status }) => {
  render(
    <PromotionToggle
      group='public'
      promotion={{ ...rule, ...patch }}
      baseRatio={0.3}
      now={Date.parse('2026-11-15T00:00:00Z')}
      expanded={false}
      controls='public-details'
      disabled={false}
      onToggle={() => {}}
    />
  )
  expect(screen.getByText(status)).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Public discount for public' })
  ).toHaveAttribute('aria-expanded', 'false')
})

it('preserves discounted multiplier precision and previews the lower base when pricing changes', () => {
  const props = {
    group: 'public',
    promotion: { ...rule, ratio: 0.12345678 },
    baseRatio: 0.3,
    now: Date.parse('2026-11-15T00:00:00Z'),
    expanded: false,
    controls: 'public-details',
    disabled: false,
    onToggle: () => {},
  }
  const view = render(<PromotionToggle {...props} />)
  expect(screen.getByText('×0.12345678')).toBeVisible()
  view.rerender(<PromotionToggle {...props} baseRatio={0.1} />)
  expect(screen.getByText('×0.1')).toBeVisible()
})

it('confirms a new free offer once, preserves the draft on cancel and reloads zero after saving', async () => {
  const user = userEvent.setup()
  const offer = { ...rule, ends_at: Date.parse('2030-05-08T12:00:00Z') / 1000 }
  const { client, put } = renderPricing({
    ...settings,
    promotions: {
      revision: 1,
      groups: [{ group: 'public', promotion: offer }],
    },
  })
  const toggle = await screen.findByRole('button', {
    name: 'Public discount for public',
  })
  await user.click(toggle)
  const input = screen.getByRole('spinbutton', {
    name: 'Discounted multiplier',
  })
  fireEvent.change(input, { target: { value: '0' } })
  expect(input).toBeValid()
  expect(screen.getByText('×0.3 → ×0')).toBeVisible()
  await user.click(toggle)
  const save = screen.getByRole('button', { name: 'Save group settings' })
  await user.click(save)
  const dialog = within(await screen.findByRole('alertdialog'))
  expect(dialog.getByText(/free during/i)).toBeVisible()
  expect(dialog.getByText('public')).toBeVisible()
  expect(dialog.getByText('All day')).toBeVisible()
  expect(dialog.getByText(/Offer ends.*2030-05/)).toBeVisible()
  expect(dialog.queryByText('vip')).toBeNull()
  await user.click(dialog.getByRole('button', { name: 'Cancel' }))
  expect(put).not.toHaveBeenCalled()
  await user.click(save)
  await user.click(
    await screen.findByRole('button', { name: 'Confirm and save' })
  )
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  expect((put.mock.calls[0][1] as PricingUpdate).promotions.groups).toEqual([
    { group: 'public', promotion: { ...offer, ratio: 0 } },
  ])
  await user.click(
    screen.getByRole('button', { name: 'Public discount for public' })
  )
  expect(
    screen.getByRole('spinbutton', { name: 'Discounted multiplier' })
  ).toHaveValue(0)
  await user.type(screen.getByRole('textbox', { name: 'Offer label' }), 'Sale')
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
  client.clear()
})

it('confirms only the free period when saving a mix of free and paid daily multipliers', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing({
    ...settings,
    promotions: {
      revision: 1,
      groups: [
        { group: 'vip', promotion: { ...rule, enabled: false, ratio: 0 } },
      ],
    },
  })
  await user.click(
    await screen.findByRole('button', { name: 'Public discount for public' })
  )
  await user.click(
    screen.getByRole('switch', { name: 'Enable public discount' })
  )
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Offer schedule' }),
    'daily'
  )
  await user.click(screen.getByRole('button', { name: 'Add daily period' }))
  const second = within(screen.getByRole('group', { name: 'Daily period 2' }))
  fireEvent.change(second.getByLabelText('Daily start time'), {
    target: { value: '22:00' },
  })
  fireEvent.change(second.getByLabelText('Daily end time'), {
    target: { value: '02:00' },
  })
  const input = second.getByRole('spinbutton', {
    name: 'Discounted multiplier',
  })
  fireEvent.change(input, { target: { value: '0' } })
  expect(input).toBeValid()
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  const dialog = within(await screen.findByRole('alertdialog'))
  expect(dialog.getByText('public')).toBeVisible()
  expect(dialog.getByText(/22:00–02:00/)).toBeVisible()
  expect(dialog.getByText('No time limit')).toBeVisible()
  expect(dialog.queryByText(/21:00–22:00/)).toBeNull()
  expect(dialog.queryByText('vip')).toBeNull()
  expect(put).not.toHaveBeenCalled()
  await user.click(dialog.getByRole('button', { name: 'Confirm and save' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  expect(
    (put.mock.calls[0][1] as PricingUpdate).promotions.groups
  ).toContainEqual({
    group: 'public',
    promotion: {
      ...rule,
      ratio: undefined,
      daily_periods: [
        { start: '21:00', end: '22:00', ratio: 0.24 },
        { start: '22:00', end: '02:00', ratio: 0 },
      ],
    },
  })
  client.clear()
})

it('saves distinct daily multipliers together with base pricing while the offer is collapsed', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing()
  const toggle = await screen.findByRole('button', {
    name: 'Public discount for public',
  })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  toggle.focus()
  await user.keyboard('{Enter}')
  await user.click(
    screen.getByRole('switch', { name: 'Enable public discount' })
  )
  expect(
    screen.getByRole('spinbutton', { name: 'Discounted multiplier' })
  ).toHaveValue(0.24)
  await user.type(
    screen.getByRole('textbox', { name: 'Offer label' }),
    'Evening offer'
  )
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Offer schedule' }),
    'daily'
  )
  fireEvent.change(screen.getByLabelText('Daily start time'), {
    target: { value: '18:00' },
  })
  fireEvent.change(screen.getByLabelText('Daily end time'), {
    target: { value: '22:00' },
  })
  fireEvent.change(
    screen.getByRole('spinbutton', { name: 'Discounted multiplier' }),
    { target: { value: '0.01' } }
  )
  await user.click(screen.getByRole('button', { name: 'Add daily period' }))
  const second = within(screen.getByRole('group', { name: 'Daily period 2' }))
  fireEvent.change(second.getByLabelText('Daily start time'), {
    target: { value: '17:00' },
  })
  fireEvent.change(second.getByLabelText('Daily end time'), {
    target: { value: '18:00' },
  })
  fireEvent.change(
    second.getByRole('spinbutton', { name: 'Discounted multiplier' }),
    { target: { value: '0.03' } }
  )
  await user.click(toggle)
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  expect(put).toHaveBeenCalledWith(
    '/api/extensions/group-pricing/admin/settings',
    expect.objectContaining({
      baseline: settings.options,
      renames: {},
      promotions: {
        revision: 1,
        groups: [
          {
            group: 'public',
            promotion: {
              ...rule,
              ratio: undefined,
              label: 'Evening offer',
              daily_periods: [
                { start: '18:00', end: '22:00', ratio: 0.01 },
                { start: '17:00', end: '18:00', ratio: 0.03 },
              ],
            },
          },
        ],
      },
      options: expect.objectContaining({
        GroupRatio: settings.options.GroupRatio,
      }),
    })
  )
  client.clear()
})

it('converts a legacy daily offer and supports removing periods or returning to all-day pricing', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing({
    ...settings,
    promotions: {
      revision: 1,
      groups: [
        {
          group: 'public',
          promotion: { ...rule, daily_start: '21:00', daily_end: '22:00' },
        },
      ],
    },
  })
  await user.click(
    await screen.findByRole('button', { name: 'Public discount for public' })
  )
  expect(screen.getByRole('combobox', { name: 'Offer schedule' })).toHaveValue(
    'daily'
  )
  expect(screen.getByLabelText('Daily start time')).toHaveValue('21:00')
  expect(
    screen.getByRole('spinbutton', { name: 'Discounted multiplier' })
  ).toHaveValue(0.24)
  expect(
    screen.getByRole('button', { name: 'Remove daily period 1' })
  ).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Add daily period' }))
  await user.click(
    screen.getByRole('button', { name: 'Remove daily period 2' })
  )
  expect(screen.getAllByRole('group', { name: /Daily period/ })).toHaveLength(1)
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Offer schedule' }),
    'all-day'
  )
  expect(screen.queryByRole('button', { name: 'Add daily period' })).toBeNull()
  expect(
    screen.getByRole('spinbutton', { name: 'Discounted multiplier' })
  ).toHaveValue(0.24)
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  expect(
    (put.mock.calls[0][1] as PricingUpdate).promotions.groups[0].promotion
  ).toEqual({ ...rule, daily_periods: [] })
  client.clear()
})

it('reveals the conflicting daily period and focuses its input when a collapsed offer is saved', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing({
    ...settings,
    promotions: {
      revision: 1,
      groups: [
        {
          group: 'public',
          promotion: {
            ...rule,
            ratio: undefined,
            daily_periods: [
              { start: '21:00', end: '22:00', ratio: 0.01 },
              { start: '21:30', end: '23:00', ratio: 0.03 },
            ],
          },
        },
      ],
    },
  })
  await user.click(
    await screen.findByRole('button', { name: 'Save group settings' })
  )
  const second = within(
    await screen.findByRole('group', { name: 'Daily period 2' })
  )
  expect(
    second.getByText(
      'Daily periods must not overlap, including overnight periods.'
    )
  ).toBeVisible()
  const start = second.getByLabelText('Daily start time')
  expect(start).toHaveAttribute('aria-invalid', 'true')
  await waitFor(() => expect(start).toHaveFocus())
  expect(put).not.toHaveBeenCalled()
  client.clear()
})

it('disables all daily period controls while saving a scheduled offer', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing({
    ...settings,
    promotions: {
      revision: 1,
      groups: [
        {
          group: 'public',
          promotion: {
            ...rule,
            ratio: undefined,
            daily_periods: [{ start: '21:00', end: '22:00', ratio: 0.01 }],
          },
        },
      ],
    },
  })
  const save = put.getMockImplementation()
  if (!save) throw new Error('Pricing save fixture is missing')
  let finishSave = () => {}
  const pending = new Promise<void>((resolve) => {
    finishSave = resolve
  })
  put.mockImplementationOnce(async (...args) => {
    await pending
    return save(...args)
  })
  await user.click(
    await screen.findByRole('button', { name: 'Public discount for public' })
  )
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  expect(
    screen.getByRole('combobox', { name: 'Offer schedule' })
  ).toBeDisabled()
  expect(
    screen.getByRole('button', { name: 'Add daily period' })
  ).toBeDisabled()
  expect(screen.getByLabelText('Daily start time')).toBeDisabled()
  expect(screen.getByLabelText('Daily end time')).toBeDisabled()
  expect(
    screen.getByRole('spinbutton', { name: 'Discounted multiplier' })
  ).toBeDisabled()
  finishSave()
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Add daily period' })
    ).toBeEnabled()
  )
  client.clear()
})

it.each([
  {
    patch: {},
    now: '2026-11-15T09:30:00Z',
    value: '×0.03',
    status: 'Offer active',
  },
  {
    patch: {},
    now: '2026-11-15T10:00:00Z',
    value: 'From ×0.01',
    status: 'Outside daily hours',
  },
  {
    patch: { starts_at: Date.parse('2026-11-16T00:00:00Z') / 1000 },
    now: '2026-11-15T09:30:00Z',
    value: 'From ×0.01',
    status: 'Offer scheduled',
  },
  {
    patch: { ends_at: Date.parse('2026-11-15T00:00:00Z') / 1000 },
    now: '2026-11-15T09:30:00Z',
    value: 'From ×0.01',
    status: 'Offer ended',
  },
])(
  'shows the current or lowest scheduled multiplier with $status',
  ({ patch, now, value, status }) => {
    render(
      <PromotionToggle
        group='public'
        promotion={{
          ...rule,
          ratio: undefined,
          daily_periods: [
            { start: '17:00', end: '18:00', ratio: 0.03 },
            { start: '21:00', end: '22:00', ratio: 0.01 },
          ],
          ...patch,
        }}
        baseRatio={0.3}
        now={Date.parse(now)}
        expanded={false}
        controls='public-details'
        disabled={false}
        onToggle={() => {}}
      />
    )
    expect(screen.getByText(status)).toBeVisible()
    expect(screen.getByText(value)).toBeVisible()
    expect(screen.getByText(/Daily periods: 2/)).toBeVisible()
  }
)

it('preserves offers and references across repeated visual renames and a JSON editor remount', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing({
    ...settings,
    promotions: {
      revision: 1,
      groups: [{ group: 'public', promotion: rule }],
      user_ratios: [{ user_id: 23, group: 'public', ratio: 0.09 }],
    },
  })
  const input = (
    await screen.findAllByRole<HTMLInputElement>('textbox', {
      name: 'Group name',
    })
  ).find((field) => field.value === 'public')
  if (!input) throw new Error('Expected public group name input')
  await user.clear(input)
  await user.type(input, 'gpt-1')
  await user.tab()
  expect(
    screen.getByRole('button', { name: 'Public discount for gpt-1' })
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Switch to JSON' }))
  expect(
    screen.getByRole('textbox', { name: 'Inter-group overrides' })
  ).toHaveValue(
    JSON.stringify({ 'gpt-1': { vip: 0.4 }, member: { 'gpt-1': 0.2 } })
  )
  await user.click(screen.getByRole('button', { name: 'Switch to Visual' }))
  const renamed = screen
    .getAllByRole<HTMLInputElement>('textbox', { name: 'Group name' })
    .find((field) => field.value === 'gpt-1')
  if (!renamed) throw new Error('Expected gpt-1 group name input')
  await user.clear(renamed)
  await user.type(renamed, 'gpt')
  await user.tab()
  await user.click(screen.getByRole('button', { name: 'Move gpt up' }))
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  const update = put.mock.calls[0][1] as PricingUpdate
  expect(update.renames).toEqual({ public: 'gpt' })
  expect(update.promotions.user_ratios).toEqual([
    { user_id: 23, group: 'gpt', ratio: 0.09 },
  ])
  expect(JSON.parse(update.options.GroupRatio)).toEqual({ gpt: 0.3, vip: 0.5 })
  expect(JSON.parse(update.options.TopupGroupRatio)).toEqual({ gpt: 1.1 })
  expect(JSON.parse(update.options.GroupDisplayOrder)).toEqual(['gpt', 'vip'])
  expect(JSON.parse(update.options.AutoGroups)).toEqual(['gpt', 'vip'])
  expect(JSON.parse(update.options.SmartAuto).groups).toEqual(['gpt'])
  expect(JSON.parse(update.options.GroupGroupRatio)).toEqual({
    gpt: { vip: 0.4 },
    member: { gpt: 0.2 },
  })
  expect(
    JSON.parse(update.options['group_ratio_setting.group_special_usable_group'])
  ).toEqual({
    gpt: { '+:vip': 'VIP' },
    member: { '+:gpt': 'Public', '-:gpt': 'Hidden' },
  })
  expect(update.promotions.groups).toEqual([{ group: 'gpt', promotion: rule }])
  client.clear()
})

it('expands invalid offers with accessible feedback and retains drafts after a rejected save', async () => {
  const user = userEvent.setup()
  const { client, put } = renderPricing({
    ...settings,
    promotions: { revision: 1, groups: [{ group: 'public', promotion: rule }] },
  })
  const toggle = await screen.findByRole('button', {
    name: 'Public discount for public',
  })
  await user.click(toggle)
  let input = screen.getByRole('spinbutton', {
    name: 'Discounted multiplier',
  })
  fireEvent.change(input, { target: { value: '' } })
  await user.click(toggle)
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  expect(
    await screen.findByText('Must be greater than or equal to 0')
  ).toBeVisible()
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  input = screen.getByRole('spinbutton', { name: 'Discounted multiplier' })
  expect(input).toHaveAttribute('aria-invalid', 'true')
  expect(input).toHaveAccessibleDescription(
    /Must be greater than or equal to 0/
  )
  expect(put).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: '0.12' } })
  put.mockResolvedValueOnce({
    data: {
      success: false,
      message: 'Group pricing changed. Reload before saving.',
    },
  })
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Save group settings' })
    ).toBeEnabled()
  )
  expect(input).toHaveValue(0.12)
  await user.click(screen.getByRole('button', { name: 'Save group settings' }))
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
  expect((put.mock.calls[1][1] as PricingUpdate).promotions).toEqual({
    revision: 1,
    groups: [{ group: 'public', promotion: { ...rule, ratio: 0.12 } }],
  })
  client.clear()
})

it('reverts renames with invalid related JSON and safely returns to the visual editor', async () => {
  const user = userEvent.setup()
  const { client } = renderPricing({
    ...settings,
    promotions: { revision: 1, groups: [{ group: 'public', promotion: rule }] },
  })
  await user.click(
    await screen.findByRole('button', { name: 'Switch to JSON' })
  )
  fireEvent.input(
    screen.getByRole('textbox', { name: 'Inter-group overrides' }),
    { target: { value: '[null]' } }
  )
  await user.click(screen.getByRole('button', { name: 'Switch to Visual' }))
  const name = screen
    .getAllByRole<HTMLInputElement>('textbox', { name: 'Group name' })
    .find((field) => field.value === 'public')
  if (!name) throw new Error('Expected public group name input')
  await user.clear(name)
  await user.type(name, 'gpt')
  await user.tab()
  expect(name).toHaveValue('public')
  expect(
    screen.getByRole('button', { name: 'Public discount for public' })
  ).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Public discount for gpt' })
  ).toBeNull()
  client.clear()
})

it('blocks editing while loading and offers retry after a settings load failure', async () => {
  const client = createAppQueryClient()
  client.setDefaultOptions({ queries: { retry: false, gcTime: 0 } })
  let reject: (reason: Error) => void = () => {}
  vi.spyOn(api, 'get')
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        })
    )
    .mockImplementation(async (path) => ({
      data: {
        success: true,
        data: path.includes('/group-display/')
          ? { revision: 0, groups: {}, categories: [] }
          : settings,
      },
    }))
  render(
    <QueryClientProvider client={client}>
      <Fixture />
    </QueryClientProvider>
  )
  expect(
    screen.queryByRole('button', { name: 'Save group settings' })
  ).toBeNull()
  reject(new Error('Offline'))
  await userEvent
    .setup()
    .click(await screen.findByRole('button', { name: 'Retry' }))
  expect(
    await screen.findByRole('button', { name: 'Save group settings' })
  ).toBeEnabled()
  client.clear()
})

it.each([
  { patch: { ratio: -1 }, message: 'Must be greater than or equal to 0' },
  {
    patch: { starts_at: 200, ends_at: 100 },
    message: 'Offer end must be after its start.',
  },
  { patch: { daily_start: '25:00' }, message: 'Use HH:mm for daily times.' },
  {
    patch: { daily_start: '18:00' },
    message: 'Enter both daily times and use different start and end times.',
  },
  {
    patch: { daily_start: '18:00', daily_end: '18:00' },
    message: 'Enter both daily times and use different start and end times.',
  },
  {
    patch: { timezone: 'not/a-timezone' },
    message: 'Enter a valid IANA time zone.',
  },
  {
    patch: { ratio: undefined },
    message: 'Must be greater than or equal to 0',
  },
  {
    patch: { daily_periods: [{ start: '21:00', end: '22:00', ratio: -1 }] },
    message: 'Must be greater than or equal to 0',
  },
  {
    patch: { daily_periods: [{ start: '21:00', end: '21:00', ratio: 0.01 }] },
    message: 'Enter both daily times and use different start and end times.',
  },
  {
    patch: {
      daily_periods: [
        { start: '22:00', end: '02:00', ratio: 0.01 },
        { start: '01:00', end: '03:00', ratio: 0.03 },
      ],
    },
    message: 'Daily periods must not overlap, including overnight periods.',
  },
  {
    patch: {
      daily_periods: Array.from({ length: 49 }, () => ({
        start: '21:00',
        end: '22:00',
        ratio: 0.01,
      })),
    },
    message: 'Use no more than 48 daily periods.',
  },
])('rejects invalid public offer $patch', ({ patch, message }) => {
  const result = promotionSchema.safeParse({ ...rule, ...patch })
  expect(result.success).toBe(false)
  if (!result.success) {
    expect(result.error.issues.map((issue) => issue.message)).toContain(message)
  }
})

it('accepts adjacent overnight periods with independent final multipliers', () => {
  const result = promotionSchema.safeParse({
    ...rule,
    ratio: undefined,
    daily_periods: [
      { start: '22:00', end: '02:00', ratio: 0.01 },
      { start: '02:00', end: '03:00', ratio: 0.03 },
    ],
  })
  expect(result.success).toBe(true)
})
