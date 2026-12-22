// src/administration/lib/hierarchy.ts
// Hierarquias por `parentId` (departamentos, unidades): deteção de ciclos e profundidade.

/** true se atribuir `newParentId` a `nodeId` cria um ciclo. `parentOf` devolve o pai atual. */
export function createsCycle(
  nodeId: number | string,
  newParentId: number | string | null | undefined,
  parentOf: (id: number | string) => number | string | null | undefined,
): boolean {
  if (newParentId === null || newParentId === undefined) return false;
  const seen = new Set<number | string>();
  let cur: number | string | null | undefined = newParentId;
  while (cur !== null && cur !== undefined) {
    if (cur === nodeId) return true;
    if (seen.has(cur)) return true; // ciclo pré-existente: não agravar
    seen.add(cur);
    cur = parentOf(cur);
  }
  return false;
}

export interface TreeNode<T> {
  item: T;
  children: TreeNode<T>[];
}

/** Constrói a floresta a partir de uma lista plana. Nós com pai inexistente ficam na raiz. */
export function buildTree<T extends { id: number }>(
  items: readonly T[],
  parentOf: (t: T) => number | null,
): TreeNode<T>[] {
  const byId = new Map<number, TreeNode<T>>(
    items.map(i => [i.id, { item: i, children: [] as TreeNode<T>[] }] as const),
  );
  const roots: TreeNode<T>[] = [];
  for (const node of byId.values()) {
    const p = parentOf(node.item);
    const parent = p === null ? undefined : byId.get(p);
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}
