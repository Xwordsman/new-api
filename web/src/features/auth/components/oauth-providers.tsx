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
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  IconDiscord,
  IconGithub,
  IconLinuxDo,
  IconTelegram,
  IconWeChat,
} from '@/assets/brand-icons'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatUSDAmount } from '@/lib/currency'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import { useOAuthLogin } from '../hooks/use-oauth-login'
import type { SystemStatus } from '../types'

type OAuthProvidersProps = {
  status: SystemStatus | null
  disabled?: boolean
  className?: string
  onWeChatLogin?: () => void
  isWeChatLoading?: boolean
  redirectTo?: string
  layout?: 'stack' | 'grid'
  showDivider?: boolean
}

type ProviderButton = {
  key: string
  name: string
  rewardKey?: string
  label: string
  onClick: () => void
  icon?: ReactNode
  disabled?: boolean
}

export function OAuthProviders({
  status,
  disabled = false,
  className,
  onWeChatLogin,
  isWeChatLoading = false,
  redirectTo,
  layout = 'stack',
  showDivider = true,
}: OAuthProvidersProps) {
  const { t, i18n } = useTranslation()
  const rewardsId = useId()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const rewards =
    status?.register_enabled === true && status.oauth_register_enabled !== false
      ? status.oauth_signup_rewards
      : undefined
  const {
    isLoading,
    githubButtonText,
    githubButtonDisabled,
    handleGitHubLogin,
    handleDiscordLogin,
    handleOIDCLogin,
    handleLinuxDOLogin,
    handleTelegramLogin,
    handleCustomOAuthLogin,
  } = useOAuthLogin(status, redirectTo)

  const providerButtons: ProviderButton[] = []

  if (status?.wechat_login && onWeChatLogin) {
    providerButtons.push({
      key: 'wechat',
      name: t('WeChat'),
      rewardKey: 'builtin:wechat_id',
      label: t('Continue with WeChat'),
      onClick: onWeChatLogin,
      icon: <IconWeChat className='h-4 w-4' />,
      disabled: isWeChatLoading,
    })
  }

  if (status?.github_oauth) {
    providerButtons.push({
      key: 'github',
      name: 'GitHub',
      rewardKey: 'builtin:github_id',
      label: githubButtonText || t('Continue with GitHub'),
      onClick: handleGitHubLogin,
      icon: <IconGithub className='h-4 w-4' />,
      disabled: githubButtonDisabled,
    })
  }

  if (status?.discord_oauth) {
    providerButtons.push({
      key: 'discord',
      name: 'Discord',
      rewardKey: 'builtin:discord_id',
      label: t('Continue with Discord'),
      onClick: handleDiscordLogin,
      icon: <IconDiscord className='h-4 w-4' />,
    })
  }

  if (status?.oidc_enabled) {
    const oidcDisplayName = status.oidc_display_name?.trim() || 'OIDC'
    providerButtons.push({
      key: 'oidc',
      name: oidcDisplayName,
      rewardKey: 'builtin:oidc_id',
      label: t('Continue with {{name}}', {
        name: oidcDisplayName,
      }),
      onClick: handleOIDCLogin,
      icon: getLobeIcon(oidcDisplayName, 20),
    })
  }

  if (status?.linuxdo_oauth) {
    providerButtons.push({
      key: 'linuxdo',
      name: 'LinuxDO',
      rewardKey: 'builtin:linux_do_id',
      label: t('Continue with LinuxDO'),
      onClick: handleLinuxDOLogin,
      icon: <IconLinuxDo className='h-4 w-4' />,
    })
  }

  if (status?.telegram_oauth) {
    providerButtons.push({
      key: 'telegram',
      name: 'Telegram',
      label: t('Continue with Telegram'),
      onClick: handleTelegramLogin,
      icon: <IconTelegram data-icon='inline-start' />,
    })
  }

  // Custom OAuth providers
  const customProviders = status?.custom_oauth_providers
  if (customProviders && customProviders.length > 0) {
    for (const provider of customProviders) {
      providerButtons.push({
        key: `custom-${provider.slug}`,
        name: provider.name.trim() || provider.slug,
        rewardKey: `custom:${provider.id}`,
        label: t('Continue with {{name}}', { name: provider.name }),
        onClick: () => handleCustomOAuthLogin(provider),
        icon: getLobeIcon(provider.icon || provider.name, 20),
      })
    }
  }

  if (providerButtons.length === 0) return null

  const buttons = providerButtons.map((provider) => {
    const amount = Number(rewards?.[provider.rewardKey ?? ''])
    const reward =
      Number.isFinite(amount) && amount > 0 && amount <= 10000
        ? formatUSDAmount(amount, {
            locale,
            digitsLarge: 6,
            digitsSmall: 6,
            abbreviate: false,
          })
        : undefined
    return { ...provider, reward }
  })
  const hasRewards = buttons.some((provider) => provider.reward)
  const githubFeedback =
    githubButtonText && githubButtonText !== t('Continue with GitHub')

  return (
    <div className={cn('space-y-3', className)}>
      {showDivider && (
        <div className={cn('relative', layout === 'grid' && 'auth-divider')}>
          <div className='absolute inset-0 flex items-center'>
            <span className='w-full border-t' />
          </div>
          <div className='relative flex justify-center text-xs uppercase'>
            <span className='bg-background text-muted-foreground px-2'>
              {t('Or continue with')}
            </span>
          </div>
        </div>
      )}

      <div
        className={cn(
          layout === 'grid' ? 'auth-provider-grid' : 'flex flex-col gap-3'
        )}
      >
        {buttons.map(
          ({
            key,
            name,
            label,
            onClick,
            icon,
            reward,
            disabled: extraDisabled,
          }) => (
            <Button
              key={key}
              variant='outline'
              type='button'
              disabled={disabled || isLoading || extraDisabled}
              onClick={onClick}
              aria-label={label}
              aria-describedby={
                reward ? `${rewardsId}-${key} ${rewardsId}` : undefined
              }
              title={label}
              className={cn(
                'relative h-11 justify-center gap-2 rounded-lg',
                layout === 'grid' ? 'auth-provider-button' : 'w-full'
              )}
            >
              <span aria-hidden='true' className='flex shrink-0 items-center'>
                {icon}
              </span>
              <span
                className={layout === 'grid' ? 'auth-provider-name' : undefined}
              >
                {layout === 'grid' ? name : label}
              </span>
              {reward && (
                <>
                  <Badge className='auth-provider-reward' aria-hidden='true'>
                    +{reward}
                  </Badge>
                  <span id={`${rewardsId}-${key}`} className='sr-only'>
                    {t('New user signup reward: {{amount}}', {
                      amount: reward,
                    })}
                  </span>
                </>
              )}
            </Button>
          )
        )}
      </div>
      {hasRewards && (
        <p
          id={rewardsId}
          className='text-muted-foreground text-center text-xs leading-relaxed'
        >
          {t(
            'Signup rewards are for new users only and are subject to risk review.'
          )}
        </p>
      )}
      {githubFeedback && (
        <p role='status' className='text-muted-foreground text-center text-xs'>
          {githubButtonText}
        </p>
      )}
    </div>
  )
}
