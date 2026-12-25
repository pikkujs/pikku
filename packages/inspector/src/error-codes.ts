/**
 * Error code system for Pikku CLI and Inspector
 *
 * Each error has a unique code and links to documentation at pikku.dev
 *
 * Error codes use random 3-digit numbers to avoid implying a sequential order.
 * Each code links to detailed documentation and troubleshooting steps.
 */

export enum ErrorCode {
  // Validation errors
  MISSING_NAME = 'PKU111',
  NON_LITERAL_WIRE_NAME = 'PKU118',
  MISSING_DESCRIPTION = 'PKU123',
  INVALID_VALUE = 'PKU124',
  MISSING_URI = 'PKU220',
  MISSING_FUNC = 'PKU236',
  INVALID_TAGS_TYPE = 'PKU247',
  MISSING_TITLE = 'PKU370',
  MISSING_QUEUE_NAME = 'PKU384',
  MISSING_CHANNEL_NAME = 'PKU400',
  CLI_CLIENTSIDE_RENDERER_HAS_SERVICES = 'PKU672',
  SCENARIO_HAS_SERVICES = 'PKU673',
  EXPECT_EVENTUALLY_SCENARIO_ONLY = 'PKU675',
  SCENARIO_STEP_NEEDS_VIRTUAL_USER = 'PKU677',
  SCENARIO_STEP_TARGET_NOT_STATIC = 'PKU678',
  SCENARIO_NOT_EXTRACTABLE = 'PKU679',
  SCENARIO_HAS_NO_ASSERTION = 'PKU680',
  SCENARIO_STEP_PROSE_NAMES_VIRTUAL_USER = 'PKU681',
  SCENARIO_HAS_NO_FEATURE = 'PKU682',
  WORKFLOW_ORCHESTRATOR_NOT_CONFIGURED = 'PKU600',
  INVALID_DSL_WORKFLOW = 'PKU641',
  WORKFLOW_GRAPH_ADDON_NOT_WIRED = 'PKU642',
  COMPLEX_WORKFLOW_NOT_ALLOWED = 'PKU643',
  SINGLE_STEP_WORKFLOW = 'PKU644',
  WORKFLOW_APPROVAL_MISSING_APPROVERS = 'PKU645',
  INVALID_GRAPH_WORKFLOW = 'PKU646',

  // Remote addon (wireRemoteAddon) validation
  REMOTE_ADDON_NOT_DEV_DEPENDENCY = 'PKU338',
  REMOTE_ADDON_AUTH_UNRESOLVED = 'PKU339',
  ADDON_NOT_INSTALLED = 'PKU340',
  ADDON_MCP_FUNCTION_NOT_FOUND = 'PKU341',
  ADDON_EXPOSE_FUNCTION_NOT_FOUND = 'PKU343',
  ADDON_EXPOSE_NOT_STATIC = 'PKU344',
  ADDON_SCREENS_NOT_STATIC = 'PKU345',
  ADDON_UI_HAS_NO_SCREENS = 'PKU346',
  ADDON_USES_NOT_WIRED = 'PKU347',
  ADDON_NEEDS_NOT_MAPPED = 'PKU348',
  ADDON_CONTENT_GRANT_INVALID = 'PKU349',
  REMOTE_ADDON_PACKAGE_NOT_STATIC = 'PKU350',
  REMOTE_ADDON_SDK_CORE_MISMATCH = 'PKU351',
  REMOTE_ADDON_SDK_INTEGRITY_MISMATCH = 'PKU352',
  REMOTE_ADDON_PACKAGE_INVALID = 'PKU353',
  ADDON_DEPENDENCY_VERSION_MISMATCH = 'PKU354',
  ADDON_USES_NOT_DECLARED = 'PKU355',
  ADDON_DEPENDENCY_INVALID = 'PKU356',
  ADDON_SERVICE_NOT_PROVIDED = 'PKU368',
  STUDIO_SCREEN_PATH_DUPLICATE = 'PKU357',
  STUDIO_MESSAGE_KEY_MISSING = 'PKU358',
  STUDIO_BADGE_FUNCTION_NOT_FOUND = 'PKU359',
  STUDIO_SCREEN_AGENT_INVALID = 'PKU365',
  STUDIO_PACKAGE_FILES_MISSING = 'PKU366',
  WIRING_NOT_TOP_LEVEL = 'PKU367',
  STUDIO_PLUGIN_DUPLICATE = 'PKU371',
  MESSAGING_SETUP_MISSING = 'PKU372',
  MESSAGING_SECRET_NOT_DECLARED = 'PKU373',
  TRIGGER_SOURCE_MISSING = 'PKU374',
  TRIGGER_SOURCE_UNUSED = 'PKU375',
  TRIGGER_SETUP_MISSING = 'PKU376',
  TRIGGER_SOURCE_SETUP_MISSING = 'PKU377',
  TRIGGER_SOURCE_SECRET_MISMATCH = 'PKU378',

  // Translated meta (i18n/<locale>.json), checked by `pikku all`
  META_I18N_ORPHAN_OVERRIDE = 'PKU379',
  META_I18N_PLACEHOLDER_MISMATCH = 'PKU380',
  META_I18N_STALE = 'PKU381',
  META_I18N_INVALID_CATALOG = 'PKU382',
  META_I18N_NOT_PUBLISHED = 'PKU383',

  // Database schema codegen warnings
  DB_COLUMN_NAME_TYPE_CONTRADICTION = 'PKU480',
  DB_JSON_COLUMN_UNTYPED = 'PKU481',
  DB_FORMAT_ON_NON_STRING = 'PKU482',
  DB_SECRET_COLUMN_STORED_PLAIN = 'PKU483',
  DB_FORM_ON_NON_STRING = 'PKU484',
  DB_DEFAULT_SCHEMA_NAME_COLLISION = 'PKU485',
  DB_PII_NAME_NOT_ANNOTATED = 'PKU486',
  DB_SECRET_NAME_NOT_ANNOTATED = 'PKU487',
  DB_ENUM_DECLARATION_MISMATCH = 'PKU488',

  // Configuration errors
  SCHEMA_GENERATION_ERROR = 'PKU456',
  SCHEMA_REFERENCE_UNRESOLVED = 'PKU463',
  INLINE_SCHEMA = 'PKU489',

  // Function errors
  FUNCTION_METADATA_NOT_FOUND = 'PKU559',
  DISABLED_FUNCTION_REFERENCED = 'PKU562',
  UNUSED_FUNCTION = 'PKU563',
  FACTORY_NOT_A_DIRECT_CALL = 'PKU564',

  // Auth errors
  DUPLICATE_AUTH_DEFINITION = 'PKU581',
  AUTH_NOT_EXPORTED = 'PKU582',

  // Single-declaration constructs — one call site per codebase.
  // PKU583 (defineScope) and PKU584 (defineSystemRole) are retired, not free:
  // scopes and roles held this rule until the generated `admin` tree made it
  // unsatisfiable, and get it back once `admin` is a default scope nobody
  // declares. Do not reuse those two numbers for anything else.
  DUPLICATE_VIRTUAL_USERS_DEFINITION = 'PKU585',

  // A pikkuPermission that never reads its input is a session check.
  PERMISSION_DATA_UNUSED = 'PKU586',
  // A check with no skipWithoutSession refuses every call without a session,
  // so on a sessionless function it has to say what happens then.
  PERMISSION_NEEDS_SKIP_WITHOUT_SESSION = 'PKU587',

  // HTTP Route errors
  ROUTE_PARAM_MISMATCH = 'PKU571',
  ROUTE_QUERY_MISMATCH = 'PKU572',
  AUTH_DISABLED_REQUIRES_SESSIONLESS = 'PKU573',
  EXPOSED_FUNCTION_HAS_NO_GATE = 'PKU574',
  TAG_RESOLVES_TO_NO_MIDDLEWARE = 'PKU575',
  PERMISSIONS_IN_BODY_NOT_ALLOWED = 'PKU576',
  REGISTRATION_NOT_A_DIRECT_CALL = 'PKU577',

  // Versioning errors
  DUPLICATE_FUNCTION_VERSION = 'PKU850',
  DUPLICATE_FUNCTION_NAME = 'PKU851',

  // Contract versioning errors
  MANIFEST_MISSING = 'PKU860',
  FUNCTION_VERSION_MODIFIED = 'PKU861',
  CONTRACT_CHANGED_REQUIRES_BUMP = 'PKU862',
  VERSION_REGRESSION_OR_CONFLICT = 'PKU863',
  VERSION_GAP_NOT_ALLOWED = 'PKU864',
  MANIFEST_INTEGRITY_ERROR = 'PKU865',

  // Model configuration errors
  MISSING_MODEL = 'PKU145',
  INVALID_MODEL = 'PKU146',

  // Agent tool reference errors
  AGENT_TOOL_UNKNOWN_NAMESPACE = 'PKU152',
  AGENT_TOOL_NOT_FOUND = 'PKU153',
  AGENT_TOOL_MISSING_DESCRIPTION = 'PKU154',

  // Agent scorer reference errors
  AGENT_SCORER_NOT_FOUND = 'PKU155',

  // Harness gate reference errors
  HARNESS_GATE_NOT_FOUND = 'PKU157',

  // Agent provider configuration errors
  AGENT_PROVIDER_OPTIONS_UNREADABLE = 'PKU156',

  // File structure errors
  SCHEMA_AND_WIRING_COLOCATED = 'PKU490',

  // Schema authoring errors
  SCHEMA_TRANSFORM_NOT_SUPPORTED = 'PKU491',
  GENERATED_SCHEMA_HAS_UNKNOWN = 'PKU492',
  SCHEMA_DATE_NOT_SUPPORTED = 'PKU493',
  SCHEMA_OBJECT_NOT_STRICT = 'PKU494',

  // Optimization diagnostics
  SERVICES_NOT_DESTRUCTURED = 'PKU410',
  WIRES_NOT_DESTRUCTURED = 'PKU411',
  FUNCTION_DYNAMIC_IMPORT = 'PKU498',

  // PKU412 (direct fs) and PKU413 (direct process.env) are retired, not free:
  // they moved to oxlint rules that `pikku validate` requires. Do not reuse them.

  // Dependency integrity errors
  DUPLICATE_CORE_VERSION = 'PKU717',
  CORE_VERSION_SKEW = 'PKU718',
  SPLIT_TYPE_IDENTITY = 'PKU719',
  SINGLETON_SERVICES_TYPE_UNRESOLVED = 'PKU724',

  // Service factory errors
  CORE_SERVICE_NOT_FROM_PLATFORM = 'PKU726',

  // Worker compatibility errors
  WORKER_UNFRIENDLY_TIMER = 'PKU731',

  // Data classification errors
  PII_IN_OUTPUT = 'PKU910',

  // Addon authoring errors
  ADDON_WIRING_NOT_ALLOWED = 'PKU920',
  ADDON_CONTRACT_HANDLERS_NOT_ALLOWED = 'PKU921',
  ADDON_REMOTE_CONTRACT_NOT_ZOD = 'PKU922',

  RPC_INVOCATION_TYPE_CAST = 'PKU940',
  RPC_NAME_NOT_LITERAL = 'PKU941',
  WIRE_PASSED_TO_HELPER = 'PKU942',
  WORKFLOW_STEP_NAME_NOT_LITERAL = 'PKU943',
  RPC_TARGET_NOT_FOUND = 'PKU944',

  // Knowledge base errors
  KNOWLEDGE_NOTE_MISSING = 'PKU960',

  // Secret boundary errors
  SECRET_SERVICE_ALIASED = 'PKU950',
  SECRET_NOT_DECLARED = 'PKU951',
  SECRET_KEY_NOT_STATIC = 'PKU952',
  SECRET_REVEALED_INTO_SINK = 'PKU953',
  PII_INTO_SINK = 'PKU954',

  // Event hub errors
  SUBSCRIBE_TOPIC_NOT_DECLARED = 'PKU955',
  SUBSCRIBE_WIRING_NOT_STREAMING = 'PKU956',
  EVENT_HUB_INTERNAL_ACCESS = 'PKU957',
  DYNAMIC_NAMED_SERVICE = 'PKU958',
}

/**
 * Severity of a tracked, coded diagnostic. `critical` always blocks the build;
 * `error`/`warn` only block when the CLI is told to via `--fail-on-error` /
 * `--fail-on-warn` (default: critical only). All severities are still printed.
 */
export type DiagnosticSeverity = 'warn' | 'error' | 'critical'

/** A coded diagnostic emitted via `logger.diagnostic(...)`. */
export interface CodedDiagnostic {
  severity: DiagnosticSeverity
  code: ErrorCode
  message: string
  /** Where the problem is, when the reporter knows. */
  file?: string
  line?: number
  column?: number
}
