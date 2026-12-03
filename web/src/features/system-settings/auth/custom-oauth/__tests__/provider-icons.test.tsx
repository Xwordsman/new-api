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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { ProviderFormDialog } from '../components/provider-form-dialog'
import { ProviderTable } from '../components/provider-table'
import { customOAuthFormSchema } from '../types'

const provider = {
  id: 7,
  ...customOAuthFormSchema.parse({
    name: '妖火',
    slug: 'yaohuo',
    icon: '',
    client_id: 'public-client',
    authorization_endpoint: 'https://auth.example/authorize',
    token_endpoint: 'https://auth.example/token',
    user_info_endpoint: 'https://auth.example/userinfo',
    user_id_field: 'id',
  }),
}

test('searches and previews an OAuth icon, saves the selection and can clear it', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const onOpenChange = vi.fn()
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  const user = userEvent.setup()
  const view = render(
    <QueryClientProvider client={client}>
      <ProviderFormDialog
        open
        onOpenChange={onOpenChange}
        provider={provider}
        serverAddress='https://gateway.example'
      />
    </QueryClientProvider>
  )

  const icon = await screen.findByRole('combobox', { name: 'Icon' })
  await user.click(icon)
  await user.type(icon, 'Sub2API')
  const option = screen.getByRole('option', { name: 'Sub2API' })
  expect(option.querySelector('svg')).toBeInTheDocument()
  await user.keyboard('{ArrowDown}{Enter}')
  expect(icon).toHaveValue('Sub2API')
  expect(
    screen.getByRole('img', { name: 'Effective icon' }).querySelector('svg')
  ).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Update Provider' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/custom-oauth-provider/7',
      expect.objectContaining({ icon: 'Sub2API', name: '妖火' })
    )
  )
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))

  await user.click(screen.getByRole('button', { name: 'Clear' }))
  expect(icon).toHaveValue('')
  expect(screen.getByRole('img', { name: 'Effective icon' })).toHaveTextContent(
    '妖'
  )
  view.unmount()
  client.clear()
})

test('shows the configured icon in the OAuth provider table instead of its identifier', () => {
  const client = new QueryClient()
  const view = render(
    <QueryClientProvider client={client}>
      <ProviderTable
        providers={[{ ...provider, icon: 'Sub2API' }]}
        onEdit={vi.fn()}
        onCreate={vi.fn()}
      />
    </QueryClientProvider>
  )
  const row = screen.getByRole('row', { name: /妖火/ })
  const iconCell = within(row).getAllByRole('cell')[0]
  expect(iconCell.querySelector('svg')).toBeInTheDocument()
  expect(within(row).queryByText('Sub2API')).not.toBeInTheDocument()
  view.unmount()
  client.clear()
})
