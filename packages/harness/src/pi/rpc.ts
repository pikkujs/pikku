import type { Readable } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'

/**
 * Calls `onLine` for every LF-terminated line. Pi's RPC framing splits on LF alone: a generic line
 * reader also splits on U+2028 and U+2029, which a JSON string may hold.
 */
export const lfLines = (stream: Readable, onLine: (line: string) => void) => {
  const decoder = new StringDecoder('utf8')
  let rest = ''
  const take = (text: string) => {
    const lines = (rest + text).split('\n')
    rest = lines.pop()!
    for (const line of lines) onLine(line.replace(/\r$/, ''))
  }
  stream.on('data', (chunk: Buffer) => take(decoder.write(chunk)))
  stream.on('end', () => {
    take(decoder.end())
    if (rest) onLine(rest)
    rest = ''
  })
}

export type PiImage = { type: 'image'; data: string; mimeType: string }

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}

/** The images of a prompt as RPC mode takes them: it refuses `@file` arguments. */
export const rpcImages = async (
  paths: string[],
  read: (path: string) => Promise<Buffer>
): Promise<PiImage[]> =>
  Promise.all(
    paths.map(async (path) => ({
      type: 'image' as const,
      data: (await read(path)).toString('base64'),
      mimeType:
        MIME[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ??
        'image/png',
    }))
  )

const DIALOGS = new Set(['select', 'confirm', 'input', 'editor'])

/**
 * The answer to an extension's dialog, which Pi waits on: nobody is there to answer it, so it is
 * cancelled. Undefined for any other event.
 */
export const dialogRefusal = (event: Record<string, unknown>) =>
  event.type === 'extension_ui_request' && DIALOGS.has(String(event.method))
    ? rpcCommand({
        type: 'extension_ui_response',
        id: event.id,
        cancelled: true,
      })
    : undefined

/** One RPC command as a line of Pi's stdin. */
export const rpcCommand = (command: Record<string, unknown>) =>
  `${JSON.stringify(command)}\n`
