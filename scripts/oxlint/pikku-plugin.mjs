// Pikku's own oxlint rules, loaded through `jsPlugins` in .oxlintrc.json.

const UPPER_CASE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/

/**
 * An exported UPPER_CASE constant is usually a setting someone will want to
 * change: a limit, a timeout, a retry count. Settings belong in config, with
 * their default in core's config and an override from the variables service,
 * so nothing has to be edited and republished to tune them. A real constant
 * (a fixed list of names, a protocol value) can say so with a disable comment.
 */
const noExportedConstants = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Disallow exported UPPER_CASE constants; settings belong in config, overridable by variables.',
    },
  },
  create(context) {
    return {
      'ExportNamedDeclaration > VariableDeclaration'(node) {
        if (node.kind !== 'const') return
        for (const declaration of node.declarations) {
          const id = declaration.id
          if (id.type !== 'Identifier' || !UPPER_CASE.test(id.name)) continue
          context.report({
            node: id,
            message: `${id.name} is an exported constant. If it is a setting, put its default in config and read it from config (overridable by the variables service). If it is truly fixed, disable this rule on this line with a reason.`,
          })
        }
      },
    }
  },
}

export default {
  meta: { name: 'pikku' },
  rules: {
    'no-exported-constants': noExportedConstants,
  },
}
