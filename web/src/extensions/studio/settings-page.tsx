import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Sparkles, Trash2 } from 'lucide-react'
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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import { SectionPageLayout } from '@/components/layout/components/section-page-layout'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { getServerErrorMessage } from '@/lib/server-error-message'

import {
  studio,
  studioKey,
  type Kind,
  type Mode,
  type Profile,
  type Settings,
  type Template,
} from './api'
import { supportedVideoModes, videoModes } from './video-modes'

const modelKinds = {
  image: 'Image',
  video: 'Video',
  text: 'Text',
  vision: 'Vision',
  speech: 'Speech',
} as const
const templateKinds = {
  image: 'Image',
  video: 'Video',
  note: 'Illustrated note',
  cover: 'Cover design',
} as const
const newProfile: Profile = { model: '', kind: 'image', max_images: 1 }
const newTemplate: Template = {
  kind: 'image',
  title: '',
  category: '',
  source: '',
  prompt: '',
}

export function StudioSettingsPage() {
  const { t } = useTranslation()
  const settings = useQuery({
    queryKey: [...studioKey, 'settings'],
    queryFn: studio.settings,
  })
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title
        icon={Sparkles}
        eyebrow={t('Plugins')}
        description={t('Manage creative models and gallery templates.')}
      >
        {t('Creation studio')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Content>
        {settings.isPending && <EmptyState title={t('Loading…')} />}
        {settings.isError && (
          <EmptyState
            title={t('Could not load studio settings')}
            action={
              <Button onClick={() => void settings.refetch()}>
                {t('Retry')}
              </Button>
            }
          />
        )}
        {settings.data && <SettingsForm initial={settings.data} />}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

function withRowIDs(settings: Settings) {
  return {
    ...settings,
    profiles: (settings.profiles ?? []).map((profile) => ({
      ...profile,
      rowID: crypto.randomUUID(),
    })),
    templates: (settings.templates ?? []).map((template) => ({
      ...template,
      rowID: crypto.randomUUID(),
    })),
  }
}

function SettingsForm({ initial }: { initial: Settings }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [form, setForm] = useState(() => withRowIDs(initial))
  const [saving, setSaving] = useState(false)
  const profiles = form.profiles ?? []
  const templates = form.templates ?? []

  function updateProfile(index: number, patch: Partial<Profile>) {
    setForm((prev) => ({
      ...prev,
      profiles:
        prev.profiles?.map((entry, i) =>
          i === index ? { ...entry, ...patch } : entry
        ) ?? [],
    }))
  }
  function updateTemplate(index: number, patch: Partial<Template>) {
    setForm((prev) => ({
      ...prev,
      templates:
        prev.templates?.map((entry, i) =>
          i === index ? { ...entry, ...patch } : entry
        ) ?? [],
    }))
  }

  return (
    <form
      className='max-w-5xl space-y-5'
      onSubmit={async (e) => {
        e.preventDefault()
        if (saving) return
        setSaving(true)
        try {
          const saved = await studio.saveSettings({
            ...form,
            profiles: profiles.map(({ rowID: _, ...p }) => ({
              ...p,
              model: p.model.trim(),
            })),
            templates: templates.map(({ rowID: _, ...template }) => template),
          })
          client.setQueryData([...studioKey, 'settings'], saved)
          await Promise.all([
            client.invalidateQueries({ queryKey: ['status'] }),
            client.invalidateQueries({ queryKey: [...studioKey, 'catalog'] }),
          ])
          toast.success(t('Saved successfully'))
        } catch (error) {
          toast.error(
            getServerErrorMessage(error, t('Could not save studio settings'))
          )
        } finally {
          setSaving(false)
        }
      }}
    >
      <fieldset disabled={saving} className='space-y-5'>
        <label className='bg-card flex items-center justify-between gap-4 rounded-xl border p-4 font-medium'>
          {t('Enable creation studio')}
          <Switch
            checked={form.enabled}
            onCheckedChange={(enabled) =>
              setForm((prev) => ({ ...prev, enabled }))
            }
          />
        </label>
        <section className='bg-card space-y-4 rounded-xl border p-4'>
          <div className='flex flex-wrap items-start justify-between gap-3'>
            <div>
              <h2 className='font-semibold'>{t('Model capabilities')}</h2>
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Compatible models are discovered from active channels. Add a profile to configure supported parameters, vision or speech.'
                )}
              </p>
            </div>
            <Button
              type='button'
              variant='outline'
              onClick={() =>
                setForm((prev) => ({
                  ...prev,
                  profiles: [
                    ...profiles,
                    { ...newProfile, rowID: crypto.randomUUID() },
                  ],
                }))
              }
            >
              <Plus />
              {t('Add model')}
            </Button>
          </div>
          {profiles.map((profile, index) => (
            <div
              key={profile.rowID}
              className='space-y-3 rounded-xl border p-3'
            >
              <div className='flex items-end gap-2'>
                <label className='min-w-0 flex-1 space-y-1 text-sm'>
                  {t('Model name')}
                  <Input
                    required
                    maxLength={255}
                    value={profile.model}
                    onChange={(e) =>
                      updateProfile(index, { model: e.target.value })
                    }
                  />
                </label>
                <label className='space-y-1 text-sm'>
                  {t('Type')}
                  <select
                    className='bg-background block h-9 rounded-md border px-2'
                    value={profile.kind}
                    onChange={(e) => {
                      const kind = e.target.value as Kind
                      updateProfile(index, {
                        ...newProfile,
                        model: profile.model,
                        kind,
                        references: kind === 'vision' ? 1 : 0,
                        video_modes: kind === 'video' ? ['text'] : undefined,
                        max_images: kind === 'image' ? 1 : 0,
                        voices: kind === 'speech' ? ['alloy'] : [],
                      })
                    }}
                  >
                    {Object.entries(modelKinds).map(([value, label]) => (
                      <option key={value} value={value}>
                        {t(label)}
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  type='button'
                  size='icon'
                  variant='ghost'
                  aria-label={t('Delete')}
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      profiles: profiles.filter((_, i) => i !== index),
                    }))
                  }
                >
                  <Trash2 />
                </Button>
              </div>
              <div className='grid gap-3 sm:grid-cols-3'>
                {(profile.kind === 'image' || profile.kind === 'video') && (
                  <CommaField
                    key='size'
                    label={t('Supported sizes')}
                    values={profile.sizes}
                    onChange={(sizes) => updateProfile(index, { sizes })}
                  />
                )}
                {profile.kind === 'image' && (
                  <CommaField
                    key='quality'
                    label={t('Supported qualities')}
                    values={profile.qualities}
                    onChange={(qualities) =>
                      updateProfile(index, { qualities })
                    }
                  />
                )}
                {profile.kind === 'video' && (
                  <CommaField
                    key='seconds'
                    label={t('Supported durations (seconds)')}
                    values={profile.seconds}
                    onChange={(seconds) => updateProfile(index, { seconds })}
                  />
                )}
                {profile.kind === 'video' && (
                  <fieldset className='space-y-1 text-sm'>
                    <legend className='mb-1'>{t('Video modes')}</legend>
                    {videoModes.map(({ id, label }) => {
                      const selected = supportedVideoModes(profile)
                      return (
                        <label key={id} className='flex items-center gap-2'>
                          <Checkbox
                            checked={selected.includes(id)}
                            disabled={
                              selected.length === 1 && selected.includes(id)
                            }
                            onCheckedChange={(checked) => {
                              updateProfile(index, {
                                video_modes: checked
                                  ? [...selected, id]
                                  : selected.filter((mode) => mode !== id),
                              })
                            }}
                          />
                          {t(label)}
                        </label>
                      )
                    })}
                  </fieldset>
                )}
                {profile.kind === 'speech' && (
                  <CommaField
                    key='voices'
                    label={t('Supported voices')}
                    values={profile.voices}
                    onChange={(voices) => updateProfile(index, { voices })}
                  />
                )}
                {['image', 'vision'].includes(profile.kind) && (
                  <label className='space-y-1 text-sm'>
                    {t('Maximum reference images')}
                    <Input
                      type='number'
                      min={profile.kind === 'vision' ? 1 : 0}
                      max={profile.kind === 'image' ? 4 : 2}
                      step={1}
                      value={profile.references ?? 0}
                      onChange={(e) =>
                        updateProfile(index, {
                          references: e.target.valueAsNumber || 0,
                        })
                      }
                    />
                  </label>
                )}
                {profile.kind === 'image' && (
                  <label className='space-y-1 text-sm'>
                    {t('Maximum images per request')}
                    <Input
                      type='number'
                      min={1}
                      max={4}
                      step={1}
                      value={profile.max_images ?? 1}
                      onChange={(e) =>
                        updateProfile(index, {
                          max_images: e.target.valueAsNumber || 1,
                        })
                      }
                    />
                  </label>
                )}
              </div>
            </div>
          ))}
        </section>
        <section className='bg-card space-y-4 rounded-xl border p-4'>
          <div className='flex flex-wrap items-start justify-between gap-3'>
            <div>
              <h2 className='font-semibold'>{t('Featured templates')}</h2>
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Add your own inspirations and reusable prompts to the gallery.'
                )}
              </p>
            </div>
            <Button
              type='button'
              variant='outline'
              onClick={() =>
                setForm((prev) => ({
                  ...prev,
                  templates: [
                    ...templates,
                    { ...newTemplate, rowID: crypto.randomUUID() },
                  ],
                }))
              }
            >
              <Plus />
              {t('Add template')}
            </Button>
          </div>
          {templates.map((template, index) => (
            <div
              key={template.rowID}
              className='space-y-3 rounded-xl border p-3'
            >
              <div className='flex items-end gap-2'>
                <label className='min-w-0 flex-1 space-y-1 text-sm'>
                  {t('Title')}
                  <Input
                    required
                    maxLength={240}
                    value={template.title}
                    onChange={(e) =>
                      updateTemplate(index, { title: e.target.value })
                    }
                  />
                </label>
                <label className='space-y-1 text-sm'>
                  {t('Type')}
                  <select
                    className='bg-background block h-9 rounded-md border px-2'
                    value={template.kind}
                    onChange={(e) =>
                      updateTemplate(index, { kind: e.target.value as Mode })
                    }
                  >
                    {Object.entries(templateKinds).map(([value, label]) => (
                      <option key={value} value={value}>
                        {t(label)}
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  type='button'
                  size='icon'
                  variant='ghost'
                  aria-label={t('Delete')}
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      templates: templates.filter((_, i) => i !== index),
                    }))
                  }
                >
                  <Trash2 />
                </Button>
              </div>
              <div className='grid gap-3 sm:grid-cols-3'>
                <label className='space-y-1 text-sm'>
                  {t('Category')}
                  <Input
                    value={template.category}
                    onChange={(e) =>
                      updateTemplate(index, { category: e.target.value })
                    }
                  />
                </label>
                <label className='space-y-1 text-sm'>
                  {t('Source')}
                  <Input
                    value={template.source}
                    onChange={(e) =>
                      updateTemplate(index, { source: e.target.value })
                    }
                  />
                </label>
                <label className='space-y-1 text-sm'>
                  {t('Preview image URL')}
                  <Input
                    type='url'
                    placeholder='https://'
                    value={template.image ?? ''}
                    onChange={(e) =>
                      updateTemplate(index, { image: e.target.value })
                    }
                  />
                </label>
              </div>
              <label className='block space-y-1 text-sm'>
                {t('Prompt')}
                <Textarea
                  required
                  maxLength={12000}
                  value={template.prompt}
                  onChange={(e) =>
                    updateTemplate(index, { prompt: e.target.value })
                  }
                />
              </label>
            </div>
          ))}
        </section>
        <Button type='submit' disabled={saving}>
          {t('Save changes')}
        </Button>
      </fieldset>
    </form>
  )
}

function CommaField({
  label,
  values,
  onChange,
}: {
  label: string
  values?: string[]
  onChange: (values: string[]) => void
}) {
  return (
    <label className='space-y-1 text-sm'>
      {label}
      <Input
        key={values?.join(', ')}
        defaultValue={values?.join(', ')}
        onBlur={(e) =>
          onChange([
            ...new Set(
              e.target.value
                .split(',')
                .map((item) => item.trim())
                .filter(Boolean)
            ),
          ])
        }
      />
    </label>
  )
}
