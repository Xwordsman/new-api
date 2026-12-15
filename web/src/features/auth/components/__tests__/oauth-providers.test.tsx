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
import { readFileSync } from 'node:fs'

import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import type { CustomOAuthProviderInfo, SystemStatus } from '../../types'
import { OAuthProviders } from '../oauth-providers'

const customProvider: CustomOAuthProviderInfo = {
  id: 7,
  name: '妖火',
  slug: 'yaohuo',
  icon: 'Sub2API',
  client_id: 'public-client',
  authorization_endpoint: 'https://auth.example/authorize',
  scopes: 'openid',
}

const status: SystemStatus = {
  register_enabled: true,
  github_oauth: true,
  custom_oauth_providers: [customProvider],
  oauth_signup_rewards: { 'custom:7': '1', 'builtin:github_id': '0.000002' },
}

afterEach(() => vi.restoreAllMocks())

test('shows provider icons, short names and exact per-provider USD signup rewards', () => {
  render(<OAuthProviders status={status} layout='grid' />)
  const custom = screen.getByRole('button', { name: 'Continue with 妖火' })
  expect(within(custom).getByText('妖火')).toBeVisible()
  expect(custom.querySelector('svg')).toBeInTheDocument()
  expect(within(custom).getByText('+$1')).toBeVisible()
  expect(custom).toHaveAccessibleDescription(/New user signup reward: \$1/)
  expect(
    within(
      screen.getByRole('button', { name: 'Continue with GitHub' })
    ).getByText('+$0.000002')
  ).toBeVisible()
  expect(
    screen.getByText(
      'Signup rewards are for new users only and are subject to risk review.'
    )
  ).toBeVisible()
})

test.each([false, undefined])(
  'hides rewards when registration availability is %s',
  (register_enabled) => {
    render(
      <OAuthProviders status={{ ...status, register_enabled }} layout='grid' />
    )
    expect(
      screen.getByRole('button', { name: 'Continue with 妖火' })
    ).toBeVisible()
    expect(screen.queryByText(/^\+\$/)).not.toBeInTheDocument()
  }
)

test('ignores invalid rewards and never advertises signup rewards for Telegram', () => {
  render(
    <OAuthProviders
      status={{
        ...status,
        telegram_oauth: true,
        oauth_signup_rewards: {
          'custom:7': '-1',
          'builtin:github_id': 'NaN',
          'builtin:telegram_id': '1',
        },
      }}
      layout='grid'
    />
  )
  expect(
    screen.getByRole('button', { name: 'Continue with Telegram' })
  ).toBeVisible()
  expect(screen.queryByText(/^\+\$/)).not.toBeInTheDocument()
})

test('keeps OAuth disabled before consent and starts the server flow after keyboard activation', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: 'one-time-state' } })
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true } })
  const open = vi.spyOn(window, 'open').mockImplementation(() => null)
  const user = userEvent.setup()
  const view = render(<OAuthProviders status={status} layout='grid' disabled />)
  const custom = screen.getByRole('button', { name: 'Continue with 妖火' })
  expect(custom).toBeDisabled()
  await user.click(custom)
  expect(post).not.toHaveBeenCalled()
  view.rerender(<OAuthProviders status={status} layout='grid' />)
  custom.focus()
  await user.keyboard('{Enter}')
  expect(post).toHaveBeenCalledWith(
    '/api/oauth/state',
    expect.objectContaining({ provider: 'yaohuo', intent: 'login' }),
    expect.anything()
  )
  expect(open).toHaveBeenCalledWith(
    expect.stringContaining('state=one-time-state'),
    '_self'
  )
})

test('uses the canonical callback supplied by the server when signing in from another origin', async () => {
  const url = new URL(customProvider.authorization_endpoint)
  url.searchParams.set('state', 'login-state')
  url.searchParams.set('redirect_uri', 'https://main.example/oauth/yaohuo')
  url.searchParams.set('code_challenge', 'server-challenge')
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { flow_token: 'login-state', authorization_url: url.toString() },
    },
  })
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true } })
  const open = vi.spyOn(window, 'open').mockImplementation(() => null)
  const user = userEvent.setup()
  render(<OAuthProviders status={status} layout='grid' />)
  await user.click(screen.getByRole('button', { name: 'Continue with 妖火' }))
  expect(open).toHaveBeenCalledWith(url.toString(), '_self')
})

test('wraps compact cards and long names without stretching a single provider across the form', () => {
  const css = readFileSync('src/styles/auth.css', 'utf8')
  const style = document.createElement('style')
  style.textContent = css
  document.head.append(style)
  try {
    const name = 'A very long provider name '.repeat(5)
    render(
      <div className='auth-page'>
        <OAuthProviders
          status={{
            custom_oauth_providers: [{ ...customProvider, name, icon: '' }],
          }}
          layout='grid'
        />
      </div>
    )
    const button = screen.getByRole('button', {
      name: `Continue with ${name.trim()}`,
    })
    const row = button.parentElement
    if (!row) throw new Error('Expected provider cards in a wrapping row')
    expect(getComputedStyle(row).display).toBe('flex')
    expect(getComputedStyle(row).flexWrap).toBe('wrap')
    expect(getComputedStyle(button).width).toBe('auto')
    expect(getComputedStyle(button).maxWidth).toBe('100%')
    expect(
      getComputedStyle(within(button).getByText(name.trim())).overflowWrap
    ).toBe('anywhere')
  } finally {
    style.remove()
  }
})

test('gives short provider cards a wider footprint, bold names and theme-colored rewards', () => {
  const style = document.createElement('style')
  style.textContent = readFileSync('src/styles/auth.css', 'utf8')
  document.head.append(style)
  try {
    render(
      <div className='auth-page'>
        <OAuthProviders status={status} layout='grid' />
      </div>
    )
    const button = screen.getByRole('button', { name: 'Continue with 妖火' })
    expect(getComputedStyle(button).minWidth).toBe('128px')
    expect(getComputedStyle(within(button).getByText('妖火')).fontWeight).toBe(
      '600'
    )
    const reward = getComputedStyle(within(button).getByText('+$1'))
    expect(reward.backgroundColor).toBe('var(--primary)')
    expect(reward.color).toBe('var(--primary-foreground)')
  } finally {
    style.remove()
  }
})
