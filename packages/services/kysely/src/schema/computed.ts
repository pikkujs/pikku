import {
  expressionBuilder,
  OperationNodeTransformer,
  type Expression,
  type QueryId,
  type BinaryOperationNode,
  ValueNode,
  type ColumnNode,
  PrimitiveValueListNode,
  ValueListNode,
  ParensNode,
  type OperationNode,
} from 'kysely'

import type { RowExpression } from '@pikku/core/db'

/** DDL takes no placeholders, and nested operations need their brackets. */
class ForDdl extends OperationNodeTransformer {
  readonly columns = new Set<string>()

  protected override transformValue(node: ValueNode, queryId?: QueryId) {
    return { ...super.transformValue(node, queryId), immediate: true }
  }

  // The base visitor preserves the node kind. A primitive list needs a
  // different kind so the compiler sees each individual immediate value.
  protected override transformNodeImpl<T extends OperationNode>(
    node: T,
    queryId?: QueryId
  ): T {
    if (PrimitiveValueListNode.is(node)) {
      return ValueListNode.create(
        node.values.map((value) => ValueNode.createImmediate(value))
      ) as OperationNode as T
    }
    return super.transformNodeImpl(node, queryId)
  }

  protected override transformBinaryOperation(
    node: BinaryOperationNode,
    queryId?: QueryId
  ) {
    const next = super.transformBinaryOperation(node, queryId)
    const wrap = (operand: OperationNode) =>
      operand.kind === 'BinaryOperationNode'
        ? ParensNode.create(operand)
        : operand
    return {
      ...next,
      leftOperand: wrap(next.leftOperand),
      rightOperand: wrap(next.rightOperand),
    }
  }

  protected override transformColumn(node: ColumnNode, queryId?: QueryId) {
    this.columns.add(node.column.name)
    return super.transformColumn(node, queryId)
  }
}

export const compileRowExpression = <Result>(
  build: RowExpression<any, any, Result>
): { expression: Expression<Result>; columns: string[] } => {
  const transformer = new ForDdl()
  const node: OperationNode = transformer.transformNode(
    build(expressionBuilder<any, any>()).toOperationNode()
  )
  return {
    expression: {
      expressionType: undefined,
      toOperationNode: () => node,
    },
    columns: [...transformer.columns],
  }
}
