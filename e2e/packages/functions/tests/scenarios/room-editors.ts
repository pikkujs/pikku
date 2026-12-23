import { EditorClient } from './channel-client.js'

export type Sheet = Awaited<ReturnType<EditorClient['client']['rooms']['join']>>
export type Viewer = {
  editor: EditorClient
  peer?: { editor: EditorClient; sheet: Sheet; channelId: string }
  sheet: Sheet
  changes: string[]
  unsubscribe: () => void
}

const viewers = new Map<string, Viewer>()
export function viewerFor(runId: string) {
  const viewer = viewers.get(runId)
  if (!viewer) throw new Error('Watch a sheet first')
  return viewer
}

const editors = new Map<string, EditorClient[]>()
export function openRoomEditor(
  runId: string,
  apiUrl: string,
  headers?: Record<string, string>,
  path = '/editor'
) {
  const editor = new EditorClient(apiUrl, path, true, headers)
  const group = editors.get(runId) ?? []
  group.push(editor)
  editors.set(runId, group)
  return editor
}

export function watch(runId: string, viewer: Viewer) {
  viewers.set(runId, viewer)
}

export async function closeRoomEditors(
  _services: unknown,
  _input: unknown,
  { scenario }: { scenario: { runId: string } }
) {
  for (const editor of editors.get(scenario.runId) ?? []) editor.client.close()
  editors.delete(scenario.runId)
  viewers.delete(scenario.runId)
}
