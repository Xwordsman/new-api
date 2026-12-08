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
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

export type Mode = 'image' | 'video' | 'note' | 'cover'
export type Kind = 'image' | 'video' | 'text' | 'vision' | 'speech'
export type Operation = Kind | 'edit' | 'responses'
export type Source = Mode | 'comic' | 'canvas' | 'optimize'
export type VideoMode = 'text' | 'image' | 'frames'
export type Profile = {
  model: string
  kind: Kind
  automatic?: boolean
  sizes?: string[]
  qualities?: string[]
  seconds?: string[]
  max_images?: number
  references?: number
  video_modes?: VideoMode[]
  voices?: string[]
}
export type Choice = Profile & {
  reference_video?: boolean
  group: string
  group_label: string
  operation?: Operation
}
export type Template = {
  title: string
  category: string
  source: string
  kind: Mode
  prompt: string
  image?: string
  size?: string
  quality?: string
}
export type Settings = {
  enabled: boolean
  profiles: Profile[] | null
  templates: Template[] | null
}
export type Catalog = {
  models: Choice[]
  templates: Template[] | null
  compose: boolean
}
export type QueueStatus = {
  enabled: boolean
  running: number
  queued: number
  user_limit: number
}
export type Media = { id: string; mime: string; size: number }
export type Work = {
  id: string
  created_at: number
  kind: Kind
  status:
    | 'running'
    | 'queued'
    | 'archiving'
    | 'completed'
    | 'unavailable'
    | 'failed'
  model: string
  group: string
  prompt: string
  source: Source
  text?: string
  media?: Media[]
  references?: Media[]
  parameters?: Pick<Generation, 'size' | 'quality' | 'seconds' | 'count'>
}
export type Project = {
  id: string
  kind: 'comic' | 'canvas'
  name: string
  state: string
  updated_at?: number
}
export type Generation = {
  id: string
  model: string
  group: string
  source: Source
  prompt: string
  size?: string
  quality?: string
  seconds?: string
  count?: number
  voice?: string
  speed?: number
  video_mode?: 'references'
  references?: string[]
  parent_id?: string
}
export type Clip = { video: string; audio?: string; caption: string }
export type CompositionOptions = { ratio: string; height: number; fps: number; subtitles: 'burn' | 'soft' | 'none'; sound: 'auto' | 'original' | 'mute' }

type Envelope<T> = { success: boolean; message: string; data: T }
const base = '/api/extensions/studio'
const oneUse = { singleUseAuthorization: true, skipErrorHandler: true }
export const studioKey = ['creation-studio'] as const

export const studio = {
  catalog: (signal: AbortSignal) => read<Catalog>('/catalog', signal),
  queue: (signal: AbortSignal) => read<QueueStatus>('/queue', signal),
  settings: () => read<Settings>('/settings'),
  saveSettings: async (settings: Settings) =>
    unwrap(await api.put<Envelope<Settings>>(`${base}/settings`, settings)),
  works: (
    params: { page: number; kind?: string; source?: string; search?: string },
    signal: AbortSignal
  ) =>
    api
      .get<Envelope<{ items: Work[] | null; more: boolean }>>(`${base}/works`, {
        params,
        signal,
      })
      .then(unwrap),
  work: (id: string, signal?: AbortSignal) =>
    read<Work>(`/works/${id}`, signal),
  archive: async (id: string, signal: AbortSignal) =>
    unwrap(
      await api.post<Envelope<Work>>(`${base}/works/${id}/archive`, undefined, {
        ...oneUse,
        signal,
        timeout: 200_000,
      })
    ),
  generate: async (op: Operation, generation: Generation) =>
    unwrap(
      await api.post<Envelope<Work>>(`${base}/generate/${op}`, generation, {
        ...oneUse,
        timeout: 720_000,
      })
    ),
  compose: async (name: string, clips: Clip[], options?: CompositionOptions) =>
    unwrap(
      await api.post<Envelope<Work>>(
        `${base}/compose`,
        { name, clips, options },
        { ...oneUse, timeout: 480_000 }
      )
    ),
  videoFrames: async (file: File) =>
    unwrap(
      await api.post<Envelope<Media[]>>(`${base}/video-frames`, file, {
        ...oneUse,
        timeout: 90_000,
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
      })
    ),
  upload: async (file: File) =>
    unwrap(
      await api.post<Envelope<Media>>(`${base}/media`, file, {
        ...oneUse,
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
      })
    ),
  blob: async (id: string, signal: AbortSignal) =>
    (
      await api.get<Blob>(`${base}/media/${id}`, {
        responseType: 'blob',
        signal,
        skipErrorHandler: true,
      })
    ).data,
  removeUpload: (id: string) =>
    api.delete<Envelope<null>>(`${base}/media/${id}`).then(unwrap),
  removeWork: (id: string) =>
    api.delete<Envelope<null>>(`${base}/works/${id}`).then(unwrap),
  projects: () => read<Project[] | null>('/projects'),
  project: (id: string) => read<Project>(`/projects/${id}`),
  saveProject: (project: Project) =>
    api
      .put<Envelope<null>>(`${base}/projects/${project.id}`, project)
      .then(unwrap),
  removeProject: (id: string) =>
    api.delete<Envelope<null>>(`${base}/projects/${id}`).then(unwrap),
}

function unwrap<T>(response: { data: Envelope<T> }): T {
  return requireServerSuccess(response.data).data
}

async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  return unwrap(
    await api.get<Envelope<T>>(`${base}${path}`, {
      signal,
      skipErrorHandler: true,
    })
  )
}
