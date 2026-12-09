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
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { useMemo } from 'react'
import { I18nextProvider } from 'react-i18next'
import { expect, test, vi } from 'vitest'

import en from '@/i18n/locales/en.json'
import zh from '@/i18n/locales/zh.json'

import { usageLogSchema, type UsageLog } from '../../data/schema'
import { useCommonLogsColumns } from '../columns/common-logs-columns'
import { CommonLogMobileCard } from '../common-log-mobile-card'
import { UsageLogsProvider } from '../usage-logs-provider'

vi.mock('@lobehub/icons', () => ({}))

function ModelLog(props: { log: UsageLog; mobile: boolean }) {
  const data = useMemo(() => [props.log], [props.log])
  const table = useReactTable({
    data,
    columns: useCommonLogsColumns(false, false),
    getCoreRowModel: getCoreRowModel(),
  })
  const cell = table
    .getRowModel()
    .rows[0].getAllCells()
    .find((entry) => entry.column.id === 'model_name')
  if (!cell) throw new Error('The log must have a model column')

  return props.mobile ? (
    <CommonLogMobileCard
      log={props.log}
      cells={new Map([['model_name', cell]])}
      isAdmin={false}
    />
  ) : (
    flexRender(cell.column.columnDef.cell, cell.getContext())
  )
}

async function renderModelLog(mobile: boolean, effort: unknown) {
  const i18n = createInstance()
  await i18n.init({
    lng: 'en',
    resources: { en, zh },
    interpolation: { escapeValue: false },
  })
  const log = usageLogSchema.parse({
    id: 1,
    user_id: 1,
    created_at: 1,
    type: 2,
    content: '',
    model_name: 'gpt-6.2-sol',
    other: JSON.stringify({ reasoning_effort: effort }),
  })
  render(
    <I18nextProvider i18n={i18n}>
      <UsageLogsProvider>
        <ModelLog log={log} mobile={mobile} />
      </UsageLogsProvider>
    </I18nextProvider>
  )
  return i18n
}

test.each([
  { mobile: false, effort: 'xhigh' },
  { mobile: true, effort: 'xhigh' },
  { mobile: false, effort: 'custom-tier' },
  { mobile: true, effort: 'custom-tier' },
  { mobile: false, effort: undefined },
  { mobile: true, effort: undefined },
])(
  'omits the $effort tier from the model name with mobile=$mobile',
  async ({ mobile, effort }) => {
    await renderModelLog(mobile, effort)
    expect(screen.getByText('gpt-6.2-sol')).toBeVisible()
    expect(screen.queryByText(/^(xhigh|custom-tier)$/)).not.toBeInTheDocument()
    expect(screen.queryByTitle(/Reasoning effort:/)).not.toBeInTheDocument()
  }
)

test('copies only the model name when a mobile request has a recorded effort', async () => {
  const user = userEvent.setup()
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  await renderModelLog(true, 'max')
  await user.click(screen.getByRole('button', { name: 'Model: gpt-6.2-sol' }))
  expect(copy).toHaveBeenCalledWith('gpt-6.2-sol')
  expect(screen.queryByText('max')).not.toBeInTheDocument()
})
