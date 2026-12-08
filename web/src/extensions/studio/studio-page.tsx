import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  ArrowUp,
  ExternalLink,
  Images,
  PanelLeftClose,
  PanelLeftOpen,
  BookImage,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Film,
  Flame,
  FolderOpen,
  ImageIcon,
  LayoutTemplate,
  Menu,
  NotebookPen,
  Sparkles,
  Workflow,
} from 'lucide-react'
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
import { lazy, Suspense, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { getServerErrorMessage } from '@/lib/server-error-message'

import {
  studio,
  studioKey,
  type Catalog,
  type Choice,
  type Generation,
  type Media,
  type Mode,
  type Project,
  type Work,
} from './api'
import botanical from './assets/botanical.webp'
import cafe from './assets/cafe.webp'
import city from './assets/city.webp'
import coast from './assets/coast.webp'
import mountains from './assets/mountains.webp'
import type { CanvasProject } from './canvas-library'
import {
  PriceNotice,
  ReferenceInput,
  StudioModelPicker,
  StudioResult,
} from './components'
import { CoverComposer } from './cover-composer'
import { DeleteWorkDialog } from './delete-work-dialog'
import type { Drama } from './drama-state'
import { Gallery, StudioHeading, StudioWallet, TemplateImage } from './gallery'
import { hotTemplates, templateKey, type GalleryTemplate } from './gallery-data'
import { StudioGenerationHistory } from './generation-history'
import { headlineTemplates } from './headline-data'
import { choiceKey, useStudioGenerate } from './hooks'
import { aspectRatio } from './image-options'
import { ImageParameters } from './image-parameters'
import { ImageTask } from './image-task'
import { NoteComposer } from './note-composer'
import { StudioQueueBadge } from './studio-queue-badge'
import type { StudioStyleTemplate } from './style-data'
import { StylePicker } from './style-picker'
import { VideoComposer } from './video-composer'
import { supportedVideoModes } from './video-modes'
import { WorkLibrary } from './work-library'
import type { StillImageActions } from './work-media'

import './studio.css'
import './studio-resources.css'
import './studio-works.css'

const CanvasLibrary = lazy(() => import('./canvas-library'))
const CanvasEditor = lazy(() => import('./canvas-editor'))
const DramaStudio = lazy(() => import('./drama-studio'))
const DramaCanvas = lazy(() =>
  import('./drama-canvas').then(({ DramaCanvas }) => ({ default: DramaCanvas }))
)
const PromptCodex = lazy(() => import('./prompt-codex'))
const CodexPicker = lazy(() => import('./codex-picker'))
const TemplateLibrary = lazy(() => import('./template-library'))
const modes = {
  image: {
    title: 'Generate image',
    icon: ImageIcon,
    placeholder: 'Describe the image you want to create…',
  },
  video: {
    title: 'Generate video',
    icon: Film,
    placeholder: 'Describe the scene, action, and camera movement…',
  },
  note: {
    title: 'Illustrated note',
    icon: NotebookPen,
  },
  cover: {
    title: 'Cover design',
    icon: BookImage,
  },
} as const

const workflowTemplates = [
  // Illustrative photography from Unsplash, bundled with the application.
  {
    kind: 'image',
    title: 'Neon city',
    category: 'Cinematic',
    source: 'Studio selection',
    image: city,
    prompt:
      'A rain-soaked neon street at blue hour, backlit silhouettes, reflections in puddles, cinematic wide shot.',
  },
  {
    kind: 'image',
    title: 'Botanical still life',
    category: 'Photography',
    source: 'Studio selection',
    image: botanical,
    prompt:
      'An editorial still life of wildflowers in a clear glass vase on a warm stone plinth, morning light and soft shadows.',
  },
  {
    kind: 'cover',
    title: 'Travel journal cover',
    category: 'Editorial',
    source: 'Studio selection',
    image: coast,
    prompt:
      'An editorial cover about a quiet weekend by the sea, clean type, a coastal photo and generous white space.',
  },
  {
    kind: 'video',
    title: 'Cloud sea at sunrise',
    category: 'Cinematic',
    source: 'Studio selection',
    image: mountains,
    prompt:
      'Slow aerial push forward over a sea of clouds at sunrise, mountain peaks break through the clouds, subtle warm light.',
  },
  {
    kind: 'note',
    title: 'Weekend café guide',
    category: 'Lifestyle',
    source: 'Studio selection',
    image: cafe,
    prompt:
      'Write a friendly illustrated guide to a weekend café crawl, with a strong opening, three short sections and useful photography ideas.',
  },
].map<GalleryTemplate>((item) => ({
  ...item,
  kind: item.kind as Mode,
  builtIn: true,
}))

type View =
  | Mode
  | 'featured'
  | 'prompts'
  | 'templates'
  | 'works'
  | 'comic'
  | 'canvas'
const sections = {
  featured: { title: 'Inspiration headlines', icon: Flame },
  comic: { title: 'Comic studio', icon: Clapperboard },
  ...modes,
  canvas: { title: 'Infinite canvas', icon: Workflow },
  prompts: { title: 'Prompt gallery', icon: BookImage },
  templates: { title: 'Studio templates', icon: LayoutTemplate },
  works: { title: 'Studio library', icon: FolderOpen },
} as const
const menuGroups = [
  {
    title: 'Studio creation',
    items: ['featured', 'comic', 'image', 'video', 'note', 'cover', 'canvas'],
  },
  { title: 'Resources', items: ['prompts', 'templates', 'works'] },
] as const
const imageHeading = [
  'What would you like to create today?',
  'Generate images with reference photos, batch options and style templates',
] as const
export type DraftUpdate =
  | { style: StudioStyleTemplate }
  | { terms: string[] }
  | { references: Media[] }

type Transfer = {
  mode: Mode
  prompt: string
  coverTitle?: string
  size?: string
  quality?: string
  seconds?: string
  count?: number
  choice?: string
  references?: Media[]
  update?: DraftUpdate
  version: number
}

function templateOptions(style: StudioStyleTemplate, model?: Choice) {
  return {
    size: model?.sizes?.find(
      (size) => aspectRatio(size) === style.defaults.ratio
    ),
    quality: model?.qualities?.find(
      (quality) => quality.toLowerCase() === style.defaults.resolution
    ),
    count: Math.min(style.defaults.count, model?.max_images || 1),
  }
}

export function StudioPage({ standalone = false }: { standalone?: boolean }) {
  const { t } = useTranslation()
  const [view, setView] = useState<View>('featured')
  const [menu, setMenu] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [activeDrama, setActiveDrama] = useState<{
    project: Project
    data: Drama
    fromCanvas?: boolean
  }>()
  const [activeCanvas, setActiveCanvas] = useState<CanvasProject>()
  const editorOpen = !!activeDrama || !!activeCanvas
  const [openedWorkflows, setOpenedWorkflows] = useState<
    ('canvas' | 'comic')[]
  >([])
  const [openedResources, setOpenedResources] = useState<
    ('prompts' | 'templates')[]
  >([])
  const content = useRef<HTMLDivElement>(null)
  const galleryScroll = useRef(0)
  const [drafts, setDrafts] = useState<Partial<Record<Mode, Transfer>>>({})
  const client = useQueryClient()
  const catalog = useQuery({
    queryKey: [...studioKey, 'catalog'],
    queryFn: ({ signal }) => studio.catalog(signal),
    retry: false,
  })
  const data = catalog.data
  const referenceModel = data?.models.find(
    (model) => model.kind === 'image' && (model.references ?? 0) > 0
  )
  const templates = [
    ...new Map<string, GalleryTemplate>(
      [...hotTemplates, ...workflowTemplates, ...(data?.templates ?? [])].map(
        (item) => [templateKey(item), item]
      )
    ).values(),
  ]
  function openView(next: View) {
    setMenu(false)
    if (next !== view) {
      if (view === 'featured') {
        galleryScroll.current = content.current?.scrollTop ?? 0
      }
      if (content.current) content.current.scrollTop = 0
      setView(next)
      if (next === 'featured') {
        requestAnimationFrame(() => {
          if (content.current) content.current.scrollTop = galleryScroll.current
        })
      }
    }
    if (next === 'canvas' || next === 'comic') {
      setOpenedWorkflows((old) => (old.includes(next) ? old : [...old, next]))
    }
    if (next === 'prompts' || next === 'templates') {
      setOpenedResources((old) => (old.includes(next) ? old : [...old, next]))
    }
    if (next in modes) {
      const mode = next as Mode
      setDrafts((old) =>
        old[mode] ? old : { ...old, [mode]: { mode, prompt: '', version: 0 } }
      )
    }
  }
  function replaceDraft(draft: Omit<Transfer, 'version'>) {
    openView(draft.mode)
    setDrafts((old) => ({
      ...old,
      [draft.mode]: { ...draft, version: (old[draft.mode]?.version ?? 0) + 1 },
    }))
  }
  function updateDraft(mode: Mode, update: DraftUpdate) {
    openView(mode)
    setDrafts((old) => ({
      ...old,
      [mode]: { ...(old[mode] ?? { mode, prompt: '', version: 0 }), update },
    }))
  }
  const imageActions: StillImageActions = {
    reference: (media) => {
      if (!referenceModel) {
        toast.error(t('No eligible models'))
        return
      }
      updateDraft('image', { references: [media] })
    },
    video: (media) => {
      const model = data?.models.find(
        (model) =>
          model.kind === 'video' && supportedVideoModes(model).includes('image')
      )
      if (!model) {
        toast.error(t('No eligible models'))
        return
      }
      replaceDraft({
        mode: 'video',
        prompt: '',
        references: [media],
        choice: choiceKey(model),
      })
    },
  }
  function applyTemplate(template: GalleryTemplate) {
    const title = template.builtIn ? t(template.title) : template.title
    replaceDraft({
      mode: template.kind,
      prompt: template.prompt,
      coverTitle: template.kind === 'cover' ? title : undefined,
      size: template.size,
      quality: template.quality,
    })
  }
  const compactNavigation = (
    <>
      <Button
        className='studio-expand'
        size='icon-sm'
        variant='ghost'
        onClick={() => setCollapsed(false)}
        aria-label={t('Expand studio sidebar')}
        title={t('Expand studio sidebar')}
      >
        <PanelLeftOpen />
      </Button>
      <Popover open={menu} onOpenChange={setMenu}>
        <PopoverTrigger
          render={
            <Button
              size='icon-sm'
              variant='ghost'
              aria-label={t('Studio menu')}
            />
          }
        >
          <Menu />
        </PopoverTrigger>
        <PopoverContent
          align='start'
          className='max-h-[75dvh] w-60 overflow-y-auto rounded-2xl p-2'
        >
          <StudioNavigation view={view} navigate={openView} />
        </PopoverContent>
      </Popover>
    </>
  )
  return (
    <main
      id='content'
      className='studio-page'
      data-standalone={standalone || undefined}
      data-workspace-open={editorOpen || undefined}
    >
      {!standalone && (
        <div className='studio-page-title' hidden={editorOpen}>
          <h1>{t('Gallery')}</h1>
          <Button
            nativeButton={false}
            render={
              <Link
                to='/studio'
                search={{ workspace: true }}
                target='_blank'
                rel='noopener'
              />
            }
            variant='outline'
            size='sm'
          >
            {t('Open in new tab')} <ExternalLink />
          </Button>
        </div>
      )}
      <div
        className='studio-shell'
        data-view={view}
        data-collapsed={collapsed || undefined}
        hidden={editorOpen}
      >
        <aside className='studio-sidebar'>
          <div className='studio-brand'>
            <Images className='studio-brand-icon' />
            <span>{t('Creation studio')}</span>
            <Button
              size='icon-sm'
              variant='ghost'
              onClick={() => setCollapsed(true)}
              aria-label={t('Collapse studio sidebar')}
              title={t('Collapse studio sidebar')}
            >
              <PanelLeftClose />
            </Button>
          </div>
          <StudioNavigation view={view} navigate={openView} />
          <div className='studio-sidebar-footer'>
            <StudioWallet className='studio-primary w-full' />
          </div>
        </aside>
        <div className='studio-main'>
          {(view !== 'works' || !data) && (
            <div className='studio-compact-bar'>
              {compactNavigation}
              <span>{t('Creation studio')}</span>
            </div>
          )}
          <div ref={content} className='studio-content' dir='auto'>
            {catalog.isPending && <EmptyState title={t('Loading…')} />}
            {catalog.isError && (
              <EmptyState
                title={getServerErrorMessage(
                  catalog.error,
                  t('Creation studio is unavailable')
                )}
                action={
                  <Button
                    variant='outline'
                    onClick={() => void catalog.refetch()}
                  >
                    {t('Retry')}
                  </Button>
                }
              />
            )}
            {data && (
              <>
                {Object.values(drafts).map((draft) => (
                  <div
                    key={`${draft.mode}:${draft.version}`}
                    hidden={view !== draft.mode}
                    data-draft={draft.mode}
                  >
                    {draft.mode === 'video' ? (
                      <VideoComposer
                        catalog={data}
                        initial={draft}
                        active={view === draft.mode}
                      />
                    ) : null}
                    {draft.mode === 'note' && (
                      <NoteComposer
                        catalog={data}
                        initial={draft}
                        active={view === draft.mode}
                      />
                    )}
                    {draft.mode === 'cover' && (
                      <CoverComposer
                        catalog={data}
                        initial={draft}
                        active={view === draft.mode}
                      />
                    )}
                    {draft.mode === 'image' && (
                      <ImageComposer
                        catalog={data}
                        initial={draft}
                        active={view === draft.mode}
                        templates={templates.filter(
                          (item) => item.kind === draft.mode
                        )}
                        openGallery={() => openView('featured')}
                        imageActions={imageActions}
                      />
                    )}
                  </div>
                ))}
                <div hidden={view !== 'featured'}>
                  <Gallery
                    view='featured'
                    templates={headlineTemplates}
                    remix={applyTemplate}
                    openImage={() => openView('image')}
                  />
                </div>
                {openedResources.map((resource) => (
                  <div key={resource} hidden={view !== resource}>
                    <Suspense fallback={<EmptyState title={t('Loading…')} />}>
                      {resource === 'prompts' ? (
                        <PromptCodex
                          active={view === resource}
                          onUse={(terms) => updateDraft('image', { terms })}
                        />
                      ) : (
                        <TemplateLibrary
                          active={view === resource}
                          referenceLimit={referenceModel?.references ?? 0}
                          onReferences={(references) =>
                            updateDraft('image', { references })
                          }
                          onApply={(style) => {
                            updateDraft(style.target, { style })
                            toast.success(t('Template applied'))
                          }}
                        />
                      )}
                    </Suspense>
                  </div>
                ))}
                {view === 'works' && (
                  <WorkLibrary
                    navigation={compactNavigation}
                    openImage={() => openView('image')}
                    imageActions={imageActions}
                    remix={(work) => {
                      let mode: Mode = 'note'
                      if (work.kind === 'video' || work.kind === 'image') {
                        mode = work.kind
                      }
                      if (
                        work.source === 'cover' ||
                        (work.source === 'note' && work.kind === 'text')
                      ) {
                        mode = work.source
                      }
                      replaceDraft({
                        ...work.parameters,
                        mode,
                        prompt: work.prompt,
                        references: work.references,
                        choice: JSON.stringify([work.group, work.model]),
                      })
                    }}
                  />
                )}
                {openedWorkflows.map((kind) => (
                  <div
                    key={kind}
                    className='studio-workflow'
                    hidden={view !== kind}
                  >
                    <Suspense fallback={<EmptyState title={t('Loading…')} />}>
                      {kind === 'comic' ? (
                        <DramaStudio
                          onOpen={(project, drama) =>
                            setActiveDrama({ project, data: drama })
                          }
                        />
                      ) : (
                        <CanvasLibrary
                          active={view === 'canvas' && !editorOpen}
                          onOpen={(value) => {
                            if ('drama' in value) {
                              setActiveDrama({
                                project: value.project,
                                data: value.drama,
                                fromCanvas: true,
                              })
                            } else setActiveCanvas(value)
                          }}
                        />
                      )}
                    </Suspense>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      </div>
      {activeDrama && data && (
        <Suspense fallback={<EmptyState title={t('Loading…')} />}>
          <DramaCanvas
            key={activeDrama.project.id}
            catalog={data}
            project={activeDrama.project}
            initial={activeDrama.data}
            fromCanvas={activeDrama.fromCanvas}
            onClose={() => {
              setActiveDrama(undefined)
              void client.invalidateQueries({
                queryKey: [...studioKey, 'projects'],
              })
            }}
          />
        </Suspense>
      )}
      {activeCanvas && data && (
        <Suspense fallback={<EmptyState title={t('Loading…')} />}>
          <CanvasEditor
            key={activeCanvas.project.id}
            catalog={data}
            {...activeCanvas}
            onClose={() => {
              setActiveCanvas(undefined)
              void client.invalidateQueries({
                queryKey: [...studioKey, 'projects'],
              })
            }}
          />
        </Suspense>
      )}
    </main>
  )
}

function StudioNavigation({
  view,
  navigate,
}: {
  view: View
  navigate: (view: View) => void
}) {
  const { t } = useTranslation()
  return (
    <nav className='studio-nav' aria-label={t('Studio menu')}>
      {menuGroups.map((group) => (
        <div key={group.title}>
          <p>{t(group.title)}</p>
          {group.items.map((item) => {
            const { title, icon: Icon } = sections[item]
            let badge = ''
            if (item === 'featured') badge = 'HOT'
            else if (['comic', 'video', 'note', 'prompts'].includes(item)) {
              badge = 'NEW'
            }
            return (
              <Button
                key={item}
                variant='ghost'
                aria-current={view === item ? 'page' : undefined}
                onClick={() => navigate(item)}
              >
                <span className='studio-nav-icon'>
                  <Icon />
                </span>
                <span className='truncate'>{t(title)}</span>
                {badge && (
                  <span aria-hidden='true' className='studio-nav-badge'>
                    {badge}
                  </span>
                )}
              </Button>
            )
          })}
        </div>
      ))}
    </nav>
  )
}

function appendPromptTerms(prompt: string, terms: string[]) {
  const current = prompt.trimEnd()
  const existing = current.toLowerCase()
  const added = terms.filter((term) => !existing.includes(term.toLowerCase()))
  return added.length
    ? [current, ...added].filter(Boolean).join(', ').slice(0, 12000)
    : prompt
}

function ImageComposer({
  catalog,
  initial,
  active,
  templates,
  openGallery,
  imageActions,
}: {
  catalog: Catalog
  initial: Transfer
  active: boolean
  templates: GalleryTemplate[]
  openGallery: () => void
  imageActions: StillImageActions
}) {
  const { t } = useTranslation()
  const generate = useStudioGenerate()
  const submitting = useRef(false)
  const strip = useRef<HTMLDivElement>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const latestCard = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<{
    title: string
    prompt: string
    builtIn: boolean
    template?: StudioStyleTemplate
  }>()
  const [appliedUpdate, setAppliedUpdate] = useState<DraftUpdate>()
  const [picking, setPicking] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [prompt, setPrompt] = useState(initial.prompt)
  const [choice, setChoice] = useState(initial.choice ?? '')
  const [size, setSize] = useState(initial.size ?? '')
  const [quality, setQuality] = useState(initial.quality ?? '')
  const [count, setCount] = useState(String(initial.count || 1))
  const [refs, setRefs] = useState<Media[]>(initial.references ?? [])
  const [busy, setBusy] = useState(false)
  const [work, setWork] = useState<Work>()
  const [latest, setLatest] = useState<{ work: Work; error?: string }>()
  const [deleting, setDeleting] = useState<Work>()
  const choices = catalog.models.filter((m) => m.kind === 'image')
  const model = choices.find((m) => choiceKey(m) === choice) ?? choices[0]
  const update = initial.update
  if (update && update !== appliedUpdate) {
    setAppliedUpdate(update)
    if ('style' in update) {
      const template = update.style
      const defaults = templateOptions(template, model)
      setStyle({
        title: template.title,
        prompt: template.description,
        builtIn: false,
        template,
      })
      if (defaults.size) setSize(defaults.size)
      if (defaults.quality) setQuality(defaults.quality)
      setCount(String(defaults.count))
    } else if ('terms' in update) {
      setPrompt(appendPromptTerms(prompt, update.terms))
    } else {
      const required = update.references.length
      const compatible = (entry: Choice) => (entry.references ?? 0) >= required
      const next = model && compatible(model) ? model : choices.find(compatible)
      if (next) {
        setChoice(choiceKey(next))
        setRefs(update.references)
        if (!next.sizes?.includes(size)) setSize('')
        if (!next.qualities?.includes(quality)) setQuality('')
        setCount(String(Math.min(Number(count), next.max_images || 1)))
      }
    }
  }
  const canGenerate = Boolean(!uploading && prompt.trim() && model)

  function submit() {
    if (!model || !canGenerate || submitting.current) return
    const styled = style
      ? `${prompt}\n\n${style.builtIn ? t(style.prompt) : style.prompt}`
      : prompt
    void generateImage(
      model,
      styled,
      {
        size: model.sizes?.includes(size) ? size : undefined,
        quality: model.qualities?.includes(quality) ? quality : undefined,
        count: Math.min(Number(count), model.max_images || 1),
      },
      refs.slice(0, model.references ?? 0)
    )
    setPrompt('')
    setStyle(undefined)
    setRefs([])
  }

  async function generateImage(
    model: Choice,
    text: string,
    parameters: Work['parameters'],
    references: Media[]
  ) {
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    setWork(undefined)
    const id = crypto.randomUUID()
    const pendingWork: Work = {
      id,
      created_at: Math.floor(Date.now() / 1000),
      model: model.model,
      group: model.group,
      kind: 'image',
      source: 'image',
      status: 'running',
      prompt: text,
      parameters,
      references,
    }
    setLatest({ work: pendingWork })
    requestAnimationFrame(() =>
      latestCard.current?.scrollIntoView?.({ block: 'nearest' })
    )
    try {
      const input: Partial<Generation> = {
        ...parameters,
        id,
        references: references.map((media) => media.id),
      }
      const result = await generate(model, 'image', text, input)
      setLatest({ work: result })
    } catch (error) {
      const message = getServerErrorMessage(error, t('Generation failed'))
      setLatest({ work: { ...pendingWork, status: 'failed' }, error: message })
      toast.error(message)
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  function regenerationModel(work: Work) {
    const match = choices.find(
      (choice) => choice.group === work.group && choice.model === work.model
    )
    if (!match) return
    const { size, quality, count = 1 } = work.parameters ?? {}
    if (
      (size && !match.sizes?.includes(size)) ||
      (quality && !match.qualities?.includes(quality))
    ) {
      return
    }
    if (
      count > (match.max_images || 1) ||
      (work.references?.length ?? 0) > (match.references ?? 0)
    ) {
      return
    }
    return match
  }

  function renderImageTask(task: Work, local = false) {
    return (
      <ImageTask
        work={task}
        local={local && busy}
        error={local ? latest?.error : undefined}
        active={active}
        disabled={busy || uploading}
        imageActions={imageActions}
        canRegenerate={(work) => Boolean(regenerationModel(work))}
        onEdit={(work) => {
          setPrompt(work.prompt)
          setStyle(undefined)
          const match =
            choices.find(
              (choice) =>
                choice.group === work.group && choice.model === work.model
            ) ?? model
          if (match) setChoice(choiceKey(match))
          setSize(work.parameters?.size ?? '')
          setQuality(work.parameters?.quality ?? '')
          setCount(
            String(
              Math.min(work.parameters?.count || 1, match?.max_images || 1)
            )
          )
          setRefs(work.references?.slice(0, match?.references ?? 0) ?? [])
          textarea.current?.focus()
        }}
        onRegenerate={(work) => {
          const match = regenerationModel(work)
          if (match) {
            void generateImage(
              match,
              work.prompt,
              work.parameters,
              work.references ?? []
            )
          }
        }}
        onDelete={setDeleting}
      />
    )
  }

  async function optimize() {
    const textModels = catalog.models.filter((entry) => entry.kind === 'text')
    const textModel =
      textModels.find((entry) => entry.group === model?.group) ?? textModels[0]
    if (!textModel || !prompt.trim() || submitting.current) return
    submitting.current = true
    setBusy(true)
    try {
      const output = await generate(
        textModel,
        'optimize',
        `${t('Rewrite this as a detailed creative prompt. Return only the revised prompt:')}\n${prompt}`
      )
      if (output.text) setPrompt(output.text)
      else setWork(output)
    } catch (error) {
      toast.error(getServerErrorMessage(error, t('Generation failed')))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return (
    <section className='studio-creation' data-mode='image'>
      <StudioHeading title={t(modes.image.title)} showAccount>
        {active && <StudioQueueBadge />}
      </StudioHeading>
      <div className='studio-composer studio-image-composer'>
        <StudioGenerationHistory
          active={active}
          source='image'
          kind='image'
          currentId={latest?.work.id}
          pending={busy}
          hideHeading
          renderWork={renderImageTask}
        >
          {latest && (
            <article key={latest.work.id} className='studio-generation-result'>
              <div ref={latestCard}>{renderImageTask(latest.work, true)}</div>
            </article>
          )}
        </StudioGenerationHistory>
        <header>
          <h3>{t(imageHeading[0])}</h3>
          <p>{t(imageHeading[1])}</p>
        </header>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
          className='studio-prompt-box'
        >
          <div className='studio-entry'>
            {Boolean(model?.references) && (
              <ReferenceInput
                media={refs}
                limit={model?.references ?? 0}
                onChange={setRefs}
                onUploadChange={setUploading}
                disabled={busy}
                tile
              />
            )}
            <Textarea
              ref={textarea}
              value={prompt}
              disabled={busy}
              onChange={(e) => setPrompt(e.target.value)}
              maxLength={12000}
              aria-label={t('Prompt')}
              placeholder={t(modes.image.placeholder)}
              className='resize-y border-0 bg-transparent px-2 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent'
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault()
                  if (!event.repeat) event.currentTarget.form?.requestSubmit()
                }
              }}
            />
          </div>
          <div className='studio-toolbar'>
            <StudioModelPicker
              value={model}
              choices={choices}
              disabled={busy || uploading}
              onChange={(next) => {
                setChoice(choiceKey(next))
                if (!next.sizes?.includes(size)) setSize('')
                if (!next.qualities?.includes(quality)) setQuality('')
                setCount(String(Math.min(Number(count), next.max_images || 1)))
              }}
            />
            {model && (
              <ImageParameters
                model={model}
                size={size}
                quality={quality}
                count={count}
                setSize={setSize}
                setQuality={setQuality}
                setCount={setCount}
                disabled={busy}
              />
            )}
            <StylePicker
              style={style?.builtIn ? t(style.title) : style?.title}
              selectedTemplateId={style?.template?.id}
              onChange={(template) =>
                setStyle(
                  template
                    ? {
                        title: template.title,
                        prompt: template.description,
                        builtIn: false,
                        template,
                      }
                    : undefined
                )
              }
              disabled={busy}
            />
            <Popover
              open={active && picking && !busy}
              onOpenChange={setPicking}
            >
              <PopoverTrigger
                disabled={busy}
                render={
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='rounded-full'
                  />
                }
              >
                <BookImage />
                {t('Browse codex')} <ChevronDown className='size-3' />
              </PopoverTrigger>
              {active && picking && !busy && (
                <PopoverContent
                  align='start'
                  sideOffset={8}
                  className='studio-picker studio-codex-picker'
                >
                  <Suspense
                    fallback={<span role='status'>{t('Loading…')}</span>}
                  >
                    <CodexPicker
                      prompt={prompt}
                      append={(term) =>
                        setPrompt((current) =>
                          appendPromptTerms(current, [term])
                        )
                      }
                    />
                  </Suspense>
                </PopoverContent>
              )}
            </Popover>
            <Button
              type='button'
              size='sm'
              variant='ghost'
              disabled={
                busy ||
                !prompt.trim() ||
                !catalog.models.some((m) => m.kind === 'text')
              }
              onClick={() => void optimize()}
              title={t('Optimize prompt (one paid text call)')}
            >
              <Sparkles /> {t('Optimize prompt')}
            </Button>
            <Button
              type='submit'
              disabled={busy || !canGenerate}
              size='icon'
              className='studio-primary studio-submit rounded-full'
              title={t(busy ? 'Generating…' : 'Generate')}
              aria-label={t(busy ? 'Generating…' : 'Generate')}
            >
              <ArrowUp />
            </Button>
          </div>
          <PriceNotice />
        </form>
        {work && (
          <div className='mt-6'>
            <StudioResult work={work} />
          </div>
        )}
        <section className='studio-inspiration'>
          <div className='flex items-center justify-between gap-2'>
            <h4>{t('Style inspiration')}</h4>
            <div className='flex items-center gap-1'>
              <Button
                variant='ghost'
                size='icon-sm'
                aria-label={t('Previous')}
                onClick={() =>
                  strip.current?.scrollBy({ left: -435, behavior: 'smooth' })
                }
              >
                <ChevronLeft />
              </Button>
              <Button
                variant='ghost'
                size='icon-sm'
                aria-label={t('Next')}
                onClick={() =>
                  strip.current?.scrollBy({ left: 435, behavior: 'smooth' })
                }
              >
                <ChevronRight />
              </Button>
            </div>
          </div>
          <div ref={strip} className='studio-inspiration-strip'>
            {templates.map((item) => (
              <Button
                key={templateKey(item)}
                variant='outline'
                className='studio-mini-template'
                disabled={busy}
                aria-pressed={style?.title === item.title}
                onClick={() =>
                  setStyle(
                    style?.title === item.title
                      ? undefined
                      : {
                          title: item.title,
                          prompt: item.prompt,
                          builtIn: Boolean(item.builtIn),
                        }
                  )
                }
              >
                <span>
                  <TemplateImage item={item} />
                </span>
                <span className='truncate'>
                  {item.builtIn ? t(item.title) : item.title}
                </span>
              </Button>
            ))}
            <Button
              variant='outline'
              className='studio-mini-template studio-inspiration-more'
              onClick={openGallery}
            >
              <Images />
              {t('Browse inspiration')}
            </Button>
          </div>
        </section>
      </div>
      <DeleteWorkDialog
        work={deleting}
        onClose={() => setDeleting(undefined)}
        onDelete={(id) =>
          setLatest((old) => (old?.work.id === id ? undefined : old))
        }
      />
    </section>
  )
}
