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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { expect, it, vi } from 'vitest'

import { RechargeFormCard } from '../recharge-form-card'

type RechargeCardFixtureProps = Omit<
  ComponentProps<typeof RechargeFormCard>,
  'topupInfo'
> & {
  topupInfo: NonNullable<ComponentProps<typeof RechargeFormCard>['topupInfo']>
}

function renderRechargeCard(overrides: Partial<RechargeCardFixtureProps> = {}) {
  const props: RechargeCardFixtureProps = {
    topupInfo: {
      enable_online_topup: false,
      enable_stripe_topup: false,
      enable_redemption: true,
      pay_methods: [],
      min_topup: 1,
      stripe_min_topup: 1,
      amount_options: [],
      discount: {},
      redemption_stores: [
        {
          id: 'first',
          name: 'Main store',
          url: 'https://store.example.com/product/1',
          description: '',
        },
      ],
    },
    presetAmounts: [],
    selectedPreset: null,
    onSelectPreset: vi.fn(),
    topupAmount: 1,
    onTopupAmountChange: vi.fn(),
    paymentAmount: 1,
    calculating: false,
    onPaymentMethodSelect: vi.fn(),
    paymentLoading: null,
    redemptionCode: '',
    onRedemptionCodeChange: vi.fn(),
    onRedeem: vi.fn(),
    redeeming: false,
    ...overrides,
  }
  return { ...render(<RechargeFormCard {...props} />), props }
}

it('shows the external store instead of the disabled top-up notice when only code purchases are configured', async () => {
  const user = userEvent.setup()
  renderRechargeCard()

  const purchase = screen.getByRole('link', {
    name: 'Buy now · Main store',
  })
  expect(purchase).toHaveAttribute(
    'href',
    'https://store.example.com/product/1'
  )
  expect(purchase).toHaveAttribute('target', '_blank')
  expect(purchase).toHaveAttribute('rel', 'noopener noreferrer')
  expect(
    screen.queryByText(
      'Online topup is not enabled. Please use redemption code or contact administrator.'
    )
  ).not.toBeInTheDocument()
  expect(
    screen.queryByText('Choose an amount and payment method')
  ).not.toBeInTheDocument()
  expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
  const code = screen.getByRole('textbox', { name: 'Redeem a code' })
  expect(code).toBeVisible()
  await user.tab()
  expect(purchase).toHaveFocus()
  await user.tab()
  expect(code).toHaveFocus()
})

it('loads a store on demand, offers an external link and keeps the purchase session when collapsed', async () => {
  const user = userEvent.setup()
  const { props, rerender } = renderRechargeCard()
  const store = {
    id: 'embedded',
    name: 'Embedded shop',
    description: '',
    url: 'https://shop.example/buy',
    embed_in_wallet: true,
  }
  const topupInfo = {
    ...props.topupInfo,
    redemption_stores: [store, ...(props.topupInfo.redemption_stores ?? [])],
  }
  rerender(<RechargeFormCard {...props} topupInfo={topupInfo} />)
  const buy = screen.getByRole('button', { name: 'Buy now · Embedded shop' })
  expect(buy).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByTitle(store.name)).not.toBeInTheDocument()
  expect(
    screen.getByRole('link', { name: 'Buy now · Main store' })
  ).toBeVisible()
  await user.tab()
  expect(buy).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(buy).toHaveAttribute('aria-expanded', 'true')
  const frame = await screen.findByTitle(store.name)
  expect(frame).toBeVisible()
  expect(frame).toHaveAttribute('src', store.url)
  expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer')
  expect(frame.getAttribute('sandbox')).not.toContain('allow-top-navigation')
  expect(frame).toHaveClass('h-[clamp(20rem,65dvh,48rem)]')
  const external = screen.getByRole('link', { name: 'Open in new tab' })
  expect(external).toHaveAttribute('href', store.url)
  expect(external).toHaveAttribute('target', '_blank')
  expect(external).toHaveAttribute('rel', 'noopener noreferrer')
  await user.click(
    screen.getByRole('button', { name: 'Collapse · Embedded shop' })
  )
  expect(buy).toHaveAttribute('aria-expanded', 'false')
  expect(frame).not.toBeVisible()
  await user.click(buy)
  expect(screen.getByTitle(store.name)).toBe(frame)
  const code = screen.getByRole('textbox', { name: 'Redeem a code' })
  await user.click(code)
  await user.paste('sample-code')
  expect(props.onRedemptionCodeChange).toHaveBeenCalledWith('sample-code')
  rerender(
    <RechargeFormCard
      {...props}
      topupInfo={{ ...topupInfo, enable_redemption: false }}
    />
  )
  expect(frame).not.toBeInTheDocument()
})

it.each(['http://store.example/', `${window.location.origin}/shop`])(
  'uses an external link when the store cannot be embedded at %s',
  (url) => {
    const { props, rerender } = renderRechargeCard()
    const store = {
      id: 'shop',
      name: 'Shop',
      url,
      description: '',
      embed_in_wallet: true,
    }
    rerender(
      <RechargeFormCard
        {...props}
        topupInfo={{ ...props.topupInfo, redemption_stores: [store] }}
      />
    )
    expect(
      screen.getByRole('link', { name: 'Buy now · Shop' })
    ).toHaveAttribute('href', url)
    expect(screen.queryByTitle('Shop')).not.toBeInTheDocument()
  }
)

it('gives a single store the full row with a prominent, full-width mobile purchase action', () => {
  renderRechargeCard()
  const stores = screen.getByRole('region', { name: 'Redemption stores' })
  expect(stores).toHaveClass('grid-cols-1')
  expect(stores).not.toHaveClass('@2xl:grid-cols-2')
  expect(screen.getByRole('heading', { name: 'Main store' })).toBeVisible()
  expect(screen.getByRole('link')).toHaveClass(
    'bg-primary',
    'w-full',
    '@lg/store:w-auto'
  )
  expect(screen.getByText(/After paying on the third-party site/)).toBeVisible()
})

it('wraps long store details without truncating the name or purchase instructions', () => {
  const { props, rerender } = renderRechargeCard()
  const name = 'A'.repeat(80)
  const description = 'B'.repeat(300)
  rerender(
    <RechargeFormCard
      {...props}
      topupInfo={{
        ...props.topupInfo,
        redemption_stores: [
          { id: 'long', name, description, url: 'https://store.example.com' },
        ],
      }}
    />
  )
  expect(screen.getByRole('heading', { name })).toHaveClass('wrap-anywhere')
  expect(screen.getByText(description)).toHaveClass('wrap-anywhere')
  expect(screen.getByRole('link', { name: `Buy now · ${name}` })).toBeVisible()
})

it('keeps code entry and redemption usable when online gateways are disabled', async () => {
  const user = userEvent.setup()
  const { props, rerender } = renderRechargeCard({
    topupLink: 'https://store.example.com',
  })
  const redeem = screen.getByRole('button', { name: 'Redeem' })
  expect(redeem).not.toHaveClass('bg-primary')
  await user.click(screen.getByRole('textbox', { name: 'Redeem a code' }))
  await user.paste('purchased-code')
  expect(props.onRedemptionCodeChange).toHaveBeenCalledWith('purchased-code')
  rerender(<RechargeFormCard {...props} redemptionCode='purchased-code' />)
  expect(redeem).toHaveClass('bg-primary')
  await user.click(redeem)
  expect(props.onRedeem).toHaveBeenCalledOnce()
  rerender(
    <RechargeFormCard {...props} redemptionCode='purchased-code' redeeming />
  )
  expect(redeem).toBeDisabled()
})

it.each([undefined, '', '   ', 'javascript:alert(1)', 'not-a-url'])(
  'retains the fallback notice and code entry when the external store URL is %s',
  (topupLink) => {
    const { props, rerender } = renderRechargeCard({ topupLink })
    rerender(
      <RechargeFormCard
        {...props}
        topupInfo={{ ...props.topupInfo, redemption_stores: [] }}
      />
    )
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(
      screen.getByText(
        'Online topup is not enabled. Please use redemption code or contact administrator.'
      )
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Redeem' })).toBeVisible()
  }
)

it('hides the store and redemption controls while compliance has disabled redemption', () => {
  const { props, rerender } = renderRechargeCard({
    topupLink: 'https://store.example.com',
  })
  rerender(
    <RechargeFormCard
      {...props}
      topupInfo={{ ...props.topupInfo, enable_redemption: false }}
    />
  )
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Redeem' })
  ).not.toBeInTheDocument()
  expect(
    screen.getByText(
      'Redemption codes are disabled until the administrator confirms compliance terms.'
    )
  ).toBeVisible()
})

it('keeps online payment controls alongside the external purchase link when both are configured', () => {
  const { props, rerender } = renderRechargeCard({
    topupLink: 'https://store.example.com',
  })
  rerender(
    <RechargeFormCard
      {...props}
      topupInfo={{
        ...props.topupInfo,
        enable_online_topup: true,
        pay_methods: [{ type: 'alipay', name: 'Alipay' }],
      }}
    />
  )
  expect(screen.getByLabelText('Custom Amount')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Alipay' })).toBeVisible()
  expect(
    screen.getByRole('link', { name: 'Buy now · Main store' })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Redeem' })).toBeVisible()
})

it('keeps a cleared online amount blank until another amount is selected', async () => {
  const user = userEvent.setup()
  const { props, rerender } = renderRechargeCard()
  const topupInfo = { ...props.topupInfo, enable_online_topup: true }
  rerender(<RechargeFormCard {...props} topupInfo={topupInfo} />)
  const amount = screen.getByLabelText('Custom Amount')
  await user.clear(amount)
  expect(props.onTopupAmountChange).toHaveBeenCalledWith(0)
  rerender(
    <RechargeFormCard {...props} topupInfo={topupInfo} topupAmount={0} />
  )
  expect(amount).toHaveValue(null)
  rerender(
    <RechargeFormCard {...props} topupInfo={topupInfo} topupAmount={50} />
  )
  expect(amount).toHaveValue(50)
})

it('hides purchase and redemption actions while the wallet configuration is loading', () => {
  renderRechargeCard({
    topupLink: 'https://store.example.com',
    loading: true,
  })
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Redeem' })
  ).not.toBeInTheDocument()
})

it('shows multiple store cards in configured order and suppresses the legacy link', () => {
  const { props, rerender } = renderRechargeCard({
    topupLink: 'https://legacy.example.com',
  })
  rerender(
    <RechargeFormCard
      {...props}
      topupInfo={{
        ...props.topupInfo,
        redemption_stores: [
          {
            id: 'second',
            name: 'Second store',
            url: 'https://second.example.com',
            description: '',
          },
          ...(props.topupInfo.redemption_stores ?? []),
        ],
      }}
    />
  )
  const links = screen.getAllByRole('link')
  expect(screen.getByRole('region', { name: 'Redemption stores' })).toHaveClass(
    'grid-cols-1',
    '@2xl:grid-cols-2'
  )
  expect(links).toHaveLength(2)
  expect(links[0]).toHaveAccessibleName('Buy now · Second store')
  expect(links[1]).toHaveAccessibleName('Buy now · Main store')
  expect(
    screen.queryByRole('link', { name: 'Get one here' })
  ).not.toBeInTheDocument()
})

it('retains a valid legacy purchase link when the plugin has no visible stores', () => {
  const { props, rerender } = renderRechargeCard({
    topupLink: ' https://legacy.example.com ',
  })
  rerender(
    <RechargeFormCard
      {...props}
      topupInfo={{ ...props.topupInfo, redemption_stores: [] }}
    />
  )
  expect(screen.getByRole('link', { name: 'Get one here' })).toHaveAttribute(
    'href',
    'https://legacy.example.com'
  )
  expect(
    screen.queryByText(
      'Online topup is not enabled. Please use redemption code or contact administrator.'
    )
  ).not.toBeInTheDocument()
})
