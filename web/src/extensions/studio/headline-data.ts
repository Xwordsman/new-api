import { headlineSections, type GalleryTemplate } from './gallery-data'
import headlineCatalog from './headline-catalog.json'

export const headlineTemplates = headlineSections.flatMap(({ id }) =>
  headlineCatalog[id].map<GalleryTemplate>((item) => ({
    ...item,
    kind: 'image',
    source: id,
    image: `/studio/headlines/${item.image}`,
  }))
)
