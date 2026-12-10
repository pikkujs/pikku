import { defineCLICommands, pikkuCLICommand } from '#pikku/addon/cli'
import { next, renderNext } from './functions/next.function.js'
import {
  ChangesList,
  renderChangesList,
} from './functions/changes-list.function.js'
import {
  ChangesNext,
  renderChangesNext,
} from './functions/changes-next.function.js'
import {
  ChangesShow,
  renderChangesShow,
} from './functions/changes-show.function.js'
import {
  ChangesFile,
  renderChangesFile,
} from './functions/changes-file.function.js'
import {
  ChangesClaim,
  renderChangesClaim,
} from './functions/changes-claim.function.js'
import {
  ChangesAsk,
  renderChangesAsk,
} from './functions/changes-ask.function.js'
import {
  ChangesQuestionAdd,
  ChangesQuestionAnswer,
  ChangesQuestionList,
  renderChangesQuestionAdd,
  renderChangesQuestionAnswer,
  renderChangesQuestionList,
} from './functions/changes-question.function.js'
import {
  ChangesShot,
  renderChangesShot,
} from './functions/changes-shot.function.js'
import {
  ChangesReply,
  renderChangesReply,
} from './functions/changes-reply.function.js'
import {
  ChangesDone,
  renderChangesDone,
} from './functions/changes-done.function.js'
import {
  ChangesBacklog,
  ChangesReady,
  ChangesStart,
  renderChangesBacklog,
  renderChangesReady,
  renderChangesStart,
} from './functions/changes-move.function.js'
import {
  ChangesMerge,
  renderChangesMerge,
} from './functions/changes-merge.function.js'
import {
  ChangesRelease,
  renderChangesRelease,
} from './functions/changes-release.function.js'
import {
  ChangesRun,
  renderChangesRun,
} from './functions/changes-run.function.js'

export const changesCommands = defineCLICommands({
  list: pikkuCLICommand({
    func: ChangesList,
    render: renderChangesList,
    description:
      'Open changes for a project, grouped the way they will be worked',
    options: {
      projectId: {
        description:
          'Project writes are registered with (defaults to the linked checkout)',
        short: 'p',
      },
      stageId: { description: 'Only changes filed on this stage' },
      route: {
        description: 'Only changes filed on this route, e.g. /checkout',
      },
      groupId: { description: 'Only changes in this group' },
      pickupOnly: {
        description: 'Skip items still held for the person who just filed them',
        default: false,
      },
      includeDone: {
        description: 'Also return done and dismissed items',
        default: false,
      },
      limit: {
        description: 'How many to return (default 50, max 200)',
        type: 'number',
      },
      apiUrl: { description: 'Override the API URL for this call' },
    },
  }),
  wait: pikkuCLICommand({
    func: ChangesNext,
    render: renderChangesNext,
    description:
      'Wait until there is work — an item past its grace window, or an answer to a question you asked — then print it and exit. Run it in the background instead of polling. Exits 0 with work, 2 on --timeout/--once with none, 3 when the session is refused',
    options: {
      projectId: {
        description:
          'Project writes are registered with (defaults to the linked checkout)',
        short: 'p',
      },
      route: {
        description: 'Only changes filed on this route, e.g. /checkout',
      },
      claim: {
        description:
          'Claim what it finds as one group before returning, so no other harness takes it',
        default: false,
      },
      claimedBy: {
        description:
          'Who you are, e.g. claude-code — needed with --claim, and wakes you when someone answers a question you asked',
      },
      title: { description: 'What to call the group --claim forms' },
      leaseMinutes: {
        description: 'Lease for --claim (default 30)',
        type: 'number',
      },
      interval: {
        description: 'Seconds between checks (default 15, minimum 5)',
        type: 'number',
      },
      timeout: {
        description: 'Give up after this many seconds and exit 2',
        type: 'number',
      },
      once: {
        description: 'Check once without waiting; exit 2 if there is nothing',
        default: false,
      },
      apiUrl: { description: 'Override the API URL for this call' },
    },
  }),
  show: pikkuCLICommand({
    parameters: '[changeId]',
    func: ChangesShow,
    render: renderChangesShow,
    description:
      'One change with its thread, its circled elements and the build it was filed against. Takes 2, #2 or the uuid',
    options: {
      changeId: {
        description: 'The change to read — 2, #2 or its uuid',
      },
      apiUrl: { description: 'Override the API URL for this call' },
    },
  }),
  file: pikkuCLICommand({
    func: ChangesFile,
    render: renderChangesFile,
    description:
      'File an item from outside the panel — the words, without the screenshot the panel would have attached',
    options: {
      projectId: {
        description:
          'Project writes are registered with (defaults to the linked checkout)',
        short: 'p',
      },
      stageId: {
        description: 'Stage to file against (defaults to the only stage)',
      },
      title: {
        description: 'The requirement, in one line',
        short: 't',
      },
      plan: {
        description:
          'File a whole plan in one call from a JSON file (or - for stdin): [{ "ref", "title", "body", "specialist", "dependsOn": [refs] }]. The first change is the data change every other one depends on. The plan is checked whole and refused with every problem named, or filed whole',
      },
      body: { description: 'The detail, if a line is not enough' },
      bodyFile: {
        description:
          'Read the body from a file — use this when it has newlines',
      },
      route: {
        description: 'The route it is about, e.g. /admin/rota',
      },
      locale: { description: 'Locale it was seen in, e.g. de' },
      specialist: {
        description:
          'The one specialist that builds this: build, frontend, artifacts, knowledge or emails. Left out, it is inferred from the words, falling back to build',
      },
      dependsOn: {
        description:
          'Changes that must be done before this one runs, repeatable — 2, #2 or the uuid',
      },
      waitsOn: {
        description:
          'Question ids (pikku changes question add) this change waits on, repeatable. It is held back only while a question is open with no recommended answer',
      },
      backlog: {
        description:
          'Track it without anyone picking it up — claim, next and wait skip it until `pikku changes ready`',
        type: 'boolean',
      },
      pages: {
        description:
          'The pages (route paths) it builds, comma separated, e.g. /,/about: written as its Pages: line, which done compares with the original (at most 5 in a site rebuilt from an original)',
      },
      checked: {
        description:
          'With --plan: the evidence and the shape of the plan were already checked, so only its structure is checked here',
        type: 'boolean',
      },
      planId: {
        description:
          'With --plan: the id of the run the plan comes from. Each body ends with a Plan-Id line, and filing the same id again files only the changes not filed yet',
      },
      apiUrl: { description: 'Override the API URL for this call' },
    },
  }),
  claim: pikkuCLICommand({
    func: ChangesClaim,
    render: renderChangesClaim,
    description:
      'Take a batch of items as one job under a lease. Naming items without a group creates the group',
    options: {
      projectId: {
        description: 'Project the items belong to',
        short: 'p',
      },
      groupId: {
        description: 'Claim an existing group instead of forming one',
      },
      changeIds: {
        description:
          'The items to take — #2, 2 or uuids — comma-separated or repeated',
        type: 'string[]',
      },
      title: { description: 'What to call the group being formed' },
      claimedBy: {
        description:
          'Who is taking it — shown in the panel while the lease is held',
      },
      leaseMinutes: {
        description:
          'How long to hold it before it returns to the queue (default 30)',
        type: 'number',
      },
      creates: {
        description:
          'Tables this changeset creates — comma-separated; implies --needs-plan',
        type: 'string[]',
      },
      alters: {
        description:
          'Tables this changeset alters — comma-separated; implies --needs-plan',
        type: 'string[]',
      },
      reads: {
        description:
          'Tables this changeset reads — it waits for whichever changeset creates them',
        type: 'string[]',
      },
      needsPlan: {
        description: 'Whether the changeset is planned before it is built',
        type: 'boolean',
      },
      worktree: {
        description:
          'Build it in its own checkout beside the repo, on changeset/<title>, so other changesets can run at the same time',
        type: 'boolean',
      },
      apiUrl: { description: 'Override the API URL for this call' },
    },
  }),
  ask: pikkuCLICommand({
    parameters: '[changeId]',
    func: ChangesAsk,
    render: renderChangesAsk,
    description:
      'Ask the person who filed an item what you need to know. The question is parked, not blocking',
    options: {
      changeId: { description: 'The item the question is about' },
      question: {
        description:
          'One decision, in the filer’s vocabulary. Name the choices with --option, not as “(a) … (b) …” inside this text',
        short: 'q',
      },
      option: {
        description:
          'A choice the filer can click, repeatable — e.g. --option "Reprice them" --option "Leave them". Without these they have to type an answer',
        type: 'string[]',
      },
      authorName: { description: 'Who is asking, e.g. claude-code' },
      apiUrl: { description: 'Override the API URL for this call' },
    },
  }),
  question: {
    description:
      'Questions only the site owner can answer: file one with a recommended answer and carry on; a person answers it in Studio',
    subcommands: {
      add: pikkuCLICommand({
        func: ChangesQuestionAdd,
        render: renderChangesQuestionAdd,
        description:
          'File a project-level question. A change waiting on it is held back only while it is open and has no --recommended answer',
        options: {
          text: {
            description:
              'The decision, in the site owner’s vocabulary. Name the choices with --option',
            short: 'q',
          },
          id: {
            description:
              'A short kebab slug, e.g. payment-provider (derived from the text when left out)',
          },
          recommended: {
            description:
              'The answer you will build on if nobody answers. Always give one; without it the changes waiting on the question cannot be built',
          },
          option: {
            description: 'A choice the person can click, repeatable',
            type: 'string[]',
          },
          waitsOn: {
            description:
              'Changes that wait on this question, repeatable — 2, #2 or the uuid',
            type: 'string[]',
          },
          apiUrl: { description: 'Override the API URL for this call' },
        },
      }),
      list: pikkuCLICommand({
        func: ChangesQuestionList,
        render: renderChangesQuestionList,
        description:
          'List questions (open by default). Empty on a project that keeps none',
        options: {
          status: {
            description: 'open (default), answered or all',
            choices: ['open', 'answered', 'all'],
          },
          changeId: {
            description: 'Only the questions this change waits on',
          },
          apiUrl: { description: 'Override the API URL for this call' },
        },
      }),
      answer: pikkuCLICommand({
        parameters: '[id]',
        func: ChangesQuestionAnswer,
        render: renderChangesQuestionAnswer,
        description: 'Not available here: answers come from a person in Studio',
        options: {
          id: { description: 'The question' },
        },
      }),
    },
  },
  reply: pikkuCLICommand({
    func: ChangesReply,
    render: renderChangesReply,
    parameters: '[changeId]',
    description:
      'Say something on an item’s thread without asking (which parks it) or closing it (done --note) — e.g. why you are not doing it, or what it is blocked on',
    options: {
      changeId: { description: 'The item to reply on — 2, #2 or its uuid' },
      message: {
        description: 'What to say, in the filer’s vocabulary',
        short: 'm',
      },
      image: {
        description:
          'Path to a screenshot to attach as evidence, e.g. what you saw when you could not reproduce it',
      },
      imageLabel: {
        description: 'What to call the screenshot (default “screenshot”)',
      },
      contentType: {
        description:
          'image/png, image/jpeg or image/webp (inferred from --image)',
      },
      authorName: { description: 'Who is replying, e.g. claude-code' },
      person: {
        description:
          'Post it as the person answering, not as an agent: a parked (needs answer) change goes back to in progress. Local queue only',
        type: 'boolean',
      },
      apiUrl: { description: 'Override the API URL for this call' },
    },
  }),
  shot: pikkuCLICommand({
    parameters: '[changeId]',
    func: ChangesShot,
    render: renderChangesShot,
    description:
      'Attach a rendered option to an item’s thread. The panel turns a set of them into a pick-one',
    options: {
      changeId: { description: 'The item the options belong to' },
      label: {
        description:
          'What to call this variant in the picker, e.g. “Grouped totals”',
      },
      image: { description: 'Path to the image file to attach' },
      imageBase64: {
        description: 'The image itself, base64, instead of --image',
      },
      contentType: {
        description:
          'image/png, image/jpeg or image/webp (inferred from --image)',
      },
      kind: {
        description:
          'option (a variant to choose between) or evidence (something to look at)',
        default: 'option',
      },
      authorName: { description: 'Who rendered it, e.g. claude-code' },
      apiUrl: { description: 'Override the API URL for this call' },
    },
  }),
  merge: pikkuCLICommand({
    func: ChangesMerge,
    render: renderChangesMerge,
    description:
      'Merge a finished changeset into this branch as one --no-ff commit with a Changeset trailer',
    options: {
      projectId: {
        description: 'Project the changeset belongs to',
        short: 'p',
      },
      groupId: { description: 'The changeset to merge' },
      apiUrl: { description: 'Override the API URL for this call' },
    },
  }),
  release: pikkuCLICommand({
    parameters: '<ref>',
    func: ChangesRelease,
    render: renderChangesRelease,
    description:
      'Give a changeset back to the queue before its lease runs out — for a builder that stopped with work left. Its worktree and branch are kept for whoever claims the group again. Local queue only',
    options: {
      ref: {
        description:
          'The changeset’s group id, or a change in it — 2, #2 or its uuid',
      },
    },
  }),
  run: pikkuCLICommand({
    func: ChangesRun,
    render: renderChangesRun,
    description:
      'Build the queue with agents, up to --parallel at once, each in its own changeset worktree: claims, prepares and starts them, gives leases back, merges finished changesets, repairs a red main checkout and works merge conflicts, until nothing planned is left or --max-minutes is up. Prints one line per event',
    options: {
      agent: {
        description:
          'The shell command that runs one agent: the prompt comes on stdin, the change in PIKKU_CHANGE_ID, PIKKU_CHANGESET_GROUP and PIKKU_CHANGESET_WORKTREE',
      },
      parallel: {
        description: 'Agents at once (1 to 3, default 3)',
        type: 'number',
      },
      tries: {
        description:
          'Agent starts per change before its worktree is given up (default 2)',
        type: 'number',
      },
      stallMinutes: {
        description:
          'Minutes without output before an agent is stopped and its change goes back in the queue (default 10; 0 is off)',
        type: 'number',
      },
      maxMinutes: {
        description:
          'Stop the whole run after this many minutes, giving every lease back',
        type: 'number',
      },
    },
  }),
  done: pikkuCLICommand({
    parameters: '[changeId]',
    func: ChangesDone,
    render: renderChangesDone,
    description:
      'Tick an item off, recording the branch and commit that closed it so the panel can strike it through',
    options: {
      changeId: { description: 'The item that is done' },
      branch: {
        description: 'Branch the fix landed on (defaults to this checkout)',
      },
      headCommit: {
        description: 'Commit that closed it (defaults to this checkout)',
      },
      note: {
        description: 'What was done, for whoever reads the thread later',
      },
      authorName: { description: 'Who did it, e.g. claude-code' },
      apiUrl: { description: 'Override the API URL for this call' },
    },
  }),
  start: pikkuCLICommand({
    func: ChangesStart,
    render: renderChangesStart,
    parameters: '<changeIds...>',
    description:
      'Mark ready changes in progress: the work has begun. A change left in progress whose lease lapsed is picked up again by next',
    options: {
      apiUrl: { description: 'Override the API URL for this call' },
    },
  }),
  backlog: pikkuCLICommand({
    func: ChangesBacklog,
    render: renderChangesBacklog,
    parameters: '<changeIds...>',
    description:
      'Move changes to the backlog: still listed and tracked, never claimed or picked up by next and wait',
    options: {
      apiUrl: { description: 'Override the API URL for this call' },
    },
  }),
  ready: pikkuCLICommand({
    func: ChangesReady,
    render: renderChangesReady,
    parameters: '<changeIds...>',
    description: 'Move backlog changes to ready so they can be picked up',
    options: {
      apiUrl: { description: 'Override the API URL for this call' },
    },
  }),
  next: pikkuCLICommand({
    func: next,
    render: renderNext,
    description:
      'Decide what should run next — the agent, its skill and its work — from the state of the project',
    options: {
      prompt: {
        description:
          'A request for this project; it is turned into changes first',
      },
      exec: {
        description:
          'Launch the chosen agent in this harness (pi or claude) instead of printing it',
      },
      harnessArg: {
        description: 'Passed through to the harness, e.g. -p — repeatable',
        type: 'string[]',
      },
      loop: {
        description:
          'With --exec, route again after each agent until there is nothing to do',
        type: 'boolean',
      },
      parallel: {
        description:
          'Route an agent even while another changeset is running; each works its own in a worktree',
        type: 'boolean',
      },
      push: {
        description: 'Push after merging finished changesets',
        type: 'boolean',
      },
      merge: {
        description:
          'Merge finished changesets before routing (the default); --no-merge only lists the work, so a loop can hold merges while the main branch is red',
        type: 'boolean',
        default: true,
      },
      mergeOne: {
        description:
          'Merge at most one finished changeset, so a merge lane can check the main branch after each merge',
        type: 'boolean',
      },
    },
  }),
})
