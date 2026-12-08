import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Sparkles, Trash2, Workflow } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { toIntlLocale } from '@/i18n/languages'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { studio, studioKey, type Project } from './api'
import { dramaStages } from './drama-stages'
import {
  newDrama,
  readDrama,
  stages,
  writeDrama,
  type Drama,
} from './drama-state'
import { StudioHeading } from './gallery'
import { StudioQueueBadge } from './studio-queue-badge'

import './drama.css'

const examples = [
  'A delivery rider meets a talking cat who claims to be a fallen guardian from heaven',
  'Working late one night, an office worker takes an elevator to a floor that does not exist',
  'Archaeologists open an ancient tomb and discover a food delivery order',
] as const

export default function DramaStudio({
  onOpen,
}: {
  onOpen: (project: Project, drama: Drama) => void
}) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const [idea, setIdea] = useState('')
  const [opening, setOpening] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Project>()
  const [deleting, setDeleting] = useState(false)
  const projects = useQuery({
    queryKey: [...studioKey, 'projects'],
    queryFn: studio.projects,
  })
  const recent =
    projects.data?.filter((project) => project.kind === 'comic') ?? []

  async function open(project?: Project, premise = '') {
    if (opening) return
    setOpening(true)
    try {
      if (project) {
        const saved = await studio.project(project.id)
        onOpen(saved, readDrama(saved.state, t('Character'), t('Location')))
      } else {
        const data = newDrama(premise)
        const date = new Intl.DateTimeFormat(
          toIntlLocale(i18n.resolvedLanguage ?? i18n.language),
          { dateStyle: 'short', timeStyle: 'short' }
        ).format(new Date())
        const name = premise
          ? `${t('Comic')} · ${[...premise].slice(0, 37).join('').trimEnd()}`
          : `${t('Comic')} ${date}`
        const draft: Project = {
          id: crypto.randomUUID(),
          name,
          kind: 'comic',
          state: writeDrama(data),
        }
        await studio.saveProject(draft)
        onOpen(draft, data)
        void client.invalidateQueries({ queryKey: [...studioKey, 'projects'] })
      }
    } catch (error) {
      toast.error(getServerErrorMessage(error, t('Could not open project')))
    } finally {
      setOpening(false)
    }
  }

  return (
    <section className='studio-drama'>
      <StudioHeading
        title={t('Comic studio')}
        description={t(
          'Create scripts, storyboards, character art, scene videos and a finished comic'
        )}
      >
        <StudioQueueBadge />
      </StudioHeading>
      <div className='studio-workflow-body'>
        <div className='studio-comic-hero'>
          <div>
            <h3>{t('Create a vertical comic from one sentence')}</h3>
            <p>
              {t(
                'Start with a story idea, then edit the script, shots, characters and videos as you go.'
              )}
            </p>
            <ul>
              <li>
                <Check />
                {t(
                  'By default: 1 episode, 6 shots, 5 seconds each, about 30 seconds in 9:16'
                )}
              </li>
              <li>
                <Check />
                {t(
                  'Subtitles are burned into the video. Scenes keep their original audio when no voice model is selected.'
                )}
              </li>
              <li>
                <Check />
                {t('Model calls use your site balance')}
              </li>
            </ul>
          </div>
          <form
            className='studio-story'
            onSubmit={(event) => {
              event.preventDefault()
              if (idea.trim()) void open(undefined, idea.trim())
            }}
          >
            <label htmlFor='drama-story'>{t('One-sentence story')}</label>
            <Textarea
              id='drama-story'
              value={idea}
              onChange={(event) => setIdea(event.target.value)}
              maxLength={4000}
              rows={3}
              placeholder={t('Who is in your story and what happens to them?')}
            />
            <div className='studio-story-examples'>
              {examples.map((example) => (
                <Button
                  key={example}
                  type='button'
                  size='xs'
                  variant='outline'
                  onClick={() => setIdea(t(example))}
                >
                  {t(example)}
                </Button>
              ))}
            </div>
            <div className='studio-story-actions'>
              <Button
                type='submit'
                className='studio-primary'
                disabled={!idea.trim() || opening}
              >
                <Sparkles />
                {t('Start creating')}
              </Button>
              <Button
                type='button'
                variant='ghost'
                disabled={opening}
                onClick={() => void open()}
              >
                {t('Start with a blank comic')}
              </Button>
            </div>
          </form>
        </div>
        <section>
          <h3 className='studio-workflow-label'>{t('Creation workflow')}</h3>
          <ol className='studio-project-grid studio-stage-grid'>
            {stages.slice(1).map((id) => {
              const { label, description, icon: Icon, tone } = dramaStages[id]
              return (
                <li key={id} className='studio-project-card'>
                  <span className='studio-tile-icon' data-tone={tone}>
                    <Icon />
                  </span>
                  <span>
                    <strong>{t(label)}</strong>
                    <small title={t(description)}>{t(description)}</small>
                  </span>
                </li>
              )
            })}
          </ol>
        </section>
        {projects.isError && (
          <EmptyState
            title={t('Could not load projects')}
            action={
              <Button variant='outline' onClick={() => void projects.refetch()}>
                {t('Retry')}
              </Button>
            }
          />
        )}
        {recent.length > 0 && (
          <section>
            <h3 className='studio-workflow-label'>{t('Recent comics')}</h3>
            <div className='drama-recent-grid'>
              {recent.map((project) => (
                <article key={project.id} className='drama-recent-item'>
                  <Button
                    variant='outline'
                    className='drama-recent-card'
                    onClick={() => void open(project)}
                    disabled={opening || deleting}
                  >
                    <span>
                      <Workflow />
                    </span>
                    <strong>{project.name}</strong>
                    <small>
                      {project.updated_at
                        ? new Intl.DateTimeFormat(
                            toIntlLocale(
                              i18n.resolvedLanguage ?? i18n.language
                            ),
                            { dateStyle: 'medium', timeStyle: 'short' }
                          ).format(project.updated_at * 1000)
                        : t('Saved')}
                    </small>
                  </Button>
                  <Button
                    size='icon-sm'
                    variant='outline'
                    className='drama-recent-delete'
                    aria-label={t('Delete project')}
                    title={t('Delete project')}
                    disabled={opening || deleting}
                    onClick={() => setDeleteTarget(project)}
                  >
                    <Trash2 />
                  </Button>
                </article>
              ))}
            </div>
          </section>
        )}
      </div>
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(undefined)
        }}
        title={t('Delete project')}
        desc={t(
          'The saved project will be removed. Its generated works stay in your library.'
        )}
        destructive
        confirmText={t('Delete')}
        isLoading={deleting}
        handleConfirm={async () => {
          if (!deleteTarget || deleting) return
          setDeleting(true)
          try {
            await studio.removeProject(deleteTarget.id)
            setDeleteTarget(undefined)
            await client.invalidateQueries({
              queryKey: [...studioKey, 'projects'],
            })
          } catch (error) {
            toast.error(
              getServerErrorMessage(error, t('Could not delete project'))
            )
          } finally {
            setDeleting(false)
          }
        }}
      />
    </section>
  )
}
