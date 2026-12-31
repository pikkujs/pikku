package analyze

import (
	"strings"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
)

const platformServicesTypes = `import { pikkuServices, pikkuAddonServices } from '#pikku'
interface CoreSingletonServices {
  config: any
  logger: any
  variables: any
  secrets: any
  schema?: any
  jwt?: any
  content?: any
  queueService?: any
  cache?: any
  emailService?: any; messaging?: any; messagingHost?: any
}
export interface SingletonServices extends CoreSingletonServices {
  todoStore: any
}
declare class LocalVariablesService {}
declare class S3Content { constructor(...args: any[]) }
declare class TypedCacheService { constructor(backend: any) }
declare class InMemoryCacheService {}
declare class WrappedEmailService { constructor(options: { delegate: any }) }
declare class TodoStore {}
`

// pku726 inspects one services.ts holding the factory and returns the
// PKU726 messages.
func pku726(t *testing.T, factory string) []string {
	t.Helper()
	res := inspectFiles(t, map[string][]string{"services.ts": {platformServicesTypes, factory}}, false)
	var out []string
	for _, d := range res.Diagnostics {
		if d.Code == diag.CoreServiceNotFromPlatform {
			if d.Level != diag.Error {
				t.Errorf("PKU726 level = %v, want error", d.Level)
			}
			out = append(out, d.Message)
		}
	}
	return out
}

func TestPlatformServicesFlagged(t *testing.T) {
	cases := []struct {
		name, factory, key string
	}{
		{"constructed", `export const createSingletonServices = pikkuServices(async (config) => ({
  config,
  content: new S3Content({ bucket: 'b' }),
}))`, "content"},
		{"through a local", `export const createSingletonServices = pikkuServices(async (config, existingServices) => {
  const content = new S3Content()
  return { config, content }
})`, "content"},
		{"fallback", `export const createSingletonServices = pikkuServices(async (config, existingServices) => {
  const queueService = existingServices?.queueService ?? new S3Content()
  return { config, queueService }
})`, "queueService"},
		{"fallback inline", `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  content: existingServices?.content || new S3Content(),
}))`, "content"},
		{"spread", `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  ...existingServices,
  ...(existingServices?.queueService ? { content: new S3Content(existingServices.queueService) } : {}),
}))`, "content"},
		{"reassigned", `export const createSingletonServices = pikkuServices(async (config, existingServices) => {
  let queueService = existingServices?.queueService
  if (!queueService) queueService = new S3Content()
  return { queueService }
})`, "queueService"},
		{"wrapper over a fallback", `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  cache: new TypedCacheService(existingServices?.cache ?? new InMemoryCacheService()),
}))`, "cache"},
		{"wrapper of another service", `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  content: new S3Content(existingServices.logger),
}))`, "content"},
		{"module level", `const content = { read() {} }
export const createSingletonServices = pikkuServices(async (config) => ({ content }))`, "content"},
		{"a logger", `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  logger: { info() {} },
}))`, "logger"},
		{"variables over a fallback", `export const createSingletonServices = pikkuServices(async (config, existingServices) => {
  const variables = existingServices?.variables ?? new LocalVariablesService()
  return { variables }
})`, "variables"},
		{"secrets over the variables", `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  secrets: new S3Content(existingServices.variables),
}))`, "secrets"},
		{"a schema", `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  schema: new S3Content(existingServices.logger),
}))`, "schema"},
		{"messaging without the host's", `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  messaging: { send() {} },
}))`, "messaging"},
		{"a class spread", `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  cache: { ...existingServices.cache, get() {} },
}))`, "cache"},
		{"messaging over a wrapper of another service", `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  messaging: { ...(config.on ? existingServices.messaging : new TypedCacheService(existingServices.cache)) },
}))`, "messaging"},
		{"messaging over an empty object", `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  messaging: { ...{}, send() {} },
}))`, "messaging"},
		{"messaging spreading another service", `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  messaging: { ...existingServices.cache, send() {} },
}))`, "messaging"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := pku726(t, c.factory)
			if len(got) != 1 {
				t.Fatalf("want one PKU726, got %q", got)
			}
			if !strings.Contains(got[0], "returns '"+c.key+"'") || !strings.Contains(got[0], "pikkuPlatformServices") {
				t.Errorf("message = %q", got[0])
			}
		})
	}
}

// The value is quoted as written, from its declaration when it is returned
// by shorthand; the Rust engine asserts the same string.
func TestPlatformServicesMessage(t *testing.T) {
	got := pku726(t, `export const createSingletonServices = pikkuServices(async (config, existingServices) => {
  const queueService = existingServices?.queueService ?? new S3Content()
  return { config, queueService }
})`)
	want := "'createSingletonServices' at services.ts:26 returns 'queueService' as `existingServices?.queueService ?? new S3Content()`, which the app builds. 'queueService' is a CoreSingletonServices interface, so it comes from the platform layer (a pikkuPlatformServices module the host passes), never from pikkuServices, and that holds for a fallback (`existingServices.queueService ?? new ...`) too. Return the host's own (`queueService: existingServices.queueService`), or wrap it (`new Wrapper(existingServices.queueService)`), and move the construction into a platform services module."
	if len(got) != 1 || got[0] != want {
		t.Errorf("got %q\nwant %q", got, want)
	}
}

// config is the factory's own first parameter, so anything else returned under
// it replaces the config the runtime built.
func TestPlatformServicesConfig(t *testing.T) {
	got := pku726(t, `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  config: { ...config, extra: 1 },
}))`)
	want := "'createSingletonServices' at services.ts:25 returns 'config' as `{ ...config, extra: 1 }`, which the app builds. The runtime built the config with createConfig and passes it as the factory's first parameter: return that parameter (`config`), and put anything else in createConfig."
	if len(got) != 1 || got[0] != want {
		t.Errorf("got %q\nwant %q", got, want)
	}
}

func TestPlatformServicesAllowed(t *testing.T) {
	cases := map[string]string{
		"own services only": `export const createSingletonServices = pikkuServices(async (config) => ({
  config,
  todoStore: new TodoStore(),
}))`,
		"pass-through": `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  config,
  content: existingServices.content,
  queueService: existingServices?.queueService,
  logger: existingServices!.logger,
  secrets: existingServices['secrets'],
}))`,
		"destructured": `export const createSingletonServices = pikkuServices(async (config, { content, variables: vars }) => ({
  content,
  variables: vars,
}))`,
		"destructured in the body": `export const createSingletonServices = pikkuServices(async (config, existingServices) => {
  const { content } = existingServices ?? {}
  const variables = existingServices?.variables
  return { content, variables, ...existingServices }
})`,
		"wrapper of the same service": `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  cache: new TypedCacheService(existingServices.cache),
  emailService: new WrappedEmailService({ delegate: existingServices?.emailService }),
}))`,
		"nothing": `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  content: undefined,
  queueService: existingServices?.queueService ? existingServices.queueService : undefined,
}))`,
		"the host's core services, wrapped": `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  config,
  variables: new TypedCacheService(existingServices.variables),
  secrets: new TypedCacheService(existingServices.secrets),
  logger: existingServices.logger,
  schema: existingServices.schema,
}))`,
		"a jwt the app builds": `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  jwt: new S3Content(existingServices.secrets),
}))`,
		"messages added to the host's": `export const createSingletonServices = pikkuServices(async (config, existingServices) => {
  const registry = { send() {} }
  const messaging = { ...existingServices.messaging, ...registry }
  return { config, messaging }
})`,
		"messages added to what the host may pass": `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  messaging: { ...(existingServices.messaging ?? {}), send() {} },
}))`,
		"messages added on a condition": `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  messaging: { ...(config.on ? existingServices.messaging : {}), send() {} },
}))`,
		"a messagingHost the app builds": `export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  messagingHost: new S3Content(existingServices.kysely),
}))`,
		"addon factory": `export const createSingletonServices = pikkuAddonServices(async (config, existingServices) => ({
  content: new S3Content(),
  variables: existingServices?.variables ?? new LocalVariablesService(),
}))`,
	}
	for name, factory := range cases {
		t.Run(name, func(t *testing.T) {
			if got := pku726(t, factory); len(got) != 0 {
				t.Errorf("want no PKU726, got %q", got)
			}
		})
	}
}
