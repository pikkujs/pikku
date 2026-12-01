import { hasScopes } from '../../scopes.js'

/**
 * Which of the product's agents a virtual user can actually talk to.
 *
 * An agent is not something a virtual user declares. It is something a virtual user
 * *reaches*, under exactly the rule an RPC is reached by: `CoreAgent.scopes`
 * is checked against the session, so a virtual user holding the scopes an agent
 * requires finds it in front of them, and one that does not, does not.
 *
 * That is the whole reason a virtual user has no `agent:` field. Naming one would
 * add no capability the roles do not already confer, and would narrow the
 * virtual user to a single brain when the interesting behaviour is the choice
 * between calling the API directly and handing the work to a specialist.
 */

/** The part of an agent's meta this needs. */
export interface AgentReachability {
  description?: string
  scopes?: readonly string[]
  auth?: boolean
  /** Only an `expose: true` agent answers from outside (`assertAgentExposed`); any other is a 404. */
  expose?: boolean
}

/** One agent, as it is offered to a virtual user. */
export interface ReachableAgent {
  name: string
  description?: string
}

/**
 * The agents to offer, named by the key they are registered under.
 *
 * That key is the export's own name, which is what `addAgent` stores and what
 * `resolveAgent` looks up. The `name` an agent declares in its config is a
 * display label and is frequently something else entirely — offering that one
 * hands the virtual user a name the server cannot resolve, and the run dies on a
 * 500 the moment it takes the offer.
 *
 * Like {@link reachableCatalogue}, this narrows *what is offered* and never
 * what is enforced: the server decides who may talk to what, and an agent
 * answering a virtual user this filter would have withheld is a finding rather than
 * a bug here.
 *
 * An agent declaring no scopes is offered to everybody, on the same terms as a
 * function that gates itself with none — undeclared is not the same as denied,
 * and inventing a denial here would hide the endpoints that really are open.
 */
export const reachableAgents = (
  agents: Readonly<Record<string, AgentReachability>>,
  scopes?: readonly string[]
): ReachableAgent[] =>
  Object.entries(agents)
    .filter(([, agent]) => {
      // A virtual user calls an agent the way a caller outside the app does, and
      // an agent that is not exposed answers that caller 404.
      if (agent.expose !== true) {
        return false
      }
      if (!scopes || !agent.scopes?.length) {
        return true
      }
      return hasScopes(agent.scopes, scopes)
    })
    .map(([id, agent]) => ({
      name: id,
      ...(agent.description ? { description: agent.description } : {}),
    }))
