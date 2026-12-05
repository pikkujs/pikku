import {
  expressionBuilder,
  OperationNodeTransformer,
  type Expression,
  type ExpressionBuilder,
  type OperationNode,
} from 'kysely'

export type RowExpression<DB = any, Table extends keyof DB = any> = (
  eb: ExpressionBuilder<DB, Table>
) => Expression<any>

/** Spike: DDL takes no placeholders, and nested operations need their brackets. */
class ForDdl extends OperationNodeTransformer {
  readonly columns = new Set<string>()

  protected override transformValue(node: any, queryId: any): any {
    return { ...super.transformValue(node, queryId), immediate: true }
  }

  protected override transformPrimitiveValueList(node: any): any {
    return {
      kind: 'ValueListNode',
      values: node.values.map((value: unknown) => ({
        kind: 'ValueNode',
        value,
        immediate: true,
      })),
    }
  }

  protected override transformBinaryOperation(node: any, queryId: any): any {
    const next = super.transformBinaryOperation(node, queryId) as any
    const wrap = (operand: any) =>
      operand.kind === 'BinaryOperationNode'
        ? { kind: 'ParensNode', node: operand }
        : operand
    return {
      ...next,
      leftOperand: wrap(next.leftOperand),
      rightOperand: wrap(next.rightOperand),
    }
  }

  protected override transformColumn(node: any, queryId: any): any {
    this.columns.add(node.column.name)
    return super.transformColumn(node, queryId)
  }
}

export const compileRowExpression = (
  build: RowExpression
): { expression: Expression<any>; columns: string[] } => {
  const transformer = new ForDdl()
  const node: OperationNode = transformer.transformNode(
    build(expressionBuilder<any, any>()).toOperationNode()
  )
  return {
    expression: {
      expressionType: undefined,
      toOperationNode: () => node,
    } as Expression<any>,
    columns: [...transformer.columns],
  }
}
