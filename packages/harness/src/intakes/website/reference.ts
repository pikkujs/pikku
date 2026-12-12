import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HarnessInfraError } from '../../engine/finding.js'
import { parseReferenceManifest } from '../../engine/references.js'
import { redact } from '../../engine/redact.js'
import { pikkuHarnessReference } from '../../harness.js'
import { captureDataGate } from './capture-data.js'
import {
  planEvidenceGate,
  planShapeGate,
  websitePlanReviewGate,
} from './plan-gates.js'

const STDERR_TAIL = 2000

/**
 * A website, gathered by code: `pikku ui pages capture` runs here and is waited
 * for, so no agent decides whether the capture ran or whether it finished. The
 * gates are the ones that check the capture and then the plan made from it.
 */
export const websiteReference = pikkuHarnessReference<
  { url: string; pages?: string[] },
  { pikkuBinary: string }
>({
  name: 'website',
  description:
    'A website, captured page by page: its text, pictures, layout and behaviour.',
  input: {
    type: 'object',
    properties: {
      url: { type: 'string' },
      pages: { type: 'array', items: { type: 'string' } },
    },
    required: ['url'],
  },
  skill: 'pikku-site-archaeology',
  gather: async ({ pikkuBinary }, { url, pages }, { reference }) => {
    if (!/^https?:\/\/[^\s]+$/.test(url))
      throw new HarnessInfraError(
        'precondition',
        'A website to capture is an http or https address'
      )
    if (pages?.some((page) => !page.startsWith('/') || page.includes(',')))
      throw new HarnessInfraError(
        'precondition',
        'The pages to capture are paths that start with / and hold no comma'
      )
    const startedAt = Date.now()
    const args = [
      'ui',
      'pages',
      'capture',
      url,
      '--out',
      reference.out,
      ...(pages?.length ? ['--page', pages.join(',')] : []),
    ]
    let stderr = ''
    const exit = await new Promise<number | null>((resolve, reject) => {
      // Its own process group: the capture starts a browser, and stopping the run has to stop that too.
      const child = spawn(pikkuBinary, args, {
        detached: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      })
      const stop = () => {
        try {
          process.kill(-child.pid!, 'SIGTERM')
        } catch {}
      }
      if (reference.signal.aborted) stop()
      else reference.signal.addEventListener('abort', stop, { once: true })
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL)
      })
      child.once('error', (error) =>
        reject(
          new HarnessInfraError(
            'missing-binary',
            `Could not run ${pikkuBinary}: ${error.message}`
          )
        )
      )
      child.once('close', (code) => {
        reference.signal.removeEventListener('abort', stop)
        if (reference.signal.aborted)
          reject(new HarnessInfraError('aborted', 'The capture was stopped'))
        else resolve(code)
      })
    })
    if (exit !== 0)
      throw new HarnessInfraError(
        'exit-code',
        `The capture of ${url} exited with ${exit}`,
        { output: redact(stderr), exitCode: exit ?? undefined }
      )
    let text: string
    try {
      text = readFileSync(join(reference.out, 'reference.json'), 'utf8')
    } catch {
      throw new HarnessInfraError(
        'unparseable',
        `The capture of ${url} left no reference.json`
      )
    }
    const manifest = parseReferenceManifest(text, reference.id)
    // A manifest from an earlier capture is not the answer to this one.
    if (!manifest || Date.parse(manifest.source.at) < startedAt - 1000)
      throw new HarnessInfraError(
        'unparseable',
        `The capture of ${url} left no usable, new reference.json`
      )
    return manifest
  },
  intake: {
    gates: [
      captureDataGate,
      planEvidenceGate,
      planShapeGate,
      websitePlanReviewGate,
    ],
  },
})
