import type { Profile } from './api'

export const videoModes = [
  {
    id: 'text',
    label: 'Text to video',
    placeholder: 'Describe the scene, action, and camera movement…',
    references: 0,
  },
  {
    id: 'image',
    label: 'Image to video',
    placeholder: 'Describe how the reference image should move…',
    references: 1,
  },
  {
    id: 'frames',
    label: 'First and last frames',
    placeholder: 'Describe what happens between the first and last frames…',
    references: 2,
  },
] as const

export function supportedVideoModes(profile: Profile) {
  return profile.video_modes?.length
    ? profile.video_modes
    : videoModes
        .filter(({ references }) => references <= (profile.references ?? 0))
        .map(({ id }) => id)
}
