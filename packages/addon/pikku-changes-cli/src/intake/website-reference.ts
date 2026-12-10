import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pikkuHarnessReference } from '@pikku/harness'
import {
  HarnessInfraError,
  parseReferenceManifest,
} from '@pikku/harness/engine'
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
      const child = spawn(pikkuBinary, args, {
        signal: reference.signal,
        stdio: ['ignore', 'ignore', 'pipe'],
      })
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL)
      })
      child.once('error', (error) =>
        reject(
          reference.signal.aborted
            ? new HarnessInfraError('aborted', 'The capture was stopped')
            : new HarnessInfraError(
                'missing-binary',
                `Could not run ${pikkuBinary}: ${error.message}`
              )
        )
      )
      child.once('close', resolve)
    })
    if (exit !== 0)
      throw new HarnessInfraError(
        'exit-code',
        `The capture of ${url} exited with ${exit}`,
        { output: stderr, exitCode: exit ?? undefined }
      )
    const manifest = parseReferenceManifest(
      readFileSync(join(reference.out, 'reference.json'), 'utf8'),
      reference.id
    )
    if (!manifest)
      throw new HarnessInfraError(
        'unparseable',
        `The capture of ${url} left no usable reference.json`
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
