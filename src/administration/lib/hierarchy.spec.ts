import { buildTree, createsCycle } from './hierarchy';

describe('hierarchy', () => {
  const parents = new Map<number, number | null>([
    [1, null],
    [2, 1],
    [3, 2],
  ]);
  const of = (id: number | string) => parents.get(id as number) ?? null;

  it('deteta ciclos', () => {
    expect(createsCycle(1, 3, of)).toBe(true); // 1 passaria a filho de 3 (neto de 1)
    expect(createsCycle(1, 1, of)).toBe(true);
    expect(createsCycle(3, 1, of)).toBe(false);
    expect(createsCycle(3, null, of)).toBe(false);
  });

  it('não entra em ciclo infinito se a base já tem um ciclo', () => {
    const bad = new Map<number, number | null>([
      [1, 2],
      [2, 1],
    ]);
    expect(createsCycle(9, 1, x => bad.get(x as number) ?? null)).toBe(true);
  });

  it('constrói a árvore e põe órfãos na raiz', () => {
    const tree = buildTree(
      [
        { id: 1, p: null },
        { id: 2, p: 1 },
        { id: 5, p: 99 },
      ],
      x => x.p,
    );
    expect(tree.map(n => n.item.id).sort()).toEqual([1, 5]);
    expect(tree.find(n => n.item.id === 1)?.children).toHaveLength(1);
  });
});
