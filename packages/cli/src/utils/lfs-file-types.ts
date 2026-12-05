/**
 * The binary file types a project keeps in Git LFS, by extension. Text formats
 * (code, SVG, lockfiles, ASCII `.gltf`) stay in git, where their diffs read.
 */
export const LFS_EXTENSIONS: readonly string[] = [
  // images
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'avif',
  'heic',
  'tif',
  'tiff',
  'ico',
  'bmp',
  'psd',
  // video and audio
  'mp4',
  'mov',
  'webm',
  'mp3',
  'wav',
  'ogg',
  // 3D and print
  'glb',
  'stl',
  '3mf',
  'blend',
  'step',
  'stp',
  'gcode',
  'bgcode',
  // documents
  'pdf',
  'pptx',
  'docx',
  'xlsx',
  // fonts
  'woff',
  'woff2',
  'ttf',
  'otf',
  // archives
  'zip',
  'gz',
  'tgz',
  '7z',
]

const anyCase = (extension: string): string =>
  extension.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`)

/** The `.gitattributes` line that keeps one type in LFS, whatever the file name's case. */
export const lfsAttributesLine = (extension: string): string =>
  `*.${anyCase(extension)} filter=lfs diff=lfs merge=lfs -text`

/** The `.gitattributes` lines for every type in `LFS_EXTENSIONS`. */
export const lfsGitattributesLines = (
  extensions: readonly string[] = LFS_EXTENSIONS
): string[] => extensions.map(lfsAttributesLine)
