import { useQuery, useQueryClient } from '@tanstack/react-query'
import { LayoutTemplate, Trash2, Workflow } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatTimestampRelative } from '@/lib/format'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { studio, studioKey, type Project } from './api'
import { readCanvas, type Canvas } from './canvas-state'
import {
  canvasTemplateIds,
  canvasTemplates,
  newCanvas,
  type CanvasTemplate,
} from './canvas-templates'
import { readDrama, type Drama } from './drama-state'
import { StudioHeading } from './gallery'
import { StudioQueueBadge } from './studio-queue-badge'

import './drama.css'
import './canvas.css'

export type CanvasProject = { project: Project; canvas: Canvas }
type Opened = CanvasProject | { project: Project; drama: Drama }

export function CanvasTemplatePicker({
  selected,
  onSelect,
  disabled,
}: {
  selected?: CanvasTemplate
  onSelect: (id: CanvasTemplate) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className='canvas-template-grid'>
      {canvasTemplateIds.map((id) => {
        const { label, description, icon, tone } = canvasTemplates[id]
        const Icon =
          selected === undefined && id !== 'blank' ? LayoutTemplate : icon
        return (
          <Button
            key={id}
            type='button'
            variant='outline'
            data-template={id}
            className='canvas-template'
            aria-pressed={selected === undefined ? undefined : selected === id}
            disabled={disabled}
            onClick={() => onSelect(id)}
          >
            <span
              className='drama-node-icon'
              data-tone={tone}
              aria-hidden='true'
            >
              <Icon />
            </span>
            <strong>{t(label)}</strong>
            <small>{t(description)}</small>
          </Button>
        )
      })}
    </div>
  )
}

export default function CanvasLibrary({
  active,
  onOpen,
}: {
  active: boolean
  onOpen: (value: Opened) => void
}) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [target, setTarget] = useState<Project>()
  const lock = useRef(false)
  const queryKey = [...studioKey, 'projects']
  const projects = useQuery({ queryKey, queryFn: studio.projects })
  const locale = toIntlLocale(i18n.resolvedLanguage ?? i18n.language)
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })

  async function open(selection: Project | CanvasTemplate) {
    if (lock.current) return
    const creating = typeof selection === 'string'
    lock.current = true
    setBusy(true)
    try {
      if (creating) {
        const canvas = newCanvas(selection, t)
        const project: Project = {
          id: crypto.randomUUID(),
          name:
            selection === 'blank'
              ? t('Untitled canvas')
              : t(canvasTemplates[selection].label),
          kind: 'canvas',
          state: JSON.stringify(canvas),
        }
        await studio.saveProject(project)
        onOpen({ project, canvas })
        void client.invalidateQueries({ queryKey })
      } else {
        const saved = await studio.project(selection.id)
        onOpen(
          saved.kind === 'comic'
            ? {
                project: saved,
                drama: readDrama(saved.state, t('Character'), t('Location')),
              }
            : { project: saved, canvas: readCanvas(saved.state) }
        )
      }
    } catch (error) {
      toast.error(
        getServerErrorMessage(
          error,
          creating ? t('Could not save project') : t('Could not open project')
        )
      )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return (
    <section className='canvas-library'>
      <StudioHeading
        title={t('Infinite canvas')}
        description={t(
          'Node workflows for comics, reverse prompting, remixing and generation'
        )}
        showAccount
      >
        {active && <StudioQueueBadge />}
      </StudioHeading>
      <div className='studio-workflow-body'>
        <section>
          <h3 className='studio-workflow-label'>{t('Create')}</h3>
          <CanvasTemplatePicker
            disabled={busy}
            onSelect={(template) => void open(template)}
          />
        </section>
        <section>
          <h3 className='studio-workflow-label'>{t('My canvases')}</h3>
          {projects.isPending && <EmptyState title={t('Loading…')} />}
          {projects.isError && (
            <EmptyState
              title={t('Could not load projects')}
              action={
                <Button
                  variant='outline'
                  onClick={() => void projects.refetch()}
                >
                  {t('Retry')}
                </Button>
              }
            />
          )}
          {projects.isSuccess && !projects.data?.length && (
            <EmptyState title={t('No canvases yet')} />
          )}
          <div className='canvas-project-grid'>
            {projects.data?.map((project) => (
              <article className='canvas-project' key={project.id}>
                <Button
                  variant='outline'
                  className='canvas-project-card'
                  disabled={busy}
                  onClick={() => void open(project)}
                >
                  <span className='canvas-project-cover' aria-hidden='true'>
                    <Workflow />
                  </span>
                  <span className='canvas-project-details'>
                    <strong title={project.name}>{project.name}</strong>
                    <small>
                      {project.updated_at ? (
                        <time
                          dateTime={new Date(
                            project.updated_at * 1000
                          ).toISOString()}
                          title={date.format(project.updated_at * 1000)}
                        >
                          {t('Updated {{time}}', {
                            time: formatTimestampRelative(
                              project.updated_at,
                              'seconds',
                              locale
                            ),
                          })}
                        </time>
                      ) : (
                        t('Saved')
                      )}
                    </small>
                  </span>
                </Button>
                <Button
                  size='icon-sm'
                  variant='outline'
                  className='canvas-project-delete'
                  aria-label={t('Delete project')}
                  title={t('Delete project')}
                  disabled={busy}
                  onClick={() => setTarget(project)}
                >
                  <Trash2 />
                </Button>
              </article>
            ))}
          </div>
        </section>
      </div>
      <ConfirmDialog
        open={!!target}
        onOpenChange={(open) => {
          if (!open && !busy) setTarget(undefined)
        }}
        destructive
        title={t('Delete project')}
        desc={t(
          'The saved project will be removed. Its generated works stay in your library.'
        )}
        confirmText={t('Delete')}
        isLoading={busy}
        handleConfirm={async () => {
          if (!target || lock.current) return
          lock.current = true
          setBusy(true)
          try {
            await studio.removeProject(target.id)
            setTarget(undefined)
            await client.invalidateQueries({ queryKey })
          } catch (error) {
            toast.error(
              getServerErrorMessage(error, t('Could not delete project'))
            )
          } finally {
            lock.current = false
            setBusy(false)
          }
        }}
      />
    </section>
  )
}
