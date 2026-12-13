/**
 * Type-level tests for `definePlugin`: valid declarations compile and invalid
 * ones fail with `@ts-expect-error`. Checked by `tsc -p tsconfig.type-tests.json`.
 */
import { definePlugin } from '../../../src/wirings/addon/define-plugin.js'
import type {
  DefinePlugin,
  StudioCardHead,
  StudioFigure,
  StudioManifest,
  StudioSourceInput,
  StudioVariantData,
} from '../../../src/wirings/addon/define-plugin.js'

declare module '../../../src/wirings/addon/define-plugin.js' {
  interface WidgetRegistry {
    verdict: StudioVariantData<'wrong' | 'fine'>
    trend: { points: number[] }
  }
}

const component = () => Promise.resolve({ default: null as unknown })
const problemCopy = { name: 'p__name', compact: 'p__compact' } as const

// Today's declarations compile unchanged.
const _screensOnly: StudioManifest = definePlugin({
  title: 'inbox__title',
  screens: [
    {
      path: '/inbox',
      title: 'inbox_screen__title',
      scope: 'project',
      nav: { area: 'project', icon: 'inbox', order: 10, badge: 'unread' },
      scopes: ['inbox:read'],
      component,
    },
    { path: '/docs', title: 'docs__title', scope: 'studio', app: 'dist' },
  ],
})
void _screensOnly

definePlugin({
  title: 't',
  // @ts-expect-error a screen field that does not exist is still refused
  screens: [{ path: '/a', title: 't', scope: 'team', component, naav: 1 }],
})

// Own widgets and core widgets are accepted in a slot.
definePlugin({
  title: 't',
  screens: [],
  widgets: {
    'release-chart': {
      title: 'w__title',
      description: 'w__description',
      states: ['full', 'tile'],
      actions: ['open'],
      component,
    },
  },
  arrangedScreens: {
    health: {
      path: '/health-next',
      title: 'health__title',
      scope: 'project',
      source: 'healthScreen',
      slots: [
        { widget: 'verdict', from: 'verdict', span: 'full' },
        { widget: 'release-chart', from: 'releases', compact: 'hide' },
      ],
    },
  },
})

definePlugin({
  title: 't',
  screens: [],
  arrangedScreens: {
    health: {
      path: '/health-next',
      title: 'health__title',
      scope: 'project',
      source: 'healthScreen',
      // @ts-expect-error neither a core widget nor one of the addon's own
      slots: [{ widget: 'pie', from: 'verdict' }],
    },
  },
})

definePlugin({
  title: 't',
  screens: [],
  widgets: {
    // @ts-expect-error an own widget may not take a core widget's id
    verdict: {
      title: 'w__title',
      description: 'w__description',
      states: ['full'],
      actions: [],
      component,
    },
  },
})

// `related` and `shows` name the addon's own kinds only.
definePlugin({
  title: 't',
  screens: [],
  things: {
    problem: {
      label: 'problem__label',
      source: 'problemCard',
      copy: { failed: problemCopy },
      parts: [{ widget: 'trend', from: 'trend' }],
      related: ['function'],
    },
    function: {
      label: 'function__label',
      source: 'fnCard',
      copy: { slow: problemCopy },
      parts: [],
    },
  },
  arrangedScreens: {
    home: {
      path: '/home-next',
      title: 'home__title',
      scope: 'project',
      source: 'homeScreen',
      slots: [],
      shows: ['problem', 'function'],
    },
  },
})

definePlugin({
  title: 't',
  screens: [],
  things: {
    problem: {
      label: 'problem__label',
      source: 'problemCard',
      copy: { failed: problemCopy },
      parts: [],
      // @ts-expect-error 'release' is not a kind this addon declares
      related: ['release'],
    },
  },
})

definePlugin({
  title: 't',
  screens: [],
  things: {
    problem: {
      label: 'problem__label',
      source: 'problemCard',
      copy: { failed: problemCopy },
      parts: [],
    },
  },
  arrangedScreens: {
    home: {
      path: '/home-next',
      title: 'home__title',
      scope: 'project',
      source: 'homeScreen',
      slots: [],
      // @ts-expect-error 'deploy' is not a kind this addon declares
      shows: ['deploy'],
    },
  },
})

// Typed against the addon's functions and catalog, as `#pikku/screens` does.
type Fns = {
  readonly healthScreen: {
    input: StudioSourceInput
    output: {
      verdict: StudioVariantData<'wrong' | 'fine'>
      traffic: { points: number[] }
    }
  }
  readonly startScreen: {
    input: StudioSourceInput
    output: { variant: 'new' | 'started'; steps: { points: number[] } }
  }
  readonly problemCard: {
    input: StudioSourceInput
    output: {
      head: StudioCardHead<'failed' | 'slow'>
      trend: { points: number[] }
    }
  }
  readonly partCard: {
    input: StudioSourceInput
    output: { head: StudioCardHead<'fine', 'fig_asked' | 'fig_asked_none'> }
  }
  readonly homeScreen: {
    input: StudioSourceInput
    output: {
      hello: StudioVariantData<'running'> & {
        figures: StudioFigure<'fig_app'>[]
      }
    }
  }
}
type Keys =
  | 'health__title'
  | 'problem__label'
  | 'verdict_wrong__headline'
  | 'verdict_fine__headline'
  | 'problem_failed__name'
  | 'problem_failed__compact'
  | 'problem_slow__name'
  | 'problem_slow__compact'
  | 'forget__label'
  | 'forget__confirm'
  | 'verdict__status'
  | 'why_timeout'
  | 'fig_asked__label'
  | 'fig_note'
  | 'nothing_yet'
  | 'tag'
const typedDefinePlugin = definePlugin as DefinePlugin<Fns, Keys>

const failed = {
  name: 'problem_failed__name',
  compact: 'problem_failed__compact',
} as const
const slow = {
  name: 'problem_slow__name',
  compact: 'problem_slow__compact',
} as const

typedDefinePlugin({
  title: 't',
  screens: [],
  things: {
    problem: {
      label: 'problem__label',
      source: 'problemCard',
      copy: { failed, slow },
      parts: [{ widget: 'trend', from: 'trend' }],
    },
  },
  arrangedScreens: {
    health: {
      path: '/health-next',
      title: 'health__title',
      scope: 'project',
      source: 'healthScreen',
      slots: [
        {
          widget: 'verdict',
          from: 'verdict',
          copy: {
            wrong: { headline: 'verdict_wrong__headline' },
            fine: { headline: 'verdict_fine__headline' },
          },
        },
        { widget: 'trend', from: 'traffic' },
      ],
    },
  },
})

typedDefinePlugin({
  title: 't',
  screens: [],
  arrangedScreens: {
    health: {
      path: '/health-next',
      title: 'health__title',
      scope: 'project',
      source: 'healthScreen',
      // @ts-expect-error 'nope' is not a key of healthScreen's output
      slots: [{ widget: 'verdict', from: 'nope' }],
    },
  },
})

typedDefinePlugin({
  title: 't',
  screens: [],
  arrangedScreens: {
    health: {
      path: '/health-next',
      title: 'health__title',
      scope: 'project',
      // @ts-expect-error 'missing' is not a function of the addon
      source: 'missing',
      slots: [],
    },
  },
})

typedDefinePlugin({
  title: 't',
  screens: [],
  things: {
    problem: {
      label: 'problem__label',
      source: 'problemCard',
      copy: { failed, slow },
      // @ts-expect-error 'verdict' is not a key of problemCard's output
      parts: [{ widget: 'verdict', from: 'verdict' }],
    },
  },
})

typedDefinePlugin({
  title: 't',
  screens: [],
  things: {
    problem: {
      label: 'problem__label',
      source: 'problemCard',
      // @ts-expect-error the source can return 'slow', which has no wording
      copy: { failed },
      parts: [],
    },
  },
})

typedDefinePlugin({
  title: 't',
  screens: [],
  arrangedScreens: {
    health: {
      path: '/health-next',
      title: 'health__title',
      scope: 'project',
      source: 'healthScreen',
      slots: [
        {
          widget: 'verdict',
          from: 'verdict',
          // @ts-expect-error the verdict can be 'fine', which has no wording
          copy: { wrong: { headline: 'verdict_wrong__headline' } },
        },
      ],
    },
  },
})

typedDefinePlugin({
  title: 't',
  screens: [],
  arrangedScreens: {
    health: {
      path: '/health-next',
      title: 'health__title',
      scope: 'project',
      source: 'healthScreen',
      slots: [
        {
          widget: 'verdict',
          from: 'verdict',
          copy: {
            // @ts-expect-error copy names message keys of the catalog, never text
            wrong: { headline: 'A few things went wrong' },
            fine: { headline: 'verdict_fine__headline' },
          },
        },
      ],
    },
  },
})

typedDefinePlugin({
  title: 't',
  screens: [],
  things: {
    problem: {
      // @ts-expect-error a label is a message key of the catalog
      label: 'Problem',
      source: 'problemCard',
      copy: { failed, slow },
      parts: [],
    },
  },
})

// A source or an action may name a project RPC; its output is not checked.
typedDefinePlugin({
  title: 't',
  screens: [],
  things: {
    agent: {
      label: 'problem__label',
      source: 'console:getAgent',
      copy: { any: failed },
      parts: [{ widget: 'trend', from: 'anything' }],
      actions: {
        forget: {
          run: 'admin:forgetAgent',
          label: 'forget__label',
          destructive: true,
          confirm: 'forget__confirm',
        },
        retry: { run: 'problemCard', label: 'forget__label' },
      },
    },
  },
  arrangedScreens: {
    start: {
      path: '/start-next',
      title: 'health__title',
      scope: 'project',
      source: 'startScreen',
      slots: [{ widget: 'trend', from: 'steps' }],
      redirect: { started: 'health' },
      poll: { fast: 3000, slow: 45000 },
    },
    health: {
      path: '/health-next',
      title: 'health__title',
      scope: 'project',
      source: 'console:listAgents',
      slots: [],
      redirect: { gone: '/home' },
      poll: 60000,
    },
  },
})

typedDefinePlugin({
  title: 't',
  screens: [],
  things: {
    agent: {
      label: 'problem__label',
      source: 'problemCard',
      copy: { failed, slow },
      parts: [],
      actions: {
        // @ts-expect-error a destructive action needs a confirm
        forget: {
          run: 'admin:forgetAgent',
          label: 'forget__label',
          destructive: true,
        },
      },
    },
  },
})

typedDefinePlugin({
  title: 't',
  screens: [],
  things: {
    agent: {
      label: 'problem__label',
      source: 'problemCard',
      copy: { failed, slow },
      parts: [],
      // @ts-expect-error 'nope' is neither a function of the addon nor a project RPC
      actions: { retry: { run: 'nope', label: 'forget__label' } },
    },
  },
})

typedDefinePlugin({
  title: 't',
  screens: [],
  arrangedScreens: {
    start: {
      path: '/start-next',
      title: 'health__title',
      scope: 'project',
      source: 'startScreen',
      slots: [],
      // @ts-expect-error 'done' is not a variant startScreen returns
      redirect: { done: '/home' },
    },
  },
})

typedDefinePlugin({
  title: 't',
  screens: [],
  arrangedScreens: {
    start: {
      path: '/start-next',
      title: 'health__title',
      scope: 'project',
      source: 'startScreen',
      slots: [],
      // @ts-expect-error neither an arranged screen of the addon nor a path
      redirect: { new: 'getting-started' },
    },
  },
})

// Copy nests for deeper texts, `$` words a value that names a variant, and
// variants the types cannot see (values, list items) may be worded too.
typedDefinePlugin({
  title: 't',
  screens: [],
  arrangedScreens: {
    health: {
      path: '/health-next',
      title: 'health__title',
      scope: 'project',
      source: 'healthScreen',
      slots: [
        {
          widget: 'verdict',
          from: 'verdict',
          copy: {
            wrong: {
              headline: 'verdict_wrong__headline',
              status: { text: 'verdict__status' },
              tags: { 0: 'tag' },
            },
            fine: { headline: 'verdict_fine__headline' },
            why_timeout: { $: 'why_timeout' },
          },
        },
      ],
      actions: { open: { run: 'go:/health-next', label: 'forget__label' } },
    },
  },
})

typedDefinePlugin({
  title: 't',
  screens: [],
  arrangedScreens: {
    health: {
      path: '/health-next',
      title: 'health__title',
      scope: 'project',
      source: 'healthScreen',
      slots: [
        {
          widget: 'verdict',
          from: 'verdict',
          copy: {
            wrong: {
              headline: 'verdict_wrong__headline',
              // @ts-expect-error a nested text is a message key too
              status: { text: 'Failing' },
            },
            fine: { headline: 'verdict_fine__headline' },
          },
        },
      ],
    },
  },
})

// A head's figures are worded by their own variants in the same copy.
typedDefinePlugin({
  title: 't',
  screens: [],
  things: {
    part: {
      label: 'problem__label',
      source: 'partCard',
      copy: {
        fine: failed,
        fig_asked: { label: 'fig_asked__label', note: 'fig_note' },
        fig_asked_none: { label: 'fig_asked__label', value: 'nothing_yet' },
      },
      parts: [],
    },
  },
  arrangedScreens: {
    home: {
      path: '/home-next',
      title: 'health__title',
      scope: 'project',
      source: 'homeScreen',
      slots: [
        {
          widget: 'verdict',
          from: 'hello',
          copy: {
            running: { headline: 'verdict_fine__headline' },
            fig_app: { label: 'fig_asked__label', value: 'nothing_yet' },
          },
        },
      ],
    },
  },
})

typedDefinePlugin({
  title: 't',
  screens: [],
  things: {
    part: {
      label: 'problem__label',
      source: 'partCard',
      // @ts-expect-error the head can show 'fig_asked_none', which has no wording
      copy: {
        fine: failed,
        fig_asked: { label: 'fig_asked__label', note: 'fig_note' },
      },
      parts: [],
    },
  },
})

typedDefinePlugin({
  title: 't',
  screens: [],
  arrangedScreens: {
    home: {
      path: '/home-next',
      title: 'health__title',
      scope: 'project',
      source: 'homeScreen',
      slots: [
        {
          widget: 'verdict',
          from: 'hello',
          // @ts-expect-error the verdict's figure 'fig_app' has no wording
          copy: { running: { headline: 'verdict_fine__headline' } },
        },
      ],
    },
  },
})

// A source returns a variant and raw values, never words.
const _head: StudioCardHead<'failed'> = {
  variant: 'failed',
  values: {
    count: 23,
    last: '2026-11-12T16:41:00Z',
    error: 'ECONNRESET',
    why: { variant: 'why_timeout' },
  },
  tone: 'bad',
  primary: { action: 'go:/health-next' },
}
void _head

const _badHead: StudioCardHead<'failed'> = {
  // @ts-expect-error a variant the thing does not declare
  variant: 'exploded',
}
void _badHead

const _badValue: StudioCardHead<'failed'> = {
  variant: 'failed',
  // @ts-expect-error values are raw strings or numbers, formatted by the host
  values: { at: new Date() },
}
void _badValue

const _figures: StudioCardHead<'fine', 'fig_asked'> = {
  variant: 'fine',
  figures: [{ variant: 'fig_asked', value: { n: 120, unit: 'count' } }],
}
void _figures

const _badFigure: StudioCardHead<'fine', 'fig_asked'> = {
  variant: 'fine',
  // @ts-expect-error a figure's value is a raw amount, never words
  figures: [{ variant: 'fig_asked', value: '120 calls' }],
}
void _badFigure

// A gateway's setup, keyed by the platform; every kind has its own fields.
definePlugin({
  title: 'slack__title',
  screens: [],
  gateways: {
    slack: {
      title: 'slack_gateway__title',
      setup: [
        { kind: 'keys', secret: 'SLACK_CREDENTIALS', text: 'slack_keys' },
        {
          kind: 'address',
          text: 'slack_address',
          values: { field: 'Request URL' },
        },
        { kind: 'check', expect: 'verified', text: 'slack_check' },
      ],
    },
    whatsapp: {
      title: 'whatsapp_gateway__title',
      setup: [{ kind: 'link', text: 'whatsapp_link' }],
    },
  },
})

definePlugin({
  title: 't',
  screens: [],
  gateways: {
    slack: {
      title: 'g',
      setup: [
        // @ts-expect-error a keys step names the secret it asks for
        { kind: 'keys', text: 'slack_keys' },
      ],
    },
  },
})

definePlugin({
  title: 't',
  screens: [],
  gateways: {
    slack: {
      title: 'g',
      setup: [
        // @ts-expect-error a check says what it waits for
        { kind: 'check', text: 'slack_check' },
        // @ts-expect-error only a check has expect
        { kind: 'address', expect: 'verified', text: 'slack_address' },
        // @ts-expect-error a kind that does not exist
        { kind: 'pair', text: 'slack_pair' },
        // @ts-expect-error values are strings, never numbers
        { kind: 'address', text: 'a', values: { field: 1 } },
      ],
    },
  },
})

// The typed definePlugin checks a gateway's title and every step's text
// against the catalog.
typedDefinePlugin({
  title: 'problem__title',
  screens: [],
  gateways: {
    slack: {
      title: 'health__title',
      setup: [{ kind: 'link', text: 'tag' }],
    },
  },
})

typedDefinePlugin({
  title: 'problem__title',
  screens: [],
  gateways: {
    slack: {
      // @ts-expect-error not a key of the catalog
      title: 'nowhere',
      // @ts-expect-error not a key of the catalog
      setup: [{ kind: 'link', text: 'nowhere' }],
    },
  },
})

// With the secret names of the project, a keys step's secret is one of them.
const secretDefinePlugin = definePlugin as DefinePlugin<
  Fns,
  Keys,
  'SLACK_CREDENTIALS' | 'WHATSAPP_CREDENTIALS'
>

secretDefinePlugin({
  title: 'problem__title',
  screens: [],
  gateways: {
    slack: {
      title: 'health__title',
      setup: [{ kind: 'keys', secret: 'SLACK_CREDENTIALS', text: 'tag' }],
    },
  },
})

secretDefinePlugin({
  title: 'problem__title',
  screens: [],
  gateways: {
    slack: {
      title: 'health__title',
      setup: [
        // @ts-expect-error not a secret the project declares
        { kind: 'keys', secret: 'SLACK_CREDS', text: 'tag' },
      ],
    },
  },
})

// Without them (an addon whose secrets are lent by the app), any name is accepted.
typedDefinePlugin({
  title: 'problem__title',
  screens: [],
  gateways: {
    slack: {
      title: 'health__title',
      setup: [{ kind: 'keys', secret: 'ANY_NAME', text: 'tag' }],
    },
  },
})

// A `manual` step is a person's action at the provider's console; a gateway
// takes one too.
definePlugin({
  title: 't',
  screens: [],
  gateways: {
    slack: {
      title: 'g',
      setup: [
        {
          kind: 'manual',
          text: 'slack_manual',
          values: { menu: 'Event Subscriptions' },
        },
      ],
    },
  },
})

// Triggers say what Studio shows for each wired trigger, keyed by its name.
definePlugin({
  title: 'bank__title',
  screens: [],
  triggers: {
    'bank:payment.received': {
      title: 'bank_payment__title',
      description: 'bank_payment__description',
    },
    ticker: { title: 'ticker__title', description: 'ticker__description' },
  },
  triggerSources: {
    bank: {
      title: 'bank_source__title',
      setup: [
        { kind: 'keys', secret: 'bankWebhookSecret', text: 'bank_keys' },
        {
          kind: 'address',
          text: 'bank_address',
          values: { field: 'Webhook URL' },
        },
        {
          kind: 'manual',
          text: 'bank_manual',
          values: { menu: 'Developers' },
        },
        { kind: 'check', expect: 'message', text: 'bank_check' },
      ],
    },
  },
})

definePlugin({
  title: 't',
  screens: [],
  triggers: {
    // @ts-expect-error a trigger needs a description
    a: { title: 't' },
    // @ts-expect-error a trigger has no other field
    b: { title: 't', description: 'd', icon: 'x' },
  },
})

definePlugin({
  title: 't',
  screens: [],
  triggerSources: {
    a: {
      title: 't',
      setup: [
        // @ts-expect-error a webhook has an address, not a QR code
        { kind: 'link', text: 'x' },
        // @ts-expect-error a keys step names the credential it asks for
        { kind: 'keys', text: 'x' },
        // @ts-expect-error only a check has expect
        { kind: 'manual', expect: 'message', text: 'x' },
        // @ts-expect-error only a keys step has a secret
        { kind: 'manual', secret: 'S', text: 'x' },
        // @ts-expect-error values are strings, never numbers
        { kind: 'manual', text: 'x', values: { menu: 1 } },
      ],
    },
  },
})

// The typed definePlugin checks the message keys of triggers and trigger sources.
typedDefinePlugin({
  title: 'problem__title',
  screens: [],
  triggers: { ticker: { title: 'health__title', description: 'tag' } },
  triggerSources: {
    bank: { title: 'health__title', setup: [{ kind: 'manual', text: 'tag' }] },
  },
})

typedDefinePlugin({
  title: 'problem__title',
  screens: [],
  triggers: {
    ticker: {
      // @ts-expect-error not a key of the catalog
      title: 'nowhere',
      // @ts-expect-error not a key of the catalog
      description: 'nowhere',
    },
  },
  triggerSources: {
    bank: {
      // @ts-expect-error not a key of the catalog
      title: 'nowhere',
      // @ts-expect-error not a key of the catalog
      setup: [{ kind: 'manual', text: 'nowhere' }],
    },
  },
})

// With the names the project wires, a trigger and a source are keyed by them,
// and a keys step names one of the project's credentials.
const wiredDefinePlugin = definePlugin as DefinePlugin<
  Fns,
  Keys,
  string,
  'bank:payment.received' | 'ticker',
  'bank',
  'bankWebhookSecret'
>

wiredDefinePlugin({
  title: 'problem__title',
  screens: [],
  triggers: {
    'bank:payment.received': { title: 'health__title', description: 'tag' },
  },
  triggerSources: {
    bank: {
      title: 'health__title',
      setup: [{ kind: 'keys', secret: 'bankWebhookSecret', text: 'tag' }],
    },
  },
})

wiredDefinePlugin({
  title: 'problem__title',
  screens: [],
  triggers: {
    // @ts-expect-error no wired trigger is named this
    'bank:payment.recieved': { title: 'health__title', description: 'tag' },
  },
})

wiredDefinePlugin({
  title: 'problem__title',
  screens: [],
  triggerSources: {
    // @ts-expect-error no webhook source is named this
    bnak: { title: 'health__title', setup: [{ kind: 'manual', text: 'tag' }] },
  },
})

wiredDefinePlugin({
  title: 'problem__title',
  screens: [],
  triggerSources: {
    bank: {
      title: 'health__title',
      setup: [
        // @ts-expect-error not a credential the project declares
        { kind: 'keys', secret: 'OTHER', text: 'tag' },
      ],
    },
  },
})
