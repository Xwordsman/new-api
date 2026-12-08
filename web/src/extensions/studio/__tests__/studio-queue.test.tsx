import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import { AxiosError, type AxiosAdapter } from 'axios'
import { toast } from 'sonner'
import { afterEach, expect, test, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/http-client'
import { createAppQueryClient } from '@/lib/query-client'
import { useAuthStore } from '@/stores/auth-store'

import PromptCodex from '../prompt-codex'
import TemplateLibrary from '../template-library'

const originalAdapter = api.defaults.adapter

afterEach(() => {
  api.defaults.adapter = originalAdapter
  useAuthStore.getState().auth.reset()
})

function renderResource(adapter: AxiosAdapter, resource = 'prompt codex') {
  api.defaults.adapter = adapter
  useAuthStore.getState().auth.setUser({ id: 1, username: 'alice', role: 1 })
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <TooltipProvider>
          {resource === 'template library' ? (
            <TemplateLibrary
              active
              onApply={vi.fn()}
              onReferences={vi.fn()}
              referenceLimit={0}
            />
          ) : (
            <PromptCodex active onUse={vi.fn()} />
          )}
        </TooltipProvider>
      ),
    }),
    history: createMemoryHistory(),
  })
  render(
    <QueryClientProvider client={createAppQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

test('shows unavailable queue status inline without a toast when the API route is missing', async () => {
  const message = 'Invalid URL (GET /api/extensions/studio/queue)'
  const notify = vi.spyOn(toast, 'error')
  renderResource(async (config) => {
    throw new AxiosError(message, 'ERR_BAD_REQUEST', config, undefined, {
      data: { error: { message } },
      status: 404,
      statusText: 'Not Found',
      headers: {},
      config,
    })
  })

  expect(await screen.findByText('Queue status unavailable')).toBeVisible()
  expect(notify).not.toHaveBeenCalled()
})

test.each(['prompt codex', 'template library'])(
  'shows the queue counts on the %s page',
  async (resource) => {
    renderResource(
      async (config) => ({
        data: {
          success: true,
          data: { enabled: true, running: 2, queued: 1, user_limit: 4 },
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }),
      resource
    )

    const counts = await screen.findByText('Running 2 · Queued 1 / Limit 4')
    expect(screen.getByRole('status')).toContainElement(counts)
  }
)
