/**
 * The binary file types a project keeps in Git LFS, by extension. Text formats
 * (code, SVG, lockfiles, ASCII `.gltf`) stay in git, where their diffs read.
 * `stl`, `gcode`, `step` and `stp` can be text and are listed on purpose: they
 * are machine written and large.
 */
export const LFS_EXTENSIONS: readonly string[] = Object.freeze([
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
  'jxl',
  'icns',
  'exr',
  'hdr',
  'dng',
  'cr2',
  'nef',
  // video and audio
  'mp4',
  'mov',
  'webm',
  'mkv',
  'avi',
  'mp3',
  'wav',
  'ogg',
  'flac',
  'm4a',
  'aac',
  // 3D and print
  'glb',
  'stl',
  '3mf',
  'blend',
  'step',
  'stp',
  'gcode',
  'bgcode',
  'fbx',
  'usdz',
  'ktx2',
  // documents
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'odt',
  'ods',
  'odp',
  // fonts
  'woff',
  'woff2',
  'ttf',
  'otf',
  'eot',
  // archives
  'zip',
  'gz',
  'tgz',
  '7z',
  'tar',
  'bz2',
  'xz',
  'rar',
  'zst',
  // compiled code and installers
  'wasm',
  'jar',
  'exe',
  'dll',
  'so',
  'dylib',
  'bin',
  'dmg',
  'iso',
  'apk',
  // databases and model weights
  'sqlite',
  'sqlite3',
  'db',
  'parquet',
  'onnx',
  'safetensors',
  'gguf',
])

const anyCase = (extension: string): string =>
  extension.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`)

/** The `.gitattributes` line that keeps one type in LFS, whatever the file name's case. */
export const lfsAttributesLine = (extension: string): string =>
  `*.${anyCase(extension)} filter=lfs diff=lfs merge=lfs -text`

/** The `.gitattributes` lines for every type in `LFS_EXTENSIONS`. */
export const lfsGitattributesLines = (
  extensions: readonly string[] = LFS_EXTENSIONS
): string[] => extensions.map(lfsAttributesLine)
