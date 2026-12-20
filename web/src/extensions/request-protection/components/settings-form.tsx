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
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Form } from '@/components/ui/form'

import { checkAlerts, saveSettings } from '../api'
import {
  protectionSchema,
  toForm,
  toSettings,
  type ProtectionForm,
} from '../lib/schema'
import type { ProtectionSettings } from '../types'
import { DryRunPanel } from './dry-run-panel'
import { KeywordControls } from './keyword-controls'
import { PenaltyControls, PolicyControls } from './policy-controls'
import { PolicyField } from './policy-field'
import { ProtectionControls } from './protection-controls'
import { RulesEditor } from './rules-editor'

export function ProtectionSettingsForm(props: {
  settings: ProtectionSettings
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const form = useForm<ProtectionForm>({
    resolver: zodResolver(protectionSchema, {
      error: () => 'Check this value and the permitted limits',
    }),
    defaultValues: toForm(props.settings),
    shouldFocusError: false,
  })
  const revision = useWatch({ control: form.control, name: 'revision' })
  const save = useMutation({
    mutationFn: (value: ProtectionForm) => saveSettings(toSettings(value)),
    onSuccess: async (settings) => {
      form.reset(toForm(settings))
      client.setQueryData(['request-protection', 'settings'], settings)
      await client.invalidateQueries({ queryKey: ['request-protection'] })
      toast.success(t('Request protection settings saved'))
    },
    onSettled: async (_data, error) => {
      if (error) {
        await client.invalidateQueries({
          queryKey: ['request-protection', 'settings'],
        })
      }
    },
  })
  const alerts = useMutation({
    mutationFn: checkAlerts,
    onSuccess: () => toast.success(t('Alert check queued')),
  })
  return (
    <Form {...form}>
      <div className='space-y-6'>
        <form
          className='console-surface bg-card space-y-6 rounded-xl border p-5 sm:p-6'
          onSubmit={form.handleSubmit((value) => save.mutate(value))}
          noValidate
        >
          <div className='flex flex-wrap items-center justify-between gap-3'>
            <h3 className='font-semibold'>{t('Protection policy')}</h3>
            <Button
              type='submit'
              disabled={save.isPending || !form.formState.isDirty}
            >
              {t('Save')}
            </Button>
          </div>
          <Alert>
            <AlertDescription>
              {t(
                'Before forwarding, keyword screening checks the latest user input, system and developer instructions, and the Responses instructions field. Custom rules control checks on history and tool output.'
              )}
            </AlertDescription>
          </Alert>
          {props.settings.revision > revision && (
            <Alert>
              <AlertDescription className='flex flex-wrap items-center justify-between gap-3'>
                <span>
                  {t('Request protection changed. Reload and try again.')}
                </span>
                <Button
                  type='button'
                  variant='outline'
                  disabled={save.isPending}
                  onClick={() => form.reset(toForm(props.settings))}
                >
                  {t('Reload saved settings')}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          <div className='grid gap-5 sm:grid-cols-2'>
            <PolicyField
              name='enabled'
              label={t('Enable request protection')}
              kind='switch'
              disabled={save.isPending}
            />
            <PolicyField
              name='mode'
              label={t('Protection mode')}
              options={[
                { value: 'observe', label: t('Observe only') },
                { value: 'enforce', label: t('Enforce rules') },
              ]}
              disabled={save.isPending}
            />
          </div>
          <KeywordControls disabled={save.isPending} />
          <section className='space-y-4 border-t pt-5'>
            <PolicyField
              name='automatic_suspend'
              label={t('Automatically suspend violating users')}
              kind='switch'
              disabled={save.isPending}
              description={t(
                'An immediate-suspension keyword in the latest user input pauses the user on the first match. Other counted matches use the thresholds below. Suspension affects all of the user’s API keys.'
              )}
            />
            <PolicyField
              name='suspend_exempt_user_ids'
              label={t('Automatic suspension allowlist')}
              description={t(
                'Enter one user ID per line. Requests still follow inspection and logging rules. Violations do not count toward automatic suspension. Existing restrictions end on expiry or manual release.'
              )}
              kind='lines'
              disabled={save.isPending}
            />
            <div className='grid gap-5 sm:grid-cols-2'>
              <PolicyField
                name='window_minutes'
                label={t('Violation window (minutes)')}
                kind='number'
                min={1}
                max={1440}
                disabled={save.isPending}
              />
              <PolicyField
                name='user_threshold'
                label={t('Account violation threshold')}
                kind='number'
                min={0}
                max={10000}
                disabled={save.isPending}
                description={t(
                  'Use 0 to disable repeat-match suspension. Immediate-suspension keywords still apply when automatic suspension is enabled.'
                )}
              />
              <PolicyField
                name='suspend_until_review'
                label={t('Keep suspended until manual release')}
                kind='switch'
                disabled={save.isPending}
              />
              <PolicyField
                name='user_suspend_minutes'
                label={t('Account restriction duration (minutes)')}
                kind='number'
                min={1}
                max={43200}
                disabled={save.isPending}
                description={t('Used when manual release is turned off.')}
              />
            </div>
          </section>
          <Collapsible>
            <CollapsibleTrigger
              render={<Button type='button' variant='outline' />}
            >
              {t('Advanced protection settings')}
            </CollapsibleTrigger>
            <CollapsibleContent className='space-y-6 pt-5'>
              <ProtectionControls disabled={save.isPending} />
              <PolicyControls
                disabled={save.isPending}
                maxBodyBytes={props.settings.max_body_bytes}
              />
              <RulesEditor disabled={save.isPending} />
              <PenaltyControls disabled={save.isPending} />
              <DryRunPanel disabled={save.isPending} />
            </CollapsibleContent>
          </Collapsible>
          {form.formState.isSubmitted && !form.formState.isValid && (
            <p role='alert' className='text-destructive text-sm'>
              {t(
                'Check the policy fields and expand rules to resolve validation errors.'
              )}
            </p>
          )}
          <p className='text-muted-foreground text-sm'>
            {t(
              'Disabling protection or using observation mode bypasses plugin restrictions. Releasing a restriction never enables a disabled, expired or exhausted Key or account.'
            )}
          </p>
          <div className='flex flex-wrap justify-end gap-3'>
            <Button
              type='button'
              variant='outline'
              disabled={alerts.isPending || save.isPending}
              onClick={() => alerts.mutate()}
            >
              {t('Check alert queue')}
            </Button>
            <Button
              type='submit'
              disabled={save.isPending || !form.formState.isDirty}
            >
              {t('Save')}
            </Button>
          </div>
        </form>
      </div>
    </Form>
  )
}
