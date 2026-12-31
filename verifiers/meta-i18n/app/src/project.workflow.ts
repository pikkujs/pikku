import { pikkuWorkflowFunc } from '#pikku/workflow'

export const projectStart = pikkuWorkflowFunc({
  title: 'Project start',
  description: 'Sets up a new project',
  func: async (_services, _data, { workflow }) => {
    await workflow.do('Make the project', 'listUsers', {})
    await workflow.do('Set up its workspace', 'listUsers', {})
  },
})
