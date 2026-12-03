import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Gift, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import { REWARD_QUERY_KEY, getRewardProviders } from './api'
import { ProviderTable } from './components/provider-table'
import { RewardRecordsTable } from './components/records-table'

export function OAuthRewardSettingsPage() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const providers = useQuery({
    queryKey: [...REWARD_QUERY_KEY, 'providers'],
    queryFn: getRewardProviders,
  })
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title
        eyebrow={t('Settings')}
        icon={Gift}
        description={t(
          'Set a separate signup balance for each third-party login provider.'
        )}
      >
        {t('Third-party signup rewards')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Button
          size='sm'
          variant='outline'
          disabled={providers.isFetching}
          onClick={() =>
            void client.invalidateQueries({ queryKey: REWARD_QUERY_KEY })
          }
        >
          <RefreshCw aria-hidden='true' />
          {t('Refresh')}
        </Button>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <Tabs defaultValue='settings' className='w-full space-y-4 pb-6'>
          <TabsList>
            <TabsTrigger value='settings'>{t('Settings')}</TabsTrigger>
            <TabsTrigger value='records'>{t('Grant records')}</TabsTrigger>
          </TabsList>
          <TabsContent value='settings' className='space-y-4'>
            <div className='bg-muted/40 text-muted-foreground space-y-1 rounded-lg border p-4 text-sm'>
              <p>
                {t(
                  'Enable a provider, enter the reward in USD, and save that row. Custom OAuth providers are listed automatically.'
                )}
              </p>
              <p>
                {t(
                  'An enabled provider reward replaces the default signup balance and trial credit. Set 0 for no gift; disable it to use the existing signup rules.'
                )}
              </p>
              <p>
                {t(
                  'Only new accounts receive a reward. Login and account linking do not receive another reward. Risky signups stay pending until you approve them here.'
                )}
              </p>
            </div>
            {providers.isPending && <LoadingState />}
            {providers.isError && (
              <ErrorState onRetry={() => void providers.refetch()} />
            )}
            {providers.isSuccess &&
              (providers.data.length ? (
                <ProviderTable providers={providers.data} />
              ) : (
                <EmptyState title={t('No third-party login providers')} />
              ))}
          </TabsContent>
          <TabsContent value='records'>
            <RewardRecordsTable providers={providers.data ?? []} />
          </TabsContent>
        </Tabs>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
