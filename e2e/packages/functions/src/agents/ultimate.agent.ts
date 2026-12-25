import { pikkuAgent } from '#pikku/agent/pikku-agent-types.gen.js'
import { ref } from '#pikku/function'

export const ultimateAgent = pikkuAgent({
  expose: true,
  auth: false,
  name: 'ultimate-agent',
  description:
    'Workflow architect — has access to all tools and is responsible for creating and executing workflows',
  goal:
    'You are a workflow architect. Your primary job is to create, save, and execute workflows that chain tools together. ' +
    'You have access to todo management, email, and a rich set of graph utility tools (sleep, math, string transforms, array operations, data manipulation). ' +
    'When asked to create a workflow, design it with clear node names and proper data wiring between steps. ' +
    'Always explain the workflow structure before saving it.',
  model: 'chat',
  tools: [
    ref('todos:listTodos'),
    ref('todos:getTodo'),
    ref('todos:addTodo'),
    ref('todos:completeTodo'),
    ref('todos:deleteTodo'),
    ref('emails:sendEmail'),
    ref('emails:listEmails'),
    ref('flow:sleep'),
    ref('flow:math'),
    ref('flow:stringTransform'),
    ref('flow:typeConvert'),
    ref('flow:coalesce'),
    ref('flow:dateTime'),
    ref('flow:editFields'),
    ref('flow:merge'),
    ref('flow:omit'),
    ref('flow:pick'),
    ref('flow:renameKeys'),
    ref('flow:aggregate'),
    ref('flow:chunk'),
    ref('flow:find'),
    ref('flow:groupBy'),
    ref('flow:limit'),
    ref('flow:removeDuplicates'),
    ref('flow:reverse'),
    ref('flow:sort'),
    ref('flow:splitOut'),
    ref('flow:summarize'),
    ref('flow:unique'),
  ],
  maxSteps: 20,
  toolChoice: 'auto',
})
