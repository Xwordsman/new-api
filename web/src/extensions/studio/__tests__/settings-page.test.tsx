import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { StudioSettingsPage } from '../settings-page'

test('selects a site model without entering generation parameters and preserves existing profiles', async () => {
  const existing = {
    model: 'offline-image',
    kind: 'image',
    sizes: ['1024x1024'],
    max_images: 2,
  } as const
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/extensions/studio/settings') {
      return {
        data: {
          success: true,
          data: { enabled: false, profiles: [existing], templates: [] },
        },
      }
    }
    if (url === '/api/channel/models_enabled') {
      return { data: { success: true, data: ['gpt-image-2', 'gpt-4o-mini'] } }
    }
    throw new Error(`Unexpected request: ${url}`)
  })
  const save = vi
    .spyOn(api, 'put')
    .mockImplementation(async (_url, settings) => ({
      data: { success: true, data: settings },
    }))
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <StudioSettingsPage />
    </QueryClientProvider>
  )
  const addModel = await screen.findByRole('button', { name: 'Add model' })
  await waitFor(() => expect(addModel).toBeEnabled())
  await user.click(addModel)
  const saveButton = screen.getByRole('button', { name: 'Save changes' })
  const [, picker] = screen.getAllByRole('combobox', { name: 'Model name' })
  await user.type(picker, 'not-on-site')
  expect(await screen.findByText('No model found.')).toBeVisible()
  expect(saveButton).toBeDisabled()
  await user.clear(picker)
  await user.type(picker, 'image-2')
  await user.click(await screen.findByRole('option', { name: 'gpt-image-2' }))
  expect(screen.queryByText('Supported sizes')).not.toBeInTheDocument()
  expect(screen.queryByText('Supported qualities')).not.toBeInTheDocument()
  await user.click(saveButton)

  await waitFor(() =>
    expect(save).toHaveBeenCalledWith('/api/extensions/studio/settings', {
      enabled: false,
      profiles: [
        existing,
        { model: 'gpt-image-2', kind: 'image', automatic: true },
      ],
      templates: [],
    })
  )
})
