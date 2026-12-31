import assert from 'node:assert/strict'
import { unspeakableScripts, voiceForText } from '@pikku/core/agent'

export const testAgentVoiceRouting = () => {
  const voices = { han: 'chinese', kana: 'japanese', arabic: 'arabic' }
  const reply = '[الطلب_١٢٣] × 2'
  assert.deepEqual(unspeakableScripts(reply, voices), [])
  assert.equal(voiceForText(reply, voices), 'arabic')
  assert.equal(voiceForText('[_] ١٢٣', voices, 'default'), 'default')
  assert.equal(voiceForText('𠮷', voices), 'chinese')
  assert.equal(voiceForText('𠮷さん', voices), 'japanese')
  console.log('Agent voice routing passed')
}
