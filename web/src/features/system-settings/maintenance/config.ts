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
import type { TFunction } from 'i18next'

export type HeaderNavAccessConfig = {
  enabled: boolean
  requireAuth: boolean
}

export type HeaderNavModulesConfig = {
  home: boolean
  console: boolean
  pricing: HeaderNavAccessConfig
  rankings: HeaderNavAccessConfig
  docs: boolean
  about: boolean
  [key: string]: boolean | HeaderNavAccessConfig
}

export type SidebarSectionConfig = {
  enabled: boolean
  [key: string]: boolean
}

export type SidebarModulesAdminConfig = Record<string, SidebarSectionConfig>

export const HEADER_NAV_DEFAULT: HeaderNavModulesConfig = {
  home: true,
  console: true,
  pricing: {
    enabled: true,
    requireAuth: false,
  },
  rankings: {
    enabled: true,
    requireAuth: false,
  },
  docs: true,
  about: true,
}

export const SIDEBAR_MODULES_DEFAULT: SidebarModulesAdminConfig = {
  chat: {
    enabled: true,
    playground: true,
    chat: true,
  },
  console: {
    enabled: true,
    detail: true,
    channel_monitor: true,
    benchmark: true,
    token: true,
    log: true,
    audit: true,
    midjourney: true,
    task: true,
  },
  activities: {
    enabled: true,
    checkin: true,
    lucky_draw: true,
  },
  personal: {
    enabled: true,
    topup: true,
    referrals: true,
    tickets: true,
    leaderboard: true,
    personal: true,
    security: true,
  },
  admin: {
    enabled: true,
    channel: true,
    models: true,
    redemption: true,
    orders: true,
    user: true,
    setting: true,
    subscription: true,
  },
}

export function getSidebarExtensionLabels(t: TFunction) {
  return {
    activities: {
      title: t('Activities'),
      description: t('Daily check-ins and lucky draws.'),
    },
    checkin: {
      title: t('Daily Check-in'),
      description: t(
        'View recharge qualification and claim daily check-in rewards.'
      ),
    },
    lucky_draw: {
      title: t('Lucky draw'),
      description: t('View prize probabilities and draw wallet rewards.'),
    },
    referrals: {
      title: t('Referral program'),
      description: t('Share your referral link and track rewards.'),
    },
    tickets: {
      title: t('Ticket center'),
      description: t('Submit support tickets and follow up on replies.'),
    },
    leaderboard: {
      title: t('Community leaderboard'),
      description: t(
        'Community activity, referral earnings, savings, and safety reminders.'
      ),
    },
    benchmark: {
      title: t('Model benchmark'),
      description: t('Scheduled candy logic and SVG checks.'),
    },
    channel_monitor: {
      title: t('Channel monitor'),
      description: t('Published group health and effective multipliers.'),
    },
  }
}

const toBoolean = (value: unknown, fallback: boolean): boolean => {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value === 1
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (normalized === 'true' || normalized === '1') return true
    if (normalized === 'false' || normalized === '0') return false
  }
  return fallback
}

const cloneHeaderNavDefault = (): HeaderNavModulesConfig => ({
  ...HEADER_NAV_DEFAULT,
  pricing: { ...HEADER_NAV_DEFAULT.pricing },
  rankings: { ...HEADER_NAV_DEFAULT.rankings },
})

const parseAccessModule = (
  raw: unknown,
  fallback: HeaderNavAccessConfig
): HeaderNavAccessConfig => {
  if (
    typeof raw === 'boolean' ||
    typeof raw === 'string' ||
    typeof raw === 'number'
  ) {
    return {
      enabled: toBoolean(raw, fallback.enabled),
      requireAuth: fallback.requireAuth,
    }
  }
  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>
    return {
      enabled: toBoolean(record.enabled, fallback.enabled),
      requireAuth: toBoolean(record.requireAuth, fallback.requireAuth),
    }
  }
  return { ...fallback }
}

const cloneSidebarDefault = (): SidebarModulesAdminConfig =>
  Object.entries(SIDEBAR_MODULES_DEFAULT).reduce<SidebarModulesAdminConfig>(
    (acc, [section, config]) => {
      acc[section] = { ...config }
      return acc
    },
    {}
  )

export function parseHeaderNavModules(
  value: string | null | undefined
): HeaderNavModulesConfig {
  const base = cloneHeaderNavDefault()
  if (!value) {
    return base
  }
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>
    const result: HeaderNavModulesConfig = {
      ...base,
      pricing: { ...base.pricing },
      rankings: { ...base.rankings },
    }

    Object.entries(parsed).forEach(([key, raw]) => {
      if (key === 'pricing') {
        result.pricing = parseAccessModule(raw, base.pricing)
        return
      }
      if (key === 'rankings') {
        result.rankings = parseAccessModule(raw, base.rankings)
        return
      }

      if (typeof raw === 'boolean') {
        result[key] = raw
        return
      }
      if (typeof raw === 'string' || typeof raw === 'number') {
        result[key] = toBoolean(raw, Boolean(base[key]))
        return
      }
    })

    return result
  } catch {
    return base
  }
}

export function serializeHeaderNavModules(
  config: HeaderNavModulesConfig
): string {
  return JSON.stringify(config)
}

// Keep preferences sparse so new modules inherit the site's visibility.
export function parseSidebarPreferences(
  value: unknown
): SidebarModulesAdminConfig | null {
  if (!value) return null
  try {
    const parsed: unknown =
      typeof value === 'string' ? JSON.parse(value) : value
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const result: SidebarModulesAdminConfig = {}

    for (const [sectionKey, raw] of Object.entries(parsed)) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      if (sectionKey === '__proto__') continue
      const sectionConfig: SidebarSectionConfig = { enabled: true }
      for (const [moduleKey, value] of Object.entries(raw)) {
        sectionConfig[moduleKey] = toBoolean(value, true)
      }
      result[sectionKey] = sectionConfig
    }

    // Before Activities had its own switch, hiding Personal hid both rewards.
    const personal = result.personal
    if (personal) {
      const activities = result.activities ?? { enabled: personal.enabled }
      for (const key of ['checkin', 'lucky_draw']) {
        if (key in personal) {
          activities[key] ??= personal[key]
          delete personal[key]
        }
      }
      result.activities = activities
    }
    return result
  } catch {
    return null
  }
}

export function parseSidebarModulesAdmin(
  value: string | null | undefined
): SidebarModulesAdminConfig {
  const config = cloneSidebarDefault()
  const preferences = parseSidebarPreferences(value)
  if (!preferences) return config

  for (const [key, section] of Object.entries(preferences)) {
    config[key] = { ...config[key], ...section }
  }
  return config
}

export function serializeSidebarModulesAdmin(
  config: SidebarModulesAdminConfig
): string {
  return JSON.stringify(config)
}
