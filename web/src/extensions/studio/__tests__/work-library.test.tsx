import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/http-client'
import { useAuthStore } from '@/stores/auth-store'

import { studioKey, type Work } from '../api'
import { WorkLibrary } from '../work-library'

const originalAdapter = api.defaults.adapter

afterEach(() => {
  api.defaults.adapter = originalAdapter
  useAuthStore.getState().auth.reset()
})

test('makes a queued video removable when it fails while the work library is open', async () => {
  const queued: Work = {
    id: 'video-work',
    kind: 'video',
    source: 'video',
    status: 'queued',
    prompt: 'Animate a paper boat',
    group: 'default',
    model: 'video-model',
    created_at: 1,
  }
  let archived = queued
  api.defaults.adapter = async (config) => {
    let data: unknown
    if (config.url?.endsWith('/works')) data = { items: [queued], more: false }
    else if (config.url?.endsWith('/queue')) data = { enabled: false }
    else if (config.url?.endsWith('/archive')) data = archived
    else if (config.url?.endsWith('/works/video-work')) data = queued
    else throw new Error(`Unexpected endpoint ${config.url}`)
    return {
      config,
      data: { success: true, data },
      headers: {},
      status: 200,
      statusText: 'OK',
    }
  }
  const expires = Math.floor(Date.now() / 1000) + 3600
  useAuthStore.getState().auth.setBundle({
    user: { id: 1, username: 'alice', role: 1 },
    access_token: 'studio-test-token',
    token_type: 'Bearer',
    access_expires_at: expires,
    session: {
      sid: 'studio-test-session',
      current: true,
      login_method: 'test',
      ip: '',
      user_agent: '',
      created_at: 1,
      last_active_at: 1,
      expires_at: expires,
    },
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <TooltipProvider>
          <WorkLibrary
            navigation={null}
            remix={vi.fn()}
            openImage={vi.fn()}
            imageActions={{ reference: vi.fn(), video: vi.fn() }}
          />
        </TooltipProvider>
      ),
    }),
    history: createMemoryHistory(),
  })
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  try {
    const remove = await screen.findByRole('button', { name: 'Delete work' })
    expect(remove).toBeDisabled()

    archived = { ...queued, status: 'failed' }
    await client.refetchQueries(
      { queryKey: [...studioKey, 'work', queued.id], exact: true },
      { throwOnError: true }
    )

    expect(await screen.findByText('Generation failed')).toBeVisible()
    await waitFor(() => expect(remove).toBeEnabled())
  } finally {
    view.unmount()
    client.clear()
  }
})
