// Package state is the Go form of SerializableInspectorState
// (packages/inspector/src/utils/serialize-inspector-state.ts).
//
// The State struct is laid out in the serializer's key order, so encoding it
// with jsjson gives the bytes `JSON.stringify(serializeInspectorState(s))`
// gives. JS Maps and Sets are Map / Set and encode as the serializer's arrays;
// plain objects are Record and keep JS key order. Fields tagged `json:"-"` are
// InspectorState members the serializer drops but a finalize pass still reads.
//
// Sections owned by visitor groups that are not ported yet have Raw elements:
// they serialize to their initial empty values, and decode/re-encode a TS
// state verbatim, so a Go finalize can be ported section by section on top.
package state

import (
	"github.com/pikkujs/pikku/packages/inspector-go/internal/jsjson"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/typesmap"
)

type State struct {
	RootDir                        string            `json:"rootDir"`
	SingletonServicesTypeImportMap PathToNameAndType `json:"singletonServicesTypeImportMap"`
	WireServicesTypeImportMap      PathToNameAndType `json:"wireServicesTypeImportMap"`
	UserSessionTypeImportMap       PathToNameAndType `json:"userSessionTypeImportMap"`
	ConfigTypeImportMap            PathToNameAndType `json:"configTypeImportMap"`
	SingletonServicesFactories     PathToNameAndType `json:"singletonServicesFactories"`
	WireServicesFactories          PathToNameAndType `json:"wireServicesFactories"`
	WireServicesMeta               Map[Strings]      `json:"wireServicesMeta"`
	// AddonFactoryServices is what the addon's own factories name of the parent,
	// without what its functions and agents need.
	AddonFactoryServices        Strings `json:"addonFactoryServices,omitempty"`
	AddonRequiredParentServices Strings `json:"addonRequiredParentServices"`
	// AddonRequiredParentServicesByNamespace is the same list per wired addon,
	// which PKU368 needs to blame a function only for what its own addon takes
	// from the project. It is not written to the serialized state.
	AddonRequiredParentServicesByNamespace map[string][]string     `json:"-"`
	AddonCreatedServices                   Strings                 `json:"addonCreatedServices"`
	AddonServicesFactorySeen               bool                    `json:"addonServicesFactorySeen"`
	AtomicFunctions                        []Raw                   `json:"atomicFunctions,omitempty"`
	Analytics                              []*AnalyticsDeclaration `json:"analytics,omitempty"`
	OutgoingWebhooks                       []*OutgoingWebhook      `json:"outgoingWebhooks,omitempty"`
	NamedServices                          []NamedService          `json:"namedServices,omitempty"`
	AddonServerlessIncompatible            Map[Strings]            `json:"addonServerlessIncompatible"`
	ConfigFactories                        PathToNameAndType       `json:"configFactories"`
	ServerLifecycleFactories               PathToNameAndType       `json:"serverLifecycleFactories"`
	// InspectorFilesAndMethods: written by getFilesAndMethods (finalize).
	FilesAndMethods       Record[Raw]                    `json:"filesAndMethods"`
	FilesAndMethodsErrors Map[PathToNameAndType]         `json:"filesAndMethodsErrors"`
	SchemaLookup          Map[SchemaRef]                 `json:"schemaLookup"`
	Schemas               Record[Raw]                    `json:"schemas"`
	Functions             Functions                      `json:"functions"`
	HTTP                  HTTP                           `json:"http"`
	Channels              FilesFirst                     `json:"channels"`
	Messaging             MetaFiles                      `json:"messaging"`
	Triggers              Triggers                       `json:"triggers"`
	ScheduledTasks        MetaFiles                      `json:"scheduledTasks"`
	QueueWorkers          QueueWorkers                   `json:"queueWorkers"`
	Workflows             Workflows                      `json:"workflows"`
	RPC                   RPC                            `json:"rpc"`
	MCPEndpoints          MCPEndpoints                   `json:"mcpEndpoints"`
	Agents                Agents                         `json:"agents"`
	Scorers               Scorers                        `json:"scorers"`
	Harness               *Harness                       `json:"harness,omitempty"`
	CLI                   CLI                            `json:"cli"`
	Nodes                 MetaFiles                      `json:"nodes"`
	Auth                  Auth                           `json:"auth"`
	Secrets               Secrets                        `json:"secrets"`
	SurfaceUsage          Record[*Record[*SurfaceUsage]] `json:"surfaceUsage"`
	Credentials           Definitions                    `json:"credentials"`
	KeyPairs              Definitions                    `json:"keyPairs"`
	Caches                Definitions                    `json:"caches"`
	Scopes                Scopes                         `json:"scopes"`
	ServiceAccounts       []Raw                          `json:"serviceAccounts,omitempty"`
	SystemRoles           Definitions                    `json:"systemRoles"`
	FeatureFlags          Definitions                    `json:"featureFlags"`
	VirtualUsers          Definitions                    `json:"virtualUsers"`
	Variables             Definitions                    `json:"variables"`
	Manifest              Manifest                       `json:"manifest"`
	Middleware            Middleware                     `json:"middleware"`
	ChannelMiddleware     ChannelMiddleware              `json:"channelMiddleware"`
	AgentMiddleware       AgentMiddleware                `json:"agentMiddleware"`
	Permissions           Permissions                    `json:"permissions"`
	ServiceAggregation    ServiceAggregation             `json:"serviceAggregation"`
	// ServiceTypes is resolveServiceTypes' answer (analysis), read by finalize.
	ServiceTypes          *ServiceTypes                  `json:"serviceTypes,omitempty"`
	ResolvedIOTypes       Record[ResolvedIOType]         `json:"resolvedIOTypes"`
	MiddlewareGroupsMeta  MiddlewareGroupsMeta           `json:"middlewareGroupsMeta"`
	PermissionsGroupsMeta PermissionsGroupsMeta          `json:"permissionsGroupsMeta"`
	RequiredSchemas       Set                            `json:"requiredSchemas"`
	OpenAPISpec           Raw                            `json:"openAPISpec"`
	Diagnostics           List[InspectorDiagnostic]      `json:"diagnostics"`
	AddonFunctions        Record[*Record[*FunctionMeta]] `json:"addonFunctions"`
	// RemoteAddonFunctions is each versioned wireRemoteAddon's SDK metadata.
	RemoteAddonFunctions *Record[*Record[*FunctionMeta]] `json:"remoteAddonFunctions,omitempty"`
	Studio               Raw                             `json:"studio,omitempty"`
	AddonStudio          Raw                             `json:"addonStudio,omitempty"`
	// ProjectServicesRead is the top-level names the project's pikkuServices
	// factory destructures from its second parameter, sorted and unique.
	ProjectServicesRead Strings           `json:"projectServicesRead,omitempty"`
	ExportedContracts   ExportedContracts `json:"exportedContracts"`

	// CoreTypeProperties replaces the live `typesLookup` entries for the core
	// interfaces (CoreConfig / CoreSingletonServices / CoreServices /
	// CoreUserSession extensions): interface name -> its property names in
	// `type.getProperties()` order. It is everything any reader outside the
	// analysis pass takes from those types (resolveCoreType(...).getProperties()
	// in the workflow command and in extractAllServices). Go-only: absent
	// (omitted) when no core interface was found, and not produced by the TS
	// serializer.
	CoreTypeProperties *Record[Strings] `json:"coreTypeProperties,omitempty"`

	// InspectorState members the serializer does not write.
	Stats *Stats `json:"-"`
}

type Functions struct {
	TypesMap             *typesmap.TypesMap            `json:"typesMap"`
	Meta                 Record[*FunctionMeta]         `json:"meta"`
	Files                Map[FileExport]               `json:"files"`
	ApprovalDescriptions Record[*MiddlewareDefinition] `json:"approvalDescriptions"`
	DynamicImportIds     Set                           `json:"dynamicImportIds"`
	// Disabled holds the functions declared with `disabled`, left out of
	// everything else; nil (and absent) when there are none.
	Disabled *Record[*DisabledFunctionMeta] `json:"disabled,omitempty"`
}

// DisabledFunctionMeta is a function declared with `disabled: true | 'reason'`.
type DisabledFunctionMeta struct {
	Name         string `json:"name"`
	SourceFile   string `json:"sourceFile"`
	ExportedName string `json:"exportedName,omitempty"`
	Reason       string `json:"reason,omitempty"`
}

type HTTP struct {
	MetaInputTypes  Map[MetaInputTypes]             `json:"metaInputTypes"`
	Meta            Record[*Record[*HTTPRouteMeta]] `json:"meta"`
	Files           Set                             `json:"files"`
	RouteMiddleware Map[*MiddlewareGroupMeta]       `json:"routeMiddleware"`
}

// HTTPMethods are the keys getInitialInspectorState gives http.meta.
var HTTPMethods = []string{"get", "post", "put", "delete", "head", "patch", "options"}

// FilesFirst is a `{ files, meta }` section (channels).
type FilesFirst struct {
	Files Set         `json:"files"`
	Meta  Record[Raw] `json:"meta"`
}

// MetaFiles is a `{ meta, files }` section.
type MetaFiles struct {
	Meta  Record[Raw] `json:"meta"`
	Files Set         `json:"files"`
}

type Triggers struct {
	Meta              Record[Raw]  `json:"meta"`
	SourceMeta        Record[Raw]  `json:"sourceMeta"`
	WebhookSourceMeta *Record[Raw] `json:"webhookSourceMeta,omitempty"`
	// ListenerSources is the name of every wireTriggerSource, including the
	// ones SourceMeta leaves out because their func is not a named function.
	ListenerSources *Set `json:"listenerSources,omitempty"`
	// DisabledTriggers is the name of every wireTrigger declared with
	// `disabled`, which Meta leaves out.
	DisabledTriggers *Set `json:"disabledTriggers,omitempty"`
	Files            Set  `json:"files"`
}

// AddListenerSource records a wireTriggerSource's name.
func (t *Triggers) AddListenerSource(name string) {
	if t.ListenerSources == nil {
		t.ListenerSources = NewSet()
	}
	t.ListenerSources.Add(name)
}

// AddDisabledTrigger records the name of a wireTrigger declared with `disabled`.
func (t *Triggers) AddDisabledTrigger(name string) {
	if t.DisabledTriggers == nil {
		t.DisabledTriggers = NewSet()
	}
	t.DisabledTriggers.Add(name)
}

type QueueWorkers struct {
	Meta  Record[*QueueWorkerMeta] `json:"meta"`
	Files Set                      `json:"files"`
}

type Workflows struct {
	Meta             Record[Raw]     `json:"meta"`
	Files            Map[FileExport] `json:"files"`
	GraphMeta        Record[Raw]     `json:"graphMeta"`
	GraphFiles       Map[FileExport] `json:"graphFiles"`
	FeatureFiles     Map[Raw]        `json:"featureFiles"`
	InvokedWorkflows Set             `json:"invokedWorkflows"`
}

type RPC struct {
	InternalMeta           Record[string]  `json:"internalMeta"`
	InternalFiles          Map[FileExport] `json:"internalFiles"`
	ExposedMeta            Record[string]  `json:"exposedMeta"`
	ExposedFiles           Map[FileExport] `json:"exposedFiles"`
	RemoteMeta             Record[string]  `json:"remoteMeta"`
	RemoteFiles            Map[FileExport] `json:"remoteFiles"`
	InvokedFunctions       Set             `json:"invokedFunctions"`
	InvokedFunctionsByFile Map[*Set]       `json:"invokedFunctionsByFile"`
	UsedAddons             Set             `json:"usedAddons"`
	WireAddonDeclarations  Map[Raw]        `json:"wireAddonDeclarations"`
	WireAddonFiles         Set             `json:"wireAddonFiles"`
}

type MCPEndpoints struct {
	ResourcesMeta Record[*MCPResourceMeta] `json:"resourcesMeta"`
	ToolsMeta     Record[*MCPToolMeta]     `json:"toolsMeta"`
	PromptsMeta   Record[*MCPPromptMeta]   `json:"promptsMeta"`
	Files         Set                      `json:"files"`
	Surfaces      *Record[string]          `json:"surfaces,omitempty"`
}

// Agents follows the serializer's literal, which writes agentsMeta, files,
// invokedAgentsByFile in that order.
type ModelDefinition struct {
	Name         string   `json:"name"`
	Description  string   `json:"description"`
	Capabilities []string `json:"capabilities,omitempty"`
}

type Agents struct {
	Models              *Record[ModelDefinition] `json:"models,omitempty"`
	AgentsMeta          Record[*AgentMeta]       `json:"agentsMeta"`
	Files               Map[FileExport]          `json:"files"`
	InvokedAgentsByFile Map[*Set]                `json:"invokedAgentsByFile"`
}

type Scorers struct {
	ScorersMeta Record[*ScorerMeta] `json:"scorersMeta"`
	Files       Map[FileExport]     `json:"files"`
}

// Harness holds the bodiless harness declarations, and is absent until one is
// found. Gates have a body and are functions: their meta carries `harness`,
// `failOn` and `writes`.
type Harness struct {
	HarnessesMeta  Record[*HarnessMeta]          `json:"harnessesMeta"`
	GateAgentsMeta Record[*HarnessGateAgentMeta] `json:"gateAgentsMeta"`
}

type HarnessAssets struct {
	Accepts  *[]string `json:"accepts,omitempty"`
	Produces *[]string `json:"produces,omitempty"`
}

type HarnessMeta struct {
	Assets       *HarnessAssets     `json:"assets,omitempty"`
	Name         string             `json:"name"`
	Description  string             `json:"description"`
	Harness      bool               `json:"harness"`
	Agent        HarnessAgentMeta   `json:"agent"`
	Gates        []HarnessGateEntry `json:"gates"`
	Writes       *[]string          `json:"writes,omitempty"`
	SourceFile   string             `json:"sourceFile"`
	ExportedName string             `json:"exportedName,omitempty"`
}

type HarnessAgentMeta struct {
	Model      string                     `json:"model"`
	Prompt     string                     `json:"prompt,omitempty"`
	Skills     *[]string                  `json:"skills,omitempty"`
	Tools      string                     `json:"tools,omitempty"`
	Extensions *[]string                  `json:"extensions,omitempty"`
	MCP        map[string]*HarnessMCPMeta `json:"mcp,omitempty"`
	Env        map[string]string          `json:"env,omitempty"`
	Talk       *HarnessTalkMeta           `json:"talk,omitempty"`
}

// HarnessMCPMeta is one MCP server of a harness's agent: a command or a URL.
type HarnessMCPMeta struct {
	Command     string            `json:"command,omitempty"`
	Args        *[]string         `json:"args,omitempty"`
	Env         map[string]string `json:"env,omitempty"`
	URL         string            `json:"url,omitempty"`
	Description string            `json:"description,omitempty"`
}

// HarnessTalkMeta is what differs when a person talks to a harness's agent.
type HarnessTalkMeta struct {
	Prompt string `json:"prompt,omitempty"`
	Tools  string `json:"tools,omitempty"`
}

// HarnessGateEntry is one entry of a harness's gate list; FailOn is set only
// when the entry overrides the gate's own with `.with({ failOn })`.
type HarnessGateEntry struct {
	Name   string `json:"name"`
	FailOn string `json:"failOn,omitempty"`
}

type HarnessGateAgentMeta struct {
	Name         string `json:"name"`
	Description  string `json:"description"`
	Harness      bool   `json:"harness"`
	Model        string `json:"model"`
	Goal         string `json:"goal"`
	FailOn       string `json:"failOn"`
	SourceFile   string `json:"sourceFile"`
	ExportedName string `json:"exportedName,omitempty"`
}

type CLIMeta struct {
	Programs  Record[Raw] `json:"programs"`
	Renderers Record[Raw] `json:"renderers"`
}

type CLI struct {
	Meta  CLIMeta `json:"meta"`
	Files Set     `json:"files"`
}

type Auth struct {
	Providers  Strings         `json:"providers"`
	Plugins    Strings         `json:"plugins"`
	Files      Set             `json:"files"`
	Definition *AuthDefinition `json:"definition"`
}

type Secrets struct {
	Definitions List[Raw]            `json:"definitions"`
	Files       Set                  `json:"files"`
	Usage       Record[*SecretUsage] `json:"usage"`
}

type Definitions struct {
	Definitions List[Raw] `json:"definitions"`
	Files       Set       `json:"files"`
}

type Scopes struct {
	Definitions List[Raw] `json:"definitions"`
	Files       Set       `json:"files"`
	// Declared holds declareScopes ids until addon scopes are merged
	// (applyDeclaredScopes, in finalize).
	Declared *Map[string] `json:"declared,omitempty"`
}

type Manifest struct {
	Initial Raw       `json:"initial"`
	Current Raw       `json:"current"`
	Errors  List[Raw] `json:"errors"`
}

type Middleware struct {
	Definitions   Record[*MiddlewareDefinition] `json:"definitions"`
	Instances     Record[*MiddlewareInstance]   `json:"instances"`
	GlobalFiles   Set                           `json:"globalFiles"`
	TagMiddleware Map[*MiddlewareGroupMeta]     `json:"tagMiddleware"`
}

type ChannelMiddleware struct {
	Definitions   Record[*MiddlewareDefinition] `json:"definitions"`
	Instances     Record[*MiddlewareInstance]   `json:"instances"`
	TagMiddleware Map[*MiddlewareGroupMeta]     `json:"tagMiddleware"`
}

type AgentMiddleware struct {
	Definitions Record[*MiddlewareDefinition] `json:"definitions"`
}

type Permissions struct {
	Definitions Record[*MiddlewareDefinition]       `json:"definitions"`
	Instances   Record[Raw]                         `json:"instances"`
	Global      List[*GlobalPermissionRegistration] `json:"global"`
}

// GlobalPermissionRegistration is InspectorGlobalPermissionRegistration: one
// addGlobalPermission call, which codegen imports the file of, or calls
// ExportName from when the call sits in an exported zero-argument factory.
type GlobalPermissionRegistration struct {
	SourceFile    string  `json:"sourceFile"`
	Position      int     `json:"position"`
	ExportName    *string `json:"exportName"`
	DefinitionIds Strings `json:"definitionIds"`
	// TargetsPackage marks a call registered for a named package, so which
	// functions it reaches is not known here.
	TargetsPackage bool `json:"targetsPackage,omitempty"`
}

type NamedService struct {
	Service  string `json:"service"`
	Name     string `json:"name"`
	File     string `json:"file,omitempty"`
	Variable string `json:"variable,omitempty"`
	FuncID   string `json:"funcId,omitempty"`
}

type ServiceAggregation struct {
	RequiredServices     Set     `json:"requiredServices"`
	UsedFunctions        Set     `json:"usedFunctions"`
	UsedMiddleware       Set     `json:"usedMiddleware"`
	UsedPermissions      Set     `json:"usedPermissions"`
	AllSingletonServices Strings `json:"allSingletonServices"`
	AllWireServices      Strings `json:"allWireServices"`
}

// ServiceTypes is InspectorServiceTypes: what finalize needs from the
// SingletonServices and Services types, read off the checker by analysis.
type ServiceTypes struct {
	// SingletonServices is sorted; nil (JSON null) when the type is unresolved.
	SingletonServices *Strings `json:"singletonServices"`
	// Services is unfiltered, in property order; nil when unresolved.
	Services      *Strings `json:"services"`
	SecretAliases Strings  `json:"secretAliases"`
}

type ResolvedIOType struct {
	InputType  string `json:"inputType"`
	OutputType string `json:"outputType"`
}

type ChannelMiddlewareGroups struct {
	Definitions Record[Raw] `json:"definitions"`
	Instances   Record[Raw] `json:"instances"`
	TagGroups   Record[Raw] `json:"tagGroups"`
}

type MiddlewareGroupsMeta struct {
	Definitions       Record[Raw]             `json:"definitions"`
	Instances         Record[Raw]             `json:"instances"`
	HTTPGroups        Record[Raw]             `json:"httpGroups"`
	TagGroups         Record[Raw]             `json:"tagGroups"`
	ChannelMiddleware ChannelMiddlewareGroups `json:"channelMiddleware"`
}

type PermissionsGroupsMeta struct {
	Definitions Record[Raw] `json:"definitions"`
}

type ExportedContracts struct {
	HTTP         Record[Raw] `json:"http"`
	CLI          Record[Raw] `json:"cli"`
	Channel      Record[Raw] `json:"channel"`
	AddonHTTP    Record[Raw] `json:"addonHttp"`
	AddonCLI     Record[Raw] `json:"addonCli"`
	AddonChannel Record[Raw] `json:"addonChannel"`
}

// New mirrors getInitialInspectorState(rootDir). Zero values of Record, Map,
// Set and List already encode as the empty `{}` / `[]`, so only the members
// whose initial value is not empty are set here.
func New(rootDir string) *State {
	s := &State{RootDir: rootDir}
	s.Functions.TypesMap = typesmap.New()
	for _, m := range HTTPMethods {
		s.HTTP.Meta.Set(m, NewRecord[*HTTPRouteMeta]())
	}
	s.Triggers.WebhookSourceMeta = NewRecord[Raw]()
	s.MCPEndpoints.Surfaces = NewRecord[string]()
	s.Manifest.Initial = Raw("null")
	s.Manifest.Current = Raw("null")
	s.OpenAPISpec = Raw("null")
	return s
}

// Marshal encodes the state as JSON.stringify(serializeInspectorState(s),
// null, indent) would.
func (s *State) Marshal(indent string) ([]byte, error) { return jsjson.Marshal(s, indent) }
