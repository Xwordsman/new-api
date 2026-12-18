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
import { useMemo } from 'react'

import type { NavGroup, NavItem } from '@/components/layout/types'
import type { ExtensionFeatures } from '@/features/auth/types'
import {
  parseSidebarModulesAdmin,
  parseSidebarPreferences,
  type SidebarModulesAdminConfig,
} from '@/features/system-settings/maintenance/config'
import { useStatus } from '@/hooks/use-status'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

// User-layer config is shape-identical to admin, but may be null
// to signal "no narrowing" (empty/invalid/legacy users).
type SidebarModulesUserConfig = SidebarModulesAdminConfig | null

/**
 * Mapping from URL to configuration keys
 */
const URL_TO_CONFIG_MAP: Record<string, { section: string; module: string }> = {
  '/playground': { section: 'chat', module: 'playground' },
  '/dashboard': { section: 'console', module: 'detail' },
  '/channel-monitor': { section: 'console', module: 'channel_monitor' },
  '/benchmark': { section: 'console', module: 'benchmark' },
  '/dashboard/overview': { section: 'console', module: 'detail' },
  '/dashboard/models': { section: 'console', module: 'detail' },
  '/dashboard/users': { section: 'console', module: 'detail' },
  '/keys': { section: 'console', module: 'token' },
  '/usage-logs': { section: 'console', module: 'log' },
  '/usage-logs/common': { section: 'console', module: 'log' },
  '/usage-logs/audit': { section: 'console', module: 'audit' },
  '/usage-logs/drawing': { section: 'console', module: 'midjourney' },
  '/usage-logs/task': { section: 'console', module: 'task' },
  '/wallet': { section: 'personal', module: 'topup' },
  '/checkin': { section: 'activities', module: 'checkin' },
  '/lucky-draw': { section: 'activities', module: 'lucky_draw' },
  '/referrals': { section: 'personal', module: 'referrals' },
  '/tickets': { section: 'personal', module: 'tickets' },
  '/leaderboard': { section: 'personal', module: 'leaderboard' },
  '/profile': { section: 'personal', module: 'personal' },
  '/security': { section: 'personal', module: 'security' },
  '/channels': { section: 'admin', module: 'channel' },
  '/models': { section: 'admin', module: 'models' },
  '/models/metadata': { section: 'admin', module: 'models' },
  '/models/deployments': { section: 'admin', module: 'models' },
  '/users': { section: 'admin', module: 'user' },
  '/orders': { section: 'admin', module: 'orders' },
  '/redemption-codes': { section: 'admin', module: 'redemption' },
  '/subscriptions': { section: 'admin', module: 'subscription' },
  '/system-settings': { section: 'admin', module: 'setting' },
  '/system-settings/site': { section: 'admin', module: 'setting' },
}

const URL_TO_FEATURE_MAP: Record<string, keyof ExtensionFeatures> = {
  '/studio': 'studio',
  '/checkin': 'checkin',
  '/lucky-draw': 'lucky_draw',
  '/channel-monitor': 'channel_monitor',
  '/benchmark': 'benchmark',
  '/referrals': 'referrals',
  '/leaderboard': 'leaderboard',
}

/**
 * Check if a module is enabled. Admin config is the first (authoritative)
 * layer: if admin disables a section/module it is always hidden. User config
 * is a second narrower layer: it can only further hide what admin allowed.
 * A null user config means "do not narrow" (legacy/empty users).
 */
function isModuleEnabled(
  url: string,
  adminConfig: SidebarModulesAdminConfig,
  userConfig: SidebarModulesUserConfig,
  features: ExtensionFeatures | undefined
): boolean {
  const feature = URL_TO_FEATURE_MAP[url]
  if (feature && features?.[feature] !== true) return false

  const mapping = URL_TO_CONFIG_MAP[url]
  if (!mapping) {
    // No mapping config, default to visible (e.g. system settings and new features)
    return true
  }

  const { section, module } = mapping
  const adminSection = adminConfig[section]
  const adminAllowed = Boolean(
    adminSection && adminSection.enabled && adminSection[module] === true
  )
  if (!adminAllowed) return false

  if (!userConfig) return true

  const userSection = userConfig[section]
  if (!userSection) return true
  if (userSection.enabled === false) return false
  return userSection[module] !== false
}

/**
 * Check if a navigation item should be visible
 */
function isNavItemVisible(
  item: NavItem,
  adminConfig: SidebarModulesAdminConfig,
  userConfig: SidebarModulesUserConfig,
  features: ExtensionFeatures | undefined
): boolean {
  // Handle dynamic chat presets type — also runs the admin × user AND gate
  if ('type' in item && item.type === 'chat-presets') {
    const adminChat = adminConfig.chat
    const adminAllowed = Boolean(adminChat?.enabled && adminChat.chat === true)
    if (!adminAllowed) return false
    if (!userConfig) return true
    const userChat = userConfig.chat
    if (!userChat) return true
    if (userChat.enabled === false) return false
    return userChat.chat !== false
  }

  // Handle direct link type
  if ('url' in item && item.url) {
    const configUrls = item.configUrls ?? [item.url]
    return configUrls.some((url) =>
      isModuleEnabled(url as string, adminConfig, userConfig, features)
    )
  }

  // Handle collapsible type (with sub-items)
  if ('items' in item && item.items) {
    // If has sub-items, show this collapsible item if at least one sub-item is visible
    return item.items.some((subItem) =>
      isModuleEnabled(subItem.url as string, adminConfig, userConfig, features)
    )
  }

  return true
}

/**
 * Filter navigation items
 */
function filterNavItems(
  items: NavItem[],
  adminConfig: SidebarModulesAdminConfig,
  userConfig: SidebarModulesUserConfig,
  features: ExtensionFeatures | undefined
): NavItem[] {
  return items
    .map((item) => {
      // If collapsible item, also filter its sub-items
      if ('items' in item && item.items) {
        const filteredSubItems = item.items.filter((subItem) =>
          isModuleEnabled(
            subItem.url as string,
            adminConfig,
            userConfig,
            features
          )
        )

        return {
          ...item,
          items: filteredSubItems,
        }
      }
      return item
    })
    .filter((item) => isNavItemVisible(item, adminConfig, userConfig, features))
}

export function isBenchmarkRestricted(
  features: ExtensionFeatures | undefined,
  role?: number
) {
  return (
    features?.benchmark_admin_only === true && (role ?? ROLE.GUEST) < ROLE.ADMIN
  )
}

export function useSidebarSettings() {
  const { status } = useStatus()
  const { auth } = useAuthStore()
  const extensionFeatures = status?.extension_features
  const role = auth.user?.role
  const features = useMemo(
    () =>
      isBenchmarkRestricted(extensionFeatures, role)
        ? { ...extensionFeatures, benchmark: false }
        : extensionFeatures,
    [extensionFeatures, role]
  )

  const adminConfig = useMemo(
    () =>
      parseSidebarModulesAdmin(
        status?.SidebarModulesAdmin as string | null | undefined
      ),
    [status?.SidebarModulesAdmin]
  )

  const userConfig = useMemo(() => {
    // If the backend marks the user as unable to configure the sidebar
    // (e.g. root accounts), skip the user overlay entirely — a stale
    // historical sidebar_modules value from a previous role would otherwise
    // hide admin entries for someone who has no in-product UI to restore
    // them.
    if (auth?.user?.permissions?.sidebar_settings === false) {
      return null
    }
    return parseSidebarPreferences(auth?.user?.sidebar_modules)
  }, [auth?.user?.permissions?.sidebar_settings, auth?.user?.sidebar_modules])

  return { adminConfig, userConfig, features, hasStatus: !!status }
}

export function useAccountSettingsNavigation() {
  const { adminConfig, userConfig, features } = useSidebarSettings()
  const showProfile = isModuleEnabled(
    '/profile',
    adminConfig,
    userConfig,
    features
  )
  const showSecurity = isModuleEnabled(
    '/security',
    adminConfig,
    userConfig,
    features
  )
  const sidebarUrl = !showProfile && showSecurity ? '/security' : '/profile'
  // Keep preferences reachable from the avatar after hiding Profile in the sidebar.
  const avatarUrl = isModuleEnabled('/profile', adminConfig, null, features)
    ? '/profile'
    : sidebarUrl
  return { showProfile, showSecurity, sidebarUrl, avatarUrl } as const
}

/**
 * Filter sidebar navigation groups by admin × user sidebar_modules config.
 *
 * Three layers, AND-combined:
 *   0. Extension feature switches (status.extension_features). Unknown or
 *      disabled features stay hidden. Administrative settings remain reachable.
 *   1. Admin (status.SidebarModulesAdmin) — authoritative, falls back to
 *      SIDEBAR_MODULES_DEFAULT when empty/invalid. Disabling here hides the
 *      item for everyone regardless of user preference.
 *   2. User (auth.user.sidebar_modules) — narrower overlay, null sentinel
 *      means "don't narrow". A section/module is only hidden if the user
 *      explicitly set it to false; undefined fields default to visible so
 *      legacy users with empty sidebar_modules keep the full admin view.
 *      The overlay is also skipped entirely when the backend tells us the
 *      user cannot configure sidebar_settings (e.g. root accounts), so a
 *      stale historical value cannot lock them out of entries they have no
 *      UI to restore.
 */
export function useSidebarConfig(navGroups: NavGroup[]): NavGroup[] {
  const { adminConfig, userConfig, features } = useSidebarSettings()
  const filteredNavGroups = useMemo(
    () =>
      navGroups
        .map((group) => ({
          ...group,
          items: filterNavItems(group.items, adminConfig, userConfig, features),
        }))
        .filter((group) => group.items.length > 0), // Only show navigation groups with visible items
    [navGroups, adminConfig, userConfig, features]
  )

  return filteredNavGroups
}

/**
 * Check whether a single route is visible under the current sidebar_modules
 * config. Used by entries living outside the sidebar (e.g. the profile
 * dropdown's wallet link) so they honour the same "wallet display" toggle.
 */
export function useIsSidebarModuleVisible(url: string): boolean {
  const { adminConfig, userConfig, features } = useSidebarSettings()
  return isModuleEnabled(url, adminConfig, userConfig, features)
}
