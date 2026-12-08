import {
  AudioLines,
  Clapperboard,
  FilePenLine,
  Film,
  ImageIcon,
  ImagePlus,
  LayoutGrid,
  ScanEye,
  ScrollText,
  Shuffle,
  Sparkles,
  Type,
  Users,
} from 'lucide-react'

import type { Stage } from './drama-state'

export const dramaStages = {
  idea: {
    label: 'One-sentence idea',
    description: 'Who is in your story and what happens to them?',
    icon: Type,
    tone: 'idea',
  },
  script: {
    label: 'Script',
    description: 'Develop a story idea into a script with actions and dialogue',
    icon: ScrollText,
    tone: '0',
  },
  shots: {
    label: 'Storyboard table',
    description:
      'Break the script into scenes and edit the prompts and captions',
    icon: LayoutGrid,
    tone: '1',
  },
  assets: {
    label: 'Character and scene library',
    description:
      'Create reference images for recurring characters and settings',
    icon: Users,
    tone: '2',
  },
  images: {
    label: 'Storyboard images',
    description:
      'Generate images for each scene using character and setting references',
    icon: ImageIcon,
    tone: '3',
  },
  videos: {
    label: 'Scene videos',
    description: 'Turn the scene images into individual video clips',
    icon: Clapperboard,
    tone: '4',
  },
  speech: {
    label: 'Voiceover',
    description: 'Generate dialogue audio for scenes with captions',
    icon: AudioLines,
    tone: '5',
  },
  film: {
    label: 'Final video',
    description: 'Join scene videos and add available subtitles and voiceover',
    icon: Film,
    tone: '6',
  },
  upload: {
    label: 'Image input',
    description: 'Add a reference image',
    icon: ImagePlus,
    tone: '2',
  },
  prompt: {
    label: 'Prompt',
    description: 'Enter a prompt',
    icon: Type,
    tone: 'idea',
  },
  vision: {
    label: 'Reverse image prompt',
    description: 'Describe a reference image as a prompt',
    icon: ScanEye,
    tone: '0',
  },
  rewrite: {
    label: 'Rewrite prompt',
    description: 'Rewrite a prompt for a new subject or style',
    icon: Shuffle,
    tone: '4',
  },
  note: {
    label: 'Image-text notes',
    description: 'Write a note from a topic and reference materials',
    icon: FilePenLine,
    tone: '6',
  },
  image: {
    label: 'Generate image',
    description: 'Generate an image using the connected inputs',
    icon: Sparkles,
    tone: '3',
  },
  video: {
    label: 'Generate video',
    description: 'Generate a video using the connected inputs',
    icon: Clapperboard,
    tone: '4',
  },
} as const satisfies Record<
  Stage,
  { label: string; description: string; icon: typeof Sparkles; tone: string }
>
