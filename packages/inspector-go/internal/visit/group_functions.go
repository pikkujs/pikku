package visit

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/microsoft/typescript-go/shim/ast"
	"github.com/microsoft/typescript-go/shim/checker"
	"github.com/microsoft/typescript-go/shim/scanner"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

// Port of add/add-functions.ts (addFunctions).

func init() {
	Register(Visitor{Name: "addFunctions", Phase: PhaseFunctions, Order: OrderAddFunctions, Visit: (*Context).addFunctions})
}

var pikkuFuncPattern = regexp.MustCompile(`(?i)pikku.*func`)

func isFunctionHelper(name string) bool {
	_, isScenarioStep := scenarioStepKinds[name]
	return pikkuFuncPattern.MatchString(name) || name == "pikkuScenario" || name == "pikkuWebhookReceive" || name == "pikkuSubscribeFunc" || name == harnessGateWrapper || isScenarioStep
}

func isWorkflowWrapper(name string) bool {
	return name == "pikkuWorkflowFunc" || name == harnessWorkflowWrapper
}

var validVarName = regexp.MustCompile(`^[a-zA-Z_$][a-zA-Z0-9_$]*$`)
var channelConnRe = regexp.MustCompile(`(?i)ChannelConnection`)

var scenarioStepKinds = map[string]string{
	"pikkuScenarioStep":         "virtualUser",
	"pikkuPlatformScenarioStep": "platform",
	"pikkuAddonScenarioStep":    "addon",
}

var scenarioSurfaceKeys = []string{"browser", "cli", "default"}

var scenarioInstrumentation = map[string]bool{
	"pikkuScenarioTakeLiveCoverage": true, "pikkuScenarioResetLiveCoverage": true,
	"pikkuScenarioResetStubs": true, "pikkuScenarioGetStubCalls": true, "pikkuScenarioGradeRun": true,
}

func isScenarioInstrumentation(name string) bool {
	return scenarioInstrumentation[strings.SplitN(name, "@", 2)[0]]
}

func (s *Context) addFunctions(node *ast.Node) {
	if !ast.IsCallExpression(node) {
		return
	}
	expression := node.Expression()
	wrapper := s.resolveCalleeName(node, isFunctionHelper)
	if wrapper == "pikkuAtomicFunc" {
		s.visitAtomic(node)
		return
	}
	// Refused by addWorkflow (PKU643); it is not a function to register.
	if wrapper == "" || wrapper == "pikkuWorkflowComplexFunc" {
		return
	}
	scenarioStepKind, isScenarioStep := scenarioStepKinds[wrapper]
	isScenario := wrapper == "pikkuScenario"
	isWebhookReceive := wrapper == "pikkuWebhookReceive"
	isSubscribe := wrapper == "pikkuSubscribeFunc"
	// Its contract is fixed, and its types live in @pikku/core where no schema
	// would be generated for them, so it is declared here.
	isAttention := wrapper == "pikkuAttentionFunc"
	if !strings.HasPrefix(wrapper, "pikku") {
		return
	}
	args := node.Arguments()
	if len(args) == 0 {
		return
	}

	fn := s.extractFunctionName(node)
	pikkuFuncId, name := fn.pikkuFuncId, fn.name
	var gate *harnessGateConfig
	if wrapper == harnessGateWrapper {
		if gate = s.readHarnessGate(args[0], fn.explicitName); gate == nil {
			return
		}
	}
	if pikkuFuncId == "" {
		return
	}
	// Before the inline (`__temp_`) bail-out: a disabled function defined
	// inline in a wiring is still used by it, and is refused rather than skipped.
	if ast.IsObjectLiteralExpression(args[0]) {
		if reason, disabled := s.readFunctionDisabled(args[0], name); disabled {
			s.recordDisabledFunction(node, pikkuFuncId, &state.DisabledFunctionMeta{
				Name:         name,
				SourceFile:   ast.GetSourceFileOfNode(node).FileName(),
				ExportedName: fn.exportedName,
				Reason:       reason,
			})
			return
		}
	}
	if strings.HasPrefix(pikkuFuncId, "__temp_") {
		return
	}
	if isScenarioInstrumentation(pikkuFuncId) || isScenarioInstrumentation(name) {
		return
	}

	m := &FunctionMeta{FunctionType: "user", FuncWrapper: wrapper}
	var objectNode *ast.Node
	var nodeCfg *nodeConfig
	var tags []string
	var expose, mcp bool
	var version int
	var mock bool
	var inputSchemaRef, outputSchemaRef *state.SchemaRef

	firstArg := args[0]
	handlerNode, resolvedFunc, isDirect := s.extractFunctionNode(firstArg)

	if ast.IsObjectLiteralExpression(firstArg) {
		objectNode = firstArg
		cm := s.getCommonWireMetaData(firstArg)
		if cm.disabled {
			return
		}
		m.Title, m.Summary, m.Description = cm.title, cm.summary, cm.description
		if cm.hasTags {
			tags = cm.tags
		}
		if cm.hasErrors {
			m.Errors = cm.errors
		}
		expose = tsutil.GetPropertyValue(firstArg, "expose").Truthy()
		// An app's attention func is invoked by name from the timer, which a
		// split deploy builds as another unit. An addon's is bundled with its caller.
		m.Remote = tsutil.OrNil(tsutil.GetPropertyValue(firstArg, "remote").Truthy() || (isAttention && !s.Options.IsAddon))
		mcp = tsutil.GetPropertyValue(firstArg, "mcp").Truthy()
		if v := tsutil.GetPropertyValue(firstArg, "auth"); v.Bool != nil {
			m.Auth = v.Bool
		}
		m.PermissionsInBody = tsutil.OrNil(tsutil.GetPropertyValue(firstArg, "permissionsInBody").Truthy())
		if m.PermissionsInBody != nil && !s.Options.AllowPermissionsInBody {
			s.Log.Critical(diag.PermissionsInBodyNotAllowed, fmt.Sprintf("'%s' declares `permissionsInBody: true`, which this project has not enabled. "+
				"It silences the exposed-and-ungated audit without gating anything, so it is opt-in: "+
				"set `allow: { permissionsInBody: true }` in pikku.config.json if the project accepts "+
				"permission checks that only a reader can verify. Otherwise express the check as a "+
				"`permissions` entry, or drop `expose: true` if the function was not meant to be "+
				"callable from outside.", name))
			return
		}
		m.Audit = s.readAudit(firstArg)
		m.Telemetry = readTelemetry(firstArg)
		m.Readonly = tsutil.OrNil(tsutil.GetPropertyValue(firstArg, "readonly").Truthy())
		mock = s.readFunctionMock(firstArg, name)
		m.Mock = tsutil.OrNil(mock)
		m.Deploy = tsutil.GetPropertyValue(firstArg, "deploy").AsString()
		if p := literalProperty(firstArg, "incidentPolicy"); p != nil {
			policies, ok := s.incidentPolicies(p)
			if !ok {
				s.Log.Critical(diag.InvalidValue, "Function '"+name+"' requires incidentPolicy to be an array of exported defineIncidentPolicy constants with literal rules and unique export names.")
				return
			}
			m.IncidentPolicy = policies
		}
		m.ApprovalRequired = tsutil.OrNil(tsutil.GetPropertyValue(firstArg, "approvalRequired").Truthy())
		if v := tsutil.GetPropertyValue(firstArg, "workflowQueued"); v.Bool != nil && *v.Bool {
			m.WorkflowQueued = tsutil.BoolPtr(true)
		}
		if v := tsutil.GetPropertyValue(firstArg, "workflowRetries"); v.Num != nil {
			m.WorkflowRetries = v.Num
		}
		m.WorkflowTimeout = tsutil.GetPropertyValue(firstArg, "workflowTimeout").AsString()

		var declared []string
		for _, surface := range scenarioSurfaceKeys {
			for _, p := range firstArg.Properties() {
				if (ast.IsPropertyAssignment(p) || ast.IsMethodDeclaration(p) || ast.IsShorthandPropertyAssignment(p)) &&
					ast.IsIdentifier(p.Name()) && p.Name().Text() == surface {
					declared = append(declared, surface)
					break
				}
			}
		}
		if scenarioStepKind == "platform" || scenarioStepKind == "addon" {
			if len(declared) > 0 {
				return
			}
			m.ScenarioStepSurfaces = []string{"default"}
			if scenarioStepKind == "addon" {
				m.ScenarioStepAddon = tsutil.GetPropertyValue(firstArg, "addon").AsString()
				if m.ScenarioStepAddon == "" {
					return
				}
			}
		} else {
			if len(declared) > 0 {
				m.ScenarioStepSurfaces = declared
			}
			vu := tsutil.GetPropertyValue(firstArg, "virtualUser")
			browser := false
			for _, d := range declared {
				browser = browser || d == "browser"
			}
			if (vu.Bool != nil && *vu.Bool) || browser {
				m.ScenarioStepRequiresVirtualUser = tsutil.BoolPtr(true)
			}
		}
		m.ScenarioStepTemplate = tsutil.GetPropertyValue(firstArg, "template").AsString()
		if sc, ok := tsutil.GetArrayPropertyValue(firstArg, "scopes"); ok {
			m.Scopes = sc
		}
		for _, p := range firstArg.Properties() {
			if ast.IsPropertyAssignment(p) && ast.IsIdentifier(p.Name()) && p.Name().Text() == "approvalDescription" && ast.IsIdentifier(p.Initializer()) {
				id := s.extractFunctionName(p.Initializer()).pikkuFuncId
				if id != "" && !strings.HasPrefix(id, "__temp_") {
					m.ApprovalDescription = id
				} else {
					m.ApprovalDescription = p.Initializer().Text()
				}
				break
			}
		}
		if v := tsutil.GetPropertyValue(firstArg, "version"); v.Present {
			var f float64
			var err error
			switch {
			case v.Num != nil:
				f = *v.Num
			case v.Str != nil:
				f, err = strconv.ParseFloat(*v.Str, 64)
			case v.Bool != nil && *v.Bool:
				f = 1
			}
			if err == nil && f >= 1 && f == float64(int(f)) {
				version = int(f)
			}
		}
		nodeCfg = s.readNodeConfig(firstArg, name)
		for _, p := range firstArg.Properties() {
			if ast.IsPropertyAssignment(p) && ast.IsIdentifier(p.Name()) {
				pn := p.Name().Text()
				if pn != "input" && pn != "output" {
					continue
				}
				switch init := p.Initializer(); {
				case ast.IsIdentifier(init):
					ref := s.resolveSchemaRef(init, "Function '"+name+"' "+pn)
					if ref == nil {
						break
					}
					if pn == "input" {
						inputSchemaRef = ref
					} else {
						outputSchemaRef = ref
					}
				case ast.IsCallExpression(init):
					schemaName := tsutil.FuncIdToTypeName(name) + strings.ToUpper(pn[:1]) + pn[1:]
					s.Log.Diagnostic(diag.Error, diag.InlineSchema,
						"Inline schemas are not supported for '"+pn+"' in '"+name+"'; "+
							"it is validated against its TypeScript type only, so refinements are not enforced.\n"+
							"  Extract to an exported variable:\n"+
							"    export const "+schemaName+" = "+tsutil.NodeText(init)+"\n"+
							"  Then use: "+pn+": "+schemaName)
				}
			}
		}
	}

	if version != 0 {
		base := fn.explicitName
		if base == "" {
			base = fn.exportedName
		}
		if base == "" {
			base = pikkuFuncId
		}
		suffix := "V" + strconv.Itoa(version)
		if strings.HasSuffix(base, suffix) && len(base) > len(suffix) {
			base = strings.TrimSuffix(base, suffix)
		}
		pikkuFuncId = tsutil.FormatVersionedId(base, version)
		m.Version = &version
	}
	m.PikkuFuncId = pikkuFuncId
	m.Name = name

	isRemoteChannel := wrapper == "pikkuRemoteChannelFunc"
	if isRemoteChannel && fn.exportedName == "" {
		s.Log.Error(fmt.Sprintf("• Remote channel function '%s' is not exported, this is not allowed.", name))
		return
	}

	isMCPToolFunc := wrapper == "pikkuMCPToolFunc"
	isListFunc := wrapper == "pikkuListFunc"
	mcpEnabled := mcp || isMCPToolFunc

	handler := handlerNode
	if resolvedFunc != nil && tsutil.IsFunctionLike(resolvedFunc) {
		handler = resolvedFunc
	}
	if gate != nil && (mock || !tsutil.IsFunctionLike(handler)) {
		s.Log.Critical(diag.MissingFunc, fmt.Sprintf("Harness gate '%s' has no body the inspector can read. A gate is decided by code, so its `func` has to be an arrow function or function expression, inline or in a const, that returns its findings.", name))
		return
	}
	if mock || isRemoteChannel {
		// A mock or client capability has no body: its types come from `input`/`output`
		// or the generics, and everything read off the handler is left empty.
		handler = nil
	} else if !tsutil.IsFunctionLike(handler) {
		minimal := &FunctionMeta{
			PikkuFuncId: pikkuFuncId, FunctionType: "user", Name: name,
			Services: ServicesMeta{Optimized: false, Services: []string{}},
			Inputs:   []string{}, Outputs: []string{},
		}
		// A harness workflow has no body: like any workflow, only an explicit
		// `auth: false` opens it.
		// So is a list function whose handler cannot be read.
		if wrapper == harnessWorkflowWrapper || isListFunc {
			minimal.Auth = m.Auth
			minimal.Sessionless = tsutil.BoolPtr(m.Auth != nil && !*m.Auth)
		}
		s.State.Functions.Meta.Set(pikkuFuncId, minimal)
		return
	}

	services := ServicesMeta{Optimized: true, Services: []string{}}
	addServices := func(fnNode *ast.Node, dedupe bool) {
		p := tsutil.ParamAt(fnNode, 0)
		if p == nil {
			return
		}
		if ast.IsObjectBindingPattern(p.Name()) {
			for _, n := range tsutil.BindingNames(p) {
				if dedupe {
					dup := false
					for _, e := range services.Services {
						dup = dup || e == n
					}
					if dup {
						continue
					}
				}
				services.Services = append(services.Services, n)
			}
		} else if ast.IsIdentifier(p.Name()) && !strings.HasPrefix(p.Name().Text(), "_") {
			services.Optimized = false
		}
	}
	wires := WiresMeta{Optimized: true, Wires: []string{}}
	if handler != nil {
		addServices(handler, false)
		s.collectNamedServices(pikkuFuncId, handler, objectNode, &services)
		wires = extractUsedWires(handler, 2)
	}

	var compensateInit *ast.Node
	if objectNode != nil {
		compensateInit = s.getPropertyAssignmentInitializer(objectNode, "compensate", true)
	}
	if compensateInit != nil && tsutil.IsFunctionLike(compensateInit) {
		addServices(compensateInit, true)
		s.collectNamedServices(pikkuFuncId, compensateInit, objectNode, &services)
		cw := extractUsedWires(compensateInit, 2)
		seen := map[string]bool{}
		merged := []string{}
		for _, w := range append(append([]string{}, wires.Wires...), cw.Wires...) {
			if !seen[w] {
				seen[w] = true
				merged = append(merged, w)
			}
		}
		wires = WiresMeta{Optimized: wires.Optimized && cw.Optimized, Wires: merged}
	}
	if compensateInit != nil {
		m.Compensate = tsutil.BoolPtr(true)
	}

	var body *ast.Node
	if handler != nil {
		body = handler.Body()
		invoked := tsutil.CollectInvokedRpcNames(body)
		if len(invoked.Names) > 0 {
			m.Invokes = invoked.Names
		}
		resolved := map[string]bool{}
		for _, n := range invoked.Names {
			resolved[n] = true
		}
		for i, call := range invoked.Dynamic {
			if v, ok := s.constStringName(invoked.DynamicArgs[i]); ok {
				resolved[v] = true
				continue
			}
			s.Log.Critical(diag.RpcNameNotLiteral, fmt.Sprintf(`• %s calls %s with a computed name — the deploy planner cannot bind its unit to the callee's, so the call fails with "No service binding" if the two are deployed apart. Use a literal RPC name.`, pikkuFuncId, call))
		}
		if len(resolved) > len(invoked.Names) {
			m.Invokes = tsutil.SortedKeys(resolved)
		}
	}

	// --- Generics → types, unwrapped from Promise ---
	var generics []*checker.Type
	for _, tn := range node.TypeArguments() {
		generics = append(generics, s.unwrapPromise(s.Checker.GetTypeFromTypeNode(tn)))
	}
	isChannelConnection := channelConnRe.MatchString(wrapper)
	capitalized := tsutil.FuncIdToTypeName(name)

	var inputNames, outputNames []string
	var inputTypes []*checker.Type
	tm := s.TypesMap()
	var listConfig *listConfigTypes
	if isListFunc {
		listConfig = s.resolveListConfig(node)
	}
	switch {
	case isAttention:
		inputNames = []string{capitalized + "Input"}
		tm.AddCustomType(inputNames[0], "{ projectKey: string }", nil)
	case inputSchemaRef != nil:
		inputNames = []string{capitalized + "Input"}
		s.State.SchemaLookup.Set(inputNames[0], *inputSchemaRef)
		tm.AddCustomType(inputNames[0], "unknown", nil)
	case isListFunc && listConfig != nil:
		name, listInput := s.registerListInput(capitalized, listConfig)
		inputNames = []string{name}
		if p := paramOf(handler, 1); p != nil {
			inputTypes = []*checker.Type{s.Checker.GetTypeAtLocation(p)}
		} else {
			inputTypes = []*checker.Type{listInput}
		}
	case !isChannelConnection && !isListFunc && len(generics) >= 1:
		inputNames, inputTypes = s.getNamesAndTypes("Input", name, generics[0])
	default:
		if p := paramOf(handler, 1); p != nil {
			inputNames, inputTypes = s.getNamesAndTypes("Input", pikkuFuncId, s.Checker.GetTypeAtLocation(p))
		}
	}
	if isWebhookReceive {
		inputNames = nil
	}

	switch {
	case isAttention:
		outputNames = []string{capitalized + "Output"}
		tm.AddCustomType(outputNames[0], "{ score: number; verdict?: unknown; reason?: string; impact?: number; since?: string } | null", nil)
		s.declareUnknown(outputNames[0], ".verdict")
	case outputSchemaRef != nil:
		outputNames = []string{capitalized + "Output"}
		outputRef := *outputSchemaRef
		outputRef.Role = "output"
		s.State.SchemaLookup.Set(outputNames[0], outputRef)
		tm.AddCustomType(outputNames[0], "unknown", nil)
	case isListFunc && listConfig != nil && listConfig.output != nil:
		outputNames = []string{capitalized + "Output"}
		row := s.listRow(listConfig.output)
		tm.AddCustomType(outputNames[0], "{ rows: Array<"+s.typeToString(row)+">; nextCursor: string | null; totalCount?: number; }", tsutil.Dedupe(s.resolveTypeImports(row, true)))
	case !isListFunc && len(generics) >= 2:
		outputNames, _ = s.getNamesAndTypes("Output", name, generics[1])
	case handler == nil:
	default:
		if sig := s.Checker.GetSignatureFromDeclaration(handler); sig != nil {
			ret := s.unwrapPromise(s.Checker.GetReturnTypeOfSignature(sig))
			outputNames, _ = s.getNamesAndTypes("Output", pikkuFuncId, ret)
		}
	}
	s.recordDeclaredUnknowns("The input of '"+pikkuFuncId+"'", inputNames, inputTypes, inputSchemaRef != nil)
	if outputType := s.declaredOutputType(isListFunc, listConfig, generics, handler); outputType != nil {
		s.recordDeclaredUnknowns("The output of '"+pikkuFuncId+"'", outputNames, []*checker.Type{outputType}, outputSchemaRef != nil)
	}

	mcpOutputTypes := map[string]string{
		"pikkuMCPResourceFunc": "MCPResourceResponse",
		"pikkuMCPToolFunc":     "MCPToolResponse",
		"pikkuMCPPromptFunc":   "MCPPromptResponse",
	}
	if t, ok := mcpOutputTypes[wrapper]; ok && (len(outputNames) == 0 || outputNames[0] != t) {
		if !s.registerMCPOutputType(expression, t) {
			tm.AddCustomType(t, t, nil)
		}
		outputNames = []string{t}
	}

	if len(inputNames) > 1 {
		s.Log.Warn("More than one input type detected, only the first one will be used as a schema.")
	}
	if s.Options.IsAddon && m.Remote != nil && *m.Remote && !isScenarioStep && !isWebhookReceive {
		if violation := addonZodContractViolation(tm, addonContractTypeSource{
			name: name, usesGenerics: len(node.TypeArguments()) > 0,
			hasInputSchema: inputSchemaRef != nil, hasOutputSchema: outputSchemaRef != nil,
			inputNames: inputNames, outputNames: outputNames,
		}); violation != "" {
			s.Log.Critical(diag.AddonRemoteContractNotZod, violation)
		}
	}
	if len(inputTypes) > 0 {
		s.typesLookup[pikkuFuncId] = inputTypes
	}

	sourceFile := ast.GetSourceFileOfNode(node).FileName()
	if existing := s.State.Functions.Meta.At(pikkuFuncId); existing != nil && existing.SourceFile != "" && existing.SourceFile != sourceFile {
		s.Log.Critical(diag.DuplicateFunctionName, fmt.Sprintf("Function name '%s' is not unique. '%s' is already defined in '%s' and cannot be redefined in '%s'.",
			name, pikkuFuncId, existing.SourceFile, sourceFile))
		return
	}
	if fn.exportedName != "" || fn.explicitName != "" {
		if existing := s.State.RPC.InternalMeta.At(name); existing != "" && !areCompatibleFunctionIds(existing, pikkuFuncId) {
			s.Log.Critical(diag.DuplicateFunctionName, fmt.Sprintf("Function name '%s' is not unique. It already points to '%s' in '%s', but '%s' in '%s' tried to use the same name.",
				name, existing, s.existingFunctionSource(existing), pikkuFuncId, sourceFile))
			return
		}
		if expose {
			if existing := s.State.RPC.ExposedMeta.At(name); existing != "" && !areCompatibleFunctionIds(existing, pikkuFuncId) {
				s.Log.Critical(diag.DuplicateFunctionName, fmt.Sprintf("Exposed function name '%s' is not unique. It already points to '%s' in '%s', but '%s' in '%s' tried to use the same name.",
					name, existing, s.existingFunctionSource(existing), pikkuFuncId, sourceFile))
				return
			}
		}
	}

	if s.Options.ClassificationCheck && handler != nil {
		s.checkClassification(name, handler, wrapper != "pikkuFunc" && !isSessionedList(wrapper, m.Auth))
	}

	// A subscribe function authorises like pikkuFunc: it wants a session until a
	// route wires it auth: false (a public topic).
	sessionless := wrapper != "pikkuFunc" && !isSubscribe && !isSessionedList(wrapper, m.Auth)
	if isWorkflowWrapper(wrapper) {
		// A workflow is a function, so unset auth wants a session. Only an explicit
		// `auth: false` opens it.
		sessionless = m.Auth != nil && !*m.Auth
	}
	m.Sessionless = tsutil.BoolPtr(sessionless)
	m.Services = services
	if len(wires.Wires) > 0 || !wires.Optimized {
		m.Wires = &wires
	}
	if len(inputNames) > 0 {
		m.InputSchemaName = &inputNames[0]
	}
	if len(outputNames) > 0 {
		m.OutputSchemaName = &outputNames[0]
	}
	m.Inputs = filterVoid(inputNames)
	m.Outputs = filterVoid(outputNames)
	if isRemoteChannel {
		// The connected peer implements this function. The internal RPC map
		// supplies channel.remote's types and validator. Keep the throwing
		// factory stub for accidental local calls, never expose an endpoint.
		m.FunctionType = "remote"
		m.SourceFile, m.ExportedName = sourceFile, fn.exportedName
		m.Tags = tags
		m.Remote = nil
		file := state.FileExport{Path: sourceFile, ExportedName: fn.exportedName}
		s.State.Functions.Meta.Set(pikkuFuncId, m)
		s.State.Functions.Files.Set(pikkuFuncId, file)
		s.State.RPC.InternalMeta.Set(name, pikkuFuncId)
		s.State.RPC.InternalFiles.Set(pikkuFuncId, file)
		return
	}
	m.Expose = tsutil.OrNil(expose)
	if isWebhookReceive {
		m.Auth = tsutil.BoolPtr(false)
	}
	m.ScenarioStep = tsutil.OrNil(isScenarioStep)
	m.WebhookReceive = tsutil.OrNil(isWebhookReceive)
	if isSubscribe {
		pattern, ok := s.subscribeTopicPattern(node, pikkuFuncId)
		if !ok {
			return
		}
		m.Subscribe = &state.SubscribeMeta{TopicPattern: pattern}
	}
	m.Scenario = tsutil.OrNil(isScenario)
	if gate != nil {
		m.Harness = tsutil.BoolPtr(true)
		m.FailOn = gate.failOn
		m.Writes = &gate.writes
	}
	m.MCP = tsutil.OrNil(mcpEnabled)
	if scenarioStepKind != "" && scenarioStepKind != "virtualUser" {
		m.ScenarioStepKind = scenarioStepKind
	}
	m.Tags = tags
	if objectNode != nil {
		if mw := s.resolveMiddleware(objectNode, tags); len(mw) > 0 {
			m.Middleware = mw
		}
		if pm := s.resolvePermissions(objectNode); len(pm) > 0 {
			m.Permissions = pm
		}
	}
	if handler != nil && !mock {
		m.Throws = s.thrownErrors(handler)
	}
	m.ImplementationHash = implementationHash(wrapper, handler, objectNode, isDirect)
	m.IsDirectFunction = tsutil.BoolPtr(isDirect)
	m.SourceFile = sourceFile
	m.ExportedName = fn.exportedName
	if handler != nil {
		handlerSF := ast.GetSourceFileOfNode(handler)
		if handlerSF.FileName() != sourceFile {
			m.BodySourceFile = handlerSF.FileName()
		}
		lineOf := func(pos int) int { return scanner.GetECMALineOfPosition(handlerSF, pos) + 1 }
		var bs, be int
		if ast.IsBlock(body) && len(body.Statements()) > 0 {
			stmts := body.Statements()
			bs = lineOf(tsutil.NodeStart(stmts[0]))
			be = lineOf(stmts[len(stmts)-1].End())
		} else {
			bs = lineOf(tsutil.NodeStart(body))
			be = lineOf(body.End())
		}
		m.BodyStart, m.BodyEnd = &bs, &be
		started := tsutil.CollectStartedWorkflows(body)
		if len(started.Names) > 0 {
			m.StartsWorkflows = started.Names
		}
		// Generated scaffolds (the workflow start/run routes) take the name from the
		// request by design, and are served by units that have every workflow.
		if !generatedFileRe.MatchString(ast.GetSourceFileOfNode(handler).FileName()) {
			startedNames := map[string]bool{}
			for _, n := range started.Names {
				startedNames[n] = true
			}
			for i, call := range started.Dynamic {
				if v, ok := s.constStringName(started.DynamicArgs[i]); ok {
					startedNames[v] = true
					continue
				}
				s.Log.Critical(diag.RpcNameNotLiteral, fmt.Sprintf(`• %s calls %s with a computed name — the deploy planner cannot bundle that workflow's meta into %s's unit, so the deployed call fails with "Workflow not found" unless the unit has it for another reason. Use a literal workflow name.`, pikkuFuncId, call, pikkuFuncId))
			}
			if len(startedNames) > len(started.Names) {
				m.StartsWorkflows = tsutil.SortedKeys(startedNames)
			}
			for _, c := range tsutil.CollectWireArgs(handler, s.declsOf, func(callee *ast.Node) (*ast.Node, bool) { return s.localFnOf(callee, handler) }) {
				if s.isFrameworkCallee(c.Expr) {
					continue
				}
				s.Log.Critical(diag.WirePassedToHelper, fmt.Sprintf(`• %s passes %s to %s() — a wire stays bound to the function. What the callee does with it is invisible to the inspector (gates, wiring, rpc and workflow edges), so nothing can check it. Make the call in the handler itself, or pass plain data.`, pikkuFuncId, wireLabel(c.Wire), c.Callee))
			}
		}
	}
	s.State.Functions.Meta.Set(pikkuFuncId, m)
	if nodeCfg != nil {
		s.addNodeMeta(nodeCfg, ast.GetSourceFileOfNode(node).FileName(), pikkuFuncId, m)
	}
	if mcpEnabled {
		s.addMCPTool(objectNode, sourceFile, name, m)
		s.State.ServiceAggregation.UsedFunctions.Add(pikkuFuncId)
		s.addUsedWires(m)
	}
	s.registerRPC(rpcRegistration{
		wrapper: wrapper, pikkuFuncId: pikkuFuncId, name: name,
		exportedName: fn.exportedName, explicitName: fn.explicitName,
		sourceFile: sourceFile, expose: expose, remote: m.Remote != nil && *m.Remote,
		mcpEnabled: mcpEnabled, notRpc: isScenarioStep || isWebhookReceive || isSubscribe || gate != nil, versioned: version != 0,
	})
}

func (s *Context) existingFunctionSource(id string) string {
	if m := s.State.Functions.Meta.At(id); m != nil && m.SourceFile != "" {
		return m.SourceFile
	}
	if f, ok := s.State.RPC.InternalFiles.Get(id); ok && f.Path != "" {
		return f.Path
	}
	return "unknown file"
}

func (s *Context) addUsedWires(m *FunctionMeta) {
	for _, w := range m.Middleware {
		if w.Type == "wire" {
			s.State.ServiceAggregation.UsedMiddleware.Add(w.Name)
		}
	}
	for _, w := range m.Permissions {
		if w.Type == "wire" {
			s.State.ServiceAggregation.UsedPermissions.Add(w.Name)
		}
	}
}

var nonRPCPattern = regexp.MustCompile(`(?i)Trigger|ChannelConnection|ChannelDisconnection`)

type rpcRegistration struct {
	wrapper, pikkuFuncId, name, exportedName, explicitName, sourceFile string
	expose, remote, mcpEnabled, notRpc, versioned                      bool
}

// registerRPC is the tail of addFunctions: the function's file and its RPC
// entries.
func (s *Context) registerRPC(r rpcRegistration) {
	if strings.Contains(r.wrapper, "Workflow") || nonRPCPattern.MatchString(r.wrapper) {
		return
	}
	st := s.State
	file := state.FileExport{Path: r.sourceFile, ExportedName: r.exportedName}
	if r.exportedName != "" {
		st.Functions.Files.Set(r.pikkuFuncId, file)
	}
	if r.exportedName == "" && r.explicitName == "" {
		return
	}
	if r.exportedName == "" {
		s.Log.Error(fmt.Sprintf("• Function with explicit name '%s' is not exported, this is not allowed.", r.name))
		return
	}
	if r.remote && !r.notRpc {
		st.RPC.InvokedFunctions.Add(r.pikkuFuncId)
		st.RPC.RemoteMeta.Set(r.name, r.pikkuFuncId)
		st.RPC.RemoteFiles.Set(r.name, file)
	}
	if r.expose && !r.notRpc {
		st.RPC.ExposedMeta.Set(r.name, r.pikkuFuncId)
		st.RPC.ExposedFiles.Set(r.name, file)
		st.ServiceAggregation.UsedFunctions.Add(r.pikkuFuncId)
	}
	if !r.notRpc {
		st.RPC.InternalMeta.Set(r.name, r.pikkuFuncId)
		if r.versioned {
			st.RPC.InternalMeta.Set(r.pikkuFuncId, r.pikkuFuncId)
			st.RPC.InvokedFunctions.Add(r.pikkuFuncId)
		}
	}
	if st.RPC.InvokedFunctions.Has(r.pikkuFuncId) || r.expose || r.remote || r.mcpEnabled {
		st.RPC.InternalFiles.Set(r.pikkuFuncId, file)
	}
}

// registerMCPOutputType records where the wrapper's MCP response type is
// declared, resolved from the wrapper's own declaration.
func (s *Context) registerMCPOutputType(wrapperIdent *ast.Node, typeName string) bool {
	sym := s.resolveAlias(s.Checker.GetSymbolAtLocation(wrapperIdent))
	if sym == nil {
		return false
	}
	for _, d := range sym.Declarations {
		ts := s.Checker.ResolveName(typeName, d, ast.SymbolFlagsType, false)
		if ts == nil {
			continue
		}
		if decl := tsutil.FirstDecl(s.resolveAlias(ts)); decl != nil {
			path := ast.GetSourceFileOfNode(decl).FileName()
			if s.TypesMap().Exists(typeName, path) == "" {
				s.TypesMap().AddType(typeName, path)
			}
			return true
		}
	}
	return false
}

func filterVoid(names []string) []string {
	out := []string{}
	for _, n := range names {
		if n != "void" {
			out = append(out, n)
		}
	}
	return out
}

var generatedFileRe = regexp.MustCompile(`\.gen\.[cm]?[jt]s$`)

// --- implementationHash -----------------------------------------------------

func implementationHash(wrapper string, handler, objectNode *ast.Node, isDirect bool) string {
	var config, handlerText any
	if objectNode != nil {
		config = tsutil.PrintNode(objectNode)
	}
	if handler != nil {
		handlerText = tsutil.PrintNode(handler)
	}
	// canonicalJSON: keys sorted; JSON.stringify does not HTML-escape.
	payload := []any{
		[2]any{"config", config}, [2]any{"handler", handlerText},
		[2]any{"isDirectFunction", isDirect}, [2]any{"wrapper", wrapper},
	}
	var buf bytes.Buffer
	buf.WriteByte('{')
	for i, kv := range payload {
		pair := kv.([2]any)
		if i > 0 {
			buf.WriteByte(',')
		}
		buf.Write(jsonValue(pair[0]))
		buf.WriteByte(':')
		buf.Write(jsonValue(pair[1]))
	}
	buf.WriteByte('}')
	sum := sha256.Sum256(buf.Bytes())
	return hex.EncodeToString(sum[:])[:16]
}

func jsonValue(v any) []byte {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
	return bytes.TrimRight(b.Bytes(), "\n")
}

func wireLabel(w string) string {
	if w == "wire" {
		return "the wire"
	}
	return "wire." + w
}

// constStringName is the name a computed rpc/workflow argument stands for when
// the checker resolves it to one string literal type (a `const NAME = 'x'`).
func (s *Context) constStringName(arg *ast.Node) (string, bool) {
	inner := tsutil.UnwrapNonNullParens(arg)
	if !ast.IsIdentifier(inner) && !ast.IsPropertyAccessExpression(inner) {
		return "", false
	}
	t := s.Checker.GetTypeAtLocation(inner)
	if t != nil && t.Flags()&checker.TypeFlagsStringLiteral != 0 {
		v, ok := t.AsLiteralType().Value().(string)
		return v, ok
	}
	return "", false
}

// isFrameworkCallee is whether the callee is declared by the Pikku framework:
// a package named @pikku/* other than the project being inspected. It goes by
// where the callee is declared, not by its type, so a project function that
// merely takes or returns a framework type gets nothing. A callee the checker
// cannot resolve (an untyped value, a call result, an element access) is not
// the framework's, so the call is refused.
func (s *Context) isFrameworkCallee(expr *ast.Node) bool {
	target := expr
	if ast.IsPropertyAccessExpression(expr) {
		target = expr.Name()
	}
	sym := s.resolveAlias(s.Checker.GetSymbolAtLocation(target))
	if sym == nil || len(sym.Declarations) == 0 {
		return false
	}
	own := nearestPackageDir(filepath.Join(s.RootDir, "x"))
	for _, d := range sym.Declarations {
		file := ast.GetSourceFileOfNode(d).FileName()
		if !strings.HasPrefix(findPackageNameForFile(file), "@pikku/") {
			return false
		}
		if dir := nearestPackageDir(file); dir == "" || dir == own {
			return false
		}
	}
	return true
}

// declsOf is the declarations of the symbol an identifier refers to, aliases
// followed. A shorthand property (`{ rpc }`) refers to the variable, not the
// property.
func (s *Context) declsOf(n *ast.Node) []*ast.Node {
	var sym *ast.Symbol
	if n.Parent != nil && ast.IsShorthandPropertyAssignment(n.Parent) && n.Parent.Name() == n {
		sym = s.Checker.GetShorthandAssignmentValueSymbol(n.Parent)
	} else {
		sym = s.Checker.GetSymbolAtLocation(n)
	}
	sym = s.resolveAlias(sym)
	if sym == nil {
		return nil
	}
	return sym.Declarations
}

// localFnOf is the function (or class, as nil) a callee refers to when it is
// declared inside the handler body: a nested function, a const holding an
// arrow, a method of a local object, an inline function called in place. The
// wire stays bound to the handler there; what that function does with it is
// judged at its own calls.
func (s *Context) localFnOf(expr, handler *ast.Node) (*ast.Node, bool) {
	expr = tsutil.UnwrapNonNullParens(expr)
	if isFunctionExprNode(expr) {
		return expr, !ast.IsClassExpression(expr)
	}
	target := expr
	if ast.IsPropertyAccessExpression(expr) {
		target = expr.Name()
	}
	if !ast.IsIdentifier(target) {
		return nil, false
	}
	sym := s.resolveAlias(s.Checker.GetSymbolAtLocation(target))
	body := handler.Body()
	if sym == nil || len(sym.Declarations) != 1 || body == nil {
		return nil, false
	}
	d := sym.Declarations[0]
	if ast.GetSourceFileOfNode(d) != ast.GetSourceFileOfNode(handler) || d.Pos() < body.Pos() || d.End() > body.End() {
		return nil, false
	}
	switch {
	case ast.IsFunctionDeclaration(d), ast.IsMethodDeclaration(d):
		return d, true
	case ast.IsClassDeclaration(d):
		return nil, true
	case ast.IsVariableDeclaration(d) && d.Initializer() != nil:
		if f := tsutil.UnwrapNonNullParens(d.Initializer()); isFunctionExprNode(f) {
			return f, !ast.IsClassExpression(f)
		}
	case ast.IsPropertyAssignment(d):
		if f := tsutil.UnwrapNonNullParens(d.Initializer()); isFunctionExprNode(f) {
			return f, !ast.IsClassExpression(f)
		}
	}
	return nil, false
}

func isFunctionExprNode(n *ast.Node) bool {
	return ast.IsArrowFunction(n) || ast.IsFunctionExpression(n) || ast.IsClassExpression(n)
}

// paramOf is tsutil.ParamAt for a handler that may be absent (a mocked function).
func paramOf(fn *ast.Node, i int) *ast.Node {
	if fn == nil {
		return nil
	}
	return tsutil.ParamAt(fn, i)
}

func readTelemetry(config *ast.Node) *TelemetryMeta {
	p := tsutil.FindPropertyAssignment(config, "telemetry")
	if p == nil {
		return nil
	}
	telemetry := tsutil.UnwrapAs(p.Initializer())
	if !ast.IsObjectLiteralExpression(telemetry) {
		return nil
	}
	sp := tsutil.FindPropertyAssignment(telemetry, "spans")
	if sp == nil {
		return nil
	}
	spans := tsutil.UnwrapAs(sp.Initializer())
	if ast.IsStringLiteral(spans) || ast.IsNoSubstitutionTemplateLiteral(spans) {
		switch spans.Text() {
		case "off", "on", "always":
			return &TelemetryMeta{Spans: spans.Text()}
		}
		return nil
	}
	if ast.IsObjectLiteralExpression(spans) && len(spans.Properties()) == 1 {
		sample := tsutil.GetPropertyValue(spans, "sample")
		if sample.Num != nil && *sample.Num >= 0 && *sample.Num <= 1 {
			return &TelemetryMeta{Spans: map[string]float64{"sample": *sample.Num}}
		}
	}
	return nil
}

// readAudit reads a function's `audit` config. A value that cannot be read here
// (a constant, shorthand, a ternary, a spread) counts as audited: the runtime
// resolves the real value, and treating it as off would skip the factory that
// records writes.
func (s *Context) readAudit(obj *ast.Node) *AuditMeta {
	var audit *AuditMeta
	for _, p := range obj.Properties() {
		if ast.IsSpreadAssignment(p) {
			audit = s.spreadAudit(p.Expression(), audit)
			continue
		}
		if p.Name() == nil || !ast.IsIdentifier(p.Name()) || p.Name().Text() != "audit" {
			continue
		}
		if ast.IsShorthandPropertyAssignment(p) {
			audit = &AuditMeta{Durability: "best-effort"}
			continue
		}
		if !ast.IsPropertyAssignment(p) {
			continue
		}
		init := tsutil.UnwrapAs(p.Initializer())
		if init.Kind == ast.KindFalseKeyword || (ast.IsIdentifier(init) && init.Text() == "undefined") {
			audit = nil
			continue
		}
		audit = &AuditMeta{Durability: "best-effort"}
		if ast.IsObjectLiteralExpression(init) {
			if d := tsutil.GetPropertyValue(init, "durability").AsString(); d != "" {
				audit.Durability = d
			}
		}
	}
	return audit
}

// spreadAudit is the `audit` config after spreading expr over `before`, read
// from the spread value's type: on if any shape of it can switch audit on, off if
// every shape sets it to off, otherwise unchanged.
func (s *Context) spreadAudit(expr *ast.Node, before *AuditMeta) *AuditMeta {
	spread := s.Checker.GetTypeAtLocation(expr)
	if spread.Flags()&checker.TypeFlagsAny != 0 {
		return &AuditMeta{Durability: "best-effort"}
	}
	alwaysSet := true
	var durabilities []string
	for _, shape := range unionMembers(spread) {
		prop := s.Checker.GetPropertyOfType(shape, "audit")
		if prop == nil {
			alwaysSet = false
			continue
		}
		if prop.Flags&ast.SymbolFlagsOptional != 0 {
			alwaysSet = false
		}
		for _, value := range unionMembers(s.Checker.GetTypeOfSymbolAtLocation(prop, expr)) {
			if name := s.Checker.TypeToString(value); name != "false" && name != "undefined" {
				durabilities = append(durabilities, s.auditDurability(value, expr))
			}
		}
	}
	if len(durabilities) == 0 {
		if alwaysSet {
			return nil
		}
		return before
	}
	if !alwaysSet && before != nil {
		durabilities = append(durabilities, before.Durability)
	}
	if slices.Contains(durabilities, "best-effort") {
		return &AuditMeta{Durability: "best-effort"}
	}
	return &AuditMeta{Durability: "transactional"}
}

func (s *Context) auditDurability(config *checker.Type, expr *ast.Node) string {
	prop := s.Checker.GetPropertyOfType(config, "durability")
	if prop != nil && s.Checker.TypeToString(s.Checker.GetTypeOfSymbolAtLocation(prop, expr)) == `"transactional"` {
		return "transactional"
	}
	return "best-effort"
}

func unionMembers(t *checker.Type) []*checker.Type {
	if t.IsUnion() {
		return t.Types()
	}
	return []*checker.Type{t}
}

func (s *Context) incidentPolicies(node *ast.Node) (map[string]state.Raw, bool) {
	list := s.constArrayLiteral(node)
	if list == nil {
		return nil, false
	}
	policies := map[string]state.Raw{}
	for _, entry := range list.Elements() {
		init := s.constInitializer(entry)
		if init == nil || !s.isNamedExport(init.Parent) || s.resolveCalleeName(init, func(name string) bool { return name == "defineIncidentPolicy" }) == "" || len(init.Arguments()) != 1 {
			return nil, false
		}
		id := init.Parent.Name().Text()
		arg := init.Arguments()[0]
		value, ok := readJSONLiteral(arg)
		if !ok || !ast.IsObjectLiteralExpression(tsutil.UnwrapAs(arg)) {
			return nil, false
		}
		if prior, exists := policies[id]; exists && string(prior) != string(value) {
			return nil, false
		}
		policies[id] = value
	}
	return policies, true
}
